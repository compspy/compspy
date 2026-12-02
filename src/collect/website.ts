import { createHash } from "node:crypto";
import * as cheerio from "cheerio";
import { get, getJson, mapLimit } from "../http.js";
import type { Product, ProductSource, WebsiteSnapshot } from "../types.js";
import { pageOutline, volatileParts } from "./page-outline.js";

export interface WebsiteOptions {
  /** Most product pages to open when the shop has no product feed. */
  maxProductPages?: number;
  concurrency?: number;
  /** Most pages per product feed (100 products per WooCommerce page, 250 per Shopify page). */
  maxFeedPages?: number;
  /** Pause before the second homepage read that spots rotating blocks. 0 skips that read (tests). */
  recheckMs?: number;
}

const PROMO_RE =
  /(-\s?\d{1,2}\s?%|\d{1,2}\s?%\s?(отстъпка|намаление)|намал|промо|разпродаж|отстъпк|black\s?friday|черен петък|cyber\s?monday|киберпонеделник|безплатна доставка|подарък (при|за|над)|безплатен подарък|sale\b|оферт)/i;
/** A bare product badge such as "-11%": real, but one per product card, not a campaign. */
const BADGE_RE = /^[-–]?\s?\d{1,2}\s?%$/;
/** Text with a price in it is a product card or listing, not a campaign message. */
const HAS_PRICE_RE = /\d+[.,]\d{2}\s?(€|лв|bgn|eur)/i;

/** Words that make a short label a real offer rather than a menu item. */
const STRONG_PROMO_RE = /безплатна доставка|черен петък|black\s?friday|cyber|киберпонеделник|подарък/i;

/**
 * Badges ("-9% Последни бройки"), product cards (with a price) and menu labels ("Промоции", "Виж офертите")
 * show up on every shop all the time; they say nothing about a campaign.
 */
export function isNoise(t: string): boolean {
  if (BADGE_RE.test(t) || HAS_PRICE_RE.test(t)) return true;
  // Product-card buttons, FAQ questions, terms and numbered legal clauses.
  if (/количк|купи|добави|любими|бърз преглед|условия|правила/i.test(t)) return true;
  if (t.endsWith("?")) return true;
  if (/^([IVX]+|\d+)\.\s/.test(t)) return true;
  // "-8% Най-продаван": a badge followed by a short label.
  const badge = t.match(/^[-–]\s?\d{1,2}\s?%\s*(.*)$/);
  // A campaign says what it covers ("-20% на всички ботуши", "-15% до неделя"); a badge doesn't.
  if (badge && !STRONG_PROMO_RE.test(badge[1]) && !/(^|\s)(на|за|до|при|върху|всички|целия)(\s|$)/i.test(badge[1])) return true;
  const words = t.split(/\s+/).length;
  return words <= 3 && !/\d/.test(t) && !STRONG_PROMO_RE.test(t);
}

/** Element text with a space between child elements, so "Онлайн цена" + "Най-продаван" don't run together. */
function spacedText($: cheerio.CheerioAPI, el: Parameters<cheerio.CheerioAPI>[0]): string {
  return $(el)
    .contents()
    .map((_, c) => (c.type === "text" ? c.data : spacedText($, c)))
    .get()
    .join(" ");
}

/** Bulgaria joined the euro on 1 January 2026 at this fixed rate. */
export const BGN_PER_EUR = 1.95583;

/** Collect title, promos and products for one site. Never throws: failures land in `error`. */
export async function collectWebsite(site: URL, opts: WebsiteOptions = {}): Promise<WebsiteSnapshot> {
  const snap: WebsiteSnapshot = {
    url: site.href,
    fetchedAt: new Date().toISOString(),
    ok: false,
    headings: [],
    promos: [],
    productSource: "none",
    products: [],
  };
  let html: string;
  try {
    const r = await get(site.href);
    if (r.status >= 400) {
      snap.error = `HTTP ${r.status}`;
      return snap;
    }
    html = r.body;
    snap.url = r.url;
  } catch (e) {
    const err = e as Error & { cause?: { code?: string; message?: string } };
    snap.error = err.cause?.code ?? err.cause?.message ?? err.message;
    return snap;
  }
  snap.ok = true;
  Object.assign(snap, parseHomepage(html));
  snap.outline = pageOutline(html);
  // Read the homepage once more a moment later: whatever differs already (random "featured" products,
  // a rotating slider) is not a real change and is ignored from now on.
  const recheck = opts.recheckMs ?? 2000;
  if (recheck > 0) {
    await new Promise((r) => setTimeout(r, recheck));
    try {
      const again = await get(snap.url);
      if (again.status < 400) {
        const { volatile, unstable } = volatileParts(snap.outline, pageOutline(again.body));
        if (volatile?.length) snap.outline.volatile = volatile;
        if (unstable?.length) snap.outline.unstable = unstable;
      }
    } catch {
      /* the first read stands */
    }
  }

  const origin = new URL(snap.url).origin;
  const pages = opts.maxFeedPages ?? 20;
  const found =
    (await shopifyProducts(origin, Math.ceil(pages / 2))) ?? (await wooProducts(origin, pages)) ?? (await jsonLdProducts(origin, html, opts));
  if (found) {
    snap.productSource = found.source;
    snap.products = normalisePrices(dedupe(found.products), detectCurrency(html));
  }
  return snap;
}

/**
 * Guess the shop's currency from the homepage: Shopify's own setting, product meta tags,
 * or which price sign shows up more often.
 */
export function detectCurrency(html: string): string | undefined {
  const shopify = html.match(/Shopify\.currency\s*=\s*\{[^}]*"active"\s*:\s*"([A-Z]{3})"/);
  if (shopify) return shopify[1];
  const meta = html.match(/(?:product:price:currency|og:price:currency|itemprop="priceCurrency")"?\s+content="([A-Z]{3})"/);
  if (meta) return meta[1];
  const lv = (html.match(/\d\s?лв/g) ?? []).length + (html.match(/\bBGN\b/g) ?? []).length;
  const eur = (html.match(/\d\s?€|€\s?\d/g) ?? []).length + (html.match(/\bEUR\b/g) ?? []).length;
  if (lv || eur) return lv > eur ? "BGN" : "EUR";
  return undefined;
}

/**
 * Put every price in euro so shops can be compared, and treat 0 as "no price"
 * (shops that hide prices often return 0 from their API).
 */
export function normalisePrices(products: Product[], siteCurrency?: string): Product[] {
  return products.map((p) => {
    const currency = (p.currency ?? siteCurrency ?? "EUR").toUpperCase();
    const rate = currency === "BGN" ? 1 / BGN_PER_EUR : 1;
    const conv = (v?: number) => (v !== undefined && v > 0 ? Math.round(v * rate * 100) / 100 : undefined);
    return { ...p, price: conv(p.price), regularPrice: conv(p.regularPrice), currency: currency === "BGN" ? "EUR" : currency };
  });
}

export function parseHomepage(
  html: string,
): Pick<WebsiteSnapshot, "title" | "siteName" | "description" | "headings" | "promos" | "textHash"> {
  const $ = cheerio.load(html);
  const siteName = clean($('meta[property="og:site_name"]').attr("content") ?? "") || undefined;
  $("script, style, noscript, svg, template").remove();
  const title = clean($("title").first().text()) || undefined;
  const description =
    clean($('meta[name="description"]').attr("content") ?? $('meta[property="og:description"]').attr("content") ?? "") || undefined;
  const headings = uniq(
    $("h1, h2")
      .map((_, el) => clean($(el).text()))
      .get()
      .filter((t) => t.length > 1 && t.length < 140),
  ).slice(0, 12);

  // Promo phrases: short blocks of text that mention a discount or offer.
  const promos: string[] = [];
  $("body *").each((_, el) => {
    const node = $(el);
    if (node.children().length > 3) return; // only leaf-ish elements
    // Menus list categories ("ПРОМОЦИИ"), not offers.
    if (node.closest("nav, [class*='menu'], [id*='menu']").length) return;
    // Rejoin prices that the spacing split ("19. 00 €" -> "19.00 €").
    const t = clean(spacedText($, el)).replace(/(\d)([.,]) (\d{2})(?!\d)/g, "$1$2$3");
    if (t.length >= 4 && t.length <= 120 && PROMO_RE.test(t) && !isNoise(t)) promos.push(t);
  });
  // Prefer the shortest distinct phrases; drop ones that contain another kept phrase.
  const kept: string[] = [];
  for (const p of uniq(promos).sort((a, b) => a.length - b.length)) {
    if (!kept.some((k) => p.includes(k))) kept.push(p);
  }

  const text = clean($("body").text());
  const textHash = createHash("sha1").update(text).digest("hex").slice(0, 16);
  // The page title often names the campaign ("Черен петък 2026: оферти..."), so it goes first.
  if (title && PROMO_RE.test(title)) kept.unshift(title);
  return { title, siteName, description, headings, promos: kept.slice(0, 15), textHash };
}

// ---------- Shopify: /products.json is public on almost every store ----------

interface ShopifyProduct {
  handle: string;
  title: string;
  variants: { price: string; compare_at_price: string | null; available?: boolean; sku?: string }[];
  images?: { src?: string }[];
}

export async function shopifyProducts(origin: string, maxPages = 5): Promise<{ source: ProductSource; products: Product[] } | undefined> {
  const all: ShopifyProduct[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const data = await getJson<{ products?: ShopifyProduct[] }>(`${origin}/products.json?limit=250&page=${page}`);
    if (!data?.products?.length) break;
    all.push(...data.products);
    if (data.products.length < 250) break;
  }
  if (!all.length) return undefined;
  return { source: "shopify", products: all.map((p) => fromShopify(origin, p)) };
}

export function fromShopify(origin: string, p: ShopifyProduct): Product {
  const v = p.variants?.[0];
  const price = num(v?.price);
  const compare = num(v?.compare_at_price ?? undefined);
  const url = `${origin}/products/${p.handle}`;
  return {
    id: url,
    name: p.title,
    url,
    price,
    regularPrice: compare && price && compare > price ? compare : undefined,
    inStock: p.variants?.some((x) => x.available !== false),
    image: imageUrl(p.images?.[0]?.src, origin),
  };
}

// ---------- WooCommerce: the Store API is public and needs no key ----------

interface WooProduct {
  name: string;
  permalink: string;
  sku?: string;
  is_in_stock?: boolean;
  images?: { src?: string; thumbnail?: string }[];
  prices: { price: string; regular_price: string; sale_price: string; currency_code: string; currency_minor_unit: number };
}

export async function wooProducts(origin: string, maxPages = 10): Promise<{ source: ProductSource; products: Product[] } | undefined> {
  const all: WooProduct[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const data = await getJson<WooProduct[]>(`${origin}/wp-json/wc/store/v1/products?per_page=100&page=${page}`);
    if (!Array.isArray(data) || !data.length) break;
    all.push(...data);
    if (data.length < 100) break;
  }
  if (!all.length) return undefined;
  return { source: "woocommerce", products: all.map(fromWoo) };
}

export function fromWoo(p: WooProduct): Product {
  const div = 10 ** (p.prices?.currency_minor_unit ?? 2);
  const price = num(p.prices?.price) !== undefined ? num(p.prices.price)! / div : undefined;
  const regular = num(p.prices?.regular_price) !== undefined ? num(p.prices.regular_price)! / div : undefined;
  return {
    id: p.permalink || p.sku || p.name,
    name: cheerio.load(p.name).text(),
    url: p.permalink,
    price,
    regularPrice: regular && price && regular > price ? regular : undefined,
    currency: p.prices?.currency_code,
    inStock: p.is_in_stock,
    image: imageUrl(p.images?.[0]?.thumbnail || p.images?.[0]?.src, p.permalink),
  };
}

// ---------- Anything else: JSON-LD on product pages found through the sitemap ----------

async function jsonLdProducts(
  origin: string,
  homepageHtml: string,
  opts: WebsiteOptions,
): Promise<{ source: ProductSource; products: Product[] } | undefined> {
  // Homepage JSON-LD products, minus the shop describing itself as a product.
  const products = extractJsonLdProducts(homepageHtml, origin).filter((p) => !p.url || new URL(p.url).pathname.length > 1);
  const robots = await loadRobots(origin);
  let found = await productUrlsFromSitemaps(origin, robots.sitemaps);
  // No sitemap: fall back to product links on the homepage.
  if (!found.length) found = productLinks(homepageHtml, origin).map((url) => ({ url }));
  const candidates = found
    .filter((u) => {
      const x = new URL(u.url);
      return robots.allowed(x.pathname + x.search);
    });
  const urls = pickSample(candidates, opts.maxProductPages ?? 40);
  // Respect Crawl-delay (capped at 10 s) by fetching one page at a time.
  const delayMs = Math.min(robots.crawlDelay ?? 0, 10) * 1000;
  const pages = await mapLimit(urls, delayMs ? 1 : (opts.concurrency ?? 3), async (u) => {
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    try {
      const r = await get(u);
      return r.status === 200 ? extractJsonLdProducts(r.body, r.url) : [];
    } catch {
      return [];
    }
  });
  products.push(...pages.flat());
  return products.length ? { source: "jsonld", products } : undefined;
}

export function extractJsonLdProducts(html: string, pageUrl: string): Product[] {
  const $ = cheerio.load(html);
  const out: Product[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    let data: unknown;
    try {
      data = JSON.parse($(el).text());
    } catch {
      return;
    }
    for (const node of walk(data)) {
      if (!isType(node, "Product")) continue;
      const p = productFromLd(node, pageUrl);
      if (p) out.push(p);
    }
  });
  if (!out.length) {
    // Open Graph product tags, used by some OpenCart and custom shops.
    const amount = num($('meta[property="product:price:amount"]').attr("content"));
    const name = clean($('meta[property="og:title"]').attr("content") ?? "");
    if (amount !== undefined && name) {
      out.push({ id: pageUrl, name, url: pageUrl, price: amount, currency: $('meta[property="product:price:currency"]').attr("content"), image: imageUrl($('meta[property="og:image"]').attr("content"), pageUrl) });
    }
  }
  if (!out.length) {
    // Plain HTML product page (Magento and many custom shops): the h1 plus the main price box.
    const name = clean($("h1").first().text());
    // Main item only: "related products" cards further down carry their own prices.
    const el = $(
      '[itemprop="price"], .product-info-main .price, .product-view .price-box .price, .price-box .price, [id^="product-price-"], .sellPrice span, .sell-price',
    ).first();
    const raw = el.attr("content") ?? clean(el.text());
    const amount = num(raw);
    if (name && amount !== undefined && $("h1").length <= 2) {
      const currency = /лв|bgn/i.test(raw) ? "BGN" : /€|eur/i.test(raw) ? "EUR" : undefined;
      // Old price, e.g. bookpoint's "Корична цена".
      const old = num(clean($(".coverPrice span, .old-price .price, .regular-price-old").first().text()));
      out.push({ id: pageUrl, name, url: pageUrl, price: amount, regularPrice: old && old > amount ? old : undefined, currency, image: imageUrl($('meta[property="og:image"]').attr("content"), pageUrl) });
    }
  }
  return out;
}

function productFromLd(node: Record<string, unknown>, pageUrl: string): Product | undefined {
  const name = typeof node.name === "string" ? clean(node.name) : undefined;
  if (!name) return undefined;
  const offers = ([] as unknown[]).concat(node.offers ?? []).filter((o): o is Record<string, unknown> => !!o && typeof o === "object");
  const offer = offers[0];
  const price = num(offer?.price ?? offer?.lowPrice);
  // Some shops publish the old price as a PriceSpecification on the offer.
  let regular: number | undefined;
  for (const spec of ([] as unknown[]).concat(offer?.priceSpecification ?? [])) {
    if (spec && typeof spec === "object") {
      const s = spec as Record<string, unknown>;
      const v = num(s.price);
      if (v && price && v > price && /ListPrice|StrikethroughPrice/i.test(String(s.priceType ?? ""))) regular = v;
    }
  }
  const url = typeof node.url === "string" ? safeUrl(node.url, pageUrl) : (typeof offer?.url === "string" ? safeUrl(offer.url, pageUrl) : pageUrl);
  const availability = String(offer?.availability ?? "");
  return {
    id: url ?? (typeof node.sku === "string" ? node.sku : name),
    name,
    url,
    price,
    regularPrice: regular,
    currency: typeof offer?.priceCurrency === "string" ? offer.priceCurrency : undefined,
    inStock: availability ? /InStock|LimitedAvailability|PreOrder/i.test(availability) : undefined,
    image: imageUrl(ldImage(node.image), pageUrl),
  };
}

/** The first picture of a JSON-LD `image`: a URL, a list, or an ImageObject. */
function ldImage(v: unknown): string | undefined {
  const first = Array.isArray(v) ? v[0] : v;
  if (typeof first === "string") return first;
  if (first && typeof first === "object") {
    const o = first as Record<string, unknown>;
    return typeof o.url === "string" ? o.url : typeof o.contentUrl === "string" ? o.contentUrl : undefined;
  }
  return undefined;
}

/** A product picture as an absolute https URL (shown in the app), or nothing. */
export function imageUrl(src: string | undefined, base: string | undefined): string | undefined {
  if (!src || src.length > 1000) return undefined;
  try {
    const u = new URL(src.trim(), base);
    if (u.protocol === "http:") u.protocol = "https:";
    return u.protocol === "https:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

function* walk(data: unknown): Generator<Record<string, unknown>> {
  if (Array.isArray(data)) {
    for (const d of data) yield* walk(d);
  } else if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    yield obj;
    if (obj["@graph"]) yield* walk(obj["@graph"]);
    if (obj.mainEntity) yield* walk(obj.mainEntity);
    if (obj.itemListElement) yield* walk(obj.itemListElement);
    if (obj.item) yield* walk(obj.item);
  }
}

function isType(node: Record<string, unknown>, t: string): boolean {
  const ty = node["@type"];
  return Array.isArray(ty) ? ty.includes(t) : ty === t;
}

// ---------- robots.txt and sitemaps ----------

export interface Robots {
  sitemaps: string[];
  crawlDelay?: number;
  allowed: (path: string) => boolean;
}

export async function loadRobots(origin: string): Promise<Robots> {
  try {
    const r = await get(`${origin}/robots.txt`, { accept: "text/plain" });
    if (r.status === 200) return parseRobots(r.body);
  } catch {
    /* no robots.txt: everything allowed */
  }
  return { sitemaps: [], allowed: () => true };
}

/** Minimal robots.txt: Sitemap lines and the Disallow/Allow rules for `*`. */
export function parseRobots(txt: string): Robots {
  const sitemaps: string[] = [];
  const rules: { allow: boolean; path: string }[] = [];
  let crawlDelay: number | undefined;
  let applies = false;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "sitemap") sitemaps.push(val);
    else if (key === "user-agent") {
      const match = val === "*" || /compspy/i.test(val);
      applies = lastWasAgent ? applies || match : match;
      lastWasAgent = true;
      continue;
    } else if (applies && key === "crawl-delay") {
      const d = Number(val);
      if (Number.isFinite(d) && d > 0) crawlDelay = d;
    } else if (applies && (key === "disallow" || key === "allow") && val) {
      rules.push({ allow: key === "allow", path: val });
    }
    lastWasAgent = false;
  }
  return {
    sitemaps,
    crawlDelay,
    allowed(path: string) {
      let best: { allow: boolean; path: string } | undefined;
      for (const r of rules) {
        const re = new RegExp("^" + r.path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
        if (re.test(path) && (!best || r.path.length > best.path.length)) best = r;
      }
      return best ? best.allow : true;
    },
  };
}

const PRODUCT_URL_RE = /\/(product|products|produkt|produkti|p)\/|[-_/]p[-_]?\d+|\/item\/|[?&](pid|product_id|products_id)=\d+/i;

/** Same-site links on a page that look like product pages. */
export function productLinks(html: string, base: string): string[] {
  const $ = cheerio.load(html);
  const out: string[] = [];
  $("a[href]").each((_, el) => {
    const u = safeUrl($(el).attr("href")!, base);
    // Same site even if the link says http:// or www.
    // Never follow add-to-cart or wishlist links, even if they carry a product id.
    if (u && sameSite(u, base) && PRODUCT_URL_RE.test(u) && !/cart|basket|add-?to|checkout|wishlist|[?&]pt=/i.test(u)) out.push(u.replace(/#.*$/, "").replace(/^http:/, "https:"));
  });
  return uniq(out);
}

const sameSite = (a: string, b: string) => new URL(a).hostname.replace(/^www\./, "") === new URL(b).hostname.replace(/^www\./, "");

export interface SitemapEntry {
  url: string;
  lastmod?: string;
}

/**
 * Choose which product pages to open. Sitemaps often start with old, discontinued products,
 * so take the most recently changed ones, or spread evenly across the list when there are no dates.
 */
export function pickSample<T extends SitemapEntry>(entries: T[], n: number): string[] {
  if (entries.length <= n) return entries.map((e) => e.url);
  if (entries.some((e) => e.lastmod)) {
    return [...entries].sort((a, b) => (b.lastmod ?? "").localeCompare(a.lastmod ?? "")).slice(0, n).map((e) => e.url);
  }
  const step = entries.length / n;
  return Array.from({ length: n }, (_, i) => entries[Math.floor(i * step)].url);
}

async function productUrlsFromSitemaps(origin: string, fromRobots: string[]): Promise<SitemapEntry[]> {
  // Product sitemaps first, wherever they are listed.
  const byProduct = (a: string, b: string) => Number(/product/i.test(b)) - Number(/product/i.test(a));
  const queue = fromRobots.length ? [...fromRobots].sort(byProduct) : [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`];
  const seen = new Set<string>();
  const productSitemapUrls: SitemapEntry[] = [];
  const otherUrls: SitemapEntry[] = [];
  let fetched = 0;
  while (queue.length && fetched < 15 && productSitemapUrls.length < 20000) {
    const sm = queue.shift()!;
    if (seen.has(sm)) continue;
    seen.add(sm);
    fetched++;
    let xml: string;
    try {
      const r = await get(sm, { accept: "application/xml,text/xml" });
      if (r.status !== 200) continue;
      xml = r.body;
    } catch {
      continue;
    }
    const { sitemaps, entries: urls } = parseSitemap(xml);
    // Visit product sitemaps first.
    queue.unshift(...sitemaps.filter((s) => /product/i.test(s)));
    queue.push(...sitemaps.filter((s) => !/product/i.test(s)));
    (/product/i.test(sm) ? productSitemapUrls : otherUrls).push(...urls);
  }
  const all = [...productSitemapUrls, ...otherUrls.filter((u) => PRODUCT_URL_RE.test(u.url))];
  const seenUrl = new Set<string>();
  return all.filter((e) => !seenUrl.has(e.url) && seenUrl.add(e.url));
}

export function parseSitemap(xml: string): { sitemaps: string[]; urls: string[]; entries: SitemapEntry[] } {
  const $ = cheerio.load(xml, { xml: true });
  const entries = $("url")
    .map((_, el) => ({ url: $(el).children("loc").text().trim(), lastmod: $(el).children("lastmod").text().trim() || undefined }))
    .get()
    .filter((e) => e.url);
  return {
    sitemaps: $("sitemap > loc").map((_, el) => $(el).text().trim()).get(),
    urls: entries.map((e) => e.url),
    entries,
  };
}

// ---------- helpers ----------

function clean(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

function dedupe(products: Product[]): Product[] {
  const m = new Map<string, Product>();
  for (const p of products) if (!m.has(p.id)) m.set(p.id, p);
  return [...m.values()];
}

export function num(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v !== "string" || !v.trim()) return undefined;
  // Accept "1 299,90", "1.299,90", "1299.90".
  let s = v.replace(/[^\d.,-]/g, "").replace(/^[.,]+|[.,]+$/g, "");
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (s.includes(",")) s = s.replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function safeUrl(u: string, base: string): string | undefined {
  try {
    return new URL(u, base).href;
  } catch {
    return undefined;
  }
}

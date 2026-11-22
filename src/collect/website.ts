import { createHash } from "node:crypto";
import * as cheerio from "cheerio";
import { get, getJson, mapLimit } from "../http.js";
import type { Product, ProductSource, WebsiteSnapshot } from "../types.js";

export interface WebsiteOptions {
  /** Most product pages to open when the shop has no product feed. */
  maxProductPages?: number;
  concurrency?: number;
}

const PROMO_RE =
  /(-\s?\d{1,2}\s?%|\d{1,2}\s?%\s?(отстъпка|намаление)|намал|промо|разпродаж|отстъпк|black\s?friday|cyber\s?monday|безплатна доставка|подарък|sale\b|оферт)/i;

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

  const origin = new URL(snap.url).origin;
  const found = (await shopifyProducts(origin)) ?? (await wooProducts(origin)) ?? (await jsonLdProducts(origin, html, opts));
  if (found) {
    snap.productSource = found.source;
    snap.products = dedupe(found.products);
  }
  return snap;
}

export function parseHomepage(html: string): Pick<WebsiteSnapshot, "title" | "description" | "headings" | "promos" | "textHash"> {
  const $ = cheerio.load(html);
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
    const t = clean(node.text());
    if (t.length >= 4 && t.length <= 120 && PROMO_RE.test(t)) promos.push(t);
  });
  // Prefer the shortest distinct phrases; drop ones that contain another kept phrase.
  const kept: string[] = [];
  for (const p of uniq(promos).sort((a, b) => a.length - b.length)) {
    if (!kept.some((k) => p.includes(k))) kept.push(p);
  }

  const text = clean($("body").text());
  const textHash = createHash("sha1").update(text).digest("hex").slice(0, 16);
  return { title, description, headings, promos: kept.slice(0, 15), textHash };
}

// ---------- Shopify: /products.json is public on almost every store ----------

interface ShopifyProduct {
  handle: string;
  title: string;
  variants: { price: string; compare_at_price: string | null; available?: boolean; sku?: string }[];
}

export async function shopifyProducts(origin: string): Promise<{ source: ProductSource; products: Product[] } | undefined> {
  const data = await getJson<{ products?: ShopifyProduct[] }>(`${origin}/products.json?limit=250`);
  if (!data?.products?.length) return undefined;
  return { source: "shopify", products: data.products.map((p) => fromShopify(origin, p)) };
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
  };
}

// ---------- WooCommerce: the Store API is public and needs no key ----------

interface WooProduct {
  name: string;
  permalink: string;
  sku?: string;
  is_in_stock?: boolean;
  prices: { price: string; regular_price: string; sale_price: string; currency_code: string; currency_minor_unit: number };
}

export async function wooProducts(origin: string): Promise<{ source: ProductSource; products: Product[] } | undefined> {
  const data = await getJson<WooProduct[]>(`${origin}/wp-json/wc/store/v1/products?per_page=100`);
  if (!Array.isArray(data) || !data.length) return undefined;
  return { source: "woocommerce", products: data.map(fromWoo) };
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
  };
}

// ---------- Anything else: JSON-LD on product pages found through the sitemap ----------

async function jsonLdProducts(
  origin: string,
  homepageHtml: string,
  opts: WebsiteOptions,
): Promise<{ source: ProductSource; products: Product[] } | undefined> {
  const products = extractJsonLdProducts(homepageHtml, origin);
  const robots = await loadRobots(origin);
  const urls = (await productUrlsFromSitemaps(origin, robots.sitemaps))
    .filter((u) => robots.allowed(new URL(u).pathname))
    .slice(0, opts.maxProductPages ?? 40);
  const pages = await mapLimit(urls, opts.concurrency ?? 3, async (u) => {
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
      out.push({ id: pageUrl, name, url: pageUrl, price: amount, currency: $('meta[property="product:price:currency"]').attr("content") });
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
  };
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
    } else if (applies && (key === "disallow" || key === "allow") && val) {
      rules.push({ allow: key === "allow", path: val });
    }
    lastWasAgent = false;
  }
  return {
    sitemaps,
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

const PRODUCT_URL_RE = /\/(product|products|produkt|produkti|p)\/|[-_/]p[-_]?\d+|\/item\//i;

async function productUrlsFromSitemaps(origin: string, fromRobots: string[]): Promise<string[]> {
  const queue = fromRobots.length ? [...fromRobots] : [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`];
  const seen = new Set<string>();
  const productSitemapUrls: string[] = [];
  const otherUrls: string[] = [];
  let fetched = 0;
  while (queue.length && fetched < 8) {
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
    const { sitemaps, urls } = parseSitemap(xml);
    // Visit product sitemaps first.
    queue.unshift(...sitemaps.filter((s) => /product/i.test(s)));
    queue.push(...sitemaps.filter((s) => !/product/i.test(s)));
    (/product/i.test(sm) ? productSitemapUrls : otherUrls).push(...urls);
  }
  return uniq([...productSitemapUrls, ...otherUrls.filter((u) => PRODUCT_URL_RE.test(u))]);
}

export function parseSitemap(xml: string): { sitemaps: string[]; urls: string[] } {
  const $ = cheerio.load(xml, { xml: true });
  return {
    sitemaps: $("sitemap > loc").map((_, el) => $(el).text().trim()).get(),
    urls: $("url > loc").map((_, el) => $(el).text().trim()).get(),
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
  let s = v.replace(/[^\d.,-]/g, "");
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

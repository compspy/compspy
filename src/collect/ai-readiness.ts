/**
 * AI readiness: how easy it is for ChatGPT, Gemini, Perplexity and Claude to read a business, trust its facts
 * and recommend it. Free to run: a handful of plain page fetches, no AI calls.
 *
 * The checks are the ones that took compspy.com from 56 to 77 (docs/ai-visibility.md). Most AI crawlers read
 * the raw HTML and do not run JavaScript, so everything is judged on the page as the server sends it.
 * A check we could not run (no product page found, Google not checked) is left out of the score, never
 * counted as a fail.
 */
import * as cheerio from "cheerio";
import { get } from "../http.js";
import type { AiCheck, AiCheckId, AiFound, AiReadiness, ProductSource, ReviewsSnapshot, ShopPlatform } from "../types.js";

/** The AI crawlers that matter for being found and recommended (search and live-answer bots first). */
export const AI_AGENTS = ["OAI-SearchBot", "ChatGPT-User", "GPTBot", "PerplexityBot", "Claude-SearchBot", "ClaudeBot", "Google-Extended", "Applebot-Extended"];

/** Points per check. Adds up to 100. */
export const AI_WEIGHTS: Record<AiCheckId, number> = {
  crawlers: 20,
  no_js: 15,
  product_schema: 15,
  org_schema: 10,
  llms_txt: 10,
  ratings_schema: 5,
  google_profile: 5,
  sitemap: 5,
  title_description: 5,
  contacts: 5,
  delivery_returns: 5,
};

/** What to do when a check fails, in plain words for a business owner. Ordered by points when picking the top fixes. */
export const AI_FIXES: Record<AiCheckId, { bg: string; en: string }> = {
  crawlers: {
    bg: "Допуснете AI ботовете до сайта: robots.txt или защитната стена спира ботовете на ChatGPT, Perplexity или Claude, затова те не могат да ви препоръчат.",
    en: "Let AI crawlers in: robots.txt or a firewall blocks the ChatGPT, Perplexity or Claude bots, so they cannot recommend you.",
  },
  no_js: {
    bg: "Сайтът показва текста си само с JavaScript, а повечето AI ботове не го изпълняват и виждат празна страница. Нужно е сървърно показване (server-side rendering) или поне основният текст в HTML.",
    en: "Your text appears only through JavaScript, which most AI crawlers don't run, so they see an empty page. Render the main text on the server.",
  },
  product_schema: {
    bg: "Добавете структурирани данни за продуктите (Product schema) с цена, наличност и марка, за да могат AI асистентите да цитират точните ви цени.",
    en: "Add product structured data (Product schema) with price, stock and brand, so AI assistants can quote your real prices.",
  },
  org_schema: {
    bg: "Добавете структурирани данни за фирмата (Organization schema): име, лого, телефон, адрес и профили в социалните мрежи. Така AI знае кои сте.",
    en: "Add company structured data (Organization schema): name, logo, phone, address and social profiles, so AI knows who you are.",
  },
  llms_txt: {
    bg: "Сложете файл llms.txt: кратко описание на бизнеса ви, какво предлагате, доставка и връщане, с връзки към главните страници. Добавя се за минути и не вреди.",
    en: "Publish an llms.txt file: a short summary of your business, what you offer, delivery and returns, with links to key pages.",
  },
  ratings_schema: {
    bg: "Покажете оценките на продуктите в структурираните данни (AggregateRating). AI асистентите предпочитат бизнеси с видими отзиви.",
    en: "Show product ratings in structured data (AggregateRating). AI assistants favour businesses with visible reviews.",
  },
  google_profile: {
    bg: "Създайте или довършете профила си в Google Business Profile и събирайте отзиви. Gemini и Google AI Overviews го ползват като източник.",
    en: "Create or complete your Google Business Profile and collect reviews. Gemini and Google AI Overviews use it as a source.",
  },
  sitemap: {
    bg: "Добавете sitemap.xml и го посочете в robots.txt, за да намират AI ботовете всичките ви продукти.",
    en: "Add a sitemap.xml and list it in robots.txt, so AI crawlers find all your products.",
  },
  title_description: {
    bg: "Напишете ясно заглавие и описание на началната страница: кои сте, какво продавате и къде доставяте.",
    en: "Write a clear homepage title and description: who you are, what you sell and where you deliver.",
  },
  contacts: {
    bg: "Покажете телефон и имейл в HTML на сайта (не само в картинка). AI проверява дали бизнесът е истински.",
    en: "Show a phone number and email in the page text (not only in an image). AI checks that the business is real.",
  },
  delivery_returns: {
    bg: "Направете ясни страници за доставка и връщане и ги свържете от началната страница. Купувачите питат AI точно за това.",
    en: "Make clear delivery and returns pages and link them from the homepage. Buyers ask AI exactly this.",
  },
};

export interface AiReadinessInput {
  homepageHtml: string;
  /** Address of the homepage, to turn links into absolute URLs. */
  url?: string;
  /** robots.txt text, or undefined when there is none (everything allowed). */
  robotsTxt?: string;
  /** Body of /llms.txt when it answered 200 with a non-HTML body. */
  llmsTxt?: string;
  /** HTML of one product page, when we found one. */
  productHtml?: string;
  sitemapFound: boolean;
  productSource: ProductSource;
  /** Google Maps lookup for this business, if it ran. */
  reviews?: ReviewsSnapshot;
}

/** Scores a site from what was fetched. Pure, so it can be tested without the network. */
export function scoreAiReadiness(input: AiReadinessInput, checkedAt = new Date().toISOString()): AiReadiness {
  const home = cheerio.load(input.homepageHtml);
  const homeNodes = jsonLdNodes(home);
  const blocked = input.robotsTxt ? AI_AGENTS.filter((a) => !robotsAllows(input.robotsTxt!, a, "/")) : [];
  const visible = visibleText(input.homepageHtml);
  const links = home("a")
    .map((_, a) => `${home(a).attr("href") ?? ""} ${home(a).text()}`)
    .get()
    .join(" \n ")
    .toLowerCase();

  const product = input.productHtml ? cheerio.load(input.productHtml) : undefined;
  const productNodes = product ? jsonLdNodes(product).filter((n) => hasType(n, "Product")) : homeNodes.filter((n) => hasType(n, "Product"));
  const hasOffer = productNodes.some((n) => offerPrice(n.offers) !== undefined);
  const hasRating = productNodes.some((n) => isObj(n.aggregateRating) || Array.isArray(n.review) || isObj(n.review));

  const ok = (id: AiCheckId, pass: boolean | undefined, detail?: string): AiCheck => ({ id, ok: pass, points: pass ? AI_WEIGHTS[id] : 0, max: AI_WEIGHTS[id], detail });
  const productChecked = !!product || productNodes.length > 0 || input.productSource !== "none";
  const deliveryReturns = /достав|delivery|shipping/.test(links) && /връщан|рекламаци|return|refund/.test(links);
  const reviewsChecked = input.reviews && (input.reviews.status === "ok" || input.reviews.status === "not_found");

  const checks: AiCheck[] = [
    ok("crawlers", blocked.length === 0, blocked.length ? `blocked: ${blocked.join(", ")}` : undefined),
    ok("no_js", visible.length >= 400, `${visible.length} characters without JavaScript`),
    // A product page we couldn't fetch is not the business's fault: left out of the score.
    productChecked ? ok("product_schema", hasOffer) : ok("product_schema", undefined),
    ok("org_schema", homeNodes.some((n) => ORG_TYPES.some((t) => hasType(n, t)))),
    ok("llms_txt", !!input.llmsTxt && input.llmsTxt.trim().length > 50),
    productChecked && hasOffer ? ok("ratings_schema", hasRating) : ok("ratings_schema", undefined),
    reviewsChecked ? ok("google_profile", input.reviews!.status === "ok") : ok("google_profile", undefined),
    ok("sitemap", input.sitemapFound),
    ok("title_description", !!clean(home("title").first().text()) && (home('meta[name="description"]').attr("content") ?? "").trim().length >= 50),
    ok("contacts", /(\+359|\b0)[\s-]?[2-9](\d[\s-]?){6,8}\b/.test(visible) || /tel:|mailto:/i.test(input.homepageHtml) || /[\w.+-]+@[\w-]+\.[\w.]+/.test(visible)),
    // Delivery and returns are a shop question: a service or software business with no products is not marked down for them.
    productChecked || deliveryReturns ? ok("delivery_returns", deliveryReturns) : ok("delivery_returns", undefined),
  ];
  const counted = checks.filter((c) => c.ok !== undefined);
  const max = counted.reduce((s, c) => s + c.max, 0);
  const score = max ? Math.round((100 * counted.reduce((s, c) => s + c.points, 0)) / max) : 0;
  return { checkedAt, score, platform: detectPlatform(input.homepageHtml, input.productSource), checks, found: findFacts(home, visible, input.url) };
}

/** The failing checks worth the most points, best first. */
export function topFixes(ai: AiReadiness, n = 3): AiCheck[] {
  return ai.checks.filter((c) => c.ok === false).sort((a, b) => b.max - a.max).slice(0, n);
}

/** Fetches what the score needs: robots.txt, llms.txt, a sitemap and one product page. Never throws. */
export async function collectAiReadiness(opts: {
  url: string;
  productSource: ProductSource;
  productUrl?: string;
  reviews?: ReviewsSnapshot;
}): Promise<AiReadiness | undefined> {
  const origin = new URL(opts.url).origin;
  const text = async (path: string) => {
    try {
      const r = await get(path.startsWith("http") ? path : origin + path, { accept: "text/plain,text/html,application/xml;q=0.9,*/*;q=0.5" });
      return r.status === 200 ? r : undefined;
    } catch {
      return undefined;
    }
  };
  const home = await text(opts.url);
  if (!home) return undefined;
  const robots = await text("/robots.txt");
  const robotsTxt = robots && !looksHtml(robots.body) ? robots.body : undefined;
  const llms = await text("/llms.txt");
  const llmsTxt = llms && !looksHtml(llms.body) && !/html/i.test(llms.contentType) ? llms.body : undefined;
  // A Sitemap line in robots.txt only counts when that file really opens: a broken link helps no crawler.
  const isSitemap = async (path: string) => !!(await text(path).then((r) => r && /<(urlset|sitemapindex)/i.test(r.body)));
  const listed = (robotsTxt ?? "").match(/^\s*sitemap\s*:\s*(\S+)/im)?.[1];
  const sitemapFound = (listed ? await isSitemap(listed) : false) || (await isSitemap("/sitemap.xml"));
  const product = opts.productUrl ? await text(opts.productUrl) : undefined;
  return scoreAiReadiness({ homepageHtml: home.body, url: home.url, robotsTxt, llmsTxt, productHtml: product?.body, sitemapFound, productSource: opts.productSource, reviews: opts.reviews });
}

/** Which platform the site runs on, so the app can offer the right one-click install. */
export function detectPlatform(html: string, productSource: ProductSource): ShopPlatform {
  if (productSource === "shopify" || /cdn\.shopify\.com|Shopify\.shop\s*=/.test(html)) return "shopify";
  if (productSource === "woocommerce" || /woocommerce|wc-block|wp-content\/plugins\/woo/i.test(html)) return "woocommerce";
  if (/wp-content|wp-includes/i.test(html)) return "wordpress";
  if (/cloudcart|cdncloudcart/i.test(html)) return "cloudcart";
  if (/catalog\/view\/(theme|javascript)|route=product\/product/i.test(html)) return "opencart";
  if (/Magento|mage\/cookies|static\/version\d+\/frontend/i.test(html)) return "magento";
  if (/prestashop/i.test(html)) return "prestashop";
  return "other";
}

/**
 * Does robots.txt let `agent` fetch `path`? Follows the standard: the groups that name the agent apply,
 * else the `*` group; the longest matching rule wins, Allow beats Disallow on a tie.
 */
export function robotsAllows(txt: string, agent: string, path: string): boolean {
  type Group = { agents: string[]; rules: { allow: boolean; path: string }[] };
  const groups: Group[] = [];
  let cur: Group | undefined;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const m = raw.replace(/#.*/, "").trim().match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "user-agent") {
      if (!lastWasAgent || !cur) groups.push((cur = { agents: [], rules: [] }));
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (cur && (key === "allow" || key === "disallow") && val) cur.rules.push({ allow: key === "allow", path: val });
  }
  const a = agent.toLowerCase();
  const named = groups.filter((g) => g.agents.some((x) => x !== "*" && a.includes(x)));
  const rules = (named.length ? named : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  let best: { allow: boolean; path: string } | undefined;
  for (const r of rules) {
    const re = new RegExp("^" + r.path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
    if (!re.test(path)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return best ? best.allow : true;
}

const LINK_RE: [keyof AiFound["links"], RegExp][] = [
  ["delivery", /достав|delivery|shipping/i],
  ["returns", /връщан|рекламаци|return|refund/i],
  ["about", /за нас|about/i],
  ["contact", /контакт|contact/i],
  ["terms", /общи условия|условия за ползване|terms/i],
];
const SOCIAL_RE = /^https?:\/\/(www\.|m\.)?(facebook\.com|instagram\.com|tiktok\.com|youtube\.com|linkedin\.com)\/[^?#]+/i;

/** Name, description, contacts and key pages from the homepage, to pre-fill the AI profile. Never a guess: only what is on the page. */
export function findFacts($: cheerio.CheerioAPI, visible: string, url?: string): AiFound {
  const abs = (href: string) => {
    try {
      return new URL(href, url ?? "https://invalid.invalid/").href;
    } catch {
      return undefined;
    }
  };
  const origin = url ? new URL(url).origin : undefined;
  const links: AiFound["links"] = {};
  const socials = new Set<string>();
  const phones = new Set<string>();
  const emails = new Set<string>();
  $("a[href]").each((_, a) => {
    const href = $(a).attr("href") ?? "";
    const text = `${$(a).text()} ${href}`;
    if (/^tel:/i.test(href)) phones.add(href.replace(/^tel:/i, "").trim());
    else if (/^mailto:/i.test(href)) emails.add(href.replace(/^mailto:/i, "").split("?")[0].trim().toLowerCase());
    else if (SOCIAL_RE.test(href)) socials.add(href.match(SOCIAL_RE)![0].replace(/\/$/, ""));
    else {
      const u = abs(href);
      if (!u || (origin && !u.startsWith(origin))) return;
      for (const [key, re] of LINK_RE) if (!links[key] && re.test(text)) links[key] = u;
    }
  });
  for (const m of visible.matchAll(/(?:\+359|\b0)[\s-]?[2-9](?:\d[\s-]?){6,8}\d?\b/g)) phones.add(m[0].trim());
  for (const m of visible.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) emails.add(m[0].toLowerCase());
  const meta = (sel: string) => clean($(sel).attr("content") ?? "") || undefined;
  return {
    name: meta('meta[property="og:site_name"]'),
    description: meta('meta[name="description"]') ?? meta('meta[property="og:description"]'),
    phones: [...phones].slice(0, 3),
    emails: [...emails].filter((e) => !/\.(png|jpe?g|webp|gif|svg)$/.test(e)).slice(0, 3),
    links,
    socials: [...socials].slice(0, 6),
  };
}

const ORG_TYPES = ["Organization", "OnlineStore", "Store", "LocalBusiness", "Corporation", "WebSite"];

type Node = Record<string, unknown>;
const isObj = (v: unknown): v is Node => !!v && typeof v === "object" && !Array.isArray(v);

function jsonLdNodes($: cheerio.CheerioAPI): Node[] {
  const out: Node[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const walk = (d: unknown) => {
        if (Array.isArray(d)) d.forEach(walk);
        else if (isObj(d)) {
          out.push(d);
          if (d["@graph"]) walk(d["@graph"]);
          if (isObj(d.mainEntity)) walk(d.mainEntity);
        }
      };
      walk(JSON.parse($(el).text()));
    } catch {
      /* broken JSON-LD counts as none */
    }
  });
  return out;
}

function hasType(n: Node, t: string): boolean {
  const v = n["@type"];
  return Array.isArray(v) ? v.includes(t) : v === t;
}

function offerPrice(offers: unknown): number | undefined {
  for (const o of Array.isArray(offers) ? offers : [offers]) {
    if (!isObj(o)) continue;
    const p = Number(o.price ?? o.lowPrice);
    if (Number.isFinite(p) && p > 0) return p;
  }
  return undefined;
}

function visibleText(html: string): string {
  const $ = cheerio.load(html);
  $("script, style, noscript, svg, template, head").remove();
  return clean($("body").text());
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const looksHtml = (s: string) => /^\s*(<!doctype|<html|<head|<body)/i.test(s);

/**
 * Builds the public sample report at compspy.com/sample-report.html (and .pdf) from made-up data,
 * through the same code that writes real reports, so the sample always looks like the real thing.
 *
 *   npx tsx scripts/sample-report.ts          (HTML only)
 *   npx tsx scripts/sample-report.ts --pdf    (also the PDF; needs Chrome/Edge or COMPSPY_BROWSER)
 *
 * Every business, product, price, ad and review here is invented, the domains use the reserved
 * ".example" ending so they can't belong to a real business, and the report carries a "sample" banner.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { suggestActions } from "../src/actions.js";
import { scoreAiReadiness } from "../src/collect/ai-readiness.js";
import { facts, matchPrices } from "../src/compare.js";
import { DEFAULT_BRANDING, renderReport } from "../src/report/render.js";
import type { Ad, Change, CompanySnapshot, Product, ReviewsSnapshot } from "../src/types.js";

const NOW = "2026-11-23T07:30:00Z";
const pub = join(dirname(fileURLToPath(import.meta.url)), "..", "site", "public");

const p = (id: string, name: string, price: number, extra: Partial<Product> = {}): Product => ({ id, name, price, currency: "EUR", inStock: true, url: `https://${id}`, ...extra });
const ad = (host: string, id: string, startedAt: string, text: string): Ad => ({
  id, pageName: host, startedAt, text, platforms: ["facebook", "instagram"], libraryUrl: `https://www.facebook.com/ads/library/?id=${id}`,
});
const reviews = (rating: number, count: number, recent: ReviewsSnapshot["recent"] = []): ReviewsSnapshot => ({
  status: "ok", fetchedAt: NOW, rating, count, recent, mapsUrl: "https://maps.google.com/",
});

// Made-up homepages for the AI readiness section, scored by the same code as real sites.
const text = "Велосипеди, тротинетки, каски и аксесоари с доставка до 24 часа в цялата страна. ".repeat(8);
const aiReady = (o: { name: string; host: string; schema?: boolean; llms?: boolean; robots?: string; contacts?: boolean; spa?: boolean; reviewsSnap?: ReviewsSnapshot }) => {
  const ld = o.schema ? `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "Organization", name: o.name, url: `https://${o.host}/` })}</script>` : "";
  const body = o.spa ? `<div id="root"></div><script src="/app.js"></script>` : `<h1>${o.name}</h1><p>${text}</p>${o.contacts ? `<a href="tel:+359888000000">+359 888 000 000</a> <a href="mailto:info@${o.host}">info@${o.host}</a>` : ""} <a href="/dostavka">Доставка</a> <a href="/vrashtane">Връщане</a>`;
  return scoreAiReadiness({
    homepageHtml: `<html><head><title>${o.name}: велосипеди и аксесоари</title><meta name="description" content="Велосипеди и аксесоари с доставка до 24 часа.">${ld}</head><body>${body}</body></html>`,
    robotsTxt: o.robots, llmsTxt: o.llms ? `# ${o.name}\n\n> Велосипеди и аксесоари.` : undefined,
    productHtml: o.schema ? `<html><head><script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: "Велосипед", offers: { "@type": "Offer", price: "499", priceCurrency: "EUR" } })}</script></head><body></body></html>` : undefined,
    sitemapFound: true, productSource: "woocommerce", reviews: o.reviewsSnap,
  }, NOW);
};

function company(host: string, name: string, role: "self" | "rival", products: Product[], more: Partial<CompanySnapshot> = {}, promos: string[] = []): CompanySnapshot {
  return {
    host, name, role,
    website: { url: `https://${host}/`, fetchedAt: NOW, ok: true, title: name, headings: [], promos, productSource: "woocommerce", products },
    ads: { status: "ok", fetchedAt: NOW, pages: [name], active: [] },
    ...more,
  };
}

const self = company("velosport-burgas.example", "ВелоСпорт Бургас", "self", [
  p("velosport-burgas.example/mtb-29", "Планински велосипед Trail 29″ 18 скорости", 529),
  p("velosport-burgas.example/helmet", "Каска за колоездене Aero M", 42),
  p("velosport-burgas.example/scooter", "Електрическа тротинетка City 350W", 389),
  p("velosport-burgas.example/lock", "Заключалка U-lock 18 мм", 24),
  p("velosport-burgas.example/lights", "Комплект светлини USB", 19),
], { reviews: reviews(4.5, 212) });
self.ai = aiReady({ name: "ВелоСпорт Бургас", host: self.host, spa: true, reviewsSnap: self.reviews });

const velomarket = company("velomarket.example", "VeloMarket", "rival", [
  p("velomarket.example/p/trail-29", "Trail 29″ планински велосипед 18 скорости", 499, { regularPrice: 549 }),
  p("velomarket.example/p/aero", "Каска Aero M колоездене", 39),
  p("velomarket.example/p/u-lock", "U-lock заключалка 18 мм", 22),
  p("velomarket.example/p/gravel", "Гравел велосипед Ride 700C", 899),
], {
  ads: { status: "ok", fetchedAt: NOW, pages: ["VeloMarket"], active: [ad("velomarket.example", "1100000000000001", "2026-10-02", "Велосипеди за всеки терен. Доставка в цялата страна.")] },
  reviews: reviews(4.3, 187, [
    { id: "r1", rating: 1, text: "Поръчах на 10-ти, велосипедът дойде след 6 дни. Никой не отговаря на телефона.", author: "Примерен клиент А", publishedAt: "2026-11-19" },
    { id: "r2", rating: 2, text: "Доставката отне повече от седмица.", author: "Примерен клиент Б", publishedAt: "2026-11-21" },
  ]),
}, ["-10% на планински велосипеди"]);

const sportzona = company("sportzona.example", "SportZona", "rival", [
  p("sportzona.example/helmet", "Каска за колоездене Aero M", 45),
  p("sportzona.example/scooter", "Електрическа тротинетка City 350W", 399, { inStock: false }),
  p("sportzona.example/lights", "USB светлини за велосипед комплект", 15),
], {
  ads: {
    status: "ok", fetchedAt: NOW, pages: ["SportZona"],
    active: [
      ad("sportzona.example", "1100000000000002", "2026-11-18", "Безплатна доставка за поръчки над 50 €. Само до неделя."),
      ad("sportzona.example", "1100000000000003", "2026-11-18", "Каски и светлини за зимно каране."),
      ad("sportzona.example", "1100000000000004", "2026-11-19", "Безплатна доставка за всички велосипеди."),
    ],
  },
  reviews: reviews(4.6, 341),
});

velomarket.ai = aiReady({ name: "VeloMarket", host: velomarket.host, contacts: true, robots: "User-agent: GPTBot\nDisallow: /\n\nUser-agent: ClaudeBot\nDisallow: /\n", reviewsSnap: velomarket.reviews });
sportzona.ai = aiReady({ name: "SportZona", host: sportzona.host, schema: true, llms: true, contacts: true, reviewsSnap: sportzona.reviews });
const rivals = [velomarket, sportzona];
const changes: Change[] = [
  { kind: "price_down", host: "velomarket.example", productName: "Trail 29″ планински велосипед 18 скорости", url: "https://velomarket.example/p/trail-29", before: 549, after: 499, pct: -50 / 549 },
  { kind: "sale_started", host: "velomarket.example", productName: "Trail 29″ планински велосипед 18 скорости", before: 549, after: 499 },
  { kind: "promo_added", host: "velomarket.example", after: "-10% на планински велосипеди" },
  { kind: "product_added", host: "velomarket.example", productName: "Гравел велосипед Ride 700C", after: 899 },
  { kind: "rating_changed", host: "velomarket.example", before: 4.6, after: 4.3 },
  { kind: "bad_review", host: "velomarket.example", before: 1, after: "Поръчах на 10-ти, велосипедът дойде след 6 дни. Никой не отговаря на телефона." },
  { kind: "price_up", host: "sportzona.example", productName: "Каска за колоездене Aero M", before: 39, after: 45, pct: 6 / 39 },
  { kind: "out_of_stock", host: "sportzona.example", productName: "Електрическа тротинетка City 350W" },
  { kind: "ad_started", host: "sportzona.example", after: "Безплатна доставка за поръчки над 50 €. Само до неделя.", url: "https://www.facebook.com/ads/library/?id=1100000000000002" },
  { kind: "reviews_added", host: "sportzona.example", after: 9 },
];

// The sample has its own clock, so the "running for N days" line doesn't change every time it's rebuilt.
const realNow = Date.now;
Date.now = () => Date.parse(NOW);
const matches = matchPrices(self, rivals);
const actions = suggestActions({ self, rivals, changes, matches, firstRun: false });
Date.now = realNow;

let html = renderReport({
  branding: { ...DEFAULT_BRANDING, footer: "Примерен доклад от compspy.com. Всички фирми и данни са измислени. compspy следи сайтовете, цените, рекламите и отзивите на конкурентите ви." },
  generatedAt: new Date(NOW),
  since: new Date("2026-11-16T07:30:00Z"),
  self: facts(self),
  rivals: rivals.map(facts),
  actions,
  changes,
  matches,
  demo: true,
});

// On compspy.com the page uses the site's own fonts (the site's security policy blocks Google Fonts).
html = html
  .replace(/<link rel="preconnect"[^>]*>\n<link href="https:\/\/fonts\.googleapis\.com[^>]*>/, '<link rel="stylesheet" href="/fonts/fonts.css">')
  .replace("<title>", '<meta name="robots" content="noindex">\n<meta name="description" content="Примерен седмичен доклад на compspy с измислени фирми и данни.">\n<title>Примерен доклад · ')
  // Made-up shops, ads and reviews have no real pages: drop the links rather than leave dead or misleading ones.
  .replace(/ · <a href="https:[^"]*">виж<\/a>/g, "")
  .replace(/ \(<a href="https:[^"]*">виж<\/a>\)/g, "")
  .replace(/ · <a href="https:[^"]*">виж в Ad Library<\/a>/g, "")
  .replace(/<a href="https:[^"]*">([^<]*)<\/a>/g, "$1");

writeFileSync(join(pub, "sample-report.html"), html);
console.log("Wrote site/public/sample-report.html");

if (process.argv.includes("--pdf")) {
  // Printed from a file next to the fonts, so the PDF uses the same fonts as the page.
  const { rmSync } = await import("node:fs");
  const { chromium } = await import("playwright-core");
  const tmp = join(pub, ".sample-print.html");
  writeFileSync(tmp, html.replace('href="/fonts/fonts.css"', 'href="fonts/fonts.css"'));
  const browser = await chromium.launch({ executablePath: process.env.COMPSPY_BROWSER || "/opt/pw-browsers/chromium", headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(`file://${tmp}`, { waitUntil: "networkidle" });
    await page.pdf({ path: join(pub, "sample-report.pdf"), format: "A4", printBackground: true, margin: { top: "14mm", bottom: "14mm", left: "12mm", right: "12mm" } });
  } finally {
    await browser.close();
    rmSync(tmp);
  }
  console.log("Wrote site/public/sample-report.pdf");
}

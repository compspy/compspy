import { describe, expect, it } from "vitest";
import { suggestActions } from "../src/actions.js";
import { detectCurrency, extractJsonLdProducts, normalisePrices, parseHomepage, parseRobots, productLinks } from "../src/collect/website.js";
import { median } from "../src/compare.js";
import { companyName } from "../src/engine.js";

// Cases found on the first live run against Bulgarian shops (2026-11-22).
describe("currency and prices", () => {
  it("detects BGN from Shopify settings, meta tags or price signs", () => {
    expect(detectCurrency(`<script>Shopify.currency = {"active":"BGN","rate":"1.0"};</script>`)).toBe("BGN");
    expect(detectCurrency(`<meta property="product:price:currency" content="EUR">`)).toBe("EUR");
    expect(detectCurrency(`<span>12,90 лв</span><span>5 лв</span><span>3 €</span>`)).toBe("BGN");
    expect(detectCurrency(`<p>hello</p>`)).toBeUndefined();
  });
  it("converts BGN to euro at the fixed rate and treats 0 as no price", () => {
    const [a, b] = normalisePrices([
      { id: "a", name: "A", price: 19.56, regularPrice: 39.12, currency: "BGN" },
      { id: "b", name: "Фруктиера", price: 0 },
    ], "BGN");
    expect(a).toMatchObject({ price: 10, regularPrice: 20, currency: "EUR" });
    expect(b.price).toBeUndefined();
  });
  it("uses the median so one bulk item does not skew the typical price", () => {
    expect(median([2, 5, 7, 10500])).toBe(6);
    expect(median([])).toBeUndefined();
  });
});

describe("promo phrases", () => {
  const html = `<html><head><title>Черен петък 2026: оферти, намаления и промоции</title></head><body>
    <span class="badge">-11%</span><span class="badge">-43%</span>
    <div>-5% 72 часа с теб Дариан Шрам 5.82 €</div>
    <a>Подаръкът</a><a>готов подарък</a>
    <div>Безплатна доставка за гр. Варна над 50 €</div></body></html>`;
  const { promos } = parseHomepage(html);
  it("keeps the campaign in the title and real offer messages", () => {
    expect(promos[0]).toMatch(/Черен петък/);
    expect(promos).toContain("Безплатна доставка за гр. Варна над 50 €");
  });
  it("drops product badges, product cards and book titles", () => {
    expect(promos).not.toContain("-11%");
    expect(promos.join()).not.toMatch(/Дариан|Подаръкът|готов подарък/);
  });
});

describe("finding products without feeds", () => {
  it("reads a Magento-style price box", () => {
    const html = `<h1>Международна сигурност</h1><div class="product-view"><div class="price-box"><span id="product-price-123" class="price">12,90 лв.</span></div></div>`;
    expect(extractJsonLdProducts(html, "https://shop.bg/book")[0]).toMatchObject({ name: "Международна сигурност", price: 12.9, currency: "BGN" });
  });
  it("follows homepage product links when there is no sitemap", () => {
    const html = `<a href="/?cid=3&amp;pid=101">Книга</a><a href="/?cid=3">Категория</a><a href="https://other.bg/?pid=5">x</a><a href="/?cid=3&pid=101#top">same</a>`;
    expect(productLinks(html, "https://bookpoint.bg/")).toEqual(["https://bookpoint.bg/?cid=3&pid=101"]);
  });
  it("reads Crawl-delay", () => {
    expect(parseRobots("User-agent: *\nCrawl-delay: 5\nDisallow: /cart").crawlDelay).toBe(5);
  });
});

describe("names and first runs", () => {
  it("prefers og:site_name, then a domain in the title, then the domain", () => {
    expect(companyName("Mr. Coffee", "Онлайн магазин за кафе", "mrcoffee.bg")).toBe("Mr. Coffee");
    expect(companyName(undefined, "Книги | Ciela.com", "ciela.com")).toBe("Ciela.com");
    expect(companyName(undefined, "Онлайн магазин за кафе", "mrcoffee.bg")).toBe("mrcoffee.bg");
  });
  it("does not claim 'nothing changed' when some rivals are new", () => {
    const self = { host: "me.bg", name: "me", role: "self" as const, website: { url: "", fetchedAt: "", ok: true, headings: [], promos: [], productSource: "none" as const, products: [] } };
    const a = suggestActions({ self, rivals: [], changes: [], matches: [], firstRun: false, newRivals: ["kafeto.bg"] });
    expect(a.map((x) => x.text).join()).not.toMatch(/не са променили/);
  });
});

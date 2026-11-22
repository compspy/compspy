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

import { packSize, samePack, matchPrices } from "../src/compare.js";
import { isNoise, pickSample } from "../src/collect/website.js";

describe("second live run", () => {
  it("reads pack sizes and refuses 1 kg vs 5 kg pairs", () => {
    expect(packSize("ELIA ESPRESSO VENDING CREMA 5 КГ | 5 × 1 КГ").get("g")).toBe(5000);
    expect(packSize("Кафе капсули Elia Suprema 50 бр.").get("pcs")).toBe(50);
    expect(samePack("Кафе Elia Espresso Vending Crema – 1 кг.", "ELIA ESPRESSO VENDING CREMA 5 КГ | 5 × 1 КГ")).toBe(false);
    expect(samePack("Elia Crema 1 кг", "Elia Crema 1000 г")).toBe(true);
    expect(samePack("Elia Crema", "Elia Crema 1 кг")).toBe(true);
    const c = (host: string, name: string, price: number) => ({ host, name: host, role: "rival" as const,
      website: { url: "", fetchedAt: "", ok: true, headings: [], promos: [], productSource: "woocommerce" as const, products: [{ id: name, name, price }] } });
    expect(matchPrices(c("me.bg", "Кафе Elia Espresso Vending Crema – 1 кг.", 13.65), [c("r.bg", "ELIA ESPRESSO VENDING CREMA 5 КГ | 5 × 1 КГ", 61.36)])).toEqual([]);
  });
  it("treats badges and menu labels as noise", () => {
    for (const t of ["-9% Последни бройки", "-8% Най-продаван", "Промоции", "Виж офертите", "Промо цена"]) expect(isNoise(t), t).toBe(true);
    for (const t of ["БЕЗПЛАТНА ДОСТАВКА", "Черен петък", "-15% на всички ботуши до неделя", "Безплатна доставка над 50 €"]) expect(isNoise(t), t).toBe(false);
  });
  it("samples newest sitemap pages, or spreads evenly without dates", () => {
    expect(pickSample([{ url: "a", lastmod: "2019-01-01" }, { url: "b", lastmod: "2026-11-01" }, { url: "c" }], 1)).toEqual(["b"]);
    expect(pickSample(["a", "b", "c", "d"].map((url) => ({ url })), 2)).toEqual(["a", "c"]);
  });
  it("puts a space between child elements in promo text", () => {
    expect(parseHomepage(`<body><div><span>Супер</span><b>оферта</b> за кафе</div></body>`).promos).toContain("Супер оферта за кафе");
  });
  it("follows http:// and www. product links on the same site", () => {
    expect(productLinks(`<a href="http://www.bookpoint.bg/?cid=3&pid=7">x</a>`, "https://bookpoint.bg/")).toEqual(["https://www.bookpoint.bg/?cid=3&pid=7"]);
  });
});

import { sameBrand } from "../src/compare.js";

describe("third live run", () => {
  it("requires the same brand", () => {
    expect(sameBrand("Кафе TEZZORO Espresso Classic – 1 кг.", "EDUSCHO ESPRESSO CLASSIC 1 КГ")).toBe(false);
    expect(sameBrand("Кафе дози Elia Suprema 50 бр.", "ELIA PODS SUPREMA 50 КАФЕ ДОЗИ E.S.E.")).toBe(true);
    expect(sameBrand("Летопис на смутното време", "Летопис на смутното време - твърди корици")).toBe(true);
  });
  it("drops menus, card buttons, FAQ, terms and split-price cards", () => {
    const html = `<body><nav><a>КАФЕ</a> <a>ПРОМОЦИИ</a> <a>ЧАЙ</a> <a>МАРКИ</a></nav>
      <div><span>Промо цена</span> <a>Добавяне в количката</a> <a>Бърз преглед</a></div>
      <h3>Кога е Черен петък 2026?</h3><p>Общи условия на промоцията</p><p>V. ПРЕКРАТЯВАНЕ НА ПРОМОЦИОНАЛНАТА КАМПАНИЯ.</p>
      <div><span>-25%</span> Земя на мъже <span>19.</span><sup>00 €</sup> <span>14.</span><sup>25 €</sup> купи</div>
      <div>Безплатна доставка над 50 €</div></body>`;
    expect(parseHomepage(html).promos).toEqual(["Безплатна доставка над 50 €"]);
  });
  it("ignores generic site names", () => {
    expect(companyName("Онлайн магазин за кафе", "Онлайн магазин за кафе", "mrcoffee.bg")).toBe("mrcoffee.bg");
  });
});

describe("bookpoint.bg markup", () => {
  it("reads the main sell price and cover price, not related-book cards", () => {
    const html = `<h1 class='viewItemTitle'>Физика на тъгата</h1>
      <div class='coverPrice'>Корична цена: <span>18.00 &euro; </span></div><div class='sellPrice'>Цена: <span>16.00&nbsp;&euro; </span></div>
      <div class="BookInfoPrice">6.29 &euro;</div>`;
    expect(extractJsonLdProducts(html, "https://www.bookpoint.bg/?cid=3&pid=1")[0]).toMatchObject({ name: "Физика на тъгата", price: 16, regularPrice: 18, currency: "EUR" });
  });
  it("skips add-to-cart links that carry a product id", () => {
    const html = `<a href="/?cid=3&amp;pid=157127">Книга</a><a href="/?cid=10&amp;pt=0&amp;pid=157127">Купи</a>`;
    expect(productLinks(html, "https://www.bookpoint.bg/")).toEqual(["https://www.bookpoint.bg/?cid=3&pid=157127"]);
  });
});

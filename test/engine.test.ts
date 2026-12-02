import { describe, expect, it } from "vitest";
import { suggestActions } from "../src/actions.js";
import { matchPrices, similarity } from "../src/compare.js";
import { diffCompany } from "../src/diff.js";
import { shortName } from "../src/engine.js";
import { DEFAULT_BRANDING, renderReport } from "../src/report/render.js";
import { facts } from "../src/compare.js";
import type { CompanySnapshot, Product } from "../src/types.js";

const company = (host: string, products: Product[], extra: Partial<CompanySnapshot["website"]> = {}, role: "self" | "rival" = "rival"): CompanySnapshot => ({
  host, name: host, role,
  website: { url: `https://${host}/`, fetchedAt: "2026-11-01T10:00:00Z", ok: true, headings: [], promos: [], productSource: "jsonld", products, ...extra },
});

describe("diffCompany", () => {
  const before = company("rival.bg", [
    { id: "a", name: "Ботуши Nord", price: 100, inStock: true },
    { id: "b", name: "Шал", price: 20 },
    { id: "c", name: "Ръкавици", price: 15 },
  ], { promos: ["Безплатна доставка"] });
  const after = company("rival.bg", [
    { id: "a", name: "Ботуши Nord", price: 85, regularPrice: 100, inStock: false },
    { id: "b", name: "Шал", price: 20.1 },
    { id: "d", name: "Шапка", price: 12 },
  ], { promos: ["-15% на ботуши"] });

  it("finds price cuts, sales, stock, products and promos", () => {
    const kinds = diffCompany(before, after).map((c) => c.kind).sort();
    expect(kinds).toEqual(["out_of_stock", "price_down", "product_added", "product_removed", "promo_added", "promo_removed", "sale_started"].sort());
  });
  it("ignores tiny price moves and a missing previous run", () => {
    expect(diffCompany(before, after).some((c) => c.productName === "Шал")).toBe(false);
    expect(diffCompany(undefined, after)).toEqual([]);
  });
  it("does not compare product lists from different sources", () => {
    const shop = { ...after, website: { ...after.website, productSource: "shopify" as const } };
    expect(diffCompany(before, shop).some((c) => c.kind === "product_removed")).toBe(false);
  });
  it("keeps a new product's picture, sale price and stock for the app", () => {
    const withPic = company("rival.bg", [...after.website.products, { id: "e", name: "Яке", url: "https://rival.bg/p/e", price: 50, regularPrice: 70, inStock: true, image: "https://rival.bg/e.jpg" }]);
    const added = diffCompany(before, withPic).find((c) => c.productName === "Яке");
    expect(added).toMatchObject({ kind: "product_added", url: "https://rival.bg/p/e", after: 50, product: { image: "https://rival.bg/e.jpg", regularPrice: 70, inStock: true } });
    // Nothing extra is stored when there is nothing to show.
    expect(diffCompany(before, after).find((c) => c.productName === "Шапка")).not.toHaveProperty("product");
  });
});

describe("matching and actions", () => {
  const self = company("me.bg", [{ id: "1", name: "Ботуши Nord 42 черни", price: 120 }], {}, "self");
  const rival = company("rival.bg", [{ id: "x", name: "Nord ботуши 42 черни", price: 100 }, { id: "y", name: "Тениска", price: 10 }]);

  it("pairs similar product names", () => {
    expect(similarity("Ботуши Nord 42 черни", "Nord ботуши 42 черни")).toBe(1);
    const [m] = matchPrices(self, [rival]);
    expect(m).toMatchObject({ rivalHost: "rival.bg", ownPrice: 120, rivalPrice: 100 });
    expect(m.pct).toBeCloseTo(0.2);
  });

  it("writes Bulgarian suggestions, most important first", () => {
    const actions = suggestActions({
      self, rivals: [rival], matches: matchPrices(self, [rival]), firstRun: false,
      changes: [{ kind: "price_down", host: "rival.bg", productName: "Тениска", before: 12, after: 10, pct: -1 / 6 }],
    });
    expect(actions[0].text).toMatch(/намали цената на „Тениска“ с 17%/);
    expect(actions[1].text).toMatch(/по-скъпи/);
  });

  it("says when it is the first run", () => {
    const a = suggestActions({ self, rivals: [rival], matches: [], changes: [], firstRun: true });
    expect(a.at(-1)!.text).toMatch(/първата снимка/);
  });
});

describe("renderReport", () => {
  it("renders branding, escapes rival text and shows the price table", () => {
    const self = company("me.bg", [{ id: "1", name: "Ботуши Nord", price: 120 }], {}, "self");
    const rival = company("rival.bg", [{ id: "x", name: "Ботуши Nord", price: 100 }], { promos: ["<b>-20%</b>"] });
    const html = renderReport({
      branding: { ...DEFAULT_BRANDING, name: "Агенция Вълна", preparedFor: "Магазин Х", accent: "#ff0066" },
      generatedAt: new Date("2026-11-22T10:00:00Z"), self: facts(self), rivals: [facts(rival)],
      actions: [{ priority: 1, text: "Направете нещо" }], changes: [], matches: matchPrices(self, [rival]),
    });
    expect(html).toContain("Агенция Вълна");
    expect(html).toContain("Изготвен за Магазин Х");
    expect(html).toContain("--accent: #ff0066");
    expect(html).toContain("&lt;b&gt;-20%&lt;/b&gt;");
    expect(html).toContain("Вашите цени срещу техните");
  });
});

describe("shortName", () => {
  it("keeps the brand part of a page title", () => {
    expect(shortName("Обувки онлайн | Shoes.bg")).toBe("Shoes.bg");
    expect(shortName("Shoes.bg")).toBe("Shoes.bg");
    expect(shortName("Стъпка.бг - обувки онлайн")).toBe("Стъпка.бг");
    expect(shortName("Обувки и аксесоари | МойтеОбувки")).toBe("МойтеОбувки");
    expect(shortName(undefined)).toBeUndefined();
  });
});

describe("evidence in suggestions", () => {
  const self = company("me.bg", [{ id: "1", name: "Ботуши Nord 42 черни", price: 120 }], {}, "self");
  const rival = company("rival.bg", [{ id: "x", name: "Nord ботуши 42 черни", price: 100, url: "https://rival.bg/p/x" }]);
  const actions = suggestActions({
    self, rivals: [rival], matches: matchPrices(self, [rival]), firstRun: false,
    changes: [{ kind: "price_down", host: "rival.bg", productName: "Тениска", before: 12, after: 10, pct: -1 / 6 }],
  });

  it("says where each fact comes from and when it was checked", () => {
    expect(actions[0].source).toBe("сайтът на rival.bg, проверено на 01.11.2026");
  });
  it("labels automatic product matches as an assumption, not a fact", () => {
    const pricier = actions.find((a) => /по-скъпи/.test(a.text))!;
    expect(pricier.assumption).toMatch(/сдвоени автоматично/);
    expect(pricier.url).toBe("https://rival.bg/p/x");
  });
  it("never states a guess as a fact in the suggestion text", () => {
    const all = actions.map((a) => a.text).join(" ");
    expect(all).not.toMatch(/значи вероятно|търсят алтернатива|ще ви държи/);
  });
  it("shows sources, assumptions and what was checked in the report", () => {
    const html = renderReport({
      branding: DEFAULT_BRANDING, generatedAt: new Date("2026-11-23"), actions, changes: [], matches: [],
      self: facts(self), rivals: [facts(rival)], demo: true,
    });
    expect(html).toContain("Източник: сайтът на rival.bg");
    expect(html).toContain('<span class="assume-tag">Предположение</span> Продуктите са сдвоени');
    expect(html).toContain("Какво проверихме");
    expect(html).toMatch(/Реклами в Meta<\/th>.*не е проверено/s);
    expect(html).toContain("Примерен доклад");
  });
});

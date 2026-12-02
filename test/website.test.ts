import { describe, expect, it } from "vitest";
import { extractJsonLdProducts, fromShopify, fromWoo, num, parseHomepage, parseRobots, parseSitemap } from "../src/collect/website.js";

describe("num", () => {
  it("reads Bulgarian and English price formats", () => {
    expect(num("1 299,90 €")).toBe(1299.9);
    expect(num("1.299,90")).toBe(1299.9);
    expect(num("1,299.90")).toBe(1299.9);
    expect(num("49.00")).toBe(49);
    expect(num("")).toBeUndefined();
  });
});

describe("parseHomepage", () => {
  it("finds title, headings and promo phrases", () => {
    const html = `<html><head><title>Обувки онлайн | Shoes.bg</title><meta name="description" content="Най-големият избор"></head>
      <body><h1>Зимна колекция</h1><div class="bar">-20% на всички ботуши</div><p>Безплатна доставка над 50 €</p>
      <p>Обикновен текст</p><script>var x = "-50% промо";</script></body></html>`;
    const r = parseHomepage(html);
    expect(r.title).toBe("Обувки онлайн | Shoes.bg");
    expect(r.description).toBe("Най-големият избор");
    expect(r.headings).toEqual(["Зимна колекция"]);
    expect(r.promos).toContain("-20% на всички ботуши");
    expect(r.promos).toContain("Безплатна доставка над 50 €");
    expect(r.promos.join()).not.toContain("-50%");
  });
});

describe("JSON-LD products", () => {
  it("reads Product inside @graph with offers and a list price", () => {
    const ld = { "@context": "https://schema.org", "@graph": [{ "@type": "WebPage" }, {
      "@type": "Product", name: "Ботуши Nord 42", url: "/p/nord-42",
      offers: { "@type": "Offer", price: "89.90", priceCurrency: "EUR", availability: "https://schema.org/OutOfStock",
        priceSpecification: { "@type": "UnitPriceSpecification", priceType: "https://schema.org/ListPrice", price: 119.9 } },
    }] };
    const html = `<script type="application/ld+json">${JSON.stringify(ld)}</script>`;
    const [p] = extractJsonLdProducts(html, "https://shoes.bg/p/nord-42");
    expect(p).toMatchObject({ id: "https://shoes.bg/p/nord-42", name: "Ботуши Nord 42", price: 89.9, regularPrice: 119.9, currency: "EUR", inStock: false });
  });

  it("falls back to Open Graph product tags", () => {
    const html = `<meta property="og:title" content="Яке Alpine"><meta property="product:price:amount" content="149,00">`;
    expect(extractJsonLdProducts(html, "https://x.bg/yake")[0]).toMatchObject({ name: "Яке Alpine", price: 149 });
  });

  it("ignores broken JSON", () => {
    expect(extractJsonLdProducts(`<script type="application/ld+json">{oops</script>`, "https://x.bg")).toEqual([]);
  });
});

describe("feeds", () => {
  it("maps Shopify products and spots sales", () => {
    const p = fromShopify("https://s.bg", { handle: "hat", title: "Шапка", variants: [{ price: "20.00", compare_at_price: "25.00", available: false }] });
    expect(p).toMatchObject({ id: "https://s.bg/products/hat", price: 20, regularPrice: 25, inStock: false });
  });
  it("maps WooCommerce prices from minor units", () => {
    const p = fromWoo({ name: "Чаша &amp; чинийка", permalink: "https://w.bg/p/1", is_in_stock: true,
      prices: { price: "1500", regular_price: "1800", sale_price: "1500", currency_code: "EUR", currency_minor_unit: 2 } });
    expect(p).toMatchObject({ name: "Чаша & чинийка", price: 15, regularPrice: 18, currency: "EUR", inStock: true });
  });
});

describe("robots and sitemaps", () => {
  it("applies the longest matching rule for *", () => {
    const r = parseRobots(`User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /checkout\nDisallow: /search*\nAllow: /search/help\nSitemap: https://x.bg/sitemap.xml`);
    expect(r.sitemaps).toEqual(["https://x.bg/sitemap.xml"]);
    expect(r.allowed("/p/1")).toBe(true);
    expect(r.allowed("/checkout/step")).toBe(false);
    expect(r.allowed("/search?q=a")).toBe(false);
    expect(r.allowed("/search/help")).toBe(true);
  });
  it("reads sitemap indexes and url sets", () => {
    expect(parseSitemap(`<sitemapindex><sitemap><loc>https://x.bg/product-sitemap.xml</loc></sitemap></sitemapindex>`).sitemaps).toEqual(["https://x.bg/product-sitemap.xml"]);
    expect(parseSitemap(`<urlset><url><loc> https://x.bg/p/1 </loc></url></urlset>`).urls).toEqual(["https://x.bg/p/1"]);
  });
});

describe("product pictures (for new product changes)", () => {
  it("takes the first picture from each feed as an https link", () => {
    expect(fromShopify("https://s.bg", { handle: "hat", title: "Шапка", variants: [{ price: "20", compare_at_price: null }], images: [{ src: "//cdn.shopify.com/hat.jpg" }] }).image)
      .toBe("https://cdn.shopify.com/hat.jpg");
    expect(fromWoo({ name: "Чаша", permalink: "https://w.bg/p/1", images: [{ src: "https://w.bg/big.jpg", thumbnail: "https://w.bg/small.jpg" }],
      prices: { price: "1500", regular_price: "1500", sale_price: "", currency_code: "EUR", currency_minor_unit: 2 } }).image).toBe("https://w.bg/small.jpg");
    const ld = { "@type": "Product", name: "Яке", image: [{ "@type": "ImageObject", url: "/img/yake.png" }], offers: { price: 10 } };
    expect(extractJsonLdProducts(`<script type="application/ld+json">${JSON.stringify(ld)}</script>`, "http://x.bg/yake")[0].image).toBe("https://x.bg/img/yake.png");
  });
  it("drops links that are not web pictures", () => {
    const ld = { "@type": "Product", name: "Яке", image: "javascript:alert(1)", offers: { price: 10 } };
    expect(extractJsonLdProducts(`<script type="application/ld+json">${JSON.stringify(ld)}</script>`, "https://x.bg/yake")[0].image).toBeUndefined();
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_FIXES, AI_WEIGHTS, collectAiReadiness, detectPlatform, robotsAllows, scoreAiReadiness, topFixes } from "../src/collect/ai-readiness.js";
import { facts } from "../src/compare.js";
import { aiSection, DEFAULT_BRANDING } from "../src/report/render.js";
import type { CompanySnapshot } from "../src/types.js";

const filler = "Магазин за детски играчки с доставка до цяла България. ".repeat(12);

const readyHome = `<html><head><title>Играчки.бг | Детски играчки онлайн</title>
<meta name="description" content="Детски играчки, конструктори и пъзели с доставка до 24 часа в цяла България.">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"OnlineStore","name":"Играчки.бг"}</script></head>
<body><h1>Играчки.бг</h1><p>${filler}</p><p>Телефон: 0888 123 456</p>
<a href="/dostavka">Доставка</a><a href="/vrashtane">Връщане</a></body></html>`;

const product = `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product","name":"Конструктор","offers":{"@type":"Offer","price":"24.90","priceCurrency":"EUR"},"aggregateRating":{"@type":"AggregateRating","ratingValue":4.8,"reviewCount":31}}]}</script></head><body></body></html>`;

const spa = `<html><head><title>Shop</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>`;

describe("weights", () => {
  it("add up to 100 and every check has a fix in both languages", () => {
    expect(Object.values(AI_WEIGHTS).reduce((a, b) => a + b, 0)).toBe(100);
    for (const id of Object.keys(AI_WEIGHTS)) expect(AI_FIXES[id as keyof typeof AI_FIXES].bg.length).toBeGreaterThan(20);
  });
});

describe("robotsAllows", () => {
  it("uses the group that names the bot, else *", () => {
    const txt = "User-agent: *\nDisallow: /cart\n\nUser-agent: GPTBot\nDisallow: /\n";
    expect(robotsAllows(txt, "GPTBot", "/")).toBe(false);
    expect(robotsAllows(txt, "PerplexityBot", "/")).toBe(true);
    expect(robotsAllows(txt, "PerplexityBot", "/cart")).toBe(false);
  });
  it("handles grouped agents and Allow overriding Disallow", () => {
    const txt = "User-agent: ClaudeBot\nUser-agent: GPTBot\nDisallow: /\nAllow: /$\n";
    expect(robotsAllows(txt, "ClaudeBot", "/")).toBe(true);
    expect(robotsAllows(txt, "ClaudeBot", "/products")).toBe(false);
  });
  it("a blanket block on * blocks every AI bot", () => {
    expect(robotsAllows("User-agent: *\nDisallow: /", "OAI-SearchBot", "/")).toBe(false);
  });
});

describe("scoreAiReadiness", () => {
  it("gives a well prepared business a full score", () => {
    const ai = scoreAiReadiness({
      homepageHtml: readyHome,
      robotsTxt: "User-agent: *\nDisallow: /cart\nSitemap: https://x.bg/sitemap.xml",
      llmsTxt: "# Играчки.бг\n\n> Онлайн магазин за детски играчки. Доставка до 24 часа, връщане до 14 дни.",
      productHtml: product,
      sitemapFound: true,
      productSource: "woocommerce",
      reviews: { status: "ok", fetchedAt: "", recent: [] },
    });
    expect(ai.checks.filter((c) => !c.ok)).toEqual([]);
    expect(ai.score).toBe(100);
    expect(ai.platform).toBe("woocommerce");
    expect(topFixes(ai)).toEqual([]);
  });

  it("flags a blocked, JavaScript-only site and puts the biggest fixes first", () => {
    const ai = scoreAiReadiness({ homepageHtml: spa, robotsTxt: "User-agent: GPTBot\nDisallow: /", sitemapFound: false, productSource: "none" });
    const failed = Object.fromEntries(ai.checks.map((c) => [c.id, c.ok]));
    expect(failed.crawlers).toBe(false);
    expect(failed.no_js).toBe(false);
    expect(failed.llms_txt).toBe(false);
    expect(ai.checks.find((c) => c.id === "crawlers")!.detail).toContain("GPTBot");
    expect(topFixes(ai).map((c) => c.id)).toEqual(["crawlers", "no_js", "org_schema"]);
    expect(ai.score).toBeLessThan(20);
  });

  it("leaves out what it could not check instead of failing it", () => {
    const ai = scoreAiReadiness({ homepageHtml: readyHome, sitemapFound: true, productSource: "none" });
    const byId = Object.fromEntries(ai.checks.map((c) => [c.id, c]));
    expect(byId.product_schema.ok).toBeUndefined();
    expect(byId.ratings_schema.ok).toBeUndefined();
    expect(byId.google_profile.ok).toBeUndefined();
    // Only llms.txt fails (10 of the 75 points that could be checked).
    expect(ai.score).toBe(Math.round((100 * 65) / 75));
  });

  it("does not mark a business without products down for delivery and returns", () => {
    const service = readyHome.replace(/<a[^>]*>[^<]*(Доставка|Връщане|delivery|returns?)[^<]*<\/a>/gi, "");
    const ai = scoreAiReadiness({ homepageHtml: service, sitemapFound: true, productSource: "none" });
    expect(ai.checks.find((c) => c.id === "delivery_returns")!.ok).toBeUndefined();
    const shop = scoreAiReadiness({ homepageHtml: service, sitemapFound: true, productSource: "woocommerce" });
    expect(shop.checks.find((c) => c.id === "delivery_returns")!.ok).toBe(false);
  });

  it("does not count an HTML page served at /llms.txt", () => {
    const ai = scoreAiReadiness({ homepageHtml: readyHome, llmsTxt: undefined, sitemapFound: true, productSource: "none" });
    expect(ai.checks.find((c) => c.id === "llms_txt")!.ok).toBe(false);
  });
});

describe("detectPlatform", () => {
  it("recognises the common Bulgarian site platforms", () => {
    expect(detectPlatform("", "shopify")).toBe("shopify");
    expect(detectPlatform('<link href="/wp-content/plugins/woocommerce/x.css">', "none")).toBe("woocommerce");
    expect(detectPlatform('<script src="https://cdncloudcart.com/x.js">', "none")).toBe("cloudcart");
    expect(detectPlatform('<link href="catalog/view/theme/default/style.css">', "none")).toBe("opencart");
    expect(detectPlatform("<html></html>", "none")).toBe("other");
  });
});

describe("aiSection", () => {
  const co = (host: string, html: string, role: "self" | "rival"): CompanySnapshot => ({
    host, name: host, role,
    website: { url: `https://${host}/`, fetchedAt: "", ok: true, headings: [], promos: [], productSource: "none", products: [] },
    ai: scoreAiReadiness({ homepageHtml: html, sitemapFound: false, productSource: "none" }),
  });
  const input = (self: CompanySnapshot, rivals: CompanySnapshot[]) => ({
    branding: DEFAULT_BRANDING, generatedAt: new Date(), self: facts(self), rivals: rivals.map(facts), actions: [], changes: [], matches: [],
  });

  it("shows the score against rivals and the top fixes", () => {
    const html = aiSection(input(co("me.bg", spa, "self"), [co("rival.bg", readyHome, "rival")]));
    expect(html).toContain("Колко ви виждат AI асистентите");
    expect(html).toContain("rival.bg");
    expect(html).toContain("по-добре подготвени");
    expect(html).toContain(AI_FIXES.no_js.bg.slice(0, 30));
  });

  it("free check: the scores only, the fixes are in the app", () => {
    const html = aiSection({ ...input(co("me.bg", spa, "self"), [co("rival.bg", readyHome, "rival")]), aiScoreOnly: true });
    expect(html).toContain("rival.bg");
    expect(html).toContain("/100");
    expect(html).not.toContain("Поправете първо това");
    expect(html).not.toContain(AI_FIXES.no_js.bg.slice(0, 30));
    expect(html).toContain("compspy.com/app");
  });

  it("is left out when the business's own site was not checked", () => {
    const me = co("me.bg", spa, "self");
    delete me.ai;
    expect(aiSection(input(me, []))).toBe("");
  });
});

describe("collectAiReadiness sitemap", () => {
  afterEach(() => vi.unstubAllGlobals());
  const site = (pages: Record<string, string>) =>
    vi.stubGlobal("fetch", async (url: string) => {
      const body = pages[new URL(url).pathname];
      return new Response(body ?? "Not found", { status: body === undefined ? 404 : 200, headers: { "content-type": "text/plain" } });
    });
  const sitemap = async () => (await collectAiReadiness({ url: "https://example.bg/", productSource: "none" }))!.checks.find((c) => c.id === "sitemap")!.ok;

  it("does not count a Sitemap line in robots.txt that leads nowhere", async () => {
    site({ "/": readyHome, "/robots.txt": "User-agent: *\nAllow: /\nSitemap: https://example.bg/sitemap.xml" });
    expect(await sitemap()).toBe(false);
  });

  it("counts the sitemap robots.txt names when it opens", async () => {
    site({ "/": readyHome, "/robots.txt": "Sitemap: https://example.bg/map.xml", "/map.xml": "<urlset></urlset>" });
    expect(await sitemap()).toBe(true);
  });
});

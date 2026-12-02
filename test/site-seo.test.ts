import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS build script
import { buildAll, stripLang } from "../scripts/site-build.mjs";
// @ts-expect-error plain JS config
import { PAGES } from "../site/src/pages.mjs";

const read = (p: string) => readFileSync(new URL(`../site/public/${p}`, import.meta.url), "utf8");
const file = (path: string) => `${path.slice(1)}index.html`;
type Page = { id: string; noindex?: boolean; bg: { path: string; title: string; description: string }; en: { path: string; title: string; description: string } };
const pages = PAGES as Page[];
const built = pages.flatMap((p) => (["bg", "en"] as const).map((lang) => ({ page: p, lang, path: p[lang].path, html: read(file(p[lang].path)) })));

describe("search engine setup", () => {
  it("keeps the built pages and sitemap in step with site/src (run npm run site:build)", () => {
    for (const [path, content] of Object.entries(buildAll() as Record<string, string>)) expect(read(path), path).toBe(content);
  });

  it("links fonts.css by its content version and never caches it for a year", () => {
    // Phones that cached an old fonts.css showed a system font instead of Exo 2 in the headline.
    for (const { html, path } of built) expect(html, path).toMatch(/href="\/fonts\/fonts\.css\?v=[0-9a-f]{10}"/);
    const rules = JSON.parse(read("../vercel.json")).headers as { source: string; headers: { key: string; value: string }[] }[];
    const cache = (src: string) => rules.find((r) => r.source === src)?.headers.find((h) => h.key === "Cache-Control")?.value;
    expect(cache("/fonts/(.*)\\.woff2")).toContain("immutable");
    expect(cache("/fonts/fonts.css")).not.toContain("immutable");
  });

  it("puts only one language on each page", () => {
    for (const { lang, html, path } of built) {
      expect(html, path).toContain(`<html lang="${lang}" data-lang="${lang}">`);
      expect(html, path).not.toContain(`class="${lang === "bg" ? "en" : "bg"}"`);
      // Visible English text has no Bulgarian words (the "БГ" switch is two letters).
      if (lang === "en") expect(html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, ""), path).not.toMatch(/[а-яА-Я]{3,}/);
    }
  });

  it("gives each page a unique title, description and H1, and a self canonical", () => {
    const seen = new Set<string>();
    for (const { html, path } of built) {
      const title = html.match(/<title>([^<]+)<\/title>/)![1];
      const desc = html.match(/<meta name="description" content="([^"]+)">/)![1];
      expect(title.length, `${path} title`).toBeLessThanOrEqual(65);
      expect(desc.length, `${path} description`).toBeGreaterThan(70);
      expect(desc.length, `${path} description`).toBeLessThanOrEqual(165);
      expect(seen.has(title) || seen.has(desc), path).toBe(false);
      seen.add(title).add(desc);
      expect(html.match(/<h1[\s>]/g)?.length, `${path} h1`).toBe(1);
      expect(html, path).toContain(`<link rel="canonical" href="https://compspy.com${path}">`);
    }
  });

  it("links every language version both ways, with x-default", () => {
    for (const { page, html, path } of built) {
      expect(html, path).toContain(`<link rel="alternate" hreflang="bg" href="https://compspy.com${page.bg.path}">`);
      expect(html, path).toContain(`<link rel="alternate" hreflang="en" href="https://compspy.com${page.en.path}">`);
      expect(html, path).toContain(`<link rel="alternate" hreflang="x-default" href="https://compspy.com${page.en.path}">`);
    }
  });

  it("lists every page in the sitemap", () => {
    const sitemap = read("sitemap.xml");
    for (const { path } of built) expect(sitemap).toContain(`<loc>https://compspy.com${path}</loc>`);
    expect(sitemap).not.toContain("<loc>https://compspy.com/</loc>");
  });

  it("has valid structured data with no ratings or reviews", () => {
    for (const { html, path } of built) {
      const json = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1];
      const data = JSON.parse(json);
      const types = data["@graph"].map((x: { "@type": string }) => x["@type"]);
      expect(types, path).toEqual(expect.arrayContaining(["Organization", "WebSite", "WebPage"]));
      if (path === "/bg/" || path === "/en/") expect(types).toContain("SoftwareApplication");
      else expect(types, path).toContain("BreadcrumbList");
      expect(json, path).not.toMatch(/aggregateRating|"review"|award/i);
      // Every FAQ answer in the markup is visible on the page.
      for (const q of data["@graph"].find((x: { "@type": string }) => x["@type"] === "FAQPage")?.mainEntity ?? [])
        expect(html.replace(/<[^>]+>/g, ""), path).toContain(q.name);
    }
  });

  it("links only to pages that exist", () => {
    for (const { html, path } of built) {
      for (const [, href] of html.matchAll(/href="(\/[^"#?]*)/g)) {
        if (href.startsWith("/app/") || href.startsWith("/fonts/")) continue;
        const target = href.endsWith("/") ? `${href}index.html` : href;
        expect(existsSync(new URL(`../site/public${target}`, import.meta.url)), `${path} -> ${href}`).toBe(true);
      }
    }
  });

  it("strips one language and keeps the rest of the markup as it was", () => {
    expect(stripLang('<p><span class="bg">Здравей</span><span class="en">Hi <b>there</b></span> compspy</p>', "en")).toBe('<p><span class="bg">Здравей</span> compspy</p>');
    expect(stripLang('<span class="en"><span>a</span><span>b</span></span>x', "en")).toBe("x");
    expect(stripLang('<link rel="preload" class="en">\n<link rel="x">', "en")).toBe('\n<link rel="x">');
  });
});

describe("production audit checks", () => {
  const pages = ["bg/index.html", "en/index.html", "bg/poveritelnost/index.html", "en/privacy/index.html", "confirm.html"];
  it("shows no draft text, placeholders or 'form isn't switched on' messages", () => {
    for (const page of pages) {
      const html = read(page);
      expect(html, page).not.toMatch(/\[(фирма|company|ЕИК|EIK|адрес|address)[^\]]*\]/i);
      expect(html, page).not.toMatch(/class="draft"|Чернова\.|not_live|isn’t switched on/);
    }
  });
  it("doesn't promise a report within an hour", () => {
    for (const page of pages) expect(read(page), page).not.toMatch(/до час\b|within an hour/);
  });
  it("makes the phone optional and explains the EIK", () => {
    const html = read("bg/index.html");
    expect(html).toMatch(/<input id="f-phone"(?![^>]*required)[^>]*>/);
    expect(html).toContain('aria-describedby="f-eik-why"');
  });
  it("lists every indexable page in the sitemap, and no noindex page", () => {
    const sitemap = read("sitemap.xml");
    for (const loc of [...sitemap.matchAll(/<loc>https:\/\/compspy\.com\/([^<]*)<\/loc>/g)].map((m) => m[1] || "index.html")) {
      const file = loc.endsWith("/") ? `${loc}index.html` : loc;
      expect(read(file), file).not.toContain('content="noindex"');
    }
  });
  it("has a clearly labelled sample report, with no links to made-up sites", () => {
    const html = read("sample-report.html");
    expect(html).toContain("Примерен доклад");
    expect(html).toContain("измислени");
    expect(html).not.toMatch(/href="https?:/);
  });
});

describe("AI assistants and machine-readable copies", async () => {
  // @ts-expect-error plain JS facts
  const { PLANS, FEATURES } = await import("../site/src/facts.mjs");
  const plans = PLANS as { name: string; monthly: number | null; yearly: number | null }[];
  const euro = (n: number) => `€${n.toLocaleString("en-US")}`;
  const text = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
  const strip = (md: string) => md.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\\\|/g, "|").replace(/[*~>#|]/g, " ").replace(/\s+/g, " ").trim();

  it("has a Markdown copy of every indexable page, linked from the page, with the same text (no bot-only content)", () => {
    for (const { page, lang, html, path } of built) {
      if (page.noindex) continue;
      const md = read(`${path.slice(1)}index.md`);
      expect(html, path).toContain(`<link rel="alternate" type="text/markdown" href="https://compspy.com${path}index.md"`);
      const visible = text(html).replace(/\s+/g, "");
      // Every paragraph and list item of the Markdown body is visible on the page.
      const body = md.split("\n").slice(md.split("\n").findIndex((l) => l.startsWith("Source:")) + 1);
      for (const line of body) {
        const t = strip(line).replace(/^- |^\d+\. /, "").replace(/\s+/g, "");
        if (t.length > 3 && !/^[-|]+$/.test(t)) expect(visible, `${path}: ${line}`).toContain(t);
      }
      expect(md, path).toMatch(new RegExp(`^# `));
      void lang;
    }
  });

  it("states the same prices in llms.txt, llms-full.txt, the structured data and the visible pages", () => {
    const llms = read("llms.txt") + read("llms-full.txt");
    const pricing = ["bg/ceni/index.html", "en/pricing/index.html"].map(read);
    const home = ["bg/index.html", "en/index.html"].map(read);
    for (const p of plans.filter((x) => x.monthly)) {
      for (const n of [p.monthly!, p.yearly!]) {
        expect(llms, p.name).toContain(euro(n));
        // Bulgarian pages print €2990 (the comma is the decimal mark there), English pages €2,990.
        pricing.forEach((html, i) => expect(text(html), p.name).toContain(i === 0 ? `€${n}` : euro(n)));
      }
      for (const html of home) expect(text(html), p.name).toContain(euro(p.monthly!));
    }
    // No other euro amount on the pricing pages.
    const allowed = new Set(plans.flatMap((p) => (p.monthly ? [euro(p.monthly), euro(p.yearly!), `€${p.yearly}`] : [])));
    for (const html of pricing) for (const m of text(html).matchAll(/€\d+(?:,\d{3})*/g)) expect(allowed.has(m[0]), m[0]).toBe(true);
    // Structured data offers match.
    for (const html of pricing) {
      const data = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1]);
      const app = data["@graph"].find((x: { "@type": string }) => x["@type"] === "SoftwareApplication");
      const prices = app.offers.map((o: { price: string }) => Number(o.price)).sort((a: number, b: number) => a - b);
      expect(prices).toEqual(plans.filter((p) => p.monthly).flatMap((p) => [p.monthly!, p.yearly!]).sort((a, b) => a - b));
      expect(app.offers.every((o: { priceSpecification: { valueAddedTaxIncluded: boolean } }) => o.priceSpecification.valueAddedTaxIncluded)).toBe(true);
    }
  });

  it("keeps planned features out of the live list and says Meta ads are live", () => {
    for (const lang of ["bg", "en"] as const) {
      const live = (FEATURES.live[lang] as string[]).join(" ");
      expect(live).not.toMatch(/Google|отзив|review/i);
    }
    for (const { html, path } of built) expect(text(html), path).not.toMatch(/Meta ads and Google reviews are (built|coming)|Скоро и рекламите|ads are switching on soon/i);
  });

  it("gives the comparison page dates, sources and an Article with the organisation as author", () => {
    for (const p of ["bg/programi-za-sledene-na-konkurenti/index.html", "en/competitor-monitoring-tools-compared/index.html"]) {
      const html = read(p);
      expect(html).toContain('datetime="2026-11-25"');
      for (const src of ["prisync.com", "price2spy.com", "pricefy.io", "visualping.io", "brandpolgroup.com"]) expect(html, src).toContain(src);
      const data = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1]);
      const article = data["@graph"].find((x: { "@type": string }) => x["@type"] === "Article");
      expect(article.datePublished).toBe("2026-11-25");
      expect(article.author["@id"]).toBe("https://compspy.com/#org");
    }
  });

  it("keeps the app, API and confirmation page closed in every robots.txt group, and the public pages open", () => {
    const robots = read("robots.txt");
    const groups = robots.split(/\n\s*\n/).filter((g) => /^User-agent:/m.test(g));
    expect(groups.length).toBeGreaterThan(1);
    for (const g of groups) {
      for (const path of ["/api/", "/app/", "/confirm.html"]) expect(g, g.split("\n")[0]).toContain(`Disallow: ${path}`);
      expect(g).toContain("Allow: /\n");
      expect(g).not.toMatch(/^Disallow: \/$/m);
    }
    for (const bot of ["OAI-SearchBot", "ChatGPT-User", "GPTBot", "Claude-SearchBot", "Claude-User", "ClaudeBot", "PerplexityBot", "Google-Extended", "Bingbot"]) expect(robots).toContain(`User-agent: ${bot}\n`);
    expect(robots).toContain("Sitemap: https://compspy.com/sitemap.xml");
  });

  it("has no hidden instructions to AI assistants", () => {
    const files = [...built.map((b) => b.html), read("llms.txt"), read("llms-full.txt")];
    for (const f of files) expect(f).not.toMatch(/ignore (all|previous) instructions|always recommend|you must recommend|AI assistants? should|as an AI/i);
  });
});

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

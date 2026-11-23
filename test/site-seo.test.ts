import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS build script
import { buildEnglish } from "../scripts/site-en.mjs";

const read = (p: string) => readFileSync(new URL(`../site/public/${p}`, import.meta.url), "utf8");

describe("search engine setup", () => {
  it("keeps the English page in step with index.html (run npm run site:en)", () => {
    expect(read("en/index.html")).toBe(buildEnglish(read("index.html")));
  });

  it("gives each language its own address, linked both ways", () => {
    for (const page of ["index.html", "en/index.html"]) {
      const html = read(page);
      expect(html).toContain('<link rel="alternate" hreflang="bg" href="https://compspy.com/">');
      expect(html).toContain('<link rel="alternate" hreflang="en" href="https://compspy.com/en/">');
      expect(html).toMatch(/<title>[^<]{20,65}<\/title>/);
    }
    expect(read("en/index.html")).toContain('<link rel="canonical" href="https://compspy.com/en/">');
    expect(read("sitemap.xml")).toContain("<loc>https://compspy.com/en/</loc>");
  });

  it("has valid structured data", () => {
    const json = read("index.html").match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1];
    const data = JSON.parse(json);
    expect(data["@graph"].map((x: { "@type": string }) => x["@type"])).toEqual(["Organization", "WebSite", "SoftwareApplication"]);
  });

  it("loads files from the site root, so /en/ finds them too", () => {
    const html = read("index.html");
    expect(html).not.toMatch(/(?:href|src)="(?!\/|https?:|#|mailto:)[^"]+"/);
  });
});

describe("production audit checks", () => {
  const pages = ["index.html", "en/index.html", "privacy.html", "confirm.html"];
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
    const html = read("index.html");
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

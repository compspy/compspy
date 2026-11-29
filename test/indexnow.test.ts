import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS script
import { changedUrls, payload, readSitemap, submit, ENDPOINT } from "../scripts/indexnow.mjs";
// @ts-expect-error plain JS build script
import { pageDates } from "../scripts/site-build.mjs";
// @ts-expect-error plain JS config
import { INDEXNOW_KEY } from "../site/src/pages.mjs";

const pub = (p: string) => new URL(`../site/public/${p}`, import.meta.url);
const xml = (rows: [string, string?][]) =>
  `<urlset>${rows.map(([u, d]) => `<url><loc>${u}</loc>${d ? `<lastmod>${d}</lastmod>` : ""}</url>`).join("")}</urlset>`;

describe("IndexNow", () => {
  it("serves the key file at the site root, holding only the key", () => {
    expect(INDEXNOW_KEY).toMatch(/^[a-f0-9]{32}$/);
    expect(existsSync(pub(`${INDEXNOW_KEY}.txt`))).toBe(true);
    expect(readFileSync(pub(`${INDEXNOW_KEY}.txt`), "utf8")).toBe(INDEXNOW_KEY);
  });

  it("gives every sitemap page a lastmod", () => {
    const map = readSitemap(readFileSync(pub("sitemap.xml"), "utf8"));
    expect(Object.keys(map).length).toBeGreaterThan(10);
    for (const [url, d] of Object.entries(map)) expect(d, url).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  });

  it("sends only new, changed and removed pages", () => {
    const old = readSitemap(xml([["https://compspy.com/bg/", "2026-11-01T00:00:00Z"], ["https://compspy.com/en/", "2026-11-01T00:00:00Z"], ["https://compspy.com/gone/", "2026-11-01T00:00:00Z"]]));
    const now = readSitemap(xml([["https://compspy.com/bg/", "2026-11-29T10:00:00Z"], ["https://compspy.com/en/", "2026-11-01T00:00:00Z"], ["https://compspy.com/new/", "2026-11-29T10:00:00Z"]]));
    expect(changedUrls(old, now)).toEqual(["https://compspy.com/bg/", "https://compspy.com/new/", "https://compspy.com/gone/"]);
    expect(changedUrls(old, old)).toEqual([]);
  });

  it("sends every page when there is no earlier sitemap, or it had no dates", () => {
    const now = readSitemap(xml([["https://compspy.com/bg/", "2026-11-29T10:00:00Z"], ["https://compspy.com/en/", "2026-11-29T10:00:00Z"]]));
    expect(changedUrls(null, now)).toHaveLength(2);
    expect(changedUrls(readSitemap(xml([["https://compspy.com/bg/"], ["https://compspy.com/en/"]])), now)).toHaveLength(2);
  });

  it("keeps a page's date until its HTML changes", () => {
    const stored = { "/bg/": { hash: "x", lastmod: "2026-11-01T00:00:00Z" } };
    const first = pageDates({ "/bg/": "<p>a</p>" }, stored, new Date("2026-11-29T10:00:00.123Z"));
    expect(first["/bg/"].lastmod).toBe("2026-11-29T10:00:00Z");
    const again = pageDates({ "/bg/": "<p>a</p>" }, first, new Date("2026-12-05T00:00:00Z"));
    expect(again["/bg/"].lastmod).toBe("2026-11-29T10:00:00Z");
  });

  it("posts our own URLs with the key location, and nothing for other hosts", async () => {
    const body = payload(["https://compspy.com/bg/", "https://evil.example/x"]);
    expect(body).toEqual({ host: "compspy.com", key: INDEXNOW_KEY, keyLocation: `https://compspy.com/${INDEXNOW_KEY}.txt`, urlList: ["https://compspy.com/bg/"] });
    const calls: [string, RequestInit][] = [];
    const fake = async (url: string, init: RequestInit) => (calls.push([url, init]), { status: 202 });
    const r = await submit(["https://compspy.com/bg/"], { fetchImpl: fake });
    expect(r.ok).toBe(true);
    expect(calls[0][0]).toBe(ENDPOINT);
    expect(JSON.parse(String(calls[0][1].body)).urlList).toEqual(["https://compspy.com/bg/"]);
    expect((await submit([], { fetchImpl: fake })).status).toBe(0);
    expect((await submit(["https://compspy.com/bg/"], { fetchImpl: async () => ({ status: 403 }) })).ok).toBe(false);
  });
});

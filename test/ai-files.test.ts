import { describe, expect, it } from "vitest";
import { AI_FIXES } from "../src/collect/ai-readiness.js";
// @ts-ignore plain JS modules shared with Vercel and the browser
import { aiFile, cleanFacts, llmsTxt, robotsLines, schema, snippet } from "../site/lib/ai-files.js";
// @ts-ignore
import { aiStore, handleAiFile } from "../site/lib/ai-handler.js";
// @ts-ignore
import { readFacts, startFacts, topFixes } from "../site/public/app/js/ai-facts.js";
// @ts-ignore
import { STR } from "../site/public/app/js/i18n.js";

const facts = {
  lang: "bg", name: "ВелоСпорт", summary: "Велосипеди и аксесоари с доставка до 24 часа.", categories: ["Велосипеди", "Каски"],
  delivery: "До 24 часа с Еконт", returns: "14 дни", phone: "+359 888 000 000", email: "info@velosport.bg",
  links: { delivery: "https://velosport.bg/dostavka", returns: "javascript:alert(1)" }, socials: ["https://www.facebook.com/velosport"],
};
const products = [
  { name: "Планински велосипед", url: "https://velosport.bg/p/1", price: 529, currency: "EUR", inStock: true },
  { name: "Без адрес", url: "", price: 10 },
];
const KEY = "a".repeat(64);

describe("CompSpy AI files", () => {
  it("writes llms.txt from the confirmed facts and products", () => {
    const txt = llmsTxt({ site: "velosport.bg", facts, products, updatedAt: "2026-11-26T10:00:00Z" });
    expect(txt).toMatch(/^# ВелоСпорт\n\n> Велосипеди и аксесоари/);
    expect(txt).toContain("- Доставка: До 24 часа с Еконт");
    expect(txt).toContain("- [Доставка](https://velosport.bg/dostavka)");
    expect(txt).toContain("- [Планински велосипед](https://velosport.bg/p/1): 529,00 €, наличен");
    expect(txt).toContain("Обновено: 2026-11-26");
    expect(txt).not.toMatch(/javascript:|Без адрес|магазин/);
  });

  it("keeps only known, bounded fields", () => {
    const f = cleanFacts({ name: "x".repeat(500), lang: "de", evil: "<script>", links: { other: "https://a.bg" } });
    expect(f.name).toHaveLength(120);
    expect(f.lang).toBe("bg");
    expect(f).not.toHaveProperty("evil");
    expect(f.links).toEqual({});
  });

  it("makes schema.org JSON-LD and a snippet that can't close its script tag early", () => {
    const s = schema({ site: "velosport.bg", facts, products });
    expect(schema({ site: "a.bg", facts })["@graph"][0]["@type"]).toBe("OnlineBusiness");
    expect(s["@graph"][0]).toMatchObject({ "@type": "OnlineStore", name: "ВелоСпорт", telephone: "+359 888 000 000", sameAs: ["https://www.facebook.com/velosport"] });
    const html = snippet({ site: "velosport.bg", facts: { ...facts, summary: "</script><script>alert(1)</script>" } });
    expect(html.match(/<\/script>/g)).toHaveLength(1);
  });

  it("lets the AI assistants' crawlers in", () => {
    expect(robotsLines()).toContain("User-agent: OAI-SearchBot\nAllow: /");
    expect(robotsLines()).toContain("User-agent: ClaudeBot\nAllow: /");
    expect(aiFile("../etc/passwd", { site: "a.bg", facts })).toBeNull();
  });
});

describe("CompSpy AI file endpoint", () => {
  const req = (key: string, file: string) => new Request(`https://compspy.com/api/ai?key=${key}&file=${file}`);
  const store = (profile: unknown) => ({ byKey: async () => profile });

  it("serves a file for a known key, cached at the edge", async () => {
    const res = await handleAiFile(req(KEY, "llms.txt"), { AI: store({ site: "velosport.bg", facts, products, confirmed_at: "2026-11-26" }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("s-maxage=3600");
    expect(await res.text()).toContain("# ВелоСпорт");
  });

  it("answers 404 for bad keys, unknown keys and unknown files, 503 when not set up and 502 when the database fails", async () => {
    expect((await handleAiFile(req("short", "llms.txt"), { AI: store(null) })).status).toBe(404);
    expect((await handleAiFile(req(KEY, "llms.txt"), { AI: store(null) })).status).toBe(404);
    expect((await handleAiFile(req(KEY, "x.php"), { AI: store({ site: "a.bg", facts }) })).status).toBe(404);
    expect((await handleAiFile(req(KEY, "llms.txt"), {})).status).toBe(503);
    expect((await handleAiFile(req(KEY, "llms.txt"), { AI: { byKey: async () => { throw new Error("down"); } } })).status).toBe(502);
  });

  it("is the off switch for every plugin: 410 Gone, without asking the database", async () => {
    let asked = false;
    const res = await handleAiFile(req(KEY, "schema.json"), { AI: { byKey: async () => ((asked = true), { site: "a.bg", facts }) }, OFF: true });
    expect(res.status).toBe(410);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(asked).toBe(false);
  });

  it("stops a business's add-on (410) once its trial ended or its plan was cancelled, and serves it while active", async () => {
    const off = await handleAiFile(req(KEY, "schema.json"), { AI: store({ site: "a.bg", facts, active: false }) });
    expect(off.status).toBe(410);
    expect(off.headers.get("cache-control")).toBe("no-store");
    expect((await handleAiFile(req(KEY, "llms.txt"), { AI: store({ site: "a.bg", facts, active: true }) })).status).toBe(200);
  });

  it("asks Supabase with the server key", async () => {
    const calls: [string, RequestInit][] = [];
    const s = aiStore("https://x.supabase.co/", "sb_secret_1", async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return new Response("null");
    });
    expect(await s.byKey(KEY)).toBeNull();
    expect(calls[0][0]).toBe("https://x.supabase.co/rest/v1/rpc/ai_profile_by_key");
    expect(JSON.parse(String(calls[0][1].body))).toEqual({ key: KEY });
  });
});

describe("CompSpy AI app screen", () => {
  it("starts the form from the saved facts, or else from what was found on the site", () => {
    expect(startFacts({ name: "Saved" }, { name: "Found" }, "bg").name).toBe("Saved");
    const f = startFacts(null, { name: "Found", description: "D", phones: ["+359 1"], emails: ["a@b.bg"], links: { about: "https://a.bg/za-nas" }, socials: [] }, "en");
    expect(f).toMatchObject({ lang: "en", name: "Found", summary: "D", phone: "+359 1", email: "a@b.bg", links: { about: "https://a.bg/za-nas" } });
  });

  it("reads the form into facts", () => {
    const d = new Map(Object.entries({ lang: "en", name: " A ", summary: "B", categories: "x, y,,z", socials: "https://fb.com/a\nhttps://ig.com/a", link_delivery: "https://a.bg/d", link_terms: "" }));
    expect(readFacts(d)).toMatchObject({ lang: "en", name: "A", categories: ["x", "y", "z"], socials: ["https://fb.com/a", "https://ig.com/a"], links: { delivery: "https://a.bg/d" } });
  });

  it("picks the same top fixes as the report, with the same words", () => {
    const ai = { checks: [{ id: "sitemap", ok: false, max: 5 }, { id: "crawlers", ok: false, max: 20 }, { id: "no_js", ok: true, max: 15 }, { id: "llms_txt", ok: undefined, max: 10 }] };
    expect(topFixes(ai)).toEqual(["crawlers", "sitemap"]);
    for (const [id, text] of Object.entries(AI_FIXES)) {
      expect(STR.bg[`ai.fix.${id}`]).toBe(text.bg);
      expect(STR.en[`ai.fix.${id}`]).toBe(text.en);
    }
  });
});

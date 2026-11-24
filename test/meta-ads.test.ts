import { afterEach, describe, expect, it, vi } from "vitest";
import { suggestActions } from "../src/actions.js";
import { belongsTo, brandTerms, checkToken, collectMetaAds, explainError } from "../src/collect/meta-ads.js";
import { diffAds } from "../src/diff.js";
import type { Ad, CompanySnapshot } from "../src/types.js";

const apiAd = (id: string, page_name: string, extra: object = {}) => ({
  id, page_id: "1", page_name, ad_delivery_start_time: "2026-11-01", ad_creative_bodies: ["Черен петък: -30% на всички кафета"],
  ad_creative_link_captions: ["mrcoffee.bg"], publisher_platforms: ["facebook", "instagram"], ...extra,
});

afterEach(() => vi.unstubAllGlobals());

describe("collectMetaAds", () => {
  it("skips without a token", async () => {
    expect((await collectMetaAds({ host: "x.bg", searchTerms: "x" })).status).toBe("skipped");
  });

  it("asks for Bulgarian active ads, keeps the shop's own ads and never leaks the token", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      const body = { data: [apiAd("1", "Mr. Coffee"), apiAd("2", "Some Other Page", { ad_creative_link_captions: ["other.bg"] })] };
      return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    });
    const r = await collectMetaAds({ token: "SECRET", host: "mrcoffee.bg", searchTerms: "mrcoffee" });
    const q = new URL(urls[0]).searchParams;
    expect(q.get("ad_reached_countries")).toBe('["BG"]');
    expect(q.get("ad_active_status")).toBe("ACTIVE");
    expect(r.status).toBe("ok");
    expect(r.active.map((a) => a.id)).toEqual(["1"]);
    expect(r.active[0].libraryUrl).toBe("https://www.facebook.com/ads/library/?id=1");
    expect(JSON.stringify(r)).not.toContain("SECRET");
  });

  it("reports API errors without the token", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { message: "Invalid token SECRET" } })));
    const r = await collectMetaAds({ token: "SECRET", host: "x.bg", searchTerms: "x" });
    expect(r).toMatchObject({ status: "error", error: "Invalid token ***" });
  });
});

describe("matching ads to a shop", () => {
  it("accepts the shop's domain in the ad or a matching page name", () => {
    expect(belongsTo(apiAd("1", "Anything", { ad_creative_link_captions: ["WWW.KAFETO.BG"] }), "kafeto.bg", "kafeto")).toBe(true);
    expect(belongsTo(apiAd("1", "Kafeto", { ad_creative_link_captions: [] }), "kafeto.bg", "kafeto")).toBe(true);
    expect(belongsTo(apiAd("1", "Kafeto Lovers Club", { ad_creative_link_captions: [] }), "kafeto.bg", "kafeto")).toBe(false);
  });
  it("searches by brand name, else by domain", () => {
    expect(brandTerms("Ciela.com", "ciela.com")).toBe("Ciela");
    expect(brandTerms("Онлайн магазин за кафе", "mrcoffee.bg")).toBe("mrcoffee");
  });
});

const ad = (id: string, startedAt = "2026-11-20"): Ad => ({ id, pageName: "R", startedAt, text: `Реклама ${id}`, platforms: [], libraryUrl: `https://www.facebook.com/ads/library/?id=${id}` });
const co = (host: string, ads?: Ad[], role: "self" | "rival" = "rival"): CompanySnapshot => ({
  host, name: host, role,
  website: { url: "", fetchedAt: "", ok: true, headings: [], promos: [], productSource: "none", products: [] },
  ads: ads ? { status: "ok", fetchedAt: "", pages: ["R"], active: ads } : undefined,
});

describe("ad changes and suggestions", () => {
  it("finds started and stopped ads, only when both runs checked ads", () => {
    const kinds = diffAds(co("r.bg", [ad("1"), ad("2")]), co("r.bg", [ad("2"), ad("3")])).map((c) => `${c.kind}:${c.after ?? c.before}`);
    expect(kinds).toEqual(["ad_started:Реклама 3", "ad_stopped:Реклама 1"]);
    expect(diffAds(co("r.bg"), co("r.bg", [ad("3")]))).toEqual([]);
  });
  it("points out new ads, long-running ads and that you run none", () => {
    const rival = co("r.bg", [ad("9", "2026-01-01"), ad("3")]);
    const text = suggestActions({
      self: co("me.bg", [], "self"), rivals: [rival], matches: [], firstRun: false,
      changes: [{ kind: "ad_started", host: "r.bg", after: "Реклама 3" }],
    }).map((a) => a.text).join("\n");
    expect(text).toMatch(/пусна 1 нова реклама/);
    expect(text).toMatch(/върви от \d+ дни/);
    expect(text).toMatch(/а за вас не открихме активни/);
  });
});

describe("checkToken", () => {
  const NOW = Date.parse("2026-11-24T12:00:00Z");
  const reply = (body: object) => vi.stubGlobal("fetch", async () => new Response(JSON.stringify(body)));

  it("reports the earlier of the two expiry dates", async () => {
    reply({ data: { is_valid: true, expires_at: NOW / 1000 + 20 * 86400, data_access_expires_at: NOW / 1000 + 90 * 86400 } });
    expect(await checkToken("SECRET", NOW)).toEqual({ valid: true, expires: "2026-12-14", daysLeft: 20 });
  });

  it("knows a token that never expires", async () => {
    reply({ data: { is_valid: true, expires_at: 0 } });
    expect(await checkToken("SECRET", NOW)).toEqual({ valid: true, expires: null });
  });

  it("explains an expired token without leaking it", async () => {
    reply({ error: { message: "Session for SECRET has expired", code: 190 } });
    const s = await checkToken("SECRET", NOW);
    expect(s.valid).toBe(false);
    expect(s.error).toMatch(/npm run meta-token/);
    expect(s.error).not.toContain("SECRET");
  });
});

describe("explainError", () => {
  it("points to the Ad Library API page when access is not set up yet", () => {
    expect(explainError({ message: "Application does not have permission", code: 10 })).toMatch(/ads\/library\/api/);
  });
});

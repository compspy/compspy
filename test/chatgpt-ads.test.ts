import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appDb } from "../src/app-store.js";
import { loadChangeText, summaryFacts } from "../src/app-worker.js";
import { collectChatgptAds } from "../src/collect/chatgpt-ads.js";
import { facts } from "../src/compare.js";
import { diffAds } from "../src/diff.js";
import { refreshCompany, runSnapshot } from "../src/engine.js";
import { FileStore } from "../src/store.js";
import type { Ad, AdsSnapshot, Change, CompanySnapshot } from "../src/types.js";
import { STR } from "../site/public/app/js/i18n.js";
import fixture from "./fixtures/chatgpt-ads.json";

const options = { host: "blue-dot.example", searchTerms: "Синя Точка 77" };
const now = "2026-11-27T12:00:00.000Z";
const metaAd: Ad = {
  id: "bg-1", pageName: "Синя Точка 77", text: "Хартиени звезди", startedAt: "2026-10-15",
  platforms: ["facebook"], libraryUrl: "https://www.facebook.com/ads/library/?id=bg-1",
};
const snapshot = (active: Ad[]): AdsSnapshot => ({ status: "ok", fetchedAt: now, pages: [], active });
const company = (host: string, active: Ad[] = [], role: CompanySnapshot["role"] = "rival"): CompanySnapshot => ({
  host, name: host === options.host ? options.searchTerms : "Лилава Спирала 31", role,
  website: { url: `https://${host}/`, fetchedAt: now, ok: true, headings: [], promos: [], productSource: "none", products: [] },
  ads: snapshot(active),
});
const stubEnv = (enabled = "1", token: string | undefined = "mock-token") => {
  vi.stubEnv("CHATGPT_ADS_ENABLED", enabled);
  vi.stubEnv("CHATGPT_ADS_TOKEN", token);
  // These tests count ChatGPT repository calls only.
  vi.stubEnv("BING_ADS_ENABLED", "0");
};

const tempDirs: string[] = [];
async function fileStore() {
  const dir = await mkdtemp(join(tmpdir(), "compspy-chatgpt-"));
  tempDirs.push(dir);
  return { dir, store: new FileStore(dir) };
}

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("the provisional ChatGPT ad repository", () => {
  it("maps public fields and keeps only active ads matched by name, hostname or a known ID", async () => {
    stubEnv();
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => Response.json(fixture));
    vi.stubGlobal("fetch", fetcher);
    const result = await collectChatgptAds({ ...options, advertiserIds: ["fictional-6"] });
    expect(result.status).toBe("ok");
    expect(result.active.map((ad) => ad.id)).toEqual(["bg-1", "bg-2", "bg-3", "bg-6"]);
    expect(result.active[0]).toMatchObject({
      source: "chatgpt", pageName: "Синя Точка 77", advertiser: "Синя Точка 77", payer: "Лунна Сметка 99",
      startedAt: "2026-11-20", endedAt: "2026-12-20", text: "Измислена оферта за хартиени звезди.",
      title: "Хартиени звезди", targeting: ["Държава: България", "Език: български"],
      reachByCountry: { BG: 12000, RO: 42 }, platforms: ["chatgpt"],
    });
    const [url, init] = fetcher.mock.calls[0];
    expect(Object.fromEntries(new URL(url).searchParams)).toMatchObject({ country: "BG", status: "active", advertiser_ids: "fictional-6" });
    expect(init.headers).toMatchObject({ authorization: "Bearer mock-token" });
    expect(url).not.toContain("mock-token");
    expect(JSON.stringify(result)).not.toContain("mock-token");
  });

  it("skips without credentials or when disabled, without fetching", async () => {
    vi.stubEnv("CHATGPT_ADS_ENABLED", "1");
    vi.stubEnv("CHATGPT_ADS_TOKEN", undefined);
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect(await collectChatgptAds(options)).toMatchObject({ status: "skipped", active: [] });
    vi.stubEnv("CHATGPT_ADS_ENABLED", undefined);
    expect(await collectChatgptAds({ ...options, token: "mock-token" })).toMatchObject({ status: "skipped", active: [] });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("redacts raw and URL-encoded credentials in API errors and handles transport errors", async () => {
    stubEnv("1", "mock+token");
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ error: { message: "Invalid Bearer mock+token (mock%2Btoken)" } }, { status: 401 }))
      .mockRejectedValueOnce(new Error("Failed with mock+token")));
    expect(await collectChatgptAds(options)).toMatchObject({ status: "error", error: "Invalid Bearer *** (***)" });
    expect(JSON.stringify(await collectChatgptAds(options))).not.toContain("mock+token");
  });

  it("follows opaque cursors once, deduplicates ids and stops at the end", async () => {
    stubEnv();
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ data: fixture.data.slice(0, 1), next_cursor: "next/page" }))
      .mockResolvedValueOnce(Response.json({ data: fixture.data.slice(0, 2) }));
    vi.stubGlobal("fetch", fetcher);
    expect((await collectChatgptAds(options)).active.map((ad) => ad.id)).toEqual(["bg-1", "bg-2"]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(new URL(fetcher.mock.calls[0][0]).searchParams.get("q")).toBe(options.searchTerms);
    expect(new URL(fetcher.mock.calls[1][0]).searchParams.get("cursor")).toBe("next/page");
  });

  it("bounds pagination and rejects incomplete or invalid successful responses", async () => {
    stubEnv();
    const fetcher = vi.fn()
      .mockImplementationOnce(async () => Response.json({ data: [], next_cursor: "repeat" }))
      .mockImplementationOnce(async () => Response.json({ data: [], next_cursor: "repeat" }))
      .mockImplementationOnce(async () => Response.json({ unexpected: [] }))
      .mockImplementation(async () => Response.json({ data: [], next_cursor: String(fetcher.mock.calls.length) }));
    vi.stubGlobal("fetch", fetcher);
    expect(await collectChatgptAds(options)).toMatchObject({ status: "error", active: [] });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await collectChatgptAds(options)).toMatchObject({ status: "error", active: [] });
    expect(await collectChatgptAds(options)).toMatchObject({ status: "error", active: [] });
    expect(fetcher).toHaveBeenCalledTimes(8);
  });
});

describe("shared ad tracking", () => {
  it("diffs each source independently by id and requires a successful baseline", () => {
    const before = company(options.host, [metaAd]);
    const ad = { ...metaAd, source: "chatgpt" as const, text: "Обява в ChatGPT" };
    const after = { ...company(options.host), chatgptAds: snapshot([ad]) };
    const metaChange = {
      kind: "ad_stopped", host: after.host, source: "meta", before: metaAd.text, url: metaAd.libraryUrl,
      ad: { platforms: metaAd.platforms, startedAt: metaAd.startedAt },
    };
    expect(diffAds(before, after)).toEqual([metaChange]);
    expect(diffAds({ ...before, chatgptAds: snapshot([]) }, after))
      .toEqual([metaChange, { kind: "ad_started", host: after.host, source: "chatgpt", after: ad.text, url: ad.libraryUrl, ad: { platforms: ad.platforms, startedAt: ad.startedAt } }]);
    expect(diffAds(after, { ...after, chatgptAds: snapshot([]) })).toMatchObject([{ kind: "ad_stopped", source: "chatgpt" }]);
    expect(diffAds(after, { ...after, chatgptAds: { ...snapshot([]), status: "error" } })).toEqual([]);
  });

  it("keeps the ad's headline, link caption, platforms and start day with the change, but no image", () => {
    const full = { ...metaAd, id: "bg-2", text: "Цялият текст на рекламата ".repeat(10).trim(), title: "Кухни по поръчка", caption: "kuhni.bg" };
    const [c] = diffAds(company(options.host, []), company(options.host, [full]));
    expect(c).toMatchObject({ kind: "ad_started", after: full.text, ad: { title: "Кухни по поръчка", caption: "kuhni.bg", platforms: full.platforms, startedAt: full.startedAt } });
    expect(JSON.stringify(c)).not.toMatch(/fbcdn|scontent|access_token/);
  });

  it("collects once through refresh, trims latest storage and shares the result with later reads", async () => {
    stubEnv();
    const { store } = await fileStore();
    const creative = { text: "Хартиени звезди ".repeat(50) };
    const fetcher = vi.fn(async (url: string) =>
      new URL(url).hostname === options.host
        ? new Response('<title>Синя Точка 77</title><meta property="og:site_name" content="Синя Точка 77">')
        : Response.json({ data: [{ ...fixture.data[0], creative }] }));
    vi.stubGlobal("fetch", fetcher);
    const crawlOptions = { store, aiMaxAgeDays: 0, maxProductPages: 0, recheckMs: 0 };
    const first = await refreshCompany(options.host, "rival", crawlOptions);
    const again = await refreshCompany(options.host, "self", crawlOptions);
    expect(first.crawled).toBe(true);
    expect(again.crawled).toBe(false);
    expect(fetcher.mock.calls.filter(([url]) => new URL(url).hostname !== options.host)).toHaveLength(1);
    const kept = again.company.chatgptAds!.active[0];
    expect(kept).toMatchObject({ id: "bg-1", advertiser: "Синя Точка 77", reachByCountry: { BG: 12000 } });
    expect(kept.text).toHaveLength(140);
    expect(kept).not.toHaveProperty("payer");
    expect(kept).not.toHaveProperty("targeting");
    expect(summaryFacts(facts(first.company)).chatgptAds!.latest[0]).toEqual(kept);
  });

  it("loads old JSON, diffs it and preserves the report HTML and dashboard copy when disabled", async () => {
    vi.stubEnv("CHATGPT_ADS_ENABLED", undefined);
    vi.setSystemTime(new Date(now));
    const { store } = await fileStore();
    const self = company("purple-spiral.example", [], "self");
    const rival = company(options.host, [metaAd]);
    const legacyChange: Change = { kind: "ad_started", host: rival.host, after: metaAd.text, url: metaAd.libraryUrl };
    await store.save(self, []);
    await store.save(rival, [legacyChange]);
    const opts = { site: self.host, rivals: [rival.host], store, saveState: false };
    const baseline = await runSnapshot(opts);
    // SHA-256 of the complete report with the same stored input (updated for the homepage-parts list style).
    expect(createHash("sha256").update(baseline.html).digest("hex")).toBe("ff3ebff2b696e8301b11c79f55c370bddc2782490b2ee1490550c96e0c89e63a");
    expect(baseline.changes).toMatchObject([legacyChange]);
    expect(baseline.rivals[0]).not.toHaveProperty("chatgptAds");
    expect(diffAds((await store.latest(rival.host))!, company(rival.host))).toMatchObject([{ kind: "ad_stopped", source: "meta" }]);

    await store.save({ ...rival, chatgptAds: snapshot([{ ...metaAd, source: "chatgpt" }]) }, [{ ...legacyChange, source: "chatgpt" }]);
    const disabled = await runSnapshot(opts);
    expect(disabled.html).toBe(baseline.html);
    expect(disabled.changes).toEqual(baseline.changes);
    expect(disabled.rivals[0]).not.toHaveProperty("chatgptAds");
    expect([STR.bg["dash.ads"], STR.bg["dash.adsNote"], STR.bg["dash.col.ads"], STR.bg["changes.ads"]])
      .toEqual(["Активни реклами", "при конкурентите в Meta", "Реклами в Meta", "Реклами и оферти"]);
    expect([STR.en["dash.ads"], STR.en["dash.adsNote"], STR.en["dash.col.ads"], STR.en["changes.ads"]])
      .toEqual(["Active ads", "by rivals on Meta", "Meta ads", "Ads and offers"]);
  });

  it("adds coverage, report actions and bilingual same-day alerts when enabled", async () => {
    stubEnv();
    vi.setSystemTime(new Date(now));
    const { store } = await fileStore();
    const self = company("purple-spiral.example", [], "self");
    const ad = { ...metaAd, source: "chatgpt" as const };
    const rival = { ...company(options.host, [metaAd]), chatgptAds: snapshot([ad]) };
    const change: Change = { kind: "ad_started", host: rival.host, source: "chatgpt", after: ad.text };
    await store.save(self, []);
    await store.save(rival, [change]);
    const result = await runSnapshot({ site: self.host, rivals: [rival.host], store, saveState: false });
    expect(result.html).toContain("<th>Реклами в ChatGPT</th>");
    expect(result.html).toContain("<h2>Реклами в ChatGPT</h2>");
    expect(result.html).toContain("Нова реклама в ChatGPT");
    expect(result.actions.some((action) => action.text.includes("пусна 1 нова реклама в ChatGPT"))).toBe(true);
    const text = await loadChangeText();
    expect(text.ALERT_KINDS.has(change.kind)).toBe(true);
    expect(text.describeChange(change, "bg")).toContain("Нова реклама в ChatGPT");
    expect(text.describeChange(change, "en")).toContain("New ad on ChatGPT");
    expect(text.describeChange({ ...change, kind: "ad_stopped", before: ad.text }, "en")).toContain("Ad stopped on ChatGPT");
    expect(text.describeChange({ ...change, source: undefined }, "en")).toBe("New ad: “Хартиени звезди”");
  });

  it("prunes expired ChatGPT rows without touching old Meta changes", async () => {
    vi.setSystemTime(new Date(now));
    const { dir, store } = await fileStore();
    const rival = company(options.host, [metaAd]);
    await store.save(rival, []);
    const path = join(dir, "sites", rival.host, "changes.jsonl");
    const old = { kind: "ad_stopped", host: rival.host, at: "2025-11-27T11:59:59.000Z" };
    const logged = [old, { ...old, source: "chatgpt" }, { ...old, at: "2025-11-27T12:00:00.000Z", source: "chatgpt" }];
    await writeFile(path, logged.map((change) => JSON.stringify(change) + "\n").join(""));
    await store.save(rival, []);
    expect(await store.changesSince(rival.host)).toEqual([logged[0], logged[2]]);
    expect((await readFile(path, "utf8")).trim().split("\n").map((line) => JSON.parse(line))).toEqual([logged[0], logged[2]]);

    const request = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 204 }));
    await appDb("https://database.example", "test-key", request).pruneChatgptAds(Date.parse(now));
    const [url, init] = request.mock.calls[0];
    expect(init.method).toBe("DELETE");
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({ "data->>source": "eq.chatgpt", at: "lt.2025-11-27T12:00:00.000Z" });
  });
});

import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { brandKey, firstWordKey, pointsTo, sameBrand } from "../src/ads.js";
import { loadChangeText, weeklyGoogleAds } from "../src/app-worker.js";
import { collectBingAds } from "../src/collect/bing-ads.js";
import { assign, collectGoogleAds, googleAdsSql, nameMatches, targetKeys, toAd, type GoogleRow } from "../src/collect/google-ads.js";
import { facts } from "../src/compare.js";
import { diffAds } from "../src/diff.js";
import { refreshCompany } from "../src/engine.js";
import { renderReport, DEFAULT_BRANDING } from "../src/report/render.js";
import { FileStore } from "../src/store.js";
import type { Ad, AdsSnapshot, CompanySnapshot } from "../src/types.js";

const now = Date.parse("2026-12-14T08:00:00.000Z"); // a Monday
const snap = (active: Ad[], status: AdsSnapshot["status"] = "ok"): AdsSnapshot => ({ status, fetchedAt: new Date(now).toISOString(), pages: [], active });
const company = (extra: Partial<CompanySnapshot> = {}): CompanySnapshot => ({
  host: "kafeshop.example", name: "Кафешоп", role: "rival",
  website: { url: "https://kafeshop.example/", fetchedAt: new Date(now).toISOString(), ok: true, headings: [], promos: [], productSource: "none", products: [] },
  ...extra,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const tempDirs: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("matching an advertiser to a business", () => {
  it("reads Cyrillic names, company forms and domains as one brand", () => {
    expect(brandKey("Кафешоп ЕООД")).toBe("kafeshop");
    expect(brandKey("cafeshop.bg")).toBe("kafeshop");
    expect(brandKey("Shoes Ltd.")).toBe("shoes");
    expect(sameBrand("КАФЕШОП ООД", "Cafeshop.bg")).toBe(true);
    expect(sameBrand("Кафе Свят ЕООД", "Cafeshop.bg")).toBe(false);
    expect(brandKey("ТЕХНОПОЛИС БЪЛГАРИЯ")).toBe("tehnopolisbalgariya");
    expect(firstWordKey("ТЕХНОПОЛИС БЪЛГАРИЯ")).toBe(brandKey("technopolis.bg"));
    expect(firstWordKey("EMAG INTERNATIONAL OOD")).toBe("emag");
    // Too short to trust.
    expect(sameBrand("AB", "ab.bg")).toBe(false);
  });

  it("knows when an ad points at the site", () => {
    expect(pointsTo("www.shoes.bg/sale", "shoes.bg")).toBe(true);
    expect(pointsTo("https://shop.shoes.bg/x", "shoes.bg")).toBe(true);
    expect(pointsTo("https://bestshoes.bg/", "shoes.bg")).toBe(false);
    expect(pointsTo(undefined, "shoes.bg")).toBe(false);
  });
});

describe("Bing ads from Microsoft's Ad Library", () => {
  const calls: string[] = [];
  const fakeFetch = (async (url: string) => {
    calls.push(url);
    const u = new URL(url);
    if (u.pathname.endsWith("/Advertisers")) {
      return json({ value: [
        { AdvertiserId: 11, AdvertiserName: "Агенция Реклами ООД", AdvertiserCountry: "BG" },
        { AdvertiserId: 22, AdvertiserName: "Кафешоп ЕООД", AdvertiserCountry: "BG" },
      ] });
    }
    if (u.searchParams.get("advertiserId") === "22") {
      return json([{ AdId: 501, Title: "Кафе на зърна", Description: "Безплатна доставка над 50 €", DisplayUrl: "kafeshop.example/kafe", DestinationUrl: "https://kafeshop.example/kafe" }]);
    }
    // The agency runs ads for many sites: only the one for this site is kept.
    return json([
      { AdId: 601, Title: "Друг клиент", DisplayUrl: "other.example", DestinationUrl: "https://other.example/" },
      { AdId: 602, Title: "Капсули", DisplayUrl: "www.kafeshop.example/kapsuli" },
    ]);
  }) as unknown as typeof fetch;

  it("finds the advertiser by name, keeps the site's ads, and asks for Bulgaria only", async () => {
    calls.length = 0;
    const r = await collectBingAds({ host: "kafeshop.example", name: "Кафешоп", fetchImpl: fakeFetch, now });
    expect(r.status).toBe("ok");
    expect(r.active.map((a) => a.id).sort()).toEqual(["501", "602"]);
    expect(r.active.find((a) => a.id === "501")).toMatchObject({
      source: "bing", pageName: "Кафешоп ЕООД", title: "Кафе на зърна", text: "Безплатна доставка над 50 €",
      caption: "kafeshop.example/kafe", libraryUrl: "https://adlibrary.ads.microsoft.com/ad/501",
    });
    const adCalls = calls.filter((c) => c.includes("/Ads?")).map((c) => new URL(c).searchParams);
    expect(adCalls.every((p) => p.get("countryCodes") === "26" && p.get("startDate") === "2026-12-07" && p.get("endDate") === "2026-12-14")).toBe(true);
  });

  it("says so when the library fails, and can be switched off", async () => {
    const down = (async () => json({}, 503)) as unknown as typeof fetch;
    expect(await collectBingAds({ host: "kafeshop.example", name: "Кафешоп", fetchImpl: down, now })).toMatchObject({ status: "error", active: [] });
    vi.stubEnv("BING_ADS_ENABLED", "0");
    expect(await collectBingAds({ host: "kafeshop.example", name: "Кафешоп", fetchImpl: fakeFetch, now })).toMatchObject({ status: "skipped" });
  });
});

const row = (extra: Partial<GoogleRow> = {}): GoogleRow => ({
  advertiser_id: "AR1", name: "Кафешоп ЕООД", legal: "КАФЕШОП ЕООД", creative_id: "CR1",
  url: "https://adstransparency.google.com/advertiser/AR1/creative/CR1", format: "TEXT", topic: "Food & Groceries",
  first_shown: "2026-11-01", last_shown: "2026-12-12", surfaces: "SEARCH,SHOPPING", ...extra,
});

describe("Google ads from the Ads Transparency Center data in BigQuery", () => {
  it("sorts rows to sites by advertiser ID, else by name", () => {
    const rows = [row(), row({ creative_id: "CR2", advertiser_id: "AR9", name: "Обувки Плюс", legal: "Обувки Плюс АД" })];
    const out = assign([
      { host: "cafeshop.example", name: "Cafeshop" },
      { host: "shoes.example", name: "Shoes", advertiserIds: ["AR9"] },
      { host: "none.example", name: "Нищо" },
    ], rows, new Date(now).toISOString());
    expect(out["cafeshop.example"].active.map((a) => a.id)).toEqual(["CR1"]);
    expect(out["shoes.example"].active.map((a) => a.id)).toEqual(["CR2"]);
    expect(out["none.example"]).toMatchObject({ status: "ok", active: [] });
    expect(toAd(row())).toMatchObject({
      source: "google", format: "text", caption: "Food & Groceries", platforms: ["search", "shopping"], startedAt: "2026-11-01",
      libraryUrl: "https://adstransparency.google.com/advertiser/AR1/creative/CR1?region=BG",
    });
  });

  it("reads every site in one query, after a dry run within the cap", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const key = JSON.stringify({ client_email: "reader@demo.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }), project_id: "demo" });
    const bodies: Record<string, unknown>[] = [];
    const fakeFetch = (async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://oauth2.googleapis.com/")) return json({ access_token: "t" });
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      bodies.push(body);
      if (body.dryRun) return json({ totalBytesProcessed: String(40e9) });
      if (init?.method === "POST") {
        return json({ jobComplete: true, jobReference: { jobId: "j1", location: "US" }, pageToken: "p2",
          schema: { fields: Object.keys(row()).map((name) => ({ name })) }, rows: [{ f: Object.values(row()).map((v) => ({ v })) }] });
      }
      expect(new URL(url).searchParams.get("pageToken")).toBe("p2");
      return json({ jobComplete: true, jobReference: { jobId: "j1" }, rows: [{ f: Object.values(row({ creative_id: "CR3" })).map((v) => ({ v })) }] });
    }) as unknown as typeof fetch;

    const out = await collectGoogleAds([{ host: "cafeshop.example", name: "Cafeshop" }, { host: "x.example", name: "X Store" }], { serviceAccount: key, fetchImpl: fakeFetch, now });
    expect(out["cafeshop.example"]).toMatchObject({ status: "ok" });
    expect(out["cafeshop.example"].active.map((a) => a.id).sort()).toEqual(["CR1", "CR3"]);
    expect(bodies).toHaveLength(3);
    const real = bodies[1] as { maximumBytesBilled: string; queryParameters: { name: string; parameterValue: { value?: string; arrayValues?: { value: string }[] } }[] };
    expect(real.maximumBytesBilled).toBe(String(100e9));
    expect(real.queryParameters.find((p) => p.name === "since")!.parameterValue.value).toBe("2026-12-04");
    expect(real.queryParameters.find((p) => p.name === "keys")!.parameterValue.arrayValues!.map((v) => v.value)).toContain("kafeshop");

    const tooBig = (async (url: string) => url.startsWith("https://oauth2") ? json({ access_token: "t" }) : json({ totalBytesProcessed: String(500e9) })) as unknown as typeof fetch;
    const refused = await collectGoogleAds([{ host: "cafeshop.example", name: "Cafeshop" }], { serviceAccount: key, fetchImpl: tooBig, now });
    expect(refused["cafeshop.example"]).toMatchObject({ status: "error" });
    expect(refused["cafeshop.example"].error).toContain("500 GB");
    expect(JSON.stringify(refused)).not.toContain("PRIVATE KEY");
  });

  it("matches big Bulgarian advertisers by the first word of their company name", () => {
    // Real names from Google's data, 16 Dec 2026.
    const keys = (host: string) => new Set(targetKeys({ host, name: host }));
    expect(nameMatches({ name: "EMAG INTERNATIONAL OOD", legal: "EMAG INTERNATIONAL OOD", location: "BG" }, keys("emag.bg"))).toBe(true);
    expect(nameMatches({ name: "ТЕХНОПОЛИС БЪЛГАРИЯ", legal: "ТЕХНОПОЛИС БЪЛГАРИЯ", location: "BG" }, keys("technopolis.bg"))).toBe(true);
    expect(nameMatches({ name: "Ozone Entertainment JSC", legal: "Ozone Entertainment JSC", location: "BG" }, keys("ozone.bg"))).toBe(true);
    // Namesakes registered abroad are not counted.
    expect(nameMatches({ name: "Ozone for Life LLC", legal: "Ozone for Life LLC", location: "US" }, keys("ozone.bg"))).toBe(false);
    expect(nameMatches({ name: "EMAG RETAIL SRL", legal: "EMAG RETAIL SRL", location: "RO" }, keys("emag.bg"))).toBe(false);
    expect(nameMatches({ name: "ОЗОН 3 ЕООД", legal: "ОЗОН 3 ЕООД", location: "BG" }, keys("ozone.bg"))).toBe(false);
    expect(googleAdsSql()).toContain("advertiser_location = 'BG'");
  });

  it("is skipped without a key", async () => {
    expect((await collectGoogleAds([{ host: "a.example", name: "A" }]))["a.example"]).toMatchObject({ status: "skipped" });
  });

  it("filters to Bulgaria and the name keys in SQL", () => {
    const sql = googleAdsSql();
    expect(sql).toContain("google_ads_transparency_center.creative_stats");
    expect(sql).toContain("r.region_code = @region");
    expect(sql).toContain("IN UNNEST(@keys)");
    expect(sql).toContain("TRANSLATE(");
  });
});

describe("Google and Bing ads in changes, the app and the report", () => {
  const g: Ad = toAd(row());
  const b: Ad = { source: "bing", id: "501", pageName: "Кафешоп ЕООД", title: "Кафе на зърна", text: "Безплатна доставка", platforms: ["bing"], libraryUrl: "https://adlibrary.ads.microsoft.com/ad/501" };

  it("reports new and stopped ads per platform, without quoting Google's format as text", () => {
    const before = company({ googleAds: snap([]), bingAds: snap([]) });
    const after = company({ googleAds: snap([g]), bingAds: snap([b]) });
    const changes = diffAds(before, after);
    expect(changes).toEqual([
      { kind: "ad_started", source: "google", host: after.host, after: undefined, url: g.libraryUrl, ad: { caption: g.caption, format: "text", platforms: ["search", "shopping"], startedAt: "2026-11-01" } },
      { kind: "ad_started", source: "bing", host: after.host, after: b.text, url: b.libraryUrl, ad: { title: b.title, platforms: ["bing"] } },
    ]);
    expect(diffAds(after, company({ googleAds: snap([], "error"), bingAds: snap([]) }))).toMatchObject([{ kind: "ad_stopped", source: "bing" }]);
  });

  it("names the platform in the app's change text", async () => {
    const text = await loadChangeText();
    expect(text.describeChange({ kind: "ad_started", source: "google" }, "bg")).toBe("Нова реклама в Google");
    expect(text.describeChange({ kind: "ad_stopped", source: "bing", before: "Кафе" }, "en")).toContain("Ad stopped on Bing");
    expect(text.describeChange({ kind: "ad_started", after: "Кафе" }, "en")).toBe("New ad: “Кафе”");
  });

  it("adds Google and Bing sections to the report", () => {
    const rival = facts(company({ ads: snap([]), googleAds: snap([g]), bingAds: snap([b]) }));
    const self = facts({ ...company({ ads: snap([]) }), host: "me.example", name: "Аз", role: "self" });
    const html = renderReport({ branding: DEFAULT_BRANDING, generatedAt: new Date(now), self, rivals: [rival], actions: [], changes: [], matches: [], suggestions: [] });
    expect(html).toContain("<h2>Реклами в Google</h2>");
    expect(html).toContain("<h2>Реклами в Bing</h2>");
    expect(html).toContain("<th>Реклами в Google</th>");
    expect(html).toContain("виж в Google");
  });
});

describe("crawling", () => {
  it("keeps last week's Google ads between weekly reads and when a read fails", async () => {
    vi.stubEnv("BING_ADS_ENABLED", "0");
    const dir = await mkdtemp(join(tmpdir(), "compspy-search-ads-"));
    tempDirs.push(dir);
    const store = new FileStore(dir);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html><title>Кафешоп</title></html>", { headers: { "content-type": "text/html" } })));
    const g = toAd(row());
    const first = await refreshCompany("kafeshop.example", "rival", { store, maxAgeHours: 0, aiMaxAgeDays: 0, maxProductPages: 0, recheckMs: 0, googleAds: { "kafeshop.example": snap([g]) } });
    expect(first.company.googleAds?.active).toHaveLength(1);
    const between = await refreshCompany("kafeshop.example", "rival", { store, maxAgeHours: 0, aiMaxAgeDays: 0, maxProductPages: 0, recheckMs: 0 });
    expect(between.company.googleAds?.active).toHaveLength(1);
    const failed = await refreshCompany("kafeshop.example", "rival", { store, maxAgeHours: 0, aiMaxAgeDays: 0, maxProductPages: 0, recheckMs: 0, googleAds: { "kafeshop.example": snap([], "error") } });
    expect(failed.company.googleAds).toMatchObject({ status: "ok", active: [{ id: "CR1" }] });
    expect(await store.changesSince("kafeshop.example")).not.toContainEqual(expect.objectContaining({ kind: "ad_stopped" }));
  });

  it("reads Google only on the weekday, for sites not read lately", async () => {
    const store = { latest: vi.fn(async (host: string) => host === "fresh.example" ? company({ host, googleAds: snap([]) }) : undefined) };
    const log = vi.fn();
    expect(await weeklyGoogleAds(["a.example"], store as never, { now: () => now } as never, log)).toBeUndefined(); // no key
    vi.stubEnv("GOOGLE_ADS_SERVICE_ACCOUNT", "{}");
    expect(await weeklyGoogleAds(["a.example"], store as never, { now: () => now + 86_400_000 } as never, log)).toBeUndefined(); // Tuesday
    expect(await weeklyGoogleAds(["fresh.example"], store as never, { now: () => now } as never, log)).toBeUndefined(); // read today
    const out = await weeklyGoogleAds(["a.example", "fresh.example"], store as never, { now: () => now } as never, log);
    // The key is not a real one, so the read fails, but only the stale site was asked for.
    expect(Object.keys(out!)).toEqual(["a.example"]);
    expect(out!["a.example"].status).toBe("error");
  });
});

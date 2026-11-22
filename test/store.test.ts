import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { collectMetaAds } from "../src/collect/meta-ads.js";
import { refreshCompany } from "../src/engine.js";
import { FileStore } from "../src/store.js";
import type { CompanySnapshot } from "../src/types.js";

const company = (host: string, fetchedAt: string): CompanySnapshot => ({
  host, name: host, role: "rival",
  website: { url: `https://${host}/`, fetchedAt, ok: true, headings: [], promos: [], productSource: "none", products: [] },
});

afterEach(() => vi.unstubAllGlobals());

describe("shared, diff-only storage", () => {
  it("keeps only the latest crawl plus a change log, and serves each customer what they haven't seen", async () => {
    const store = new FileStore(await mkdtemp(join(tmpdir(), "compspy-")));
    await store.save(company("r.bg", "2026-11-01T00:00:00Z"), [{ kind: "price_down", host: "r.bg", pct: -0.1 }]);
    await store.save(company("r.bg", "2026-11-08T00:00:00Z"), [{ kind: "promo_added", host: "r.bg", after: "-20%" }]);
    expect((await store.latest("r.bg"))!.website.fetchedAt).toBe("2026-11-08T00:00:00Z");
    expect((await store.changesSince("r.bg")).map((c) => c.kind)).toEqual(["price_down", "promo_added"]);
    expect((await store.changesSince("r.bg", "2026-11-05T00:00:00Z")).map((c) => c.kind)).toEqual(["promo_added"]);
    await store.saveCustomer("me.bg", { lastReportAt: "2026-11-08T00:00:00Z", rivals: ["r.bg"] });
    expect(await store.customer("me.bg")).toEqual({ lastReportAt: "2026-11-08T00:00:00Z", rivals: ["r.bg"] });
    expect(await store.customer("new.bg")).toEqual({ rivals: [] });
  });

  it("reuses a fresh crawl instead of fetching the site again", async () => {
    const store = new FileStore(await mkdtemp(join(tmpdir(), "compspy-")));
    await store.save(company("r.bg", new Date().toISOString()), []);
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const r = await refreshCompany("https://www.r.bg/", "rival", { store });
    expect(r.crawled).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("Meta token expiry", () => {
  it("explains how to renew an expired token", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { message: "Session has expired", code: 190 } })));
    const r = await collectMetaAds({ token: "T", host: "x.bg", searchTerms: "x" });
    expect(r.error).toMatch(/npm run meta-token/);
  });
});

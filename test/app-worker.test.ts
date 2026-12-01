import { describe, expect, it, vi } from "vitest";
import { AppStore, appDb, type AppProject, type TrackedSite } from "../src/app-store.js";
import { brokenSetup, buildAlertEmail, changeLink, feedPagesFor, loadChangeText, runApp } from "../src/app-worker.js";

const project = (over: Partial<AppProject> = {}): AppProject => ({
  id: "11111111-2222-3333-4444-555555555555",
  account_id: "a1",
  site: "moyat.bg",
  name: null,
  city: null,
  prepared_for: null,
  emails: ["ana@moyat.bg"],
  created_at: "2026-11-20T08:00:00Z",
  last_report_at: null,
  reported_rivals: [],
  last_alert_at: null,
  summary_at: null,
  rivals: ["rival.bg"],
  plan: "spy",
  same_day_alerts: false,
  rival_suggestions: false,
  white_label: false,
  branding: {},
  kind: "business",
  lang: "bg",
  member_ids: ["u1"],
  needs_update: true,
  report_due: true,
  ...over,
});

const facts = (host: string) => ({ host, name: host, ok: true, productCount: 3, productSource: "shopify", onSaleCount: 0, promos: [], ads: { status: "ok", count: 0, latest: [] } });

function setup(sites: TrackedSite[], projects: AppProject[], changes: Record<string, any[]> = {}) {
  const finished: [string, any][] = [];
  const mails: any[] = [];
  const pushes: any[] = [];
  const db = {
    pending: vi.fn(async () => 1),
    trackedSites: vi.fn(async () => sites),
    projects: vi.fn(async () => projects),
    latest: vi.fn(async () => undefined),
    saveSite: vi.fn(async () => null),
    changesSince: vi.fn(async (host: string) => changes[host] ?? []),
    finishProject: vi.fn(async (id: string, r: any) => void finished.push([id, r])),
    pushTargets: vi.fn(async () => [{ user_id: "u1", endpoint: "https://push.example/1", p256dh: "k", auth: "a", lang: "bg" as const }]),
    dropPush: vi.fn(async () => null),
  };
  const refresh = vi.fn(async () => ({ company: {} as any, crawled: true }));
  const runSnapshot = vi.fn(async (opts: any) => ({
    html: `<html>${opts.site}</html>`,
    changes: [{ kind: "price_down", host: "rival.bg" }],
    firstRun: true,
    snapshot: { createdAt: "2026-11-23T05:00:00Z", self: { host: opts.site } },
    actions: [{ priority: 90, text: "Направете нещо" }],
    matches: [],
    self: facts(opts.site),
    rivals: opts.rivals.map(facts),
    suggestions: [{ name: "Near", website: "https://near.bg" }],
  })) as any;
  const fetchImpl = vi.fn(async (_url: string, init: any) => {
    mails.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ id: "m1" }));
  }) as unknown as typeof fetch;
  const push = vi.fn(async (_t: any, msg: any) => {
    pushes.push(msg);
    return "ok" as const;
  });
  const lines: string[] = [];
  const deps = {
    db: db as any,
    mail: { apiKey: "k", from: "CompSpy <doklad@mail.compspy.com>" },
    push,
    runSnapshot,
    refresh: refresh as any,
    fetchImpl,
    log: (l: string) => void lines.push(l),
    now: () => Date.parse("2026-11-23T05:10:00Z"),
  };
  return { deps, db, refresh, runSnapshot, finished, mails, pushes, lines };
}

const check = (id: string, ok: boolean | undefined) => ({ id, ok, points: ok ? 10 : 0, max: 10 }) as any;

describe("AI setup alerts", () => {
  it("finds only the checks our files fix that went from passing to failing", () => {
    const before = [check("crawlers", true), check("llms_txt", true), check("org_schema", false), check("sitemap", true)];
    const after = [check("crawlers", false), check("llms_txt", undefined), check("org_schema", false), check("sitemap", false)];
    expect(brokenSetup(before, after)).toEqual(["crawlers"]);
    expect(brokenSetup(null, after)).toEqual([]);
    expect(brokenSetup(before, undefined)).toEqual([]);
  });

  it("emails and pushes when the business's own AI setup broke since the last check", async () => {
    const t = setup([], [project({ report_due: false, summary_at: "2026-11-22T05:00:00Z" })]);
    (t.db as any).aiChecks = vi.fn(async () => [check("llms_txt", true)]);
    t.runSnapshot.mockImplementation(async (opts: any) => ({
      html: "", changes: [], firstRun: false, snapshot: { createdAt: "2026-11-23T05:00:00Z", self: { host: opts.site } },
      actions: [], matches: [], suggestions: [], rivals: [],
      self: { ...facts(opts.site), ai: { score: 50, checks: [check("llms_txt", false)] } },
    }));
    const r = await runApp(t.deps);
    expect(r.alerts).toBe(1);
    expect(t.mails[0].subject).toContain("AI настройката на moyat.bg");
    expect(t.mails[0].text).toContain("llms.txt");
    expect(t.pushes[0].url).toContain("#/ai");
  });

  it("CompSpy AI plans get no weekly price report and no rival alerts", async () => {
    const t = setup([], [project({ plan: "ai_basic", same_day_alerts: true })], { "rival.bg": [{ kind: "price_down", host: "rival.bg", at: "2026-11-23T04:00:00Z", data: {} }] });
    const r = await runApp(t.deps);
    expect(r).toMatchObject({ updated: 1, reports: 0, alerts: 0 });
    expect(t.finished[0][1].reportHtml).toBeUndefined();
    expect(t.mails).toHaveLength(0);
  });
});

describe("customer app job", () => {
  it("crawls only due sites, once each, with the plan's product limit", async () => {
    const t = setup(
      [
        { host: "rival.bg", crawls_per_day: 2, max_products: 2000, due: true },
        { host: "fresh.bg", crawls_per_day: 1, max_products: 200, due: false },
      ],
      [],
    );
    const r = await runApp(t.deps);
    expect(r.crawled).toBe(1);
    expect(t.refresh).toHaveBeenCalledTimes(1);
    expect(t.refresh.mock.calls[0][0]).toBe("rival.bg");
    expect(t.refresh.mock.calls[0][2]).toMatchObject({ maxAgeHours: 0, maxProducts: 2000, maxFeedPages: 20 });
  });

  it("sends the first report, stores it and the dashboard, and pushes a notice", async () => {
    const t = setup([], [project()]);
    const r = await runApp(t.deps);
    expect(r).toMatchObject({ updated: 1, reports: 1, failed: 0 });
    expect(t.runSnapshot.mock.calls[0][0]).toMatchObject({ maxAgeHours: 24 * 365, reuseFailed: true, saveState: false, suggestRivals: false, autoRivals: 0 });
    const [id, res] = t.finished[0];
    expect(id).toBe(project().id);
    expect(res.reportHtml).toContain("moyat.bg");
    expect(res.reportAt).toBe("2026-11-23T05:00:00Z");
    expect(res.reportRivals).toEqual(["rival.bg"]);
    expect(res.summary.actions[0].text).toBe("Направете нещо");
    expect(res.summary.suggestions).toEqual([]);
    expect(t.mails).toHaveLength(1);
    expect(t.mails[0].to).toEqual(["ana@moyat.bg"]);
    expect(t.pushes[0].title).toContain("Седмичният доклад");
  });

  it("only refreshes the dashboard when no report is due", async () => {
    const t = setup([], [project({ report_due: false, summary_at: "2026-11-22T05:00:00Z", last_report_at: "2026-11-20T05:00:00Z" })]);
    await runApp(t.deps);
    expect(t.finished[0][1].reportHtml).toBeUndefined();
    expect(t.finished[0][1].summary.since).toBe("2026-11-20T05:00:00Z");
    expect(t.mails).toHaveLength(0);
    expect(t.pushes).toHaveLength(0);
  });

  it("sends Spy Plus same-day alerts for price, stock and ad changes only", async () => {
    const t = setup([], [project({ plan: "spy_plus", same_day_alerts: true, rival_suggestions: true, report_due: false, summary_at: "x", lang: "en" })], {
      "rival.bg": [
        { kind: "price_down", host: "rival.bg", productName: "Bike", before: 549, after: 499, pct: -0.09, at: "2026-11-23T05:00:00Z" },
        { kind: "title_changed", host: "rival.bg", before: "a", after: "b", at: "2026-11-23T05:00:00Z" },
      ],
    });
    const r = await runApp(t.deps);
    expect(r.alerts).toBe(1);
    expect(t.db.changesSince).toHaveBeenCalledWith("rival.bg", "2026-11-20T08:00:00Z");
    expect(t.mails).toHaveLength(1);
    expect(t.mails[0].subject).toBe("1 rival change today · moyat.bg");
    expect(t.mails[0].text).toContain("Bike");
    expect(t.mails[0].text).not.toContain("title");
    expect(t.pushes[0].title).toBe("1 rival change");
    expect(t.finished[0][1].alertAt).toBe("2026-11-23T05:10:00.000Z");
  });

  it("uses agency branding for white-label reports", async () => {
    const t = setup([], [project({ white_label: true, branding: { name: "Агенция Х", accent: "#ff0000" }, prepared_for: "Клиент" })]);
    await runApp(t.deps);
    expect(t.runSnapshot.mock.calls[0][0].branding).toEqual({ name: "Агенция Х", accent: "#ff0000", preparedFor: "Клиент" });
    expect(t.mails[0].from).toBe("Агенция Х <doklad@mail.compspy.com>");
  });

  it("keeps going when one project fails, and hides its site and emails in the log", async () => {
    const t = setup([], [project({ id: "bad00000-0000", site: "secret.bg" }), project({ id: "good0000-0000" })]);
    t.runSnapshot.mockImplementationOnce(async () => {
      throw new Error("cannot reach secret.bg for ana@moyat.bg");
    });
    const r = await runApp(t.deps);
    expect(r).toMatchObject({ updated: 1, failed: 1 });
    const line = t.lines.find((l) => l.includes("failed:"))!;
    expect(line).toContain("bad00000");
    expect(line).not.toContain("secret.bg");
    expect(line).not.toContain("ana@moyat.bg");
  });

  it("drops push subscriptions the browser says are gone", async () => {
    const t = setup([], [project()]);
    t.deps.push = vi.fn(async () => "gone" as const);
    await runApp(t.deps);
    expect(t.db.dropPush).toHaveBeenCalledWith("https://push.example/1");
  });
});

describe("app store", () => {
  it("limits a first report to the last week of changes and reads project state", async () => {
    const db = { latest: vi.fn(), saveSite: vi.fn(), changesSince: vi.fn(async () => []) };
    const s = new AppStore(db as any, undefined, () => Date.parse("2026-11-23T00:00:00Z")).forProject({ last_report_at: null, reported_rivals: ["a.bg"] });
    await s.changesSince("a.bg");
    expect(db.changesSince).toHaveBeenCalledWith("a.bg", "2026-11-16T00:00:00.000Z");
    expect(await s.customer()).toEqual({ lastReportAt: undefined, rivals: ["a.bg"] });
  });

  it("calls the database functions with the secret key", async () => {
    const calls: [string, any][] = [];
    const f = vi.fn(async (url: string, init: any) => {
      calls.push([url, init]);
      return new Response("[]");
    }) as unknown as typeof fetch;
    const db = appDb("https://x.supabase.co/", "sb_secret_abc", f);
    await db.trackedSites();
    await db.changesSince("a.bg", "2026-11-01T00:00:00Z");
    expect(calls[0][0]).toBe("https://x.supabase.co/rest/v1/rpc/app_tracked_sites");
    expect(calls[0][1].headers.apikey).toBe("sb_secret_abc");
    expect(calls[0][1].headers.authorization).toBeUndefined();
    expect(calls[1][0]).toContain("/site_changes?host=eq.a.bg&at=gt.2026-11-01T00%3A00%3A00Z");
  });
});

describe("alert wording", () => {
  it("writes Bulgarian alerts with the shared wording", async () => {
    const text = await loadChangeText();
    const m = buildAlertEmail(
      [{ kind: "out_of_stock", host: "r.bg", productName: "Тротинетка", at: "x" } as any],
      project(),
      text,
      "https://compspy.com/app/",
    );
    expect(m.subject).toBe("1 промяна при конкурентите днес · moyat.bg");
    expect(m.text).toContain("r.bg: „Тротинетка“ е изчерпан");
    expect(m.html).toContain("https://compspy.com/app/#/changes");
  });

  it("links each alert line to its change in the app when the id is known", async () => {
    const text = await loadChangeText();
    const m = buildAlertEmail(
      [{ id: 42, kind: "ad_started", host: "r.bg", after: "Нова кухня", at: "x" } as any],
      project(),
      text,
      "https://compspy.com/app/",
    );
    expect(m.html).toContain('href="https://compspy.com/app/#/changes?open=42"');
    expect(changeLink("https://compspy.com/app/", {})).toBe("https://compspy.com/app/#/changes");
  });

  it("feed pages follow the product limit", () => {
    expect(feedPagesFor(200)).toBe(2);
    expect(feedPagesFor(2000)).toBe(20);
  });
});

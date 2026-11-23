import { describe, expect, it, vi } from "vitest";
import { MAX_ATTEMPTS, runFreeChecks, supabaseRpc, type FreeCheckLead } from "../src/free-checks.js";

const lead = (over: Partial<FreeCheckLead> = {}): FreeCheckLead => ({
  id: "0f1e2d3c-aaaa-bbbb-cccc-000000000001",
  site: "primer.bg",
  rivals: ["rival1.bg", "rival2.bg"],
  email: "ivan@primer.bg",
  lang: "bg",
  company: "Пример ЕООД",
  snapshot_attempts: 1,
  ...over,
});

function setup(leads: FreeCheckLead[], snapshot: () => Promise<unknown> = async () => ({}), mailOk = true) {
  const finished: [string, string | null][] = [];
  const mails: any[] = [];
  const lines: string[] = [];
  const runSnapshot = vi.fn(async (opts: any) => {
    await snapshot();
    return { html: `<html>${opts.site}</html>`, changes: [], firstRun: true, snapshot: { createdAt: "2026-11-22T21:00:00Z", self: { host: opts.site } } } as any;
  });
  const fetchImpl = vi.fn(async (_url: string, init: any) => {
    mails.push(JSON.parse(init.body));
    return mailOk ? new Response(JSON.stringify({ id: "m1" })) : new Response("bad", { status: 422 });
  }) as unknown as typeof fetch;
  const deps = {
    db: { claim: vi.fn(async () => leads), finish: vi.fn(async (id: string, err: string | null) => void finished.push([id, err])) },
    mail: { apiKey: "k", from: "CompSpy <doklad@mail.compspy.com>", replyTo: "hello@compspy.com" },
    notifyEmail: "owner@example.com",
    runSnapshot,
    toPdf: vi.fn(async () => {
      throw new Error("no browser");
    }),
    log: (l: string) => void lines.push(l),
    fetchImpl,
  };
  return { deps, finished, mails, lines, runSnapshot };
}

describe("free checks", () => {
  it("runs the snapshot with the visitor's rivals, emails it in their language and marks it sent", async () => {
    const { deps, finished, mails, runSnapshot } = setup([lead({ lang: "en" })]);
    expect(await runFreeChecks(deps)).toEqual({ sent: 1, failed: 0 });
    expect(runSnapshot.mock.calls[0][0]).toMatchObject({ site: "primer.bg", rivals: ["rival1.bg", "rival2.bg"] });
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: ["ivan@primer.bg"], from: "CompSpy <doklad@mail.compspy.com>", reply_to: "hello@compspy.com" });
    expect(mails[0].subject).toBe("Your free competitor check: primer.bg");
    // The PDF failed, so the HTML report is attached instead.
    expect(mails[0].attachments[0].filename).toBe("primer.bg-2026-11-22.html");
    expect(finished).toEqual([[lead().id, null]]);
  });

  it("writes the email in Bulgarian by default", async () => {
    const { deps, mails } = setup([lead()]);
    await runFreeChecks(deps);
    expect(mails[0].subject).toBe("Вашата безплатна проверка на конкурентите: primer.bg");
  });

  it("records a failure for a later retry, and tells the owner after the last try", async () => {
    const boom = async () => {
      throw new Error("site down for ivan@primer.bg");
    };
    const first = setup([lead()], boom);
    expect(await runFreeChecks(first.deps)).toEqual({ sent: 0, failed: 1 });
    expect(first.finished).toEqual([[lead().id, "site down for [email]"]]);
    expect(first.mails).toHaveLength(0);

    const last = setup([lead({ snapshot_attempts: MAX_ATTEMPTS })], boom);
    await runFreeChecks(last.deps);
    expect(last.mails).toHaveLength(2);
    expect(last.mails[0]).toMatchObject({ to: ["ivan@primer.bg"], subject: "Безплатната проверка за primer.bg се бави" });
    expect(last.mails[0].text).toContain("до 2 работни дни");
    expect(last.mails[1]).toMatchObject({ to: ["owner@example.com"], subject: "Free check not sent: primer.bg" });
  });

  it("refuses a request without rivals, and keeps names and emails out of the log", async () => {
    vi.stubEnv("GITHUB_ACTIONS", "true");
    const { deps, finished, lines } = setup([lead({ rivals: [] }), lead({ id: "99999999-0000-0000-0000-000000000000" })], undefined, true);
    expect(await runFreeChecks(deps)).toEqual({ sent: 1, failed: 1 });
    expect(finished[0]).toEqual([lead().id, "no rivals given"]);
    vi.unstubAllEnvs();
    // The address is masked before anything else is printed, and appears nowhere else.
    expect(lines[0]).toBe("::add-mask::ivan@primer.bg");
    const rest = lines.filter((l) => !l.startsWith("::add-mask::")).join("\n");
    expect(rest).not.toContain("ivan@primer.bg");
    expect(rest).not.toContain("Пример");
    expect(rest).toContain("request 0f1e2d3c: failed");
    expect(rest).toContain("request 99999999: sent");
  });

  it("calls the Supabase functions with the secret key", async () => {
    const calls: any[] = [];
    const fetchImpl = vi.fn(async (url: string, init: any) => {
      calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return new Response(url.endsWith("claim_free_checks") ? "[]" : "");
    }) as unknown as typeof fetch;
    const db = supabaseRpc("https://abc.supabase.co/", "sb_secret_x", fetchImpl);
    expect(await db.claim(5)).toEqual([]);
    await db.finish("id1", null);
    expect(calls.map((c) => c.url)).toEqual([
      "https://abc.supabase.co/rest/v1/rpc/claim_free_checks",
      "https://abc.supabase.co/rest/v1/rpc/finish_free_check",
    ]);
    expect(calls[0].body).toEqual({ max_count: 5 });
    expect(calls[1].body).toEqual({ lead_id: "id1", error: null });
    expect(calls[0].headers.apikey).toBe("sb_secret_x");
  });
});

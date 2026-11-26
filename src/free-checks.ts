/**
 * Sends the free check that visitors request on compspy.com, with no one in the loop.
 *
 * The form (site/) stores each request in Supabase. After the visitor confirms their email, this job
 * (run every 15 minutes by .github/workflows/free-checks.yml) claims waiting requests, runs a snapshot of
 * their site and rivals, emails the PDF, and marks the request as sent. A failed request is retried on
 * later runs, 3 tries in all; after the last one the visitor is told it's delayed and NOTIFY_EMAIL is told.
 *
 * The repository is public, so its run logs are too. Logs name a request only by the start of its ID,
 * and every email address is masked for GitHub before anything else happens.
 */
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type MailConfig, sendNotice, sendReportEmail } from "./email.js";
import type { RunOptions, RunResult } from "./engine.js";
import { FileStore } from "./store.js";

export interface FreeCheckLead {
  id: string;
  site: string;
  rivals: string[];
  email: string;
  lang: "bg" | "en";
  company: string;
  snapshot_attempts: number;
}

export const MAX_ATTEMPTS = 3;

/** The three database functions from supabase/migrations/20261122010000_free_check_delivery.sql. */
export function supabaseRpc(url: string, key: string, fetchImpl: typeof fetch = fetch) {
  const headers: Record<string, string> = { apikey: key, "content-type": "application/json" };
  if (key.startsWith("eyJ")) headers.authorization = `Bearer ${key}`; // older service_role JWT
  async function rpc<T>(fn: string, args: object): Promise<T> {
    const res = await fetchImpl(`${url.replace(/\/+$/, "")}/rest/v1/rpc/${fn}`, { method: "POST", headers, body: JSON.stringify(args) });
    const text = await res.text();
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${text.slice(0, 200)}`);
    return (text ? JSON.parse(text) : null) as T;
  }
  return {
    claim: (max: number) => rpc<FreeCheckLead[]>("claim_free_checks", { max_count: max }),
    finish: (id: string, error: string | null) => rpc<null>("finish_free_check", { lead_id: id, error }),
  };
}

export interface FreeCheckDeps {
  db: ReturnType<typeof supabaseRpc>;
  mail: MailConfig;
  notifyEmail?: string;
  runSnapshot: (opts: RunOptions) => Promise<RunResult>;
  /** Writes the PDF; when it fails the HTML report is attached instead. */
  toPdf?: (html: string, path: string) => Promise<void>;
  snapshotOptions?: Partial<RunOptions>;
  maxPerRun?: number;
  log?: (line: string) => void;
  fetchImpl?: typeof fetch;
}

/** Shown in a public log, so never more than the start of the request's ID. */
const tag = (id: string) => `request ${id.slice(0, 8)}`;

/** Hides a value in GitHub Actions logs from here on. Outside Actions it prints nothing. */
export function maskForActions(value: string, out: (line: string) => void = console.log) {
  if (process.env.GITHUB_ACTIONS === "true" && value) out(`::add-mask::${value}`);
}

/** The visitor's AI readiness score and their best rival's, for the email text. */
export function aiScores(r: Partial<Pick<RunResult, "self" | "rivals">>): { aiScore?: number; aiBestRival?: number } {
  const rivals = (r.rivals ?? []).map((f) => f.ai?.score).filter((n): n is number => n !== undefined);
  return { aiScore: r.self?.ai?.score, aiBestRival: rivals.length ? Math.max(...rivals) : undefined };
}

/** Runs every waiting free check once. Returns how many were sent and how many failed. */
export async function runFreeChecks(deps: FreeCheckDeps): Promise<{ sent: number; failed: number }> {
  const log = deps.log ?? console.log;
  const leads = await deps.db.claim(deps.maxPerRun ?? 5);
  for (const lead of leads) maskForActions(lead.email, log);
  log(`${leads.length} free check(s) to send.`);
  let sent = 0;
  let failed = 0;
  const dir = await mkdtemp(join(tmpdir(), "free-checks-"));

  for (const lead of leads) {
    try {
      if (!lead.rivals?.length) throw new Error("no rivals given");
      // A fresh store per request: the free check is a first snapshot, and nothing personal is kept on disk.
      const store = new FileStore(join(dir, lead.id));
      // Free: the AI score only. The diagnosis, the fixes and the add-ons are in the app (trial or paid plan).
      const r = await deps.runSnapshot({ ...deps.snapshotOptions, site: lead.site, rivals: lead.rivals, store, aiScoreOnly: true });
      const date = r.snapshot.createdAt.slice(0, 10);
      const base = join(dir, `${lead.id}.html`);
      await mkdir(dir, { recursive: true });
      await writeFile(base, r.html);
      let pdf: Buffer | undefined;
      if (deps.toPdf) {
        try {
          await deps.toPdf(r.html, base.replace(/\.html$/, ".pdf"));
          pdf = await readFile(base.replace(/\.html$/, ".pdf"));
        } catch (e) {
          log(`${tag(lead.id)}: PDF failed, sending HTML (${(e as Error).message.slice(0, 120)})`);
        }
      }
      await sendReportEmail(
        deps.mail,
        { to: lead.email, host: r.snapshot.self.host, date, html: r.html, pdf, freeCheck: { lang: lead.lang === "en" ? "en" : "bg", ...aiScores(r) } },
        deps.fetchImpl,
      );
      await deps.db.finish(lead.id, null);
      sent++;
      log(`${tag(lead.id)}: sent`);
    } catch (e) {
      failed++;
      const message = (e as Error).message.replaceAll(lead.email, "[email]").slice(0, 300);
      log(`${tag(lead.id)}: failed (try ${lead.snapshot_attempts} of ${MAX_ATTEMPTS}): ${message}`);
      await deps.db.finish(lead.id, message).catch((err) => log(`${tag(lead.id)}: could not record the failure: ${(err as Error).message}`));
      // After the last try, tell the visitor too, so nobody waits for a report that won't come.
      if (lead.snapshot_attempts >= MAX_ATTEMPTS) {
        const en = lead.lang === "en";
        await sendNotice(
          deps.mail,
          lead.email,
          en ? `Your free competitor check for ${lead.site} is delayed` : `Безплатната проверка за ${lead.site} се бави`,
          en
            ? `Hello,\n\nWe tried several times but couldn't prepare the free competitor check for ${lead.site}. This usually happens when a website doesn't respond or blocks automated visits.\n\nWe've been notified and will look at it by hand. We'll write to you within 2 working days, either with the report or to tell you what we couldn't check. You don't need to send the request again.\n\ncompspy`
            : `Здравейте,\n\nОпитахме няколко пъти, но не успяхме да изготвим безплатната проверка на конкурентите за ${lead.site}. Обикновено това става, когато някой сайт не отговаря или спира автоматичните посещения.\n\nУведомени сме и ще я прегледаме ръчно. Ще ви пишем до 2 работни дни, с доклада или с обяснение какво не успяхме да проверим. Не е нужно да пращате заявката отново.\n\ncompspy`,
          deps.fetchImpl,
        ).catch((err) => log(`${tag(lead.id)}: could not tell the visitor: ${(err as Error).message.replaceAll(lead.email, "[email]")}`));
      }
      if (lead.snapshot_attempts >= MAX_ATTEMPTS && deps.notifyEmail) {
        await sendNotice(
          deps.mail,
          deps.notifyEmail,
          `Free check not sent: ${lead.site}`,
          `The free check for ${lead.site} (${lead.company}) failed ${MAX_ATTEMPTS} times and won't be retried.\n\nLast error: ${message}\n\nRequest ID: ${lead.id}\nThe row is in Supabase, table leads. To try again, set snapshot_attempts to 0.`,
          deps.fetchImpl,
        ).catch((err) => log(`${tag(lead.id)}: could not notify: ${(err as Error).message}`));
      }
    }
  }
  return { sent, failed };
}

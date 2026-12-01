/**
 * The customer app's database (Supabase), as the background job sees it. Uses the project's secret key,
 * which only the GitHub Actions job has. The tables and functions are in supabase/migrations/20261123000000_app.sql.
 */
import { chatgptAdsCutoff, chatgptAdsEnabled } from "./ads.js";
import type { CustomerState, LoggedChange, Store } from "./store.js";
import type { AiCheck, Branding, Change, CompanySnapshot } from "./types.js";

export interface TrackedSite {
  host: string;
  crawls_per_day: number;
  max_products: number;
  due: boolean;
}

export interface AppProject {
  id: string;
  account_id: string;
  site: string;
  name: string | null;
  city: string | null;
  prepared_for: string | null;
  emails: string[];
  created_at: string;
  last_report_at: string | null;
  reported_rivals: string[];
  last_alert_at: string | null;
  summary_at: string | null;
  rivals: string[];
  plan: string;
  same_day_alerts: boolean;
  rival_suggestions: boolean;
  white_label: boolean;
  branding: Partial<Branding> | null;
  kind: "business" | "agency";
  lang: "bg" | "en";
  member_ids: string[];
  needs_update: boolean;
  report_due: boolean;
}

export interface PushTarget {
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  lang: "bg" | "en";
}

export interface ProjectResult {
  summary: unknown;
  reportHtml?: string;
  reportChanges?: number;
  reportRivals?: string[];
  reportAt?: string;
  alertAt?: string;
}

/** With no earlier report, a new customer's first report shows the last week of changes on rivals others already track. */
const FIRST_REPORT_DAYS = 7;
const MAX_CHANGES = 500;

export function appDb(url: string, key: string, fetchImpl: typeof fetch = fetch) {
  const base = `${url.replace(/\/+$/, "")}/rest/v1`;
  const headers: Record<string, string> = { apikey: key, "content-type": "application/json" };
  if (key.startsWith("eyJ")) headers.authorization = `Bearer ${key}`; // older service_role JWT

  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetchImpl(base + path, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
    const text = await res.text();
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${text.slice(0, 200)}`);
    return (text ? JSON.parse(text) : null) as T;
  }
  const rpc = <T>(fn: string, args: object = {}) => call<T>(`/rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });
  const enc = encodeURIComponent;

  return {
    pending: () => rpc<number>("app_pending"),
    trackedSites: () => rpc<TrackedSite[]>("app_tracked_sites"),
    projects: () => rpc<AppProject[]>("app_projects"),
    /** The business's own AI checks from the project's last summary, to spot a setup that broke since. */
    aiChecks: async (id: string) => {
      const rows = await call<{ checks: AiCheck[] | null }[]>(`/projects?id=eq.${enc(id)}&select=checks:summary->self->ai->checks`);
      return rows[0]?.checks ?? null;
    },
    latest: async (host: string) => {
      const rows = await call<{ latest: CompanySnapshot | null }[]>(`/sites?host=eq.${enc(host)}&select=latest`);
      return rows[0]?.latest ?? undefined;
    },
    saveSite: (c: CompanySnapshot, changes: Change[]) =>
      rpc<null>("app_save_site", {
        site_host: c.host,
        crawl: c,
        crawl_ok: c.website.ok,
        crawl_error: c.website.error ?? null,
        at: c.website.fetchedAt,
        changes,
      }),
    pruneChatgptAds: (now: number) =>
      call<null>(`/site_changes?data->>source=eq.chatgpt&at=lt.${enc(chatgptAdsCutoff(now))}`, { method: "DELETE" }),
    changesSince: async (host: string, since: string) => {
      const legacy = "data->>source.is.null,data->>source.neq.chatgpt";
      const filter = chatgptAdsEnabled() ? `${legacy},at.gte.${enc(chatgptAdsCutoff())}` : legacy;
      const rows = await call<{ id?: number; at: string; data: Change }[]>(
        `/site_changes?host=eq.${enc(host)}&at=gt.${enc(since)}&or=(${filter})&select=id,at,data&order=at.asc&limit=${MAX_CHANGES}`,
      );
      return rows.map((r) => ({ ...r.data, at: r.at, ...(r.id !== undefined ? { id: r.id } : {}) }) as LoggedChange);
    },
    finishProject: (id: string, r: ProjectResult) =>
      rpc<null>("app_finish_project", {
        project: id,
        new_summary: r.summary ?? null,
        report_html: r.reportHtml ?? null,
        report_changes: r.reportChanges ?? null,
        report_rivals: r.reportRivals ?? null,
        report_at: r.reportAt ?? null,
        alert_at: r.alertAt ?? null,
      }),
    pushTargets: (users: string[]) => rpc<PushTarget[]>("app_push_targets", { users }),
    dropPush: (endpoint: string) => rpc<null>("app_drop_push", { gone_endpoint: endpoint }),
  };
}

export type AppDb = ReturnType<typeof appDb>;

/**
 * The engine's Store on top of the app database. Sites and their changes are shared by everyone;
 * "customer" state is one project's, given here, and saved by the job itself (not by the engine).
 */
export class AppStore implements Store {
  constructor(
    private db: Pick<AppDb, "latest" | "saveSite" | "changesSince">,
    private project?: Pick<AppProject, "last_report_at" | "reported_rivals">,
    private now: () => number = Date.now,
  ) {}

  forProject(project: Pick<AppProject, "last_report_at" | "reported_rivals">) {
    return new AppStore(this.db, project, this.now);
  }

  latest(host: string) {
    return this.db.latest(host);
  }

  async save(company: CompanySnapshot, changes: Change[]): Promise<void> {
    await this.db.saveSite(company, changes);
  }

  changesSince(host: string, since?: string) {
    return this.db.changesSince(host, since ?? new Date(this.now() - FIRST_REPORT_DAYS * 86_400_000).toISOString());
  }

  async customer(): Promise<CustomerState> {
    return { lastReportAt: this.project?.last_report_at ?? undefined, rivals: this.project?.reported_rivals ?? [] };
  }

  async saveCustomer(): Promise<void> {
    /* the job records reports through finishProject */
  }
}

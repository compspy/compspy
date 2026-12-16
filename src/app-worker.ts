/**
 * The customer app's background job, run by .github/workflows/app.yml every 15 minutes.
 *
 *  1. Crawl every tracked website that is due, once, however many customers track it. Daily sites are read
 *     from 06:00 Sofia time, sites a Spy Plus customer tracks also from 14:00. Only changes are kept.
 *  2. Refresh the dashboard of every project whose sites were just read.
 *  3. Weekly: email each project its report (PDF), keep a copy for the app, and send a push notice.
 *  4. Spy Plus: email and push same-day alerts for rivals' price, stock and ad changes.
 *  5. Every paid plan: an alert when the business's own AI setup breaks (llms.txt gone, AI crawlers newly blocked,
 *     structured data gone), found by the weekly AI check. CompSpy AI plans (ai_*) get only this, no price reports.
 *
 * The repository is public, so the run logs are too: they show counts and the start of IDs only, and every
 * email address and website is masked before anything is printed.
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emailShell } from "./email-layout.js";
import { chatgptAdsEnabled, googleAdsEnabled, storedChatgptAd } from "./ads.js";
import { collectGoogleAds } from "./collect/google-ads.js";
import type { RunOptions, RunResult } from "./engine.js";
import { refreshCompany } from "./engine.js";
import type { AppDb, AppProject, ProjectResult, PushTarget } from "./app-store.js";
import { AppStore } from "./app-store.js";
import { forStorage } from "./collect/google-places.js";
import type { CompanyFacts } from "./compare.js";
import { type MailConfig, sendReportEmail } from "./email.js";
import { maskForActions } from "./free-checks.js";
import { mapLimit } from "./http.js";
import type { LoggedChange } from "./store.js";
import type { AiCheck } from "./types.js";

type Lang = "bg" | "en";
interface ChangeText {
  describeChange(c: object, lang?: Lang): string;
  ALERT_KINDS: Set<string>;
}

/** The same wording as the app: site/public/app/js/changes.js, loaded at run time (it lives outside src/). */
export async function loadChangeText(): Promise<ChangeText> {
  return (await import(new URL("../site/public/app/js/changes.js", import.meta.url).href)) as ChangeText;
}

export interface PushMessage {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

export interface AppDeps {
  db: Omit<AppDb, "pruneChatgptAds"> & Partial<Pick<AppDb, "pruneChatgptAds">>;
  mail?: MailConfig;
  /** Sends one web push. Resolves "gone" when the subscription no longer exists. */
  push?: (target: PushTarget, msg: PushMessage) => Promise<"ok" | "gone">;
  runSnapshot: (opts: RunOptions) => Promise<RunResult>;
  refresh?: typeof refreshCompany;
  toPdf?: (html: string, path: string) => Promise<void>;
  crawlOptions?: Partial<RunOptions>;
  appUrl?: string;
  log?: (line: string) => void;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/** Feed pages needed for a product limit (Shopify pages hold 250 products, WooCommerce 100). */
export const feedPagesFor = (maxProducts: number) => Math.max(1, Math.ceil(maxProducts / 100));

const tag = (id: string) => id.slice(0, 8);

/** Drops review texts (only IDs and stars are kept between runs) and trims lists for the dashboard. */
export function summaryFacts(f: CompanyFacts): CompanyFacts {
  return {
    ...f,
    reviews: forStorage(f.reviews),
    promos: f.promos.slice(0, 8),
    ads: { ...f.ads, latest: f.ads.latest.slice(0, 3) },
    ...(f.chatgptAds && { chatgptAds: { ...f.chatgptAds, latest: f.chatgptAds.latest.slice(0, 3).map(storedChatgptAd) } }),
    ...(f.googleAds && { googleAds: { ...f.googleAds, latest: f.googleAds.latest.slice(0, 3) } }),
    ...(f.bingAds && { bingAds: { ...f.bingAds, latest: f.bingAds.latest.slice(0, 3) } }),
  };
}

export function buildSummary(r: RunResult, p: AppProject) {
  return {
    generatedAt: r.snapshot.createdAt,
    since: p.last_report_at,
    self: summaryFacts(r.self),
    rivals: r.rivals.map(summaryFacts),
    actions: r.actions.slice(0, 8),
    matches: r.matches.slice(0, 60),
    changeCount: r.changes.length,
    suggestions: p.rival_suggestions
      ? r.suggestions.slice(0, 6).map((s) => ({ name: s.name, website: s.website, rating: s.rating, count: s.count }))
      : [],
  };
}

/** The AI checks our files and add-ons fix. When one of them goes from passing to failing, the setup broke. */
export const SETUP_CHECKS = ["crawlers", "llms_txt", "org_schema", "product_schema"] as const;

/** Checks that passed last time and fail now (a check that couldn't run either time is ignored). */
export function brokenSetup(before: AiCheck[] | null | undefined, after: AiCheck[] | null | undefined): string[] {
  if (!before?.length || !after?.length) return [];
  return SETUP_CHECKS.filter((id) => before.find((c) => c.id === id)?.ok === true && after.find((c) => c.id === id)?.ok === false);
}

/** CompSpy AI plans: AI visibility only, so no weekly price report and no rival alerts. */
export const aiOnlyPlan = (plan: string) => plan.startsWith("ai_");

const TEXT = {
  bg: {
    alertSubject: (n: number, site: string) => `${n} ${n === 1 ? "промяна" : "промени"} при конкурентите днес · ${site}`,
    alertIntro: (site: string) => `Ето какво се промени днес при конкурентите на ${site}:`,
    more: (n: number) => `и още ${n} в приложението`,
    open: "Отворете приложението",
    pushReport: (site: string) => `Седмичният доклад за ${site} е готов`,
    pushReportBody: (n: number) => (n ? `${n} ${n === 1 ? "промяна" : "промени"} при конкурентите за седмицата.` : "Вижте как стоите спрямо конкурентите."),
    pushAlert: (n: number) => `${n} ${n === 1 ? "промяна" : "промени"} при конкурентите`,
    setupSubject: (site: string) => `Нещо в AI настройката на ${site} спря да работи`,
    setupIntro: (site: string) => `Седмичната AI проверка на ${site} откри, че нещо, което работеше, вече не работи:`,
    setupOutro: "Отворете „AI видимост“ в приложението: там е какво да направите и готовите файлове.",
    setup: { crawlers: "AI ботовете вече са блокирани (robots.txt или защитна стена)", llms_txt: "файлът llms.txt вече не се отваря", org_schema: "данните за фирмата (Organization schema) липсват", product_schema: "данните за продуктите (Product schema) липсват" } as Record<string, string>,
  },
  en: {
    alertSubject: (n: number, site: string) => `${n} rival change${n === 1 ? "" : "s"} today · ${site}`,
    alertIntro: (site: string) => `Here is what changed at ${site}'s rivals today:`,
    more: (n: number) => `and ${n} more in the app`,
    open: "Open the app",
    pushReport: (site: string) => `Your weekly report for ${site} is ready`,
    pushReportBody: (n: number) => (n ? `${n} rival change${n === 1 ? "" : "s"} this week.` : "See how you compare with your rivals."),
    pushAlert: (n: number) => `${n} rival change${n === 1 ? "" : "s"}`,
    setupSubject: (site: string) => `Something in ${site}'s AI setup stopped working`,
    setupIntro: (site: string) => `The weekly AI check of ${site} found that something that worked no longer does:`,
    setupOutro: "Open “AI visibility” in the app for what to do and the ready-made files.",
    setup: { crawlers: "AI crawlers are now blocked (robots.txt or a firewall)", llms_txt: "llms.txt no longer opens", org_schema: "the company facts (Organization schema) are gone", product_schema: "the product facts (Product schema) are gone" } as Record<string, string>,
  },
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The app's changes screen, opened at one change when its id is known. */
export const changeLink = (appUrl: string, c: { id?: number | string }) =>
  c.id !== undefined && c.id !== null ? `${appUrl}#/changes?open=${encodeURIComponent(String(c.id))}` : `${appUrl}#/changes`;

export function buildAlertEmail(changes: LoggedChange[], p: AppProject, text: ChangeText, appUrl: string) {
  const t = TEXT[p.lang];
  const shown = changes.slice(0, 12);
  const lines = shown.map((c) => `${c.host}: ${text.describeChange(c, p.lang)}`);
  const more = changes.length > shown.length ? t.more(changes.length - shown.length) : "";
  const link = `${appUrl}#/changes`;
  const subject = t.alertSubject(changes.length, p.site);
  const plain = [t.alertIntro(p.site), "", ...lines.map((l) => `• ${l}`), more, "", `${t.open}: ${link}`].join("\n");
  const html = emailShell({
    lang: p.lang,
    width: 560,
    body: `<p style="margin:0 0 12px">${esc(t.alertIntro(p.site))}</p><ul style="margin:0 0 12px;padding-left:18px">
${lines.map((l, i) => `<li style="margin:0 0 6px"><a href="${esc(changeLink(appUrl, shown[i]))}" style="color:#0F2530">${esc(l)}</a></li>`).join("\n")}</ul>${more ? `<p style="margin:0 0 12px;color:#4B5E66">${esc(more)}</p>` : ""}
<p style="margin:16px 0 0"><a href="${esc(link)}" style="background:#0F2530;color:#F3F6F5;padding:10px 16px;border-radius:8px;text-decoration:none;display:inline-block">${esc(t.open)}</a></p>
<p style="margin:16px 0 0;color:#4B5E66">CompSpy</p>`,
  });
  return { subject, text: plain, html };
}

async function sendMail(cfg: MailConfig, to: string, m: { subject: string; text: string; html: string }, fetchImpl: typeof fetch) {
  const res = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ from: cfg.from, to: [to], ...(cfg.replyTo ? { reply_to: cfg.replyTo } : {}), ...m }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

/**
 * Google ads: one BigQuery read for all due sites, on one weekday only (GOOGLE_ADS_WEEKDAY, default Monday, Sofia
 * time), for sites not read in the last 3 days. A query reads the whole table whatever it asks for, so this keeps it
 * to about 4 to 5 reads a month inside BigQuery's free allowance. Sites added mid-week get their Google ads next Monday.
 */
export async function weeklyGoogleAds(hosts: string[], store: AppStore, deps: AppDeps, log: (line: string) => void) {
  if (!googleAdsEnabled() || !hosts.length) return undefined;
  const now = (deps.now ?? Date.now)();
  const weekday = Number(process.env.GOOGLE_ADS_WEEKDAY ?? 1);
  const today = new Date(new Date(now).toLocaleString("en-US", { timeZone: "Europe/Sofia" })).getDay();
  if (today !== weekday) return undefined;
  const prev = await Promise.all(hosts.map((h) => store.latest(h).catch(() => undefined)));
  const stale = hosts.filter((_, i) => {
    const g = prev[i]?.googleAds;
    return !g || now - Date.parse(g.fetchedAt) > 3 * 86_400_000;
  });
  if (!stale.length) return undefined;
  const ids = deps.crawlOptions?.googleAdvertisers;
  const result = await collectGoogleAds(stale.map((host) => ({ host, name: prev[hosts.indexOf(host)]?.name ?? host, advertiserIds: ids?.[host] })), { now, fetchImpl: deps.fetchImpl });
  const snaps = Object.values(result);
  const errors = snaps.filter((g) => g.status === "error");
  log(`Google ads: ${stale.length} site(s) read, ${snaps.reduce((n, g) => n + g.active.length, 0)} active ad(s)${errors.length ? `, failed: ${errors[0].error}` : ""}.`);
  return result;
}

export async function runApp(deps: AppDeps): Promise<{ crawled: number; updated: number; reports: number; alerts: number; failed: number }> {
  const log = deps.log ?? console.log;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const refresh = deps.refresh ?? refreshCompany;
  const appUrl = deps.appUrl ?? "https://compspy.com/app/";
  const store = new AppStore(deps.db, undefined, now);
  const text = await loadChangeText();
  let failed = 0;
  try {
    await deps.db.pruneChatgptAds?.(now());
  } catch {
    failed++;
    log("Could not prune expired ad changes.");
  }

  // 1. Crawl what's due, each site once.
  const sites = await deps.db.trackedSites();
  for (const s of sites) maskForActions(s.host, log);
  const due = sites.filter((s) => s.due);
  log(`${sites.length} tracked site(s), ${due.length} due.`);
  const googleAds = await weeklyGoogleAds(due.map((s) => s.host), store, deps, log);
  let crawled = 0;
  await mapLimit(due, 2, async (s) => {
    try {
      await refresh(s.host, "rival", {
        ...deps.crawlOptions,
        store,
        googleAds,
        maxAgeHours: 0,
        maxProducts: s.max_products,
        maxFeedPages: feedPagesFor(s.max_products),
      });
      crawled++;
    } catch (e) {
      failed++;
      log(`a site failed: ${(e as Error).message.slice(0, 160)}`);
    }
  });

  // 2-4. Projects.
  const projects = await deps.db.projects();
  for (const p of projects) {
    maskForActions(p.site, log);
    for (const e of p.emails) maskForActions(e, log);
  }
  const work = projects.filter((p) => p.needs_update || (p.report_due && p.summary_at));
  log(`${projects.length} project(s), ${work.length} to update.`);
  let updated = 0;
  let reports = 0;
  let alerts = 0;
  const dir = await mkdtemp(join(tmpdir(), "compspy-app-"));

  const notify = async (p: AppProject, msg: PushMessage) => {
    if (!deps.push || !p.member_ids.length) return;
    for (const t of await deps.db.pushTargets(p.member_ids)) {
      try {
        if ((await deps.push(t, msg)) === "gone") await deps.db.dropPush(t.endpoint);
      } catch (e) {
        log(`project ${tag(p.id)}: a push failed: ${(e as Error).message.slice(0, 120)}`);
      }
    }
  };

  for (const p of work) {
    try {
      const result: ProjectResult = { summary: undefined };
      const aiOnly = aiOnlyPlan(p.plan);
      const reportNow = !aiOnly && p.report_due && p.rivals.length > 0;
      const branding = p.white_label && p.branding?.name ? { ...p.branding, preparedFor: p.prepared_for ?? undefined } : undefined;
      const r = await deps.runSnapshot({
        ...deps.crawlOptions,
        site: p.site,
        rivals: p.rivals,
        city: p.city ?? undefined,
        branding,
        store: store.forProject(p),
        // Use what step 1 just read; never crawl again here.
        maxAgeHours: 24 * 365,
        reuseFailed: true,
        autoRivals: 0,
        suggestRivals: p.rival_suggestions && reportNow,
        saveState: false,
      });
      result.summary = buildSummary(r, p);

      if (reportNow) {
        result.reportHtml = r.html;
        result.reportChanges = r.changes.length;
        result.reportRivals = p.rivals;
        result.reportAt = r.snapshot.createdAt;
        if (deps.mail && p.emails.length) {
          let pdf: Buffer | undefined;
          if (deps.toPdf) {
            const file = join(dir, `${p.id}.pdf`);
            try {
              await deps.toPdf(r.html, file);
              pdf = await readFile(file);
            } catch (e) {
              log(`project ${tag(p.id)}: PDF failed, sending HTML (${(e as Error).message.slice(0, 100)})`);
            }
          }
          for (const to of p.emails) {
            await sendReportEmail(
              deps.mail,
              { to, host: p.site, date: r.snapshot.createdAt.slice(0, 10), html: r.html, pdf, brandName: branding?.name },
              fetchImpl,
            );
          }
        }
        reports++;
        await notify(p, { title: TEXT[p.lang].pushReport(p.site), body: TEXT[p.lang].pushReportBody(r.changes.length), url: `${appUrl}#/reports`, tag: `report-${p.id}` });
      }

      // The business's own AI setup broke since the last check: tell them the same day.
      const broken = brokenSetup(await deps.db.aiChecks?.(p.id).catch(() => null), r.self.ai?.checks);
      if (broken.length) {
        const t = TEXT[p.lang];
        const lines = broken.map((id) => t.setup[id]);
        const link = `${appUrl}#/ai`;
        if (deps.mail) {
          const m = {
            subject: t.setupSubject(p.site),
            text: [t.setupIntro(p.site), "", ...lines.map((l) => `• ${l}`), "", t.setupOutro, link].join("\n"),
            html: emailShell({
              lang: p.lang,
              width: 560,
              body: `<p style="margin:0 0 12px">${esc(t.setupIntro(p.site))}</p><ul style="margin:0 0 12px;padding-left:18px">${lines.map((l) => `<li style="margin:0 0 6px">${esc(l)}</li>`).join("")}</ul><p style="margin:0 0 12px">${esc(t.setupOutro)}</p>
<p style="margin:16px 0 0"><a href="${esc(link)}" style="background:#0F2530;color:#F3F6F5;padding:10px 16px;border-radius:8px;text-decoration:none;display:inline-block">${esc(t.open)}</a></p>
<p style="margin:16px 0 0;color:#4B5E66">CompSpy</p>`,
            }),
          };
          for (const to of p.emails) await sendMail(deps.mail, to, m, fetchImpl);
        }
        await notify(p, { title: t.setupSubject(p.site), body: lines[0], url: link, tag: `ai-setup-${p.id}` });
        alerts++;
      }

      if (!aiOnly && p.same_day_alerts && p.rivals.length) {
        const since = p.last_alert_at ?? p.created_at;
        const fresh = (await Promise.all(p.rivals.map((h) => deps.db.changesSince(h, since))))
          .flat()
          .filter((c) => text.ALERT_KINDS.has(c.kind) && (c.source !== "chatgpt" || chatgptAdsEnabled()));
        result.alertAt = new Date(now()).toISOString();
        if (fresh.length) {
          if (deps.mail) {
            const m = buildAlertEmail(fresh, p, text, appUrl);
            for (const to of p.emails) await sendMail(deps.mail, to, m, fetchImpl);
          }
          const first = fresh[0];
          await notify(p, {
            title: TEXT[p.lang].pushAlert(fresh.length),
            body: `${first.host}: ${text.describeChange(first, p.lang)}`,
            // Opens the changes list at the change the notice names.
            url: changeLink(appUrl, first),
            tag: `alert-${p.id}`,
          });
          alerts++;
        }
      }

      await deps.db.finishProject(p.id, result);
      updated++;
    } catch (e) {
      failed++;
      let message = (e as Error).message;
      for (const s of [p.site, ...p.emails, ...p.rivals]) message = message.replaceAll(s, "[hidden]");
      log(`project ${tag(p.id)}: failed: ${message.slice(0, 200)}`);
    }
  }
  await rm(dir, { recursive: true, force: true }).catch(() => {});
  log(`Crawled ${crawled}, updated ${updated}, reports ${reports}, alerts ${alerts}, failed ${failed}.`);
  return { crawled, updated, reports, alerts, failed };
}

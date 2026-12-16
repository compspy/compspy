#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { appDb } from "./app-store.js";
import { runApp } from "./app-worker.js";
import { spawnSync } from "node:child_process";
import { googleAdsEnabled } from "./ads.js";
import { collectGoogleAds, findGoogleAdvertisers } from "./collect/google-ads.js";
import { checkToken, exchangeToken } from "./collect/meta-ads.js";
import { hostOf, normaliseSite } from "./http.js";
import { mailConfigFromEnv, sendNotice, sendReportEmail } from "./email.js";
import { runFreeChecks, supabaseRpc } from "./free-checks.js";
import { runSnapshot } from "./engine.js";
import { newVapidKeys, pushSender } from "./push.js";
import { htmlToPdf } from "./report/pdf.js";
import { FileStore } from "./store.js";
import type { Branding } from "./types.js";

const HELP = `Usage: compspy snapshot <your-site> --rivals <site>,<site> [options]
       compspy run-all <watch.json>             (every report in the file; shared rivals are crawled once)
       compspy meta-token [--github]            (asks for a token from the Graph API Explorer, saves a 60-day one to .env;
                                                --github also stores it as the repo's META_ACCESS_TOKEN secret via the gh tool)
       compspy meta-check                       (says when the Meta token expires; emails a reminder 10 days before)
       compspy free-checks                      (sends waiting free checks from the website form; see src/free-checks.ts)
       compspy app                              (the customer app's crawls, reports and alerts; see src/app-worker.ts)
       compspy vapid                            (makes the key pair for push alerts; see docs/app-setup.md)
       compspy google-ads <site> [<site>...]    (one test read of Google ads from BigQuery; see docs/search-ads.md)

Options:
  --rivals, -r     Comma-separated rival sites (optional with a Google key: nearby rivals are suggested)
  --city           City to help find shops on Google Maps, e.g. Бургас
  --brand, -b      JSON file with agency branding (name, logoUrl, ink, accent, paper, footer, preparedFor)
  --out, -o        Folder for the HTML report (default: reports)
  --data           Folder for saved data (default: data)
  --max-pages      Most product pages to open per site without a product feed (default: 40)
  --pdf            Also save the report as an A4 PDF (uses Edge or Chrome already on the computer)
  --email          Email the report to this address (needs RESEND_API_KEY and MAIL_FROM, see README)
  --fb             Facebook page IDs when the brand search finds the wrong page: shoes.bg=123,other.bg=456

Ads need META_ACCESS_TOKEN and reviews need GOOGLE_PLACES_API_KEY in .env (see README).
Without them the report skips that part.
`;

/** Read KEY=value lines from .env into process.env (secrets stay on this computer). */
function loadEnv() {
  try {
    process.loadEnvFile(".env");
  } catch {
    /* no .env yet */
  }
}

async function saveEnv(values: Record<string, string>) {
  let text = "";
  try {
    text = await readFile(".env", "utf8");
  } catch {
    /* new file */
  }
  for (const [k, v] of Object.entries(values)) {
    const line = `${k}=${v}`;
    text = new RegExp(`^${k}=.*$`, "m").test(text) ? text.replace(new RegExp(`^${k}=.*$`, "m"), line) : `${text.trimEnd()}\n${line}\n`.trimStart();
  }
  await writeFile(".env", text);
}

/** Read one line without showing it on screen, so a token never lands in the terminal or shell history. */
async function askHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    let text = "";
    for await (const chunk of stdin) text += chunk;
    return text.trim();
  }
  process.stdout.write(question);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve) => {
    let text = "";
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          return resolve(text.trim());
        }
        if (ch === "\u0003") process.exit(130); // Ctrl+C
        if (ch === "\u007f" || ch === "\b") text = text.slice(0, -1);
        else text += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function metaToken(github: boolean, shortToken?: string) {
  const appId = process.env.META_APP_ID;
  const secret = process.env.META_APP_SECRET;
  if (!appId || !secret) {
    console.log("Put META_APP_ID and META_APP_SECRET in .env first (developers.facebook.com > your app > App settings > Basic).");
    process.exit(1);
  }
  shortToken ||= await askHidden("Paste the token from the Graph API Explorer (it stays hidden), then press Enter: ");
  if (!shortToken) process.exit(1);
  const { token, expiresInDays } = await exchangeToken(appId, secret, shortToken);
  const expires = expiresInDays ? new Date(Date.now() + expiresInDays * 86_400_000).toISOString().slice(0, 10) : "";
  await saveEnv({ META_ACCESS_TOKEN: token, META_TOKEN_EXPIRES: expires });
  console.log(`Saved a Meta token to .env${expires ? `, valid until ${expires}` : ""}.`);
  if (!github) {
    console.log("For the daily GitHub runs, run again with --github (needs the gh tool), or paste META_ACCESS_TOKEN from .env into the repo's Actions secrets.");
    return;
  }
  // gh reads the secret from stdin, so it never appears in a command line.
  const r = spawnSync("gh", ["secret", "set", "META_ACCESS_TOKEN"], { input: token, stdio: ["pipe", "inherit", "inherit"], shell: process.platform === "win32" });
  if (r.status === 0) console.log("Also saved as the GitHub secret META_ACCESS_TOKEN.");
  else console.log("Could not run gh. Paste META_ACCESS_TOKEN from .env into GitHub: repo Settings > Secrets and variables > Actions.");
}

/** Check the Meta token's expiry. Emails a reminder and fails when 10 days or fewer are left. */
async function metaCheck() {
  const token = process.env.META_ACCESS_TOKEN;
  if (!token) return console.log("No META_ACCESS_TOKEN set, so ads are skipped. Nothing to check.");
  const s = await checkToken(token);
  const ok = s.valid && (s.expires === null || (s.daysLeft ?? 0) > 10);
  const line = !s.valid ? `The Meta token does not work: ${s.error}` : s.expires === null ? "The Meta token does not expire." : `The Meta token expires on ${s.expires} (${s.daysLeft} days left).`;
  console.log(line);
  if (ok) return;
  const mail = mailConfigFromEnv();
  const to = process.env.META_ALERT_EMAIL || process.env.MAIL_REPLY_TO;
  if (mail && to) {
    await sendNotice(
      mail,
      to,
      "CompSpy: renew the Meta ads token",
      `${line}\n\nWithout it, reports and alerts leave out Facebook and Instagram ads.\n\nTo renew (5 minutes, on your computer in the compspy folder):\n1. Open https://developers.facebook.com/tools/explorer, choose the CompSpy app and press Generate Access Token.\n2. Run: npm run meta-token -- --github\n3. Paste the token when asked.\n\nCompSpy`,
    );
    console.log(`Emailed a reminder to ${to}.`);
  }
  process.exit(1);
}

async function main() {
  loadEnv();
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      rivals: { type: "string", short: "r" },
      brand: { type: "string", short: "b" },
      out: { type: "string", short: "o", default: "reports" },
      data: { type: "string", default: "data" },
      "max-pages": { type: "string", default: "40" },
      fb: { type: "string" },
      city: { type: "string" },
      pdf: { type: "boolean" },
      email: { type: "string" },
      github: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (positionals[0] === "meta-token") return metaToken(!!values.github, positionals[1]);
  if (positionals[0] === "meta-check") return metaCheck();
  if (positionals[0] === "free-checks") return freeChecks(Number(values["max-pages"]));
  if (positionals[0] === "app") return app(Number(values["max-pages"]));
  if (positionals[0] === "vapid") return vapid();
  if (positionals[0] === "google-ads") return googleAdsCheck(positionals.slice(1));
  if (positionals[0] === "run-all") return runAll(positionals[1] ?? "watch.json", values.out!, values.data!, Number(values["max-pages"]), !!values.pdf);
  // Accept both "compspy snapshot site" and "compspy site".
  const args = positionals[0] === "snapshot" ? positionals.slice(1) : positionals;
  const site = args[0];
  const rivals = (values.rivals ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const googleKey = process.env.GOOGLE_PLACES_API_KEY || undefined;
  if (values.help || !site || (!rivals.length && !googleKey)) {
    console.log(HELP);
    process.exit(values.help ? 0 : 1);
  }

  const branding = values.brand ? (JSON.parse(await readFile(values.brand, "utf8")) as Partial<Branding>) : undefined;
  const started = Date.now();
  const { snapshot, changes, html, firstRun } = await runSnapshot({
    site,
    rivals,
    branding,
    store: new FileStore(values.data),
    maxProductPages: Number(values["max-pages"]),
    metaToken: process.env.META_ACCESS_TOKEN,
    facebookPages: parseIdsByHost(values.fb),
    chatgptAdvertisers: parseIdsByHost(process.env.CHATGPT_ADS_ADVERTISERS),
    ...adIdsFromEnv(),
    googleAds: await googleAdsFor([site, ...rivals]),
    googleKey,
    city: values.city,
  });
  const expires = process.env.META_TOKEN_EXPIRES;
  if (expires && Date.parse(expires) - Date.now() < 7 * 86_400_000) {
    console.warn(`Meta token expires on ${expires}. Get a new one with: npm run meta-token -- --github`);
  }

  await mkdir(values.out!, { recursive: true });
  const file = join(values.out!, `${snapshot.self.host.replace(/[^a-z0-9.-]/gi, "_")}-${snapshot.createdAt.slice(0, 16).replace(/[T:]/g, "-")}.html`);
  await writeFile(file, html);
  let pdfFile: string | undefined;
  if (values.pdf) {
    try {
      await htmlToPdf(html, file.replace(/\.html$/, ".pdf"));
      pdfFile = file.replace(/\.html$/, ".pdf");
      console.log(`PDF: ${pdfFile}`);
    } catch (e) {
      console.warn((e as Error).message);
    }
  }
  if (values.email) {
    await emailReport(values.email, snapshot.self.host, snapshot.createdAt, html, pdfFile, branding?.name);
  }

  for (const c of [snapshot.self, ...snapshot.rivals]) {
    const w = c.website;
    const ads = c.ads?.status === "ok" ? `${c.ads.active.length} ads (${c.ads.pages.join(", ") || "no page"})` : `ads ${c.ads?.status ?? "skipped"}${c.ads?.error ? `: ${c.ads.error}` : ""}`;
    const rv = c.reviews;
    const reviews = rv?.status === "ok" ? `Google ${rv.rating ?? "–"}★ (${rv.count ?? 0})` : `reviews ${rv?.status ?? "skipped"}${rv?.error ? `: ${rv.error}` : ""}`;
    console.log(`${c.host.padEnd(32)} ${w.ok ? `${w.products.length} products (${w.productSource}), ${w.promos.length} promos` : `failed: ${w.error}`}, ${ads}, ${reviews}`);
  }
  console.log(`${firstRun ? "First snapshot, nothing to compare yet." : `${changes.length} changes since last run.`} Report: ${file} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
}

interface WatchFile {
  jobs: { site: string; rivals?: string[]; brand?: string; city?: string; fb?: string; email?: string }[];
}

/** Run every report in a watch file. One shared store means a rival tracked by several customers is crawled once. */
async function runAll(file: string, out: string, data: string, maxPages: number, pdf: boolean) {
  const watch = JSON.parse(await readFile(file, "utf8")) as WatchFile;
  const store = new FileStore(data);
  await mkdir(out, { recursive: true });
  let failed = 0;
  for (const job of watch.jobs) {
    try {
      const branding = job.brand ? (JSON.parse(await readFile(job.brand, "utf8")) as Partial<Branding>) : undefined;
      const r = await runSnapshot({
        site: job.site,
        rivals: job.rivals ?? [],
        branding,
        store,
        city: job.city,
        maxProductPages: maxPages,
        metaToken: process.env.META_ACCESS_TOKEN,
        googleKey: process.env.GOOGLE_PLACES_API_KEY || undefined,
        facebookPages: parseIdsByHost(job.fb),
        chatgptAdvertisers: parseIdsByHost(process.env.CHATGPT_ADS_ADVERTISERS),
        ...adIdsFromEnv(),
      });
      const path = join(out, `${r.snapshot.self.host.replace(/[^a-z0-9.-]/gi, "_")}-${r.snapshot.createdAt.slice(0, 10)}.html`);
      await writeFile(path, r.html);
      const pdfPath = path.replace(/\.html$/, ".pdf");
      if (pdf) await htmlToPdf(r.html, pdfPath);
      console.log(`${job.site}: ${r.firstRun ? "first report" : `${r.changes.length} changes`} -> ${path}`);
      if (job.email) await emailReport(job.email, r.snapshot.self.host, r.snapshot.createdAt, r.html, pdf ? pdfPath : undefined, branding?.name);
    } catch (e) {
      failed++;
      console.error(`${job.site}: failed: ${(e as Error).message}`);
    }
  }
  if (failed) process.exitCode = 1;
}

/** Email a report. Without RESEND_API_KEY and MAIL_FROM it only warns, so a missing key never stops the run. */
async function emailReport(to: string, host: string, createdAt: string, html: string, pdfFile: string | undefined, brandName?: string) {
  const cfg = mailConfigFromEnv();
  if (!cfg) {
    console.warn(`Not emailed to ${to}: set RESEND_API_KEY and MAIL_FROM (see README).`);
    return;
  }
  const pdf = pdfFile ? await readFile(pdfFile).catch(() => undefined) : undefined;
  const id = await sendReportEmail(cfg, { to, host, date: createdAt.slice(0, 10), html, pdf, brandName });
  console.log(`Emailed to ${to} (${id})`);
}

/** Sends waiting free checks. Needs SUPABASE_URL, SUPABASE_SECRET_KEY, RESEND_API_KEY and MAIL_FROM. */
async function freeChecks(maxPages: number) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const mail = mailConfigFromEnv();
  if (!url || !key || !mail) {
    console.error("Set SUPABASE_URL, SUPABASE_SECRET_KEY, RESEND_API_KEY and MAIL_FROM.");
    process.exit(1);
  }
  const { failed } = await runFreeChecks({
    db: supabaseRpc(url, key),
    mail,
    notifyEmail: process.env.NOTIFY_EMAIL || undefined,
    runSnapshot,
    toPdf: htmlToPdf,
    snapshotOptions: {
      maxProductPages: maxPages,
      metaToken: process.env.META_ACCESS_TOKEN,
      googleKey: process.env.GOOGLE_PLACES_API_KEY || undefined,
    },
  });
  if (failed) process.exitCode = 1;
}

/** The customer app's job. Needs SUPABASE_URL and SUPABASE_SECRET_KEY; email and push are optional. */
async function app(maxPages: number) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("Set SUPABASE_URL and SUPABASE_SECRET_KEY.");
    process.exit(1);
  }
  const mail = mailConfigFromEnv();
  if (!mail) console.warn("RESEND_API_KEY or MAIL_FROM is not set: reports and alerts are kept in the app but not emailed.");
  const vapidPublic = process.env.VAPID_PUBLIC_KEY;
  const vapidPrivate = process.env.VAPID_PRIVATE_KEY;
  const { failed } = await runApp({
    db: appDb(url, key),
    mail,
    push: vapidPublic && vapidPrivate ? pushSender(vapidPublic, vapidPrivate) : undefined,
    runSnapshot,
    toPdf: htmlToPdf,
    appUrl: process.env.APP_URL || undefined,
    crawlOptions: {
      maxProductPages: maxPages,
      metaToken: process.env.META_ACCESS_TOKEN,
      chatgptAdvertisers: parseIdsByHost(process.env.CHATGPT_ADS_ADVERTISERS),
      ...adIdsFromEnv(),
      googleKey: process.env.GOOGLE_PLACES_API_KEY || undefined,
    },
  });
  if (failed) process.exitCode = 1;
}

/** Prints a new key pair for push alerts. The private key goes into GitHub secrets only. */
function vapid() {
  const k = newVapidKeys();
  console.log(`Public key (Vercel setting VAPID_PUBLIC_KEY and GitHub variable VAPID_PUBLIC_KEY):\n${k.publicKey}\n`);
  console.log(`Private key (GitHub secret VAPID_PRIVATE_KEY only; don't share it):\n${k.privateKey}`);
}

/** Advertiser IDs for sites whose ads the name search misses: BING_ADS_ADVERTISERS / GOOGLE_ADS_ADVERTISERS = shoes.bg=123,other.bg=456 */
function adIdsFromEnv() {
  return {
    bingAdvertisers: parseIdsByHost(process.env.BING_ADS_ADVERTISERS),
    googleAdvertisers: parseIdsByHost(process.env.GOOGLE_ADS_ADVERTISERS),
  };
}

/** Google ads for a one-off report: one BigQuery read for all its sites, when a key is set up. */
async function googleAdsFor(sites: string[], onBytes?: (bytes: number) => void) {
  if (!googleAdsEnabled()) return undefined;
  const ids = adIdsFromEnv().googleAdvertisers;
  const hosts = [...new Set(sites.map((s) => hostOf(normaliseSite(s))))];
  return collectGoogleAds(hosts.map((host) => ({ host, name: host, advertiserIds: ids?.[host] })), { onBytes });
}

/** One test read, printing how many Google ads each site has and the first few. */
async function googleAdsCheck(sites: string[]) {
  if (sites[0] === "--find") {
    const words = sites.slice(1);
    const rows = await findGoogleAdvertisers(words);
    const latest = rows.find((r) => r.advertiser_id === "latest");
    console.log(`Newest date in Google's data for Bulgaria: ${latest?.last_shown ?? "none"}`);
    console.log(`Advertisers whose names contain ${words.join(", ")}:`);
    for (const r of rows.filter((r) => r.advertiser_id !== "latest"))
      console.log(`  ${r.advertiser_id}  ${r.name ?? ""} / ${r.legal ?? ""}: ${r.ads} ad(s), last shown ${r.last_shown}, ${r.recent} in the last ${10} days`);
    return;
  }
  if (!process.env.GOOGLE_ADS_SERVICE_ACCOUNT) {
    console.error("Set GOOGLE_ADS_SERVICE_ACCOUNT (the service account key JSON) in .env first. See docs/search-ads.md.");
    process.exit(1);
  }
  if (!sites.length) {
    console.error("Usage: npm run google-ads -- shoes.bg other.bg");
    process.exit(1);
  }
  const started = Date.now();
  let read = 0;
  const result = (await googleAdsFor(sites, (b) => (read = b))) ?? {};
  for (const [host, snap] of Object.entries(result)) {
    if (snap.status !== "ok") {
      console.log(`${host}: ${snap.status}${snap.error ? `: ${snap.error}` : ""}`);
      continue;
    }
    console.log(`${host}: ${snap.active.length} active ad(s) in Bulgaria${snap.pages.length ? ` from ${snap.pages.join(", ")}` : ""}`);
    for (const ad of snap.active.slice(0, 3)) console.log(`  ${ad.format ?? "ad"} since ${ad.startedAt ?? "?"} on ${ad.platforms.join(", ") || "?"}: ${ad.libraryUrl}`);
  }
  if (read) {
    const gb = read / 1e9;
    console.log(`One read uses ${gb.toFixed(1)} GB of BigQuery's free 1,000 GB a month: weekly ≈ ${(gb * 4.35).toFixed(0)} GB, daily ≈ ${(gb * 30.5).toFixed(0)} GB a month.`);
  }
  console.log(`Done in ${Math.round((Date.now() - started) / 1000)} s.`);
}

function parseIdsByHost(v?: string): Record<string, string[]> | undefined {
  if (!v) return undefined;
  const out: Record<string, string[]> = Object.create(null);
  for (const pair of v.split(",")) {
    const [host, id] = pair.split("=").map((s) => s.trim());
    if (host && id) (out[host.replace(/^www\./, "")] ??= []).push(id);
  }
  return out;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { exchangeToken } from "./collect/meta-ads.js";
import { mailConfigFromEnv, sendReportEmail } from "./email.js";
import { runFreeChecks, supabaseRpc } from "./free-checks.js";
import { runSnapshot } from "./engine.js";
import { htmlToPdf } from "./report/pdf.js";
import { FileStore } from "./store.js";
import type { Branding } from "./types.js";

const HELP = `Usage: compspy snapshot <your-site> --rivals <site>,<site> [options]
       compspy run-all <watch.json>             (every report in the file; shared rivals are crawled once)
       compspy meta-token <short-lived token>   (saves a 60-day Meta token to .env)
       compspy free-checks                      (sends waiting free checks from the website form; see src/free-checks.ts)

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

async function metaToken(shortToken?: string) {
  const appId = process.env.META_APP_ID;
  const secret = process.env.META_APP_SECRET;
  if (!shortToken || !appId || !secret) {
    console.log("Put META_APP_ID and META_APP_SECRET in .env, then run: npm run meta-token -- <token from the Graph API Explorer>");
    process.exit(1);
  }
  const { token, expiresInDays } = await exchangeToken(appId, secret, shortToken);
  const expires = expiresInDays ? new Date(Date.now() + expiresInDays * 86_400_000).toISOString().slice(0, 10) : "";
  await saveEnv({ META_ACCESS_TOKEN: token, META_TOKEN_EXPIRES: expires });
  console.log(`Saved a Meta token to .env${expires ? `, valid until ${expires}` : ""}.`);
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
      help: { type: "boolean", short: "h" },
    },
  });
  if (positionals[0] === "meta-token") return metaToken(positionals[1]);
  if (positionals[0] === "free-checks") return freeChecks(Number(values["max-pages"]));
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
    facebookPages: parseFb(values.fb),
    googleKey,
    city: values.city,
  });
  const expires = process.env.META_TOKEN_EXPIRES;
  if (expires && Date.parse(expires) - Date.now() < 7 * 86_400_000) {
    console.warn(`Meta token expires on ${expires}. Get a new one with: npm run meta-token -- <token>`);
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
        facebookPages: parseFb(job.fb),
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

function parseFb(v?: string): Record<string, string[]> | undefined {
  if (!v) return undefined;
  const out: Record<string, string[]> = {};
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

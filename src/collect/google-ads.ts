import { createSign } from "node:crypto";
import { brandKey, daysAgo, firstWordKey, googleAdsEnabled } from "../ads.js";
import { redact } from "../http.js";
import type { Ad, AdsSnapshot } from "../types.js";

/**
 * Google ads (Search, YouTube, Shopping, Maps, Play) from the Google Ads Transparency Center public dataset in BigQuery:
 * `bigquery-public-data.google_ads_transparency_center.creative_stats`. It is Google's only official machine-readable
 * route (EEA and Turkey) and is free to query in the BigQuery sandbox (1 TB a month, no card).
 *
 * The data has no ad text and no website, only the advertiser's names, the ad's format, topic, where it ran and
 * from when to when. So a site is matched to its advertiser by name, the same rule here and in SQL: the whole name
 * (brandKey) or, for advertisers registered in Bulgaria, its first word ("EMAG INTERNATIONAL OOD" -> emag.bg).
 * Advertisers registered abroad, or under another name, are pinned with GOOGLE_ADS_ADVERTISERS (host=AR...).
 *
 * Every query reads the whole table's columns, whatever the WHERE says, so all tracked sites are read in ONE query
 * per week (crawl once, share the result), and BigQuery refuses the query if it would read more than the cap.
 */
const TABLE = "bigquery-public-data.google_ads_transparency_center.creative_stats";
const BQ = "https://bigquery.googleapis.com/bigquery/v2";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
/** An ad counts as active if Google saw it in Bulgaria in these last days (the dataset is refreshed with a lag). */
export const GOOGLE_WINDOW_DAYS = 10;
/** Default cap on what one query may read, in GB. Weekly x 100 GB stays well inside the sandbox's 1 TB a month. */
const DEFAULT_MAX_GB = 100;

export interface GoogleAdsTarget {
  host: string;
  /** Business name, e.g. "Кафешоп" or "Shoes.bg". */
  name: string;
  /** Known advertiser IDs (AR...) for this site. */
  advertiserIds?: string[];
}

export interface GoogleAdsOptions {
  /** Service account key JSON (or the same, base64-encoded). Default: GOOGLE_ADS_SERVICE_ACCOUNT. */
  serviceAccount?: string;
  /** Billing project for the query (the sandbox project). Default: the key's project_id. */
  project?: string;
  maxGb?: number;
  country?: string;
  fetchImpl?: typeof fetch;
  now?: number;
  /** Told how many bytes the query reads (from the dry run), to size the free allowance. */
  onBytes?: (bytes: number) => void;
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
  project_id?: string;
}

export interface GoogleRow {
  advertiser_id: string;
  name: string | null;
  legal: string | null;
  location?: string | null;
  creative_id: string;
  url: string | null;
  format: string | null;
  topic: string | null;
  first_shown: string | null;
  last_shown: string | null;
  surfaces: string | null;
}

/** Names this business may advertise under, as keys. The site's own name, the domain's first part, the whole domain. */
export function targetKeys(t: GoogleAdsTarget): string[] {
  const root = t.host.replace(/^www\./, "").split(".")[0];
  return [...new Set([t.name, root, t.host].map(brandKey).filter((k) => k.length >= 3))];
}

/** One query for every site. Returns one snapshot per host (an error snapshot for all when the query fails). */
export async function collectGoogleAds(targets: GoogleAdsTarget[], opts: GoogleAdsOptions = {}): Promise<Record<string, AdsSnapshot>> {
  const fetchedAt = new Date(opts.now ?? Date.now()).toISOString();
  const all = (snap: Omit<AdsSnapshot, "fetchedAt" | "pages" | "active">) =>
    Object.fromEntries(targets.map((t) => [t.host, { ...snap, fetchedAt, pages: [], active: [] }]));
  const raw = opts.serviceAccount ?? process.env.GOOGLE_ADS_SERVICE_ACCOUNT;
  if (!targets.length || !raw || (!opts.serviceAccount && !googleAdsEnabled())) return all({ status: "skipped" });

  let key: ServiceAccount | undefined;
  try {
    key = parseKey(raw);
    const token = await accessToken(key, opts);
    const project = opts.project ?? process.env.GOOGLE_ADS_PROJECT ?? key.project_id;
    if (!project) throw new Error("No Google Cloud project: set GOOGLE_ADS_PROJECT or use a key that has project_id.");
    const ids = [...new Set(targets.flatMap((t) => t.advertiserIds ?? []))];
    const keys = [...new Set(targets.flatMap(targetKeys))];
    const since = daysAgo(GOOGLE_WINDOW_DAYS, opts.now);
    const rows = await runQuery(token, project, googleAdsSql(), [
      param("since", since),
      param("region", opts.country ?? "BG"),
      arrayParam("ids", ids),
      arrayParam("keys", keys),
    ], ((opts.maxGb ?? Number(process.env.GOOGLE_ADS_MAX_GB)) || DEFAULT_MAX_GB) * 1e9, opts);
    return assign(targets, rows, fetchedAt);
  } catch (e) {
    let msg = (e as Error).message;
    if (key) msg = redact(msg, key.private_key);
    return all({ status: "error", error: msg.slice(0, 300) });
  }
}

/** Sort the query's rows to the sites they belong to: by advertiser ID first, else by name. */
export function assign(targets: GoogleAdsTarget[], rows: GoogleRow[], fetchedAt: string): Record<string, AdsSnapshot> {
  return Object.fromEntries(targets.map((t) => {
    const ids = new Set(t.advertiserIds ?? []);
    const keys = new Set(targetKeys(t));
    const mine = rows.filter((r) => ids.size ? ids.has(r.advertiser_id) : nameMatches(r, keys));
    const byId = new Map(mine.map((r) => [r.creative_id, toAd(r)]));
    const active = [...byId.values()].sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));
    return [t.host, { status: "ok", fetchedAt, pages: [...new Set(active.map((a) => a.pageName))], active } satisfies AdsSnapshot];
  }));
}

/** Whole name, or the first word for an advertiser registered in Bulgaria (see the SQL in googleAdsSql). */
export function nameMatches(r: Pick<GoogleRow, "name" | "legal" | "location">, keys: Set<string>): boolean {
  const names = [r.name ?? "", r.legal ?? ""];
  if (names.some((n) => keys.has(brandKey(n)))) return true;
  return r.location === "BG" && names.some((n) => keys.has(firstWordKey(n)));
}

const FORMATS: Record<string, Ad["format"]> = { TEXT: "text", IMAGE: "image", VIDEO: "video" };

export function toAd(r: GoogleRow): Ad {
  return {
    source: "google",
    id: r.creative_id,
    pageName: r.name?.trim() || r.legal?.trim() || r.advertiser_id,
    advertiser: r.legal?.trim() || undefined,
    startedAt: r.first_shown ?? undefined,
    format: FORMATS[r.format ?? ""],
    caption: r.topic?.trim() || undefined,
    platforms: (r.surfaces ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
    libraryUrl: r.url
      ? `${r.url}${r.url.includes("?") ? "&" : "?"}region=BG`
      : `https://adstransparency.google.com/advertiser/${encodeURIComponent(r.advertiser_id)}/creative/${encodeURIComponent(r.creative_id)}?region=BG`,
  };
}

/** brandWords() in BigQuery SQL, words separated by single spaces: the same steps in the same order. */
function brandWordsSql(col: string): string {
  const multi: [string, string][] = [["щ", "sht"], ["ж", "zh"], ["ц", "ts"], ["ч", "ch"], ["ш", "sh"], ["ю", "yu"], ["я", "ya"]];
  let expr = `LOWER(IFNULL(${col}, ''))`;
  for (const [from, to] of multi) expr = `REPLACE(${expr}, '${from}', '${to}')`;
  expr = `TRANSLATE(${expr}, 'абвгдезийклмнопрстуфхъь', 'abvgdeziyklmnoprstufhay')`;
  expr = `REGEXP_REPLACE(${expr}, r'\\.(bg|com|eu|net|shop|store|org)\\b', ' ')`;
  expr = `REGEXP_REPLACE(${expr}, r'[^\\p{L}\\p{N}]+', ' ')`;
  expr = `REGEXP_REPLACE(${expr}, r'\\b(eood|ood|ead|ad|et|sd|kd|ltd|llc|gmbh|srl|sa|inc|bv|ou)\\b', ' ')`;
  expr = `REPLACE(REPLACE(${expr}, 'ch', 'h'), 'c', 'k')`;
  return `TRIM(REGEXP_REPLACE(${expr}, r'\\s+', ' '))`;
}

/** brandKey() in BigQuery SQL. */
export const brandKeySql = (col: string) => `REPLACE(${brandWordsSql(col)}, ' ', '')`;

/** firstWordKey() in BigQuery SQL. */
export const firstWordSql = (col: string) => `IFNULL(REGEXP_EXTRACT(${brandWordsSql(col)}, r'^(\\S+)'), '')`;

export function googleAdsSql(): string {
  return `SELECT
  advertiser_id,
  advertiser_disclosed_name AS name,
  advertiser_legal_name AS legal,
  advertiser_location AS location,
  creative_id,
  creative_page_url AS url,
  ad_format_type AS format,
  topic,
  r.first_shown,
  r.last_shown,
  ARRAY_TO_STRING(ARRAY(SELECT DISTINCT s.surface FROM UNNEST(r.surface_serving_stats.surface_serving_stats) AS s), ',') AS surfaces
FROM \`${TABLE}\`, UNNEST(region_stats) AS r
WHERE r.region_code = @region
  AND r.last_shown >= @since
  AND (advertiser_id IN UNNEST(@ids)
    OR ${brandKeySql("advertiser_disclosed_name")} IN UNNEST(@keys)
    OR ${brandKeySql("advertiser_legal_name")} IN UNNEST(@keys)
    OR (advertiser_location = 'BG' AND (${firstWordSql("advertiser_disclosed_name")} IN UNNEST(@keys)
      OR ${firstWordSql("advertiser_legal_name")} IN UNNEST(@keys))))
LIMIT 20000`;
}

const param = (name: string, value: string) => ({ name, parameterType: { type: "STRING" }, parameterValue: { value } });
const arrayParam = (name: string, values: string[]) => ({
  name,
  parameterType: { type: "ARRAY", arrayType: { type: "STRING" } },
  parameterValue: { arrayValues: values.map((value) => ({ value })) },
});

export function parseKey(raw: string): ServiceAccount {
  const text = raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
  const key = JSON.parse(text) as ServiceAccount;
  if (!key.client_email || !key.private_key) throw new Error("GOOGLE_ADS_SERVICE_ACCOUNT is not a service account key (JSON).");
  return key;
}

/** Service account -> access token, signed here with node:crypto (no Google SDK needed). */
async function accessToken(key: ServiceAccount, opts: GoogleAdsOptions): Promise<string> {
  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    iss: key.client_email,
    scope: "https://www.googleapis.com/auth/bigquery",
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(key.private_key, "base64url");
  const res = await (opts.fetchImpl ?? fetch)(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string; error?: string };
  if (!body.access_token) throw new Error(`Google sign-in failed: ${body.error_description ?? body.error ?? `HTTP ${res.status}`}`);
  return body.access_token;
}

interface QueryResponse {
  jobComplete?: boolean;
  jobReference?: { jobId: string; location?: string };
  totalBytesProcessed?: string;
  schema?: { fields: { name: string }[] };
  rows?: { f: { v: string | null }[] }[];
  pageToken?: string;
  error?: { message?: string };
}

export async function runQuery(token: string, project: string, query: string, queryParameters: object[], maxBytes: number, opts: GoogleAdsOptions): Promise<GoogleRow[]> {
  const doFetch = opts.fetchImpl ?? fetch;
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const call = async (url: string, init: RequestInit = {}): Promise<QueryResponse> => {
    const res = await doFetch(url, { ...init, headers, signal: AbortSignal.timeout(120_000) });
    const body = (await res.json().catch(() => ({}))) as QueryResponse;
    if (!res.ok || body.error) throw new Error(`BigQuery: ${body.error?.message ?? `HTTP ${res.status}`}`);
    return body;
  };
  const request = { query, useLegacySql: false, parameterMode: "NAMED", queryParameters };

  // A dry run first, so a bigger table never quietly eats the free allowance.
  const dry = await call(`${BQ}/projects/${encodeURIComponent(project)}/queries`, { method: "POST", body: JSON.stringify({ ...request, dryRun: true }) });
  const bytes = Number(dry.totalBytesProcessed ?? 0);
  opts.onBytes?.(bytes);
  if (bytes > maxBytes) throw new Error(`The Google ads query would read ${(bytes / 1e9).toFixed(0)} GB, over the ${(maxBytes / 1e9).toFixed(0)} GB cap (GOOGLE_ADS_MAX_GB).`);

  let page = await call(`${BQ}/projects/${encodeURIComponent(project)}/queries`, {
    method: "POST",
    body: JSON.stringify({ ...request, timeoutMs: 100_000, maxResults: 10_000, maximumBytesBilled: String(Math.ceil(maxBytes)) }),
  });
  const rows: GoogleRow[] = [];
  let fields = page.schema?.fields.map((f) => f.name) ?? [];
  for (let i = 0; i < 20; i++) {
    if (page.jobComplete) {
      fields = page.schema?.fields.map((f) => f.name) ?? fields;
      for (const r of page.rows ?? []) rows.push(Object.fromEntries(fields.map((name, j) => [name, r.f[j]?.v ?? null])) as unknown as GoogleRow);
      if (!page.pageToken) return rows;
    }
    const job = page.jobReference;
    if (!job) throw new Error("BigQuery returned no job reference.");
    const params = new URLSearchParams({ timeoutMs: "100000", maxResults: "10000", ...(job.location && { location: job.location }), ...(page.jobComplete && page.pageToken && { pageToken: page.pageToken }) });
    page = await call(`${BQ}/projects/${encodeURIComponent(project)}/queries/${encodeURIComponent(job.jobId)}?${params}`);
  }
  throw new Error("BigQuery took too long to answer.");
}

/**
 * Setup help: which Google advertisers have names like these words, how many ads each showed in Bulgaria, and the
 * latest date Google's data has for Bulgaria at all (how far behind the dataset is). One read, same cap as a normal read.
 */
export async function findGoogleAdvertisers(words: string[], opts: GoogleAdsOptions = {}) {
  const raw = opts.serviceAccount ?? process.env.GOOGLE_ADS_SERVICE_ACCOUNT;
  if (!raw) throw new Error("Set GOOGLE_ADS_SERVICE_ACCOUNT first.");
  const key = parseKey(raw);
  const token = await accessToken(key, opts);
  const project = opts.project ?? process.env.GOOGLE_ADS_PROJECT ?? key.project_id;
  if (!project) throw new Error("No Google Cloud project: set GOOGLE_ADS_PROJECT.");
  const pattern = words.map((w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")).filter((w) => w.length >= 3).join("|");
  const sql = `WITH bg AS (
  SELECT advertiser_id, advertiser_disclosed_name AS name, advertiser_legal_name AS legal, creative_id, r.last_shown
  FROM \`${TABLE}\`, UNNEST(region_stats) AS r WHERE r.region_code = @region)
SELECT 'latest' AS advertiser_id, NULL AS name, NULL AS legal, NULL AS ads, MAX(last_shown) AS last_shown, NULL AS recent FROM bg
UNION ALL
SELECT advertiser_id, ANY_VALUE(name), ANY_VALUE(legal), CAST(COUNT(DISTINCT creative_id) AS STRING), MAX(last_shown),
  CAST(COUNTIF(last_shown >= @since) AS STRING)
FROM bg WHERE REGEXP_CONTAINS(LOWER(CONCAT(IFNULL(name, ''), ' ', IFNULL(legal, ''))), @pattern)
GROUP BY advertiser_id
ORDER BY last_shown DESC LIMIT 40`;
  const maxBytes = ((opts.maxGb ?? Number(process.env.GOOGLE_ADS_MAX_GB)) || DEFAULT_MAX_GB) * 1e9;
  const rows = await runQuery(token, project, sql, [param("region", opts.country ?? "BG"), param("pattern", pattern || "^$"), param("since", daysAgo(GOOGLE_WINDOW_DAYS, opts.now))], maxBytes, opts);
  return rows as unknown as { advertiser_id: string; name: string | null; legal: string | null; ads: string | null; last_shown: string | null; recent: string | null }[];
}

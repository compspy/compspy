import { get } from "../http.js";
import type { Ad, AdsSnapshot } from "../types.js";

/**
 * Live ads from the Meta Ad Library API (https://www.facebook.com/ads/library/api).
 *
 * Since the EU Digital Services Act, the API returns all ads shown in the EU, not only political ones,
 * so `ad_reached_countries=['BG']` lists every ad a Bulgarian shop runs. It needs a user access token
 * from an identity-confirmed Facebook account, set as META_ACCESS_TOKEN (see README).
 */
const GRAPH = "https://graph.facebook.com/v23.0";
const FIELDS = [
  "id",
  "page_id",
  "page_name",
  "ad_delivery_start_time",
  "ad_creative_bodies",
  "ad_creative_link_titles",
  "ad_creative_link_captions",
  "publisher_platforms",
].join(",");

interface ApiAd {
  id: string;
  page_id: string;
  page_name: string;
  ad_delivery_start_time?: string;
  ad_creative_bodies?: string[];
  ad_creative_link_titles?: string[];
  ad_creative_link_captions?: string[];
  publisher_platforms?: string[];
}

interface ApiPage {
  data?: ApiAd[];
  paging?: { next?: string };
  error?: { message: string; code?: number };
}

export interface MetaAdsOptions {
  token?: string;
  /** Numeric Facebook page IDs, when known (from the Ad Library link: view_all_page_id=...). */
  pageIds?: string[];
  /** Words to search when page IDs are unknown, usually the brand name. */
  searchTerms?: string;
  /** The shop's domain: search results are kept only if they point to it or the page name matches. */
  host: string;
  country?: string;
  maxAds?: number;
}

export async function collectMetaAds(opts: MetaAdsOptions): Promise<AdsSnapshot> {
  const base: AdsSnapshot = { status: "skipped", fetchedAt: new Date().toISOString(), pages: [], active: [] };
  if (!opts.token) return base;
  if (!opts.pageIds?.length && !opts.searchTerms) return { ...base, status: "error", error: "no page or search term" };

  const params = new URLSearchParams({
    ad_reached_countries: JSON.stringify([opts.country ?? "BG"]),
    ad_active_status: "ACTIVE",
    ad_type: "ALL",
    fields: FIELDS,
    limit: "100",
    access_token: opts.token,
  });
  if (opts.pageIds?.length) params.set("search_page_ids", opts.pageIds.join(","));
  else params.set("search_terms", opts.searchTerms!);

  const raw: ApiAd[] = [];
  let url: string | undefined = `${GRAPH}/ads_archive?${params}`;
  try {
    for (let page = 0; url && page < 5 && raw.length < (opts.maxAds ?? 300); page++) {
      const r = await get(url, { accept: "application/json", timeoutMs: 30_000 });
      const body = JSON.parse(r.body) as ApiPage;
      if (body.error) {
        const msg = explainError(body.error);
        return { ...base, status: "error", error: redact(msg, opts.token) };
      }
      raw.push(...(body.data ?? []));
      url = body.paging?.next;
    }
  } catch (e) {
    return { ...base, status: "error", error: redact((e as Error).message, opts.token) };
  }

  const kept = opts.pageIds?.length ? raw : raw.filter((a) => belongsTo(a, opts.host, opts.searchTerms!));
  const ads = kept.map(toAd).sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));
  return { status: "ok", fetchedAt: base.fetchedAt, pages: [...new Set(ads.map((a) => a.pageName))], active: ads };
}

/** A keyword search also returns other advertisers that mention the word; keep the shop's own ads. */
export function belongsTo(a: ApiAd, host: string, brand: string): boolean {
  const domain = host.toLowerCase();
  const root = domain.split(".")[0];
  if ((a.ad_creative_link_captions ?? []).some((c) => c.toLowerCase().includes(domain))) return true;
  const page = normalise(a.page_name);
  return page === normalise(brand) || page === normalise(root) || page === normalise(domain);
}

const normalise = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export function toAd(a: ApiAd): Ad {
  return {
    id: a.id,
    pageName: a.page_name,
    startedAt: a.ad_delivery_start_time?.slice(0, 10),
    text: a.ad_creative_bodies?.[0]?.trim(),
    title: a.ad_creative_link_titles?.[0]?.trim(),
    caption: a.ad_creative_link_captions?.[0]?.trim(),
    platforms: a.publisher_platforms ?? [],
    libraryUrl: `https://www.facebook.com/ads/library/?id=${encodeURIComponent(a.id)}`,
  };
}

/** Turn the API errors we know into a next step instead of a raw message. */
export function explainError(e: { message: string; code?: number }): string {
  // 190 = expired or revoked token.
  if (e.code === 190) return "Meta token expired or invalid. Renew it: npm run meta-token";
  // 10 = no permission: the account has not finished the Ad Library API steps yet.
  if (e.code === 10) return "This Facebook account has no Ad Library API access yet. Finish the steps at https://www.facebook.com/ads/library/api";
  return e.message;
}

export interface TokenStatus {
  valid: boolean;
  /** YYYY-MM-DD, or null when the token never expires. */
  expires?: string | null;
  daysLeft?: number;
  error?: string;
}

/** Ask Meta when a token expires. A user token may inspect itself, so no app secret is needed. */
export async function checkToken(token: string, now = Date.now()): Promise<TokenStatus> {
  const params = new URLSearchParams({ input_token: token, access_token: token });
  try {
    const r = await get(`${GRAPH}/debug_token?${params}`, { accept: "application/json", timeoutMs: 30_000 });
    const body = JSON.parse(r.body) as { data?: { is_valid?: boolean; expires_at?: number; data_access_expires_at?: number }; error?: { message: string; code?: number } };
    if (body.error) return { valid: false, error: redact(explainError(body.error), token) };
    const d = body.data ?? {};
    if (!d.is_valid) return { valid: false, error: "Meta says the token is no longer valid." };
    // The token works until the earlier of its own expiry and the data-access expiry (both unix seconds, 0 = never).
    const ends = [d.expires_at, d.data_access_expires_at].filter((t): t is number => !!t).map((t) => t * 1000);
    if (!ends.length) return { valid: true, expires: null };
    const end = Math.min(...ends);
    return { valid: true, expires: new Date(end).toISOString().slice(0, 10), daysLeft: Math.floor((end - now) / 86_400_000) };
  } catch (e) {
    return { valid: false, error: redact((e as Error).message, token) };
  }
}

function redact(msg: string, token: string): string {
  return msg.split(token).join("***");
}

/** Brand words for the Ad Library search: the company name without the domain ending. */
export function brandTerms(name: string, host: string): string {
  const fromName = name.replace(/\.(bg|com|eu|net|shop|store)$/i, "").trim();
  return fromName && !fromName.includes(" ") ? fromName : host.split(".")[0];
}

/** Exchange a short-lived token from the Graph API Explorer for a 60-day one. */
export async function exchangeToken(appId: string, appSecret: string, shortToken: string): Promise<{ token: string; expiresInDays?: number }> {
  const params = new URLSearchParams({
    grant_type: "fb_exchange_token",
    client_id: appId,
    client_secret: appSecret,
    fb_exchange_token: shortToken,
  });
  const r = await get(`${GRAPH}/oauth/access_token?${params}`, { accept: "application/json" });
  const body = JSON.parse(r.body) as { access_token?: string; expires_in?: number; error?: { message: string } };
  if (!body.access_token) throw new Error(redact(redact(body.error?.message ?? `HTTP ${r.status}`, appSecret), shortToken));
  return { token: body.access_token, expiresInDays: body.expires_in ? Math.round(body.expires_in / 86400) : undefined };
}

import { chatgptAdsEnabled } from "../ads.js";
import { redact } from "../http.js";
import type { Ad, AdsSnapshot } from "../types.js";

// PROVISIONAL: replace when OpenAI publishes the repository API
// Assumed contract: bearer-authenticated GET with a country, active status and advertiser
// IDs or a search term. The JSON envelope contains data and an opaque next_cursor.
// Only the public Article 39 repository is queried.
const REPOSITORY = "https://api.openai.com/v1/ads/repository";
const MAX_PAGES = 5;

interface ApiAd {
  id: string;
  status: "active" | "ended";
  advertiser: { id: string; name: string; domain?: string };
  payer?: string;
  creative?: { text?: string; title?: string; landing_url?: string };
  started_at?: string;
  ended_at?: string;
  targeting?: string[];
  reach_by_country?: Record<string, number>;
}

interface ApiPage {
  data?: ApiAd[];
  next_cursor?: string | null;
  error?: { message?: string };
}

export interface ChatgptAdsOptions {
  token?: string;
  host: string;
  /** IDs for known advertisers, keyed by site in the crawl options. */
  advertiserIds?: string[];
  searchTerms?: string;
  country?: string;
}

export async function collectChatgptAds(opts: ChatgptAdsOptions): Promise<AdsSnapshot> {
  const base: AdsSnapshot = { status: "skipped", fetchedAt: new Date().toISOString(), pages: [], active: [] };
  const token = opts.token ?? process.env.CHATGPT_ADS_TOKEN;
  if (!chatgptAdsEnabled() || !token) return base;

  const params = new URLSearchParams({ country: opts.country ?? "BG", status: "active", limit: "100" });
  if (opts.advertiserIds?.length) params.set("advertiser_ids", opts.advertiserIds.join(","));
  else params.set("q", opts.searchTerms || opts.host);

  const ads = new Map<string, Ad>();
  const cursors = new Set<string>();
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const response = await fetch(`${REPOSITORY}?${params}`, {
        headers: { accept: "application/json", authorization: `Bearer ${token}` },
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
      const body = await response.json().catch(() => undefined) as ApiPage | undefined;
      if (body?.error) {
        const message = typeof body.error.message === "string" ? body.error.message : "Ad repository error";
        return { ...base, status: "error", error: redact(redact(message, token), encodeURIComponent(token)) };
      }
      if (!response.ok) return { ...base, status: "error", error: `HTTP ${response.status}` };
      if (!Array.isArray(body?.data)) return { ...base, status: "error", error: "Invalid ad repository response" };
      for (const ad of body.data) {
        if (typeof ad?.id !== "string" || !ad.id || !["active", "ended"].includes(ad.status) || typeof ad.advertiser?.name !== "string") {
          return { ...base, status: "error", error: "Invalid ad repository record" };
        }
        if (ad.status === "active" && belongsTo(ad, opts)) ads.set(ad.id, toAd(ad));
      }

      const cursor = body.next_cursor;
      if (cursor == null || cursor === "") {
        const active = [...ads.values()].sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));
        return { ...base, status: "ok", pages: [...new Set(active.map((a) => a.pageName))], active };
      }
      if (typeof cursor !== "string" || cursors.has(cursor)) break;
      cursors.add(cursor);
      params.set("cursor", cursor);
    }
    // A partial result could falsely report that ads on unread pages stopped.
    return { ...base, status: "error", error: "Incomplete ad repository pagination" };
  } catch {
    return { ...base, status: "error", error: "Could not read the ad repository" };
  }
}

function belongsTo(ad: ApiAd, { host, searchTerms, advertiserIds }: ChatgptAdsOptions): boolean {
  if (advertiserIds?.includes(ad.advertiser.id)) return true;
  const domain = hostname(host);
  if (domain && [ad.advertiser.domain, ad.creative?.landing_url].some((url) => {
    const candidate = hostname(url);
    return candidate === domain || candidate?.endsWith(`.${domain}`);
  })) return true;

  const name = normalise(ad.advertiser.name);
  return !!name && [searchTerms, domain, domain?.split(".")[0]].some((term) => term && normalise(term) === name);
}

const normalise = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

function hostname(input?: string): string | undefined {
  if (!input) return undefined;
  try {
    const url = new URL(input.includes("://") ? input : `https://${input}`);
    if (url.protocol === "https:" || url.protocol === "http:") return url.hostname.replace(/^www\./, "").replace(/\.$/, "");
  } catch {
    return undefined;
  }
}

const day = (value?: string) => /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value ?? "") ? value?.slice(0, 10) : undefined;

function toAd(a: ApiAd): Ad {
  return {
    id: a.id,
    source: "chatgpt",
    pageName: a.advertiser.name,
    advertiser: a.advertiser.name,
    payer: a.payer,
    startedAt: day(a.started_at),
    endedAt: day(a.ended_at),
    text: a.creative?.text?.trim(),
    title: a.creative?.title?.trim(),
    targeting: a.targeting,
    reachByCountry: a.reach_by_country,
    platforms: ["chatgpt"],
    libraryUrl: `${REPOSITORY}/${encodeURIComponent(a.id)}`,
  };
}

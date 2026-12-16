import { bingAdsEnabled, brandKey, daysAgo, pointsTo, sameBrand } from "../ads.js";
import type { Ad, AdsSnapshot } from "../types.js";

/**
 * Microsoft Advertising ads (Bing, Copilot, MSN, Yahoo and DuckDuckGo search) from Microsoft's public Ad Library API:
 * https://learn.microsoft.com/en-us/advertising/guides/ad-library-api
 *
 * Free and keyless (the DSA ad repository for the EEA). It has no domain search, so we look the advertiser up by
 * brand name and keep only ads that point to the business's site, or whose advertiser carries its exact brand name.
 * "Active" means shown in Bulgaria in the last WINDOW_DAYS days: Microsoft's end dates lag 1 to 3 days, and a
 * window stops an ad from "stopping" and "starting" again over a quiet weekend.
 */
const API = "https://adlibrary.api.bingads.microsoft.com/api/v1";
/** Microsoft's own country ID for Bulgaria (not the ISO code). */
export const BING_COUNTRY_BG = "26";
const WINDOW_DAYS = 7;
const PAGE = 100;
const MAX_PAGES = 3;
const MAX_ADVERTISERS = 3;

interface ApiAdvertiser {
  AdvertiserId: number | string;
  AdvertiserName: string;
  AdvertiserCountry?: string;
  IsVerified?: boolean;
}

interface ApiAd {
  AdId: number | string;
  AdvertiserId?: number | string;
  AdvertiserName?: string;
  Title?: string;
  Description?: string;
  DisplayUrl?: string;
  DestinationUrl?: string;
}

export interface BingAdsOptions {
  host: string;
  /** Business name, e.g. "Shoes.bg" or "Кафешоп". */
  name: string;
  /** Known Microsoft advertiser IDs for this site; skips the name search. */
  advertiserIds?: string[];
  fetchImpl?: typeof fetch;
  now?: number;
}

export async function collectBingAds(opts: BingAdsOptions): Promise<AdsSnapshot> {
  const base: AdsSnapshot = { status: "skipped", fetchedAt: new Date(opts.now ?? Date.now()).toISOString(), pages: [], active: [] };
  if (!bingAdsEnabled()) return base;
  const call = async <T>(path: string, params: Record<string, string>): Promise<T[]> => {
    const res = await (opts.fetchImpl ?? fetch)(`${API}/${path}?${new URLSearchParams(params)}`, {
      headers: { accept: "application/json", "user-agent": "CompSpyBot/0.1 (+https://compspy.com/)" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`Microsoft Ad Library answered HTTP ${res.status}`);
    const body = (await res.json()) as T[] | { value?: T[] };
    return Array.isArray(body) ? body : body.value ?? [];
  };

  const root = opts.host.replace(/^www\./, "").split(".")[0];
  const brands = [opts.name, root, opts.host];
  const window = { countryCodes: BING_COUNTRY_BG, startDate: daysAgo(WINDOW_DAYS, opts.now), endDate: daysAgo(0, opts.now) };
  try {
    let advertisers: { id: string; name?: string }[] = (opts.advertiserIds ?? []).map((id) => ({ id }));
    if (!advertisers.length) {
      const terms = [...new Set([opts.name, root].map((t) => t.replace(/\.(bg|com|eu|net|shop|store)$/i, "").trim()).filter((t) => brandKey(t).length >= 3))];
      const found = new Map<string, ApiAdvertiser>();
      for (const term of terms) for (const a of await call<ApiAdvertiser>("Advertisers", { searchText: term, top: "10" })) found.set(String(a.AdvertiserId), a);
      // Exact brand names first, then Bulgarian advertisers; agencies and namesakes come last and are filtered by domain.
      const rank = (a: ApiAdvertiser) => (sameBrand(a.AdvertiserName, ...brands) ? 0 : 2) + (a.AdvertiserCountry === "BG" || a.AdvertiserCountry === "Bulgaria" ? 0 : 1);
      advertisers = [...found.values()].sort((a, b) => rank(a) - rank(b)).slice(0, MAX_ADVERTISERS).map((a) => ({ id: String(a.AdvertiserId), name: a.AdvertiserName }));
    }

    const raw = new Map<string, ApiAd>();
    for (const adv of advertisers) {
      for (let page = 0; page < MAX_PAGES; page++) {
        const ads = await call<ApiAd>("Ads", { ...window, advertiserId: adv.id, top: String(PAGE), skip: String(page * PAGE) });
        for (const a of ads) raw.set(String(a.AdId), { AdvertiserName: adv.name, ...a });
        if (ads.length < PAGE) break;
      }
    }
    // No advertiser by that name: the ad text search often still finds ads that show the domain.
    if (!advertisers.length && brandKey(root).length >= 3) {
      for (const a of await call<ApiAd>("Ads", { ...window, searchText: root, top: String(PAGE) })) raw.set(String(a.AdId), a);
    }

    const known = !!opts.advertiserIds?.length;
    const kept = [...raw.values()].filter((a) => known || pointsTo(a.DisplayUrl, opts.host) || pointsTo(a.DestinationUrl, opts.host) || sameBrand(a.AdvertiserName ?? "", ...brands));
    const active = kept.map(toAd);
    return { status: "ok", fetchedAt: base.fetchedAt, pages: [...new Set(active.map((a) => a.pageName))], active };
  } catch (e) {
    return { ...base, status: "error", error: (e as Error).message.slice(0, 200) };
  }
}

export function toAd(a: ApiAd): Ad {
  const id = String(a.AdId);
  return {
    source: "bing",
    id,
    pageName: a.AdvertiserName?.trim() || "Microsoft Advertising",
    title: a.Title?.trim() || undefined,
    text: a.Description?.trim() || undefined,
    caption: a.DisplayUrl?.trim() || undefined,
    platforms: ["bing"],
    libraryUrl: `https://adlibrary.ads.microsoft.com/ad/${encodeURIComponent(id)}`,
  };
}

import type { Ad, AdSource, CompanySnapshot } from "./types.js";

export const AD_SOURCES = ["meta", "chatgpt"] as const;

export const AD_LABELS = {
  meta: { platform: "Meta", placement: "във Facebook и Instagram", platforms: "Facebook, Instagram", library: "Meta Ad Library" },
  chatgpt: { platform: "ChatGPT", placement: "в ChatGPT", platforms: "ChatGPT", library: "публичния регистър на рекламите в ChatGPT" },
};

export function chatgptAdsEnabled(): boolean {
  return process.env.CHATGPT_ADS_ENABLED === "1";
}

export const adsFor = (c: CompanySnapshot, source: AdSource) => source === "chatgpt" ? c.chatgptAds : c.ads;

/** Use a calendar year, clamping leap day to February 28 when needed. */
export function chatgptAdsCutoff(now = Date.now()): string {
  const date = new Date(now);
  const month = date.getUTCMonth();
  date.setUTCFullYear(date.getUTCFullYear() - 1);
  if (date.getUTCMonth() !== month) date.setUTCDate(0);
  return date.toISOString();
}

/** Keep short creative text for the next diff and dashboard. */
export function shortAdText(text?: string): string | undefined {
  const clean = text?.replace(/\s+/g, " ").trim();
  return clean && clean.length > 140 ? clean.slice(0, 139) + "…" : clean;
}

export function storedChatgptAd(ad: Ad): Ad {
  return {
    id: ad.id,
    source: ad.source,
    pageName: ad.pageName,
    advertiser: ad.advertiser,
    text: shortAdText(ad.text),
    title: shortAdText(ad.title),
    startedAt: ad.startedAt,
    endedAt: ad.endedAt,
    reachByCountry: ad.reachByCountry,
    platforms: ad.platforms,
    libraryUrl: ad.libraryUrl,
  };
}

import type { Ad, AdSource, CompanySnapshot } from "./types.js";

export const AD_SOURCES = ["meta", "google", "bing", "chatgpt"] as const;

export const AD_LABELS = {
  meta: { platform: "Meta", placement: "във Facebook и Instagram", platforms: "Facebook, Instagram", library: "Meta Ad Library" },
  chatgpt: { platform: "ChatGPT", placement: "в ChatGPT", platforms: "ChatGPT", library: "публичния регистър на рекламите в ChatGPT" },
  google: { platform: "Google", placement: "в Google", platforms: "Google Търсене, YouTube, Shopping", library: "Центъра за прозрачност на рекламите на Google" },
  bing: { platform: "Bing", placement: "в Bing", platforms: "Bing, Copilot", library: "библиотеката с реклами на Microsoft" },
};

/** Where each source lives on a company snapshot (Meta came first, as plain `ads`). */
export const AD_FIELD = { meta: "ads", chatgpt: "chatgptAds", google: "googleAds", bing: "bingAds" } as const;

export function chatgptAdsEnabled(): boolean {
  return process.env.CHATGPT_ADS_ENABLED === "1";
}

export const adsFor = (c: CompanySnapshot, source: AdSource) => c[AD_FIELD[source]];

/** Bing ads are read from Microsoft's public Ad Library API: free and keyless, so on unless switched off. */
export function bingAdsEnabled(): boolean {
  return process.env.BING_ADS_ENABLED !== "0";
}

/** Google ads need a BigQuery service account (GOOGLE_ADS_SERVICE_ACCOUNT); without one they are skipped. */
export function googleAdsEnabled(): boolean {
  return process.env.GOOGLE_ADS_ENABLED !== "0" && !!process.env.GOOGLE_ADS_SERVICE_ACCOUNT;
}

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

const BG_LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p",
  р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sht", ъ: "a", ь: "y", ю: "yu", я: "ya",
};

/** Company form words that advertisers add to their name: "Кафешоп ЕООД", "Shoes Ltd". */
const LEGAL_FORMS = /\b(eood|ood|ead|ad|et|sd|kd|ltd|llc|gmbh|srl|sa|inc|bv|ou)\b/g;

/**
 * Advertiser names to compare with a site's brand: lower case, Bulgarian Cyrillic in Latin letters, without the
 * company form and punctuation. "Кафешоп ЕООД" and "cafeshop.bg" both give "kafeshop"; "ТЕХНОПОЛИС" and
 * "technopolis" both give "tehnopolis" (ch and х read as h, c as k).
 */
export function brandWords(name: string): string[] {
  const latin = name.toLowerCase().replace(/[а-я]/g, (ch) => BG_LATIN[ch] ?? ch);
  return latin
    .replace(/\.(bg|com|eu|net|shop|store|org)\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(LEGAL_FORMS, " ")
    .replace(/ch/g, "h")
    .replace(/c/g, "k")
    .split(/\s+/)
    .filter(Boolean);
}

export const brandKey = (name: string) => brandWords(name).join("");

/** The first word of the advertiser's name, e.g. "emag" for "EMAG INTERNATIONAL OOD". */
export const firstWordKey = (name: string) => brandWords(name)[0] ?? "";

/** The advertiser name is the business's brand, site name or domain. */
export function sameBrand(advertiser: string, ...brands: string[]): boolean {
  const key = brandKey(advertiser);
  return key.length >= 3 && brands.some((b) => brandKey(b) === key);
}

/** The ad points at the business's own site: "shoes.bg", "www.shoes.bg/sale", "https://shop.shoes.bg/x". */
export function pointsTo(url: string | undefined, host: string): boolean {
  if (!url) return false;
  const domain = host.toLowerCase().replace(/^www\./, "");
  let h = url.trim().toLowerCase();
  try {
    h = new URL(/^https?:\/\//.test(h) ? h : `https://${h}`).hostname;
  } catch {
    return false;
  }
  h = h.replace(/^www\./, "");
  return h === domain || h.endsWith(`.${domain}`);
}

/** YYYY-MM-DD, `days` before `now`. */
export const daysAgo = (days: number, now = Date.now()) => new Date(now - days * 86_400_000).toISOString().slice(0, 10);

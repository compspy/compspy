import { bingAdsEnabled, chatgptAdsEnabled, storedChatgptAd } from "./ads.js";
import { collectBingAds } from "./collect/bing-ads.js";
import { suggestActions } from "./actions.js";
import { collectReviews, forStorage, suggestRivals, type FoundPlace } from "./collect/google-places.js";
import { collectAiReadiness } from "./collect/ai-readiness.js";
import { collectChatgptAds } from "./collect/chatgpt-ads.js";
import { brandTerms, collectMetaAds } from "./collect/meta-ads.js";
import { collectWebsite, type WebsiteOptions } from "./collect/website.js";
import { facts, matchPrices, type CompanyFacts, type PriceMatch } from "./compare.js";
import { diffCompany } from "./diff.js";
import { hostOf, mapLimit, normaliseSite } from "./http.js";
import { DEFAULT_BRANDING, renderReport } from "./report/render.js";
import { FileStore, type Store } from "./store.js";
import type { Action, AdsSnapshot, Branding, Change, CompanySnapshot, Snapshot } from "./types.js";

const HOUR = 3_600_000;

export interface CrawlOptions extends WebsiteOptions {
  store?: Store;
  /** Most products kept per site (the plan's limit). Default: no limit. */
  maxProducts?: number;
  /** Meta Ad Library token. Without it, ads are skipped and the report says so. */
  metaToken?: string;
  /** Known Facebook page IDs per site, e.g. { "shoes.bg": ["1234567890"] }. Otherwise we search by brand name. */
  facebookPages?: Record<string, string[]>;
  /** Known ChatGPT advertiser IDs keyed by site host. */
  chatgptAdvertisers?: Record<string, string[]>;
  /** Known Microsoft Advertising advertiser IDs keyed by site host. Otherwise we search by brand name. */
  bingAdvertisers?: Record<string, string[]>;
  /** Known Google advertiser IDs (AR...) keyed by site host. Otherwise we match the advertiser's name. */
  googleAdvertisers?: Record<string, string[]>;
  /**
   * Google ads already read for these hosts in one shared weekly BigQuery query (collectGoogleAds). A host not in it
   * keeps its last Google ads, so they never "stop" just because this run did not read Google.
   */
  googleAds?: Record<string, AdsSnapshot>;
  /** Google Places key. Without it, reviews and rival suggestions are skipped. */
  googleKey?: string;
  /** City to help find the shop on Google Maps, e.g. "Бургас". */
  city?: string;
  /** Reuse a site's last crawl if it is younger than this, so a rival shared by many customers is crawled once. Default 20 h. */
  maxAgeHours?: number;
  /** Google reviews are refreshed this often. Default 7 days. */
  reviewsMaxAgeDays?: number;
  /** AI readiness is rechecked this often. Default 7 days. Set to 0 to skip it. */
  aiMaxAgeDays?: number;
  /** Reuse a fresh crawl even when it failed (the app retries failed sites in its next crawl round instead). */
  reuseFailed?: boolean;
}

export interface RunOptions extends CrawlOptions {
  site: string;
  rivals: string[];
  branding?: Partial<Branding>;
  /** Sites fetched at the same time. Kept low to be polite and to stay cheap. */
  siteConcurrency?: number;
  /** How many nearby rivals to add automatically when none are given. */
  autoRivals?: number;
  /** Look up nearby rivals on Google Maps (costs a Places request). Default true. */
  suggestRivals?: boolean;
  /** Record this report as seen, so the next one shows only newer changes. Default true. */
  saveState?: boolean;
  /** Free check: the AI part shows only the scores. The diagnosis and the fixes are for paying businesses. */
  aiScoreOnly?: boolean;
}

export interface RunResult {
  snapshot: Snapshot;
  changes: Change[];
  html: string;
  /** This customer has no earlier report. */
  firstRun: boolean;
  actions: Action[];
  matches: PriceMatch[];
  self: CompanyFacts;
  rivals: CompanyFacts[];
  suggestions: FoundPlace[];
}

/**
 * Bring one site up to date: reuse a fresh crawl, else crawl it, diff against the last crawl,
 * and store only the latest state plus the changes.
 */
export async function refreshCompany(input: string, role: CompanySnapshot["role"], opts: CrawlOptions): Promise<{ company: CompanySnapshot; crawled: boolean }> {
  const store = opts.store ?? new FileStore();
  const host = hostOf(normaliseSite(input));
  const prev = await store.latest(host);
  const chatgptEnabled = chatgptAdsEnabled();
  const age = (iso?: string) => (iso ? Date.now() - Date.parse(iso) : Infinity);
  // A failed crawl is not reused (unless asked): try the site again next time.
  if (prev && (prev.website.ok || opts.reuseFailed) && age(prev.website.fetchedAt) < (opts.maxAgeHours ?? 20) * HOUR) {
    const company = { ...prev, role };
    if (!chatgptEnabled) delete company.chatgptAds;
    return { company, crawled: false };
  }

  const website = await collectWebsite(normaliseSite(input), opts);
  if (opts.maxProducts !== undefined && website.products.length > opts.maxProducts) website.products = website.products.slice(0, opts.maxProducts);
  const company: CompanySnapshot = { host, name: companyName(website.siteName, website.title, hostOf(website.url)), role, website };
  company.ads = await collectMetaAds({ token: opts.metaToken, host, pageIds: opts.facebookPages?.[host], searchTerms: brandTerms(company.name, host) });

  const google = opts.googleAds?.[host];
  // A failed weekly read keeps last week's ads (with their old date, so the next run tries again).
  const googleAds = google?.status === "ok" || !prev?.googleAds ? google ?? prev?.googleAds : prev.googleAds;
  if (googleAds) company.googleAds = googleAds;
  if (bingAdsEnabled()) company.bingAds = await collectBingAds({ host, name: company.name, advertiserIds: opts.bingAdvertisers?.[host] });

  if (chatgptEnabled) {
    // Use the full business name for an exact advertiser-name match.
    company.chatgptAds = await collectChatgptAds({ host, advertiserIds: opts.chatgptAdvertisers?.[host], searchTerms: company.name });
  }

  // Reviews change slowly and cost money: weekly, cached in between.
  const reviewsFresh = prev?.reviews?.status === "ok" && age(prev.reviews.fetchedAt) < (opts.reviewsMaxAgeDays ?? 7) * 24 * HOUR;
  company.reviews = reviewsFresh ? prev!.reviews : await collectReviews({ key: opts.googleKey, name: company.name, host, city: opts.city });

  // AI readiness: a few plain fetches, no AI calls. Weekly is enough, the checks change slowly.
  const aiDays = opts.aiMaxAgeDays ?? 7;
  if (aiDays > 0 && website.ok) {
    company.ai = prev?.ai && age(prev.ai.checkedAt) < aiDays * 24 * HOUR
      ? prev.ai
      : (await collectAiReadiness({ url: website.url, productSource: website.productSource, productUrl: website.products.find((p) => p.url)?.url, reviews: company.reviews }).catch(() => undefined)) ?? prev?.ai;
  }

  const changes = diffCompany(prev, company);
  // Picture links are only needed for "new product" changes (already in `changes`): keep the stored snapshot small.
  const products = company.website.products.map(({ image: _image, ...p }) => p);
  const stored = { ...company, website: { ...company.website, products }, reviews: forStorage(company.reviews) };
  if (company.chatgptAds) {
    const { active, fetchedAt, status } = company.chatgptAds;
    stored.chatgptAds = { status, fetchedAt, pages: [], active: active.map(storedChatgptAd) };
  }
  await store.save(stored, changes);
  return { company, crawled: true };
}

/** og:site_name, else a domain-like part of the title, else the domain itself. */
export function companyName(siteName: string | undefined, title: string | undefined, host: string): string {
  // Skip generic site names such as "Онлайн магазин за кафе".
  if (siteName && siteName.length <= 40 && !/магазин|онлайн|online|shop|store/i.test(siteName)) return siteName;
  const fromTitle = shortName(title);
  return fromTitle && /\.\p{L}{2,}$/u.test(fromTitle) ? fromTitle : host;
}

/**
 * Page title -> business name. "Обувки онлайн | Shoes.bg" -> "Shoes.bg", "Стъпка.бг - обувки онлайн" -> "Стъпка.бг".
 * Prefers a part that looks like a domain, else the shortest part (brand names are usually shorter than slogans).
 */
export function shortName(title?: string): string | undefined {
  if (!title) return undefined;
  const parts = title.split(/\s[|–—-]\s|\s[|–—]|[|–—]\s/).map((s) => s.trim()).filter(Boolean);
  const domain = parts.find((p) => /\.\p{L}{2,}$/u.test(p));
  const pick = domain ?? [...parts].sort((a, b) => a.length - b.length)[0];
  return pick && pick.length <= 40 ? pick : undefined;
}

/** One report: refresh every site (sharing fresh crawls), collect the changes this customer hasn't seen, write the report. */
export async function runSnapshot(opts: RunOptions): Promise<RunResult> {
  const store = opts.store ?? new FileStore();
  opts = { ...opts, store };
  const { company: self } = await refreshCompany(opts.site, "self", opts);

  // Rivals nearby on Google Maps: shown as suggestions, and used as the rival list when none was given.
  let suggestions: FoundPlace[] = [];
  const place = (self.reviews as { place?: FoundPlace } | undefined)?.place;
  if (opts.googleKey && place && opts.suggestRivals !== false) {
    try {
      suggestions = await suggestRivals({ key: opts.googleKey, place });
    } catch {
      suggestions = [];
    }
  }
  const rivalInputs = opts.rivals.length ? opts.rivals : suggestions.slice(0, opts.autoRivals ?? 3).map((s) => s.website!);
  const rivals = (await mapLimit(rivalInputs, opts.siteConcurrency ?? 2, (input) => refreshCompany(input, "rival", opts))).map((r) => r.company);

  const state = await store.customer(self.host);
  const since = state.lastReportAt ? new Date(state.lastReportAt) : undefined;
  const chatgptEnabled = chatgptAdsEnabled();
  const changes = (await Promise.all(rivals.map((r) => store.changesSince(r.host, state.lastReportAt))))
    .flat().filter((c) => chatgptEnabled || c.source !== "chatgpt");
  const newRivals = rivals.filter((r) => !state.rivals.includes(r.host)).map((r) => r.host);

  const matches = matchPrices(self, rivals);
  const actions = suggestActions({ self, rivals, changes, matches, firstRun: !since, newRivals });
  const snapshot: Snapshot = { version: 1, createdAt: new Date().toISOString(), self, rivals };

  const tracked = new Set(rivals.map((r) => r.host));
  const selfFacts = facts(self);
  const rivalFacts = rivals.map((r) => ({ ...facts(r), firstSeen: !!since && newRivals.includes(r.host) }));
  const newSuggestions = suggestions.filter((s) => s.website && !tracked.has(hostOf(normaliseSite(s.website))));
  const html = renderReport({
    // A white-label report never mentions CompSpy unless the agency writes it into its own footer.
    branding: opts.branding?.name ? { ...DEFAULT_BRANDING, footer: undefined, ...opts.branding } : { ...DEFAULT_BRANDING, ...opts.branding },
    generatedAt: new Date(snapshot.createdAt),
    self: selfFacts,
    rivals: rivalFacts,
    actions,
    changes,
    matches,
    since,
    suggestions: newSuggestions,
    aiScoreOnly: opts.aiScoreOnly,
  });

  if (opts.saveState !== false) await store.saveCustomer(self.host, { lastReportAt: snapshot.createdAt, rivals: [...tracked] });
  return { snapshot, changes, html, firstRun: !since, actions, matches, self: selfFacts, rivals: rivalFacts, suggestions: newSuggestions };
}

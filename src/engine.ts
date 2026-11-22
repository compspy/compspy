import { suggestActions } from "./actions.js";
import { collectReviews, forStorage, suggestRivals, type FoundPlace } from "./collect/google-places.js";
import { brandTerms, collectMetaAds } from "./collect/meta-ads.js";
import { collectWebsite, type WebsiteOptions } from "./collect/website.js";
import { facts, matchPrices } from "./compare.js";
import { diffCompany } from "./diff.js";
import { hostOf, mapLimit, normaliseSite } from "./http.js";
import { DEFAULT_BRANDING, renderReport } from "./report/render.js";
import { FileStore } from "./store.js";
import type { Branding, Change, CompanySnapshot, Snapshot } from "./types.js";

export interface RunOptions extends WebsiteOptions {
  site: string;
  rivals: string[];
  branding?: Partial<Branding>;
  store?: FileStore;
  /** Sites fetched at the same time. Kept low to be polite and to stay cheap. */
  siteConcurrency?: number;
  /** Meta Ad Library token. Without it, ads are skipped and the report says so. */
  metaToken?: string;
  /** Known Facebook page IDs per site, e.g. { "shoes.bg": ["1234567890"] }. Otherwise we search by brand name. */
  facebookPages?: Record<string, string[]>;
  /** Google Places key. Without it, reviews and rival suggestions are skipped. */
  googleKey?: string;
  /** City to help find the shop on Google Maps, e.g. "Бургас". */
  city?: string;
  /** How many nearby rivals to add automatically when none are given. */
  autoRivals?: number;
}

export interface RunResult {
  snapshot: Snapshot;
  changes: Change[];
  html: string;
  /** No rival had an earlier snapshot. */
  firstRun: boolean;
}

async function collectCompany(input: string, role: CompanySnapshot["role"], opts: WebsiteOptions): Promise<CompanySnapshot> {
  const url = normaliseSite(input);
  const website = await collectWebsite(url, opts);
  const host = hostOf(website.url);
  return { host, name: companyName(website.siteName, website.title, host), role, website };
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

/** One full run: fetch every site, compare with the last run, write a report. */
export async function runSnapshot(opts: RunOptions): Promise<RunResult> {
  const store = opts.store ?? new FileStore();
  const self = await collectCompany(opts.site, "self", opts);
  const selfReviews = await collectReviews({ key: opts.googleKey, name: self.name, host: self.host, city: opts.city });
  self.reviews = selfReviews;

  // Rivals nearby on Google Maps: shown as suggestions, and used as the rival list when none was given.
  let suggestions: FoundPlace[] = [];
  if (opts.googleKey && selfReviews.place) {
    try {
      suggestions = await suggestRivals({ key: opts.googleKey, place: selfReviews.place });
    } catch {
      suggestions = [];
    }
  }
  const given = new Set(opts.rivals.map((r) => hostOf(normaliseSite(r))));
  const rivalInputs = opts.rivals.length ? opts.rivals : suggestions.slice(0, opts.autoRivals ?? 3).map((s) => s.website!);
  const rivals = await mapLimit(rivalInputs, opts.siteConcurrency ?? 2, (input) => collectCompany(input, "rival", opts));
  const companies = [self, ...rivals];
  for (const r of rivals) r.reviews = await collectReviews({ key: opts.googleKey, name: r.name, host: r.host, city: opts.city });

  // Ads one company at a time: the Ad Library API has an hourly call limit.
  for (const c of companies) {
    const pageIds = opts.facebookPages?.[c.host];
    c.ads = await collectMetaAds({ token: opts.metaToken, host: c.host, pageIds, searchTerms: brandTerms(c.name, c.host) });
  }

  const previous = await Promise.all(companies.map((c) => store.latest(c.host)));
  const rivalPrev = previous.slice(1);
  const changes = rivals.flatMap((r, i) => diffCompany(rivalPrev[i], r));
  // "Since" only counts rivals we saw before; new rivals are marked as first seen.
  const prevDates = rivalPrev.filter(Boolean).map((p) => new Date(p!.website.fetchedAt).getTime());
  const since = prevDates.length ? new Date(Math.min(...prevDates)) : undefined;
  const newRivals = rivals.filter((_, i) => !rivalPrev[i]).map((r) => r.host);

  const matches = matchPrices(self, rivals);
  const actions = suggestActions({ self, rivals, changes, matches, firstRun: !since, newRivals });
  const snapshot: Snapshot = { version: 1, createdAt: new Date().toISOString(), self, rivals };

  const html = renderReport({
    // A white-label report never mentions CompSpy unless the agency writes it into its own footer.
    branding: opts.branding?.name ? { ...DEFAULT_BRANDING, footer: undefined, ...opts.branding } : { ...DEFAULT_BRANDING, ...opts.branding },
    generatedAt: new Date(snapshot.createdAt),
    self: facts(self),
    rivals: rivals.map((r, i) => ({ ...facts(r), firstSeen: !rivalPrev[i] })),
    actions,
    changes,
    matches,
    since,
    suggestions: suggestions.filter((s) => s.website && !given.has(hostOf(normaliseSite(s.website))) && !rivals.some((r) => s.website!.includes(r.host))),
  });

  // Review texts appear in this report only; between runs we keep IDs and star ratings.
  await store.save({ ...snapshot, self: { ...self, reviews: forStorage(self.reviews) }, rivals: rivals.map((r) => ({ ...r, reviews: forStorage(r.reviews) })) });
  return { snapshot, changes, html, firstRun: !since };
}

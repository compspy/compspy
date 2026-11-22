import type { Review, ReviewsSnapshot } from "../types.js";

/**
 * Google Places API (New): find a business on Google Maps, read its rating and latest reviews,
 * and suggest nearby rivals of the same type. Needs GOOGLE_PLACES_API_KEY (see README).
 *
 * Calls per run: one text search per company to find it, one details call for its reviews,
 * and one nearby search when suggesting rivals. A daily snapshot of 4 companies stays well
 * inside Google's free monthly allowance.
 */
const API = "https://places.googleapis.com/v1";

interface ApiPlace {
  id: string;
  displayName?: { text: string };
  formattedAddress?: string;
  location?: { latitude: number; longitude: number };
  rating?: number;
  userRatingCount?: number;
  websiteUri?: string;
  googleMapsUri?: string;
  primaryType?: string;
  reviews?: {
    name: string;
    rating: number;
    text?: { text: string };
    originalText?: { text: string };
    publishTime?: string;
    authorAttribution?: { displayName?: string };
  }[];
}

export interface FoundPlace {
  id: string;
  name: string;
  address?: string;
  website?: string;
  location?: { latitude: number; longitude: number };
  primaryType?: string;
  rating?: number;
  count?: number;
}

type Fetch = typeof fetch;

async function call<T>(key: string, path: string, fieldMask: string, body?: object, f: Fetch = fetch): Promise<T> {
  const res = await f(`${API}/${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": fieldMask },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json()) as T & { error?: { message: string } };
  if (!res.ok || json.error) throw new Error((json.error?.message ?? `HTTP ${res.status}`).split(key).join("***"));
  return json;
}

const SEARCH_FIELDS = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.location",
  "places.websiteUri",
  "places.primaryType",
  "places.rating",
  "places.userRatingCount",
].join(",");

const toFound = (p: ApiPlace): FoundPlace => ({
  id: p.id,
  name: p.displayName?.text ?? p.id,
  address: p.formattedAddress,
  website: p.websiteUri,
  location: p.location,
  primaryType: p.primaryType,
  rating: p.rating,
  count: p.userRatingCount,
});

const bareHost = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

/**
 * Find a shop on Google Maps by name, keeping only places whose website is the shop's domain,
 * so we never report someone else's reviews.
 */
export async function findPlace(key: string, name: string, host: string, city?: string, f?: Fetch): Promise<FoundPlace | undefined> {
  const query = [name, city].filter(Boolean).join(" ");
  const r = await call<{ places?: ApiPlace[] }>(key, "places:searchText", SEARCH_FIELDS, { textQuery: query, languageCode: "bg", regionCode: "BG" }, f);
  const want = host.replace(/^www\./, "").toLowerCase();
  const hit = (r.places ?? []).find((p) => p.websiteUri && bareHost(p.websiteUri) === want);
  return hit ? toFound(hit) : undefined;
}

export async function collectReviews(opts: { key?: string; name: string; host: string; city?: string; fetch?: Fetch }): Promise<ReviewsSnapshot & { place?: FoundPlace }> {
  const base = { fetchedAt: new Date().toISOString(), recent: [] as Review[] };
  if (!opts.key) return { ...base, status: "skipped" };
  try {
    const place = await findPlace(opts.key, opts.name, opts.host, opts.city, opts.fetch);
    if (!place) return { ...base, status: "not_found" };
    const d = await call<ApiPlace>(
      opts.key,
      `places/${encodeURIComponent(place.id)}?languageCode=bg`,
      "id,displayName,formattedAddress,googleMapsUri,rating,userRatingCount,reviews",
      undefined,
      opts.fetch,
    );
    const recent = (d.reviews ?? [])
      .map((rv) => ({
        id: rv.name,
        rating: rv.rating,
        text: (rv.originalText?.text ?? rv.text?.text)?.trim(),
        author: rv.authorAttribution?.displayName,
        publishedAt: rv.publishTime?.slice(0, 10),
      }))
      .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
    return {
      ...base,
      status: "ok",
      placeId: d.id,
      placeName: d.displayName?.text,
      address: d.formattedAddress,
      mapsUrl: d.googleMapsUri,
      rating: d.rating,
      count: d.userRatingCount,
      recent,
      place,
    };
  } catch (e) {
    return { ...base, status: "error", error: (e as Error).message };
  }
}

/**
 * Nearby businesses of the same type as the shop, with a website (so we can track them), best rated first.
 * Only works for shops with a Google Maps listing; pure online shops have no location to search around.
 */
export async function suggestRivals(opts: { key: string; place: FoundPlace; radiusM?: number; max?: number; fetch?: Fetch }): Promise<FoundPlace[]> {
  const { place } = opts;
  if (!place.location || !place.primaryType) return [];
  const r = await call<{ places?: ApiPlace[] }>(
    opts.key,
    "places:searchNearby",
    SEARCH_FIELDS,
    {
      includedTypes: [place.primaryType],
      maxResultCount: 20,
      languageCode: "bg",
      regionCode: "BG",
      locationRestriction: { circle: { center: place.location, radius: opts.radiusM ?? 5000 } },
    },
    opts.fetch,
  );
  const own = place.website ? bareHost(place.website) : "";
  return (r.places ?? [])
    .map(toFound)
    .filter((p) => p.id !== place.id && p.website && bareHost(p.website) !== own)
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
    .slice(0, opts.max ?? 5);
}

/** What we keep between runs: Google's terms allow storing place IDs, not review content. */
export function forStorage(r: ReviewsSnapshot | undefined): ReviewsSnapshot | undefined {
  if (!r) return r;
  const { place: _place, ...rest } = r as ReviewsSnapshot & { place?: unknown };
  return { ...rest, recent: r.recent.map(({ id, rating, publishedAt }) => ({ id, rating, publishedAt })) };
}

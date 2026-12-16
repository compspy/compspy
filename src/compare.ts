import type { Ad, AdsSnapshot, AiReadiness, CompanySnapshot, Product, ReviewsSnapshot } from "./types.js";

export interface PriceMatch {
  name: string;
  ownPrice: number;
  rivalHost: string;
  rivalName: string;
  rivalPrice: number;
  rivalUrl?: string;
  /** (own - rival) / rival: positive means we are more expensive. */
  pct: number;
}

const STOP = new Set(["и", "за", "с", "на", "в", "от", "the", "and", "for", "with", "-", "–"]);

export function tokens(name: string): Set<string> {
  return new Set(
    name
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((t) => t.length > 1 && !STOP.has(t)),
  );
}

export function similarity(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size || !y.size) return 0;
  let common = 0;
  for (const t of x) if (y.has(t)) common++;
  return common / (x.size + y.size - common);
}

const UNIT: Record<string, [string, number]> = {
  кг: ["g", 1000], kg: ["g", 1000], г: ["g", 1], гр: ["g", 1], g: ["g", 1],
  л: ["ml", 1000], l: ["ml", 1000], мл: ["ml", 1], ml: ["ml", 1],
  бр: ["pcs", 1], pcs: ["pcs", 1], капсули: ["pcs", 1], капс: ["pcs", 1],
};

/**
 * Pack size from a product name: "1 кг" -> 1000 g, "5 × 1 КГ" -> 5000 g, "50 бр." -> 50 pcs.
 * Returns the largest amount found per unit, so "5 КГ | 5 × 1 КГ" reads as 5000 g.
 */
export function packSize(name: string): Map<string, number> {
  const out = new Map<string, number>();
  const re = /(?:(\d+)\s*[×x*]\s*)?(\d+(?:[.,]\d+)?)\s*(кг|kg|гр|г|g|мл|ml|л|l|бр|pcs|капсули|капс)(?![\p{L}])/giu;
  for (const m of name.matchAll(re)) {
    const [base, factor] = UNIT[m[3].toLowerCase()];
    const amount = Number(m[2].replace(",", ".")) * factor * (m[1] ? Number(m[1]) : 1);
    out.set(base, Math.max(out.get(base) ?? 0, amount));
  }
  return out;
}

/** False when both names state a pack size in the same unit and the sizes differ. */
export function samePack(a: string, b: string): boolean {
  const x = packSize(a);
  const y = packSize(b);
  for (const [unit, amount] of x) {
    const other = y.get(unit);
    if (other !== undefined && Math.abs(amount - other) / Math.max(amount, other) > 0.05) return false;
  }
  return true;
}

/**
 * Bulgarian shops write product names in Cyrillic with the brand in Latin letters
 * ("Кафе TEZZORO Espresso Classic"). The first Latin word is almost always the brand, so it must match.
 * Names without Latin words (books, local goods) skip this check.
 */
export function sameBrand(a: string, b: string): boolean {
  const first = (s: string) => s.match(/[A-Za-z][A-Za-z'&-]+/)?.[0].toLowerCase();
  const x = first(a);
  const y = first(b);
  return !x || !y || x === y;
}

/**
 * Pair our products with the closest-named rival product. Token overlap is crude but cheap,
 * and good enough for shops that sell the same branded goods (same model names, sizes).
 */
export function matchPrices(self: CompanySnapshot, rivals: CompanySnapshot[], threshold = 0.6): PriceMatch[] {
  const out: PriceMatch[] = [];
  // Only compare prices in the same currency (everything Bulgarian is in euro after collection).
  const priced = (ps: Product[]) => ps.filter((p) => p.price && (p.currency ?? "EUR") === "EUR");
  const own = priced(self.website.products);
  for (const r of rivals) {
    const theirs = priced(r.website.products);
    for (const p of own) {
      let best: Product | undefined;
      let bestScore = threshold;
      for (const q of theirs) {
        const s = similarity(p.name, q.name);
        if (s >= bestScore && samePack(p.name, q.name) && sameBrand(p.name, q.name)) {
          best = q;
          bestScore = s;
        }
      }
      if (best) {
        out.push({
          name: p.name,
          ownPrice: p.price!,
          rivalHost: r.host,
          rivalName: best.name,
          rivalPrice: best.price!,
          rivalUrl: best.url,
          pct: (p.price! - best.price!) / best.price!,
        });
      }
    }
  }
  return out.sort((a, b) => b.pct - a.pct);
}

export interface CompanyFacts {
  host: string;
  name: string;
  ok: boolean;
  error?: string;
  productCount: number;
  productSource: string;
  onSaleCount: number;
  /** Median, not mean: one 10,000 € bulk item would skew an average. */
  medianPrice?: number;
  minPrice?: number;
  maxPrice?: number;
  promos: string[];
  /** True when this run is the first time we see the company. */
  firstSeen?: boolean;
  ads: AdsFacts;
  chatgptAds?: AdsFacts;
  googleAds?: AdsFacts;
  bingAds?: AdsFacts;
  reviews?: ReviewsSnapshot;
  ai?: AiReadiness;
}

export interface AdsFacts {
  status: AdsSnapshot["status"] | "none";
  count: number;
  latest: Ad[];
}

const adsFacts = (ads?: AdsSnapshot): AdsFacts => ({
  status: ads?.status ?? "none",
  count: ads?.active.length ?? 0,
  latest: ads?.active.slice(0, 3) ?? [],
});

export function facts(c: CompanySnapshot): CompanyFacts {
  const prices = c.website.products.map((p) => p.price).filter((p): p is number => p !== undefined && p > 0);
  return {
    host: c.host,
    name: c.name,
    ok: c.website.ok,
    error: c.website.error,
    productCount: c.website.products.length,
    productSource: c.website.productSource,
    onSaleCount: c.website.products.filter((p) => p.regularPrice !== undefined).length,
    medianPrice: median(prices),
    minPrice: prices.length ? Math.min(...prices) : undefined,
    maxPrice: prices.length ? Math.max(...prices) : undefined,
    promos: c.website.promos,
    ads: adsFacts(c.ads),
    ...(c.chatgptAds && { chatgptAds: adsFacts(c.chatgptAds) }),
    ...(c.googleAds && { googleAds: adsFacts(c.googleAds) }),
    ...(c.bingAds && { bingAds: adsFacts(c.bingAds) }),
    reviews: c.reviews,
    ai: c.ai,
  };
}

export function median(xs: number[]): number | undefined {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

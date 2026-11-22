import type { CompanySnapshot, Product } from "./types.js";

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
        if (s >= bestScore) {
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
}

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
  };
}

export function median(xs: number[]): number | undefined {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

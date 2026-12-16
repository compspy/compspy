import { AD_SOURCES, adsFor, shortAdText } from "./ads.js";
import { diffOutline, mergeUnstable, mergeVolatile } from "./collect/page-outline.js";
import type { Ad, AdDetail, Change, CompanySnapshot, Product, ProductDetail } from "./types.js";

/** Ignore price moves smaller than this (rounding, currency noise). */
const MIN_PRICE_PCT = 0.01;

/** Compare one company's previous and current snapshot. */
export function diffCompany(prev: CompanySnapshot | undefined, curr: CompanySnapshot): Change[] {
  if (!prev) return [];
  if (!prev.website.ok || !curr.website.ok) return [...diffAds(prev, curr), ...diffReviews(prev, curr)];
  const host = curr.host;
  const changes: Change[] = [];
  const a = prev.website;
  const b = curr.website;

  if (a.title && b.title && a.title !== b.title) changes.push({ kind: "title_changed", host, before: a.title, after: b.title });
  if (a.description && b.description && a.description !== b.description)
    changes.push({ kind: "description_changed", host, before: a.description, after: b.description });

  const before = new Set(a.promos);
  const after = new Set(b.promos);
  for (const p of b.promos) if (!before.has(p)) changes.push({ kind: "promo_added", host, after: p });
  for (const p of a.promos) if (!after.has(p)) changes.push({ kind: "promo_removed", host, before: p });

  // Only compare product lists that came from the same source, otherwise "added/removed" is noise.
  if (a.productSource === b.productSource && a.productSource !== "none") {
    changes.push(...diffProducts(host, a.products, b.products));
  }

  changes.push(...diffAds(prev, curr), ...diffReviews(prev, curr));

  // What changed on the homepage itself, in words. A changed page with nothing specific to show (a date,
  // a counter, a rotating product) is not reported. Older snapshots without an outline only set the baseline.
  if (a.outline && b.outline) {
    // Rotating sections stay known as rotating.
    b.outline.volatile = mergeVolatile(b.outline.volatile, a.outline.volatile);
    b.outline.unstable = mergeUnstable(b.outline.unstable, a.outline.unstable);
    const skipTexts = [a.title, b.title, a.description, b.description, ...a.promos, ...b.promos].filter((t): t is string => !!t);
    const { parts, more } = diffOutline(a.outline, b.outline, { volatile: b.outline.volatile, unstable: b.outline.unstable, skipTexts });
    if (parts.length) changes.push({ kind: "homepage_changed", host, url: b.url, parts, ...(more ? { more } : {}) });
  }
  return changes;
}

export function diffProducts(host: string, prev: Product[], curr: Product[]): Change[] {
  const changes: Change[] = [];
  const old = new Map(prev.map((p) => [p.id, p]));
  const now = new Map(curr.map((p) => [p.id, p]));

  for (const p of curr) {
    const o = old.get(p.id);
    const base = { host, productName: p.name, url: p.url };
    if (!o) {
      const d: ProductDetail = { image: p.image, regularPrice: p.regularPrice, inStock: p.inStock };
      const product = Object.values(d).some((v) => v !== undefined) ? { product: JSON.parse(JSON.stringify(d)) as ProductDetail } : {};
      changes.push({ kind: "product_added", ...base, after: p.price, ...product });
      continue;
    }
    if (o.price !== undefined && p.price !== undefined && o.price > 0) {
      const pct = (p.price - o.price) / o.price;
      if (Math.abs(pct) >= MIN_PRICE_PCT)
        changes.push({ kind: pct < 0 ? "price_down" : "price_up", ...base, before: o.price, after: p.price, pct });
    }
    const wasSale = o.regularPrice !== undefined;
    const isSale = p.regularPrice !== undefined;
    if (!wasSale && isSale) changes.push({ kind: "sale_started", ...base, before: p.regularPrice, after: p.price });
    if (wasSale && !isSale) changes.push({ kind: "sale_ended", ...base, before: o.price, after: p.price });
    if (o.inStock === true && p.inStock === false) changes.push({ kind: "out_of_stock", ...base });
    if (o.inStock === false && p.inStock === true) changes.push({ kind: "back_in_stock", ...base });
  }
  for (const o of prev) {
    if (!now.has(o.id)) changes.push({ kind: "product_removed", host, productName: o.name, url: o.url, before: o.price });
  }
  return changes;
}

/** New and stopped ads, only when both runs actually checked ads. */
export function diffAds(prev: CompanySnapshot, curr: CompanySnapshot): Change[] {
  return AD_SOURCES.flatMap((source) => {
    // Google's public data has no ad text: the change links to the ad instead of quoting its format.
    const text = (a: Ad) => source === "google" ? a.text : source === "chatgpt" ? shortAdText(a.text ?? a.title) : a.text ?? a.title;
    const previous = adsFor(prev, source);
    const current = adsFor(curr, source);
    if (previous?.status !== "ok" || current?.status !== "ok") return [];
    const ad = (a: Ad): { ad?: AdDetail } => {
      const d: AdDetail = { title: a.title, caption: a.caption, format: a.format, platforms: a.platforms?.length ? a.platforms : undefined, startedAt: a.startedAt };
      return Object.values(d).some((v) => v !== undefined) ? { ad: JSON.parse(JSON.stringify(d)) } : {};
    };
    const before = new Set(previous.active.map((a) => a.id));
    const after = new Set(current.active.map((a) => a.id));
    return [
      ...current.active.filter((a) => !before.has(a.id)).map((a) => ({ kind: "ad_started" as const, source, host: curr.host, after: text(a), url: a.libraryUrl, ...ad(a) })),
      ...previous.active.filter((a) => !after.has(a.id)).map((a) => ({ kind: "ad_stopped" as const, source, host: curr.host, before: text(a), url: a.libraryUrl, ...ad(a) })),
    ];
  });
}

/** Rating moves, new reviews and new bad reviews (1-2 stars), when both runs read Google. */
export function diffReviews(prev: CompanySnapshot, curr: CompanySnapshot): Change[] {
  const a = prev.reviews;
  const b = curr.reviews;
  if (a?.status !== "ok" || b?.status !== "ok") return [];
  const host = curr.host;
  const out: Change[] = [];
  if (a.rating !== undefined && b.rating !== undefined && Math.abs(b.rating - a.rating) >= 0.1)
    out.push({ kind: "rating_changed", host, before: a.rating, after: b.rating });
  const added = (b.count ?? 0) - (a.count ?? 0);
  if (added > 0) out.push({ kind: "reviews_added", host, after: added });
  const seen = new Set(a.recent.map((r) => r.id));
  for (const r of b.recent) {
    if (!seen.has(r.id) && r.rating <= 2) out.push({ kind: "bad_review", host, after: r.text ?? "", before: r.rating });
  }
  return out;
}

import type { Change, CompanySnapshot, Product } from "./types.js";

/** Ignore price moves smaller than this (rounding, currency noise). */
const MIN_PRICE_PCT = 0.01;

/** Compare one company's previous and current snapshot. */
export function diffCompany(prev: CompanySnapshot | undefined, curr: CompanySnapshot): Change[] {
  if (!prev || !prev.website.ok || !curr.website.ok) return [];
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

  const pageChanged = a.textHash && b.textHash && a.textHash !== b.textHash;
  if (pageChanged && changes.length === 0) changes.push({ kind: "homepage_changed", host });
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
      changes.push({ kind: "product_added", ...base, after: p.price });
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

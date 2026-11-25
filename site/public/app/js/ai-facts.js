// CompSpy AI: the pure parts of the AI screen (no DOM), so tests can run them.

export const CHECKS = ['crawlers', 'no_js', 'product_schema', 'org_schema', 'llms_txt', 'ratings_schema', 'google_profile', 'sitemap', 'title_description', 'contacts', 'delivery_returns'];
export const LINKS = ['delivery', 'returns', 'about', 'contact', 'terms'];

/** The checks that failed, most points first (same order as the report). */
export function topFixes(ai, n = 3) {
  return (ai?.checks ?? []).filter((c) => c.ok === false).sort((a, b) => b.max - a.max).slice(0, n).map((c) => c.id);
}

/** The form's starting values: what the business saved, or else what CompSpy found on its homepage. */
export function startFacts(saved, found, lang) {
  if (saved && Object.keys(saved).length) return saved;
  const f = found ?? {};
  return {
    lang,
    name: f.name ?? '',
    summary: f.description ?? '',
    phone: f.phones?.[0] ?? '',
    email: f.emails?.[0] ?? '',
    links: { ...(f.links ?? {}) },
    socials: f.socials ?? [],
  };
}

/** Reads the form into the facts object the database stores. */
export function readFacts(d) {
  const get = (k) => String(d.get(k) ?? '').trim();
  const lines = (k) => get(k).split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
  const links = {};
  for (const k of LINKS) if (get(`link_${k}`)) links[k] = get(`link_${k}`);
  return {
    lang: get('lang') === 'en' ? 'en' : 'bg',
    name: get('name'), summary: get('summary'), categories: lines('categories'),
    delivery: get('delivery'), returns: get('returns'), payment: get('payment'),
    phone: get('phone'), email: get('email'), address: get('address'), hours: get('hours'), company: get('company'),
    socials: lines('socials'), links,
  };
}

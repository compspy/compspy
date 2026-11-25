// CompSpy AI: turns a business's confirmed AI profile into the files AI assistants read.
//   llms.txt      a short Markdown summary at the site root (https://llmstxt.org)
//   schema.json   JSON-LD for the business (OnlineStore or OnlineBusiness, + WebSite), for the <head> of every page
//   snippet.html  the same JSON-LD inside a <script> tag, ready to paste
//   robots.txt    the lines that let AI assistants' crawlers in
// Only facts the business confirmed are used, plus the product names, links and prices CompSpy read from its website.

export const AI_FILES = ['llms.txt', 'schema.json', 'snippet.html', 'robots.txt'];

// The crawlers that read pages for ChatGPT, Perplexity, Claude and Gemini answers (search bots first).
export const AI_AGENTS = ['OAI-SearchBot', 'ChatGPT-User', 'GPTBot', 'PerplexityBot', 'Perplexity-User', 'Claude-SearchBot', 'Claude-User', 'ClaudeBot', 'Google-Extended'];

const LABELS = {
  bg: {
    intro: (name, site) => `${name}: https://${site}`,
    facts: 'Основни факти', sells: 'Продава', delivery: 'Доставка', returns: 'Връщане', payment: 'Плащане',
    phone: 'Телефон', email: 'Имейл', address: 'Адрес', hours: 'Работно време', company: 'Фирма',
    pages: 'Страници', products: 'Продукти', inStock: 'наличен', outOfStock: 'изчерпан',
    pageNames: { delivery: 'Доставка', returns: 'Връщане и рекламации', about: 'За нас', contact: 'Контакти', terms: 'Общи условия' },
    updated: (d) => `Обновено: ${d}`,
  },
  en: {
    intro: (name, site) => `${name}: https://${site}`,
    facts: 'Key facts', sells: 'Sells', delivery: 'Delivery', returns: 'Returns', payment: 'Payment',
    phone: 'Phone', email: 'Email', address: 'Address', hours: 'Opening hours', company: 'Company',
    pages: 'Pages', products: 'Products', inStock: 'in stock', outOfStock: 'out of stock',
    pageNames: { delivery: 'Delivery', returns: 'Returns', about: 'About us', contact: 'Contact', terms: 'Terms' },
    updated: (d) => `Updated: ${d}`,
  },
};

const str = (v, max = 500) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const list = (v, max = 12) => (Array.isArray(v) ? v.map((x) => str(x, 200)).filter(Boolean).slice(0, max) : []);
const httpsUrl = (v) => {
  try {
    const u = new URL(str(v, 500));
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch {
    return '';
  }
};
// Markdown link text and plain lines must not break the file's structure.
const md = (s) => s.replace(/[\[\]\n\r]/g, ' ').replace(/^#+\s*/, '');

/** Cleans the facts a business submitted: known fields only, plain text, bounded lengths. */
export function cleanFacts(f = {}) {
  const links = {};
  for (const k of ['delivery', 'returns', 'about', 'contact', 'terms']) {
    const u = httpsUrl(f.links?.[k]);
    if (u) links[k] = u;
  }
  return {
    lang: f.lang === 'en' ? 'en' : 'bg',
    name: str(f.name, 120),
    summary: str(f.summary, 600),
    categories: list(f.categories, 15),
    delivery: str(f.delivery, 400),
    returns: str(f.returns, 400),
    payment: str(f.payment, 300),
    phone: str(f.phone, 40),
    email: str(f.email, 120),
    address: str(f.address, 200),
    hours: str(f.hours, 200),
    company: str(f.company, 160),
    socials: list(f.socials, 6).map(httpsUrl).filter(Boolean),
    links,
  };
}

const price = (p) => (typeof p.price === 'number' && p.price > 0 ? `${p.price.toFixed(2).replace('.', ',')} ${p.currency === 'EUR' || !p.currency ? '€' : p.currency}` : '');

export function llmsTxt({ site, facts, products = [], updatedAt }) {
  const f = cleanFacts(facts);
  const L = LABELS[f.lang];
  const name = md(f.name || site);
  const out = [`# ${name}`, ''];
  if (f.summary) out.push(`> ${md(f.summary)}`, '');
  out.push(L.intro(name, site), '', `## ${L.facts}`, '');
  const fact = (label, v) => v && out.push(`- ${label}: ${md(v)}`);
  fact(L.sells, f.categories.join(', '));
  fact(L.delivery, f.delivery);
  fact(L.returns, f.returns);
  fact(L.payment, f.payment);
  fact(L.phone, f.phone);
  fact(L.email, f.email);
  fact(L.address, f.address);
  fact(L.hours, f.hours);
  fact(L.company, f.company);
  const pages = Object.entries(f.links);
  if (pages.length || f.socials.length) {
    out.push('', `## ${L.pages}`, '');
    for (const [k, u] of pages) out.push(`- [${L.pageNames[k]}](${u})`);
    for (const u of f.socials) out.push(`- [${new URL(u).hostname.replace(/^www\./, '')}](${u})`);
  }
  const shown = products.filter((p) => str(p.name) && httpsUrl(p.url)).slice(0, 50);
  if (shown.length) {
    out.push('', `## ${L.products}`, '');
    for (const p of shown) {
      const bits = [price(p), p.inStock === false ? L.outOfStock : p.inStock === true ? L.inStock : ''].filter(Boolean).join(', ');
      out.push(`- [${md(str(p.name, 160))}](${httpsUrl(p.url)})${bits ? `: ${bits}` : ''}`);
    }
  }
  if (updatedAt) out.push('', L.updated(String(updatedAt).slice(0, 10)));
  return out.join('\n') + '\n';
}

export function schema({ site, facts, products = [] }) {
  const f = cleanFacts(facts);
  const url = `https://${site}/`;
  const store = {
    // Sells products online: OnlineStore (what Google's merchant features read). Otherwise the wider OnlineBusiness.
    '@type': products.length ? 'OnlineStore' : 'OnlineBusiness',
    '@id': `${url}#store`,
    name: f.name || site,
    url,
    ...(f.summary && { description: f.summary }),
    ...(f.company && { legalName: f.company }),
    ...(f.phone && { telephone: f.phone }),
    ...(f.email && { email: f.email }),
    ...(f.address && { address: { '@type': 'PostalAddress', streetAddress: f.address, addressCountry: 'BG' } }),
    ...(f.socials.length && { sameAs: f.socials }),
    ...(f.categories.length && { knowsAbout: f.categories }),
    ...(f.returns && { hasMerchantReturnPolicy: { '@type': 'MerchantReturnPolicy', description: f.returns, ...(f.links.returns && { url: f.links.returns }) } }),
  };
  return {
    '@context': 'https://schema.org',
    '@graph': [store, { '@type': 'WebSite', '@id': `${url}#website`, url, name: f.name || site, publisher: { '@id': `${url}#store` }, inLanguage: f.lang }],
  };
}

export function snippet(input) {
  // "</" can't end the script tag early.
  const json = JSON.stringify(schema(input)).replace(/<\//g, '<\\/');
  return `<!-- CompSpy AI: business facts for AI assistants -->\n<script type="application/ld+json">${json}</script>\n`;
}

export function robotsLines() {
  return ['# Let AI assistants read this site and recommend it (CompSpy AI)', ...AI_AGENTS.flatMap((a) => [`User-agent: ${a}`, 'Allow: /', ''])].join('\n');
}

/** One file by name, as { type, body }, or null for an unknown name. */
export function aiFile(file, input) {
  switch (file) {
    case 'llms.txt': return { type: 'text/plain; charset=utf-8', body: llmsTxt(input) };
    case 'schema.json': return { type: 'application/ld+json; charset=utf-8', body: JSON.stringify(schema(input), null, 2) };
    case 'snippet.html': return { type: 'text/plain; charset=utf-8', body: snippet(input) };
    case 'robots.txt': return { type: 'text/plain; charset=utf-8', body: robotsLines() };
    default: return null;
  }
}

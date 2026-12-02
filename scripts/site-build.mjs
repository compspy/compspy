// Builds the public website pages from the bilingual templates in site/src/pages/.
//
// Each template holds both languages, marked with class="bg" / class="en" (the same markup the site
// always used). This script writes one page per language, each holding only its own language:
//   site/src/pages/home.html -> site/public/bg/index.html and site/public/en/index.html, and so on.
// It also fills in the <head> (title, description, canonical, hreflang, Open Graph, JSON-LD) from
// site/src/pages.mjs, and writes site/public/sitemap.xml.
// Each sitemap <lastmod> is the time that page's built HTML last changed, kept in site/src/page-dates.json
// (a hash per page, so a rebuild that changes nothing keeps the old date). Google uses <lastmod> only when it
// stays accurate, and scripts/indexnow.mjs compares it to tell Bing which pages changed after a deploy.
//
// Run `npm run site:build` after editing anything in site/src/, and commit the output.
// A test fails when the committed pages are out of step with the templates.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORIGIN, PAGES, LANGS, ORG, CLOUDFLARE_ANALYTICS_TOKEN, INDEXNOW_KEY } from '../site/src/pages.mjs';
import { BRAND, MARKETS, UPDATED } from '../site/src/facts.mjs';
import { htmlToMarkdown } from './site-markdown.mjs';
import { buildLlmsTxt, buildLlmsFull } from './site-llms.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = join(here, '..', 'site', 'src');
const PUB = join(here, '..', 'site', 'public');
const DATES = join(SRC, 'page-dates.json');

// fonts.css is linked as /fonts/fonts.css?v=<hash of its content>. Browsers that cached an older copy
// (the font files are cached for a year) then fetch the new one as soon as fonts.css changes.
export const FONTS_CSS = `/fonts/fonts.css?v=${createHash('sha256').update(readFileSync(join(PUB, 'fonts', 'fonts.css'))).digest('hex').slice(0, 10)}`;
const versionFonts = (html) => html.replace(/(href=")\/?fonts\/fonts\.css(?:\?v=[0-9a-f]+)?"/g, `$1${FONTS_CSS}"`);
// Hand-written pages outside site/src that also link fonts.css; the build keeps their link versioned too.
const STATIC_FONT_PAGES = ['app/index.html', 'confirm.html', 'sample-report.html'];

const byId = Object.fromEntries(PAGES.map((p) => [p.id, p]));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const abs = (path) => ORIGIN + path;

const VOID = new Set(['link', 'meta', 'input', 'img', 'br', 'hr', 'source']);

/** Remove every element whose class is exactly `cls`, with its content. Keeps the rest byte for byte. */
export function stripLang(html, cls) {
  const open = new RegExp(`<([a-zA-Z][a-zA-Z0-9]*)\\b[^>]*\\sclass="${cls}"[^>]*>`, 'g');
  let out = '';
  let pos = 0;
  let m;
  while ((m = open.exec(html))) {
    const tag = m[1].toLowerCase();
    if (VOID.has(tag)) {
      out += html.slice(pos, m.index);
      pos = m.index + m[0].length;
      continue;
    }
    let depth = 1;
    const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
    re.lastIndex = m.index + m[0].length;
    let t;
    while (depth && (t = re.exec(html))) depth += t[1] ? -1 : 1;
    if (depth) throw new Error(`Unclosed <${tag} class="${cls}"> near: ${html.slice(m.index, m.index + 80)}`);
    out += html.slice(pos, m.index);
    pos = re.lastIndex;
    open.lastIndex = pos;
  }
  // Drop the whitespace-only line a removed block-level element leaves behind.
  return (out + html.slice(pos)).replace(/\n[ \t]+\n/g, '\n');
}

/** Visible FAQ (<details><summary>Q</summary><p>A</p></details> inside .faq) as schema.org Question items. */
function faqItems(html) {
  const text = (s) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  // The phone menu is a <details class="menu"> too; it is not a question.
  return [...html.matchAll(/<details(?![^>]*class="menu")[^>]*>\s*<summary[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)].map((m) => ({
    '@type': 'Question',
    name: text(m[1]),
    acceptedAnswer: { '@type': 'Answer', text: text(m[2]) },
  }));
}

function jsonLd(page, lang, body) {
  const m = page[lang];
  const url = abs(m.path);
  const graph = [
    {
      '@type': 'Organization',
      '@id': `${ORIGIN}/#org`,
      name: ORG.name,
      alternateName: BRAND.alternateName,
      legalName: BRAND.legalName[lang],
      url: `${ORIGIN}/`,
      logo: { '@type': 'ImageObject', url: `${ORIGIN}/logo.png`, width: 512, height: 512 },
      email: ORG.email,
      identifier: { '@type': 'PropertyValue', propertyID: 'EIK', value: BRAND.eik },
      address: { '@type': 'PostalAddress', streetAddress: BRAND.address.street[lang], addressLocality: ORG.locality[lang], addressCountry: 'BG' },
      areaServed: { '@type': 'Country', name: lang === 'bg' ? 'България' : 'Bulgaria' },
      contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: ORG.email, availableLanguage: ['bg', 'en'] },
      sameAs: BRAND.sameAs,
    },
    {
      '@type': 'WebSite',
      '@id': `${ORIGIN}/#site`,
      name: ORG.name,
      url: `${ORIGIN}/`,
      inLanguage: ['bg', 'en'],
      publisher: { '@id': `${ORIGIN}/#org` },
    },
    {
      '@type': 'WebPage',
      '@id': `${url}#page`,
      url,
      name: m.title,
      description: m.description,
      inLanguage: lang,
      dateModified: page.article?.modified ?? UPDATED,
      isPartOf: { '@id': `${ORIGIN}/#site` },
      ...(page.id !== 'home' ? { breadcrumb: { '@id': `${url}#breadcrumb` } } : {}),
      ...(page.software ? { about: { '@id': `${ORIGIN}/#app` } } : {}),
    },
  ];
  if (page.software) {
    graph.push({
      '@type': 'SoftwareApplication',
      '@id': `${ORIGIN}/#app`,
      name: ORG.name,
      url: abs(byId.home[lang].path),
      applicationCategory: 'BusinessApplication',
      applicationSubCategory: lang === 'bg' ? 'Следене на конкурентите' : 'Competitor monitoring',
      operatingSystem: 'Web',
      inLanguage: ['bg', 'en'],
      description: ORG.appDescription[lang],
      featureList: ORG.features[lang],
      publisher: { '@id': `${ORIGIN}/#org` },
      offers: ORG.offers.flatMap((o) =>
        [
          [o.price, 'MON', ''],
          [o.yearly, 'ANN', lang === 'bg' ? ', годишно' : ', yearly'],
        ].map(([price, unit, suffix]) => ({
          '@type': 'Offer',
          name: `${o.name}${suffix}`,
          price,
          priceCurrency: MARKETS.currency,
          eligibleRegion: { '@type': 'Country', name: 'BG' },
          url: abs(byId.pricing[lang].path),
          priceSpecification: { '@type': 'UnitPriceSpecification', price, priceCurrency: MARKETS.currency, valueAddedTaxIncluded: true, unitCode: unit, referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: unit } },
        })),
      ),
    });
  }
  if (page.article) {
    graph.push({
      '@type': 'Article',
      '@id': `${url}#article`,
      headline: m.title,
      description: m.description,
      inLanguage: lang,
      datePublished: page.article.published,
      dateModified: page.article.modified,
      author: { '@id': `${ORIGIN}/#org` },
      publisher: { '@id': `${ORIGIN}/#org` },
      mainEntityOfPage: { '@id': `${url}#page` },
    });
  }
  if (page.id !== 'home') {
    graph.push({
      '@type': 'BreadcrumbList',
      '@id': `${url}#breadcrumb`,
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'compspy', item: abs(byId.home[lang].path) },
        { '@type': 'ListItem', position: 2, name: m.crumb, item: url },
      ],
    });
  }
  const faq = faqItems(body);
  if (faq.length) graph.push({ '@type': 'FAQPage', '@id': `${url}#faq`, mainEntity: faq, inLanguage: lang });
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
}

function seoHead(page, lang, body) {
  const m = page[lang];
  const other = LANGS.find((l) => l !== lang);
  const lines = [
    `<title>${esc(m.title)}</title>`,
    `<meta name="description" content="${esc(m.description)}">`,
  ];
  if (page.noindex) lines.push('<meta name="robots" content="noindex">');
  lines.push(`<link rel="canonical" href="${abs(m.path)}">`);
  for (const l of LANGS) lines.push(`<link rel="alternate" hreflang="${l}" href="${abs(page[l].path)}">`);
  lines.push(`<link rel="alternate" hreflang="x-default" href="${abs(page.en.path)}">`);
  if (!page.noindex) lines.push(`<link rel="alternate" type="text/markdown" href="${abs(m.path)}index.md" title="Markdown">`);
  const og = m.og ?? {};
  const img = og.image ?? (lang === 'bg' ? '/og-bg.png' : '/og-en.png');
  lines.push(
    '<meta property="og:type" content="website">',
    `<meta property="og:url" content="${abs(m.path)}">`,
    '<meta property="og:site_name" content="compspy">',
    `<meta property="og:title" content="${esc(og.title ?? m.title)}">`,
    `<meta property="og:description" content="${esc(og.description ?? m.description)}">`,
    `<meta property="og:image" content="${ORIGIN}${img}">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:alt" content="${esc(lang === 'bg' ? 'compspy: следене на конкурентите' : 'compspy: competitor monitoring')}">`,
    `<meta property="og:locale" content="${lang === 'bg' ? 'bg_BG' : 'en_GB'}">`,
    `<meta property="og:locale:alternate" content="${other === 'bg' ? 'bg_BG' : 'en_GB'}">`,
    '<meta name="twitter:card" content="summary_large_image">',
  );
  return lines.join('\n');
}

export function buildPage(page, lang, read = (p) => readFileSync(join(SRC, p), 'utf8')) {
  const other = LANGS.find((l) => l !== lang);
  let html = read(`pages/${page.src}`);
  for (let i = 0; i < 5 && html.includes('<!--include:'); i++)
    html = html.replace(/<!--include:([a-z-]+)-->/g, (_, name) => read(`partials/${name}.html`).trimEnd());
  html = html
    .replace(/\{\{lang\}\}/g, lang)
    .replace(/\{\{link:([a-z-]+)\}\}/g, (_, id) => {
      if (!byId[id]) throw new Error(`Unknown page id in {{link:${id}}} (${page.src})`);
      return byId[id][lang].path;
    })
    .replace(/\{\{alt:(bg|en)\}\}/g, (_, l) => page[l].path)
    .replace(/\{\{current:(bg|en)\}\}/g, (_, l) => (l === lang ? ' aria-current="page"' : ''));
  html = stripLang(html, other);
  // Placeholders: the template carries the Bulgarian one in placeholder="" and the English one in data-ph-en="".
  html = html.replace(/placeholder="([^"]*)"((?:\s+[a-z-]+(?:="[^"]*")?)*?)\s+data-ph-en="([^"]*)"/g, (_, bg, mid, en) => `placeholder="${lang === 'en' ? en : bg}"${mid}`);
  html = html.replace(/\sdata-ph-en="[^"]*"/g, '');
  // Table cell labels for small screens: keep this language's as data-label="".
  html = html.replace(/\sdata-label-bg="([^"]*)"\s+data-label-en="([^"]*)"/g, (_, bg, en) => ` data-label="${lang === 'en' ? en : bg}"`);
  const body = html.slice(html.indexOf('<body'));
  html = html.replace('<!--seo-->', seoHead(page, lang, body));
  // Cookieless visit counts (Cloudflare Web Analytics), when a token is set in site/src/pages.mjs.
  if (CLOUDFLARE_ANALYTICS_TOKEN && !page.noindex)
    html = html.replace('</body>', `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token":"${CLOUDFLARE_ANALYTICS_TOKEN.replace(/[^a-f0-9]/gi, '')}"}'></script>\n</body>`);
  // Keeps an AI-assistant source on internal links and in the free-check form (site/public/ai-ref.js).
  if (!page.noindex) html = html.replace('</body>', '<script type="module" src="/ai-ref.js"></script>\n</body>');
  // Structured data at the end of <body>, so it doesn't delay the stylesheets in <head>.
  if (!page.noindex) html = html.replace('</body>', `<script type="application/ld+json">${jsonLd(page, lang, body)}</script>\n</body>`);
  const left = html.match(/\{\{[^}]*\}\}|<!--(seo|include:[^>]*)-->/);
  if (left) throw new Error(`Unfilled template marker ${left[0]} in ${page.src}`);
  // Bulgarian uses the comma as the decimal mark, so €2,990 would read as €2.99: print €2990 there.
  if (lang === 'bg') html = html.replace(/€(\d{1,3}),(\d{3})(?!\d)/g, '€$1$2');
  html = versionFonts(html);
  return html.replace('<!doctype html>', `<!doctype html>\n<!-- Built from site/src/pages/${page.src} by scripts/site-build.mjs. Edit the template, then run npm run site:build. -->`);
}

// The fonts.css version is left out, so a font change doesn't move every page's sitemap date.
const hash = (html) => createHash('sha256').update(html.replace(/fonts\.css\?v=[0-9a-f]+/g, 'fonts.css')).digest('hex').slice(0, 16);

/**
 * When each indexable page last changed: { "/bg/": { "hash": "...", "lastmod": "2026-11-29T12:00:00Z" } }.
 * A page whose built HTML still has the stored hash keeps its stored date; a new or changed page gets `now`.
 */
export function pageDates(htmlByPath, stored = existsSync(DATES) ? JSON.parse(readFileSync(DATES, 'utf8')) : {}, now = new Date()) {
  const stamp = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const out = {};
  for (const [path, html] of Object.entries(htmlByPath)) {
    const h = hash(html);
    out[path] = stored[path]?.hash === h ? stored[path] : { hash: h, lastmod: stamp };
  }
  return out;
}

export function buildSitemap(dates = {}) {
  const urls = PAGES.filter((p) => !p.noindex).flatMap((p) =>
    LANGS.map(
      (lang) =>
        `  <url>\n    <loc>${abs(p[lang].path)}</loc>\n` +
        (dates[p[lang].path] ? `    <lastmod>${dates[p[lang].path].lastmod}</lastmod>\n` : '') +
        LANGS.map((l) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${abs(p[l].path)}"/>\n`).join('') +
        `    <xhtml:link rel="alternate" hreflang="x-default" href="${abs(p.en.path)}"/>\n  </url>`,
    ),
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`;
}

/** Every output file, as { path under site/public: content }. */
export function buildAll(dates = null) {
  const files = {};
  const htmlByPath = {};
  const byLang = { bg: [], en: [] };
  for (const page of PAGES) for (const lang of LANGS) {
    const html = buildPage(page, lang);
    files[`${page[lang].path.slice(1)}index.html`] = html;
    if (page.noindex) continue;
    htmlByPath[page[lang].path] = html;
    const m = page[lang];
    const md = `> ${m.description}\n\nSource: ${abs(m.path)} · ${lang === 'bg' ? 'Последна промяна' : 'Last updated'}: ${page.article?.modified ?? UPDATED}\n\n${htmlToMarkdown(html, ORIGIN)}`.replace(/^(> [^\n]*\n\n[^\n]*\n\n)(# [^\n]*\n\n)/, '$2$1');
    files[`${m.path.slice(1)}index.md`] = md;
    byLang[lang].push({ id: page.id, title: m.title, description: m.description, url: abs(m.path), md });
  }
  files['sitemap.xml'] = buildSitemap(dates ?? pageDates(htmlByPath));
  // IndexNow ownership file: search engines fetch https://compspy.com/<key>.txt to check pings come from us.
  if (INDEXNOW_KEY) files[`${INDEXNOW_KEY}.txt`] = INDEXNOW_KEY;
  for (const p of STATIC_FONT_PAGES) files[p] = versionFonts(readFileSync(join(PUB, p), 'utf8'));
  files['llms.txt'] = buildLlmsTxt(byLang, ORIGIN);
  files['llms-full.txt'] = buildLlmsFull(byLang, ORIGIN);
  return files;
}

/** The HTML of every indexable page, by URL path (what pageDates() hashes). */
export function indexableHtml() {
  const out = {};
  for (const page of PAGES) if (!page.noindex) for (const lang of LANGS) out[page[lang].path] = buildPage(page, lang);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dates = pageDates(indexableHtml());
  writeFileSync(DATES, JSON.stringify(dates, null, 2) + '\n');
  console.log('Wrote site/src/page-dates.json');
  for (const [path, content] of Object.entries(buildAll(dates))) {
    const out = join(PUB, path);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, content);
    console.log(`Wrote site/public/${path}`);
  }
}

// /llms.txt (a short guide to the site, https://llmstxt.org) and /llms-full.txt (the facts plus every page
// as Markdown), built from site/src/facts.mjs and the built pages, so prices and features can't drift.
// These are an experiment: no major AI platform has said it uses llms.txt. They hold exactly what the
// visible pages say, nothing more.
import { BRAND, DEFINITION, CATEGORY, AUDIENCE, MARKETS, FEATURES, DATA_SOURCES, PLANS, BILLING, UPDATED, euro } from '../site/src/facts.mjs';

const list = (items) => items.map((x) => `- ${x}`).join('\n');

function plans(lang) {
  const t = lang === 'bg'
    ? { month: 'на месец', year: 'годишно', custom: 'цена според обема' }
    : { month: 'a month', year: 'yearly', custom: 'priced on volume' };
  return PLANS.map((p) => {
    const price = p.monthly ? `${euro(p.monthly)} ${t.month} (${euro(p.yearly)} ${t.year})` : t.custom;
    return `- **${p.name}**, ${price}. ${p.for[lang]}: ${p.includes[lang].join('; ')}.`;
  }).join('\n');
}

/** The facts block, in one language. */
export function factsMarkdown(lang) {
  const h = lang === 'bg'
    ? { what: 'Какво е compspy', cat: 'Категория', who: 'За кого', where: 'Пазар и езици', live: 'Какво работи днес', planned: 'Предстои (още не работи)', not: 'Какво compspy не прави', data: 'Откъде са данните', plans: 'Планове и цени (евро, с ДДС)', billing: 'Условия', company: 'Фирма и контакт', updated: 'Последна промяна' }
    : { what: 'What compspy is', cat: 'Category', who: 'Who it is for', where: 'Market and languages', live: 'What works today', planned: 'Coming next (not live yet)', not: 'What compspy does not do', data: 'Where the data comes from', plans: 'Plans and prices (euro, VAT included)', billing: 'Billing terms', company: 'Company and contact', updated: 'Last updated' };
  const where = lang === 'bg'
    ? `- Държава: ${MARKETS.countries.bg.join(', ')}\n- Сайт и приложение: български и английски\n- Доклади: на ${MARKETS.reportLanguage.bg}\n- Валута: евро (EUR)`
    : `- Country: ${MARKETS.countries.en.join(', ')}\n- Website and app: Bulgarian and English\n- Reports: in ${MARKETS.reportLanguage.en}\n- Currency: euro (EUR)`;
  const company = lang === 'bg'
    ? `- ${BRAND.name} е марка на ${BRAND.legalName.bg}, ЕИК ${BRAND.eik}\n- Адрес: ${BRAND.address.street.bg}, ${BRAND.address.locality.bg}, България\n- Имейл: ${BRAND.email}\n- Сайт: ${BRAND.url}\n- Профили: ${BRAND.sameAs.join(', ')}`
    : `- ${BRAND.name} is a brand of ${BRAND.legalName.en}, EIK (company ID) ${BRAND.eik}\n- Address: ${BRAND.address.street.en}, ${BRAND.address.locality.en}, Bulgaria\n- Email: ${BRAND.email}\n- Website: ${BRAND.url}\n- Profiles: ${BRAND.sameAs.join(', ')}`;
  return [
    `## ${h.what}\n\n${DEFINITION[lang]}`,
    `## ${h.cat}\n\n${CATEGORY[lang]}`,
    `## ${h.who}\n\n${list(AUDIENCE[lang])}`,
    `## ${h.where}\n\n${where}`,
    `## ${h.live}\n\n${list(FEATURES.live[lang])}`,
    `## ${h.planned}\n\n${list(FEATURES.planned[lang])}`,
    `## ${h.not}\n\n${list(FEATURES.not[lang])}`,
    `## ${h.data}\n\n${list(DATA_SOURCES[lang])}`,
    `## ${h.plans}\n\n${plans(lang)}`,
    `## ${h.billing}\n\n${list(BILLING[lang])}`,
    `## ${h.company}\n\n${company}`,
    `## ${h.updated}\n\n${UPDATED}`,
  ].join('\n\n');
}

/** pages: [{ id, title, description, url, md }] per language, in site order. */
export function buildLlmsTxt(pagesByLang, origin) {
  const section = (lang, heading) => `## ${heading}\n\n` + pagesByLang[lang].map((p) => `- [${p.title}](${p.url}): ${p.description} Markdown: ${p.url}index.md`).join('\n');
  return `# ${BRAND.name}

> ${DEFINITION.en}

${BRAND.name} (also written ${BRAND.alternateName}) is a brand of ${BRAND.legalName.en} (EIK ${BRAND.eik}), ${BRAND.address.locality.en}, Bulgaria. Contact: ${BRAND.email}. Last updated: ${UPDATED}.

Key facts:

${list(FEATURES.not.en)}
- Plans per month, euro, VAT included, no fixed-term contract: ${PLANS.filter((p) => p.monthly).map((p) => `${p.name} ${euro(p.monthly)}`).join(', ')}, Agency Custom priced on volume. Paid yearly: 12 months for the price of 10.
- Live today: website prices, promotions, stock, new and removed products, homepage changes, Facebook and Instagram ads (Meta Ad Library), and a free AI visibility score (how easily ChatGPT, Gemini, Claude and Perplexity can read a website, against its competitors). On paid plans and in the 14-day trial: the full AI check, what to fix first, alerts when the AI setup breaks, and one-step AI fixes from confirmed business facts (WordPress/WooCommerce plugin, OpenCart extension, or code and a file for other sites). CompSpy AI plans (Basic, Plus, Agency) cover AI visibility only. Coming next, not live yet: Google reviews, a Shopify app for the AI fixes, weekly tracking of what AI assistants recommend.
- Reports are in Bulgarian. The website and app are in Bulgarian and English.

Every page below has a Markdown copy at the same address plus index.md. The full facts and all pages in one file: [llms-full.txt](${origin}/llms-full.txt).

${section('en', 'English pages')}

${section('bg', 'Страници на български')}

## Optional

- [Sample report (Bulgarian, made-up businesses)](${origin}/sample-report.html)
`;
}

export function buildLlmsFull(pagesByLang, origin) {
  const pages = (lang) => pagesByLang[lang].filter((p) => p.id !== 'privacy').map((p) => `---\n\nSource: ${p.url}\n\n${p.md.trim()}`).join('\n\n');
  return `# ${BRAND.name}: full facts and pages

This file holds the same information as the pages of ${origin}/, in Markdown, in English and then in Bulgarian. The privacy policy is left out here; it is at ${origin}/en/privacy/index.md and ${origin}/bg/poveritelnost/index.md. Last updated: ${UPDATED}.

${factsMarkdown('en')}

# English pages

${pages('en')}

# ${BRAND.name}: факти на български

${factsMarkdown('bg')}

# Страници на български

${pages('bg')}
`;
}

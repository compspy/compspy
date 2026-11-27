// One line of plain text for each change on a rival's site, in Bulgarian or English.
// Shared by the app (in the browser) and the alert emails (src/app-worker.ts), so both say the same thing.
// Returns plain text: callers escape it (the app sets textContent, emails escape HTML).

import { AD_PLATFORM } from './i18n.js';

const LOCALE = { bg: 'bg-BG', en: 'en-IE' };

export function money(n, lang = 'bg') {
  if (n === undefined || n === null || n === '' || Number.isNaN(Number(n))) return '–';
  return new Intl.NumberFormat(LOCALE[lang] ?? 'bg-BG', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(Number(n));
}

const pct = (x) => `${x > 0 ? '+' : '−'}${Math.round(Math.abs(x ?? 0) * 100)}%`;
const short = (s, n = 80) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};
const q = (s, lang) => (lang === 'en' ? `“${short(s)}”` : `„${short(s)}“`);

/** Which changes count for same-day alerts (Spy Plus): prices, stock and ads. */
export const ALERT_KINDS = new Set(['price_down', 'price_up', 'sale_started', 'sale_ended', 'out_of_stock', 'back_in_stock', 'ad_started', 'ad_stopped']);

/** Groups shown as filters in the app. */
export const GROUPS = {
  prices: ['price_down', 'price_up', 'sale_started', 'sale_ended'],
  stock: ['out_of_stock', 'back_in_stock', 'product_added', 'product_removed'],
  ads: ['ad_started', 'ad_stopped', 'promo_added', 'promo_removed'],
  reviews: ['rating_changed', 'reviews_added', 'bad_review'],
  site: ['title_changed', 'description_changed', 'homepage_changed'],
};

export function groupOf(kind) {
  for (const [g, kinds] of Object.entries(GROUPS)) if (kinds.includes(kind)) return g;
  return 'site';
}

/** Changes that are bad news for the customer (a rival got cheaper or louder) come out as "hot". */
export function isHot(kind) {
  return kind === 'price_down' || kind === 'sale_started' || kind === 'ad_started' || kind === 'promo_added';
}

const adPlacement = (source, lang) => source === 'chatgpt' ? ` ${lang === 'en' ? 'on' : 'в'} ${AD_PLATFORM[source]}` : '';

export function describeChange(c, lang = 'bg') {
  const en = lang === 'en';
  const p = c.productName ? q(c.productName, lang) : en ? 'A product' : 'Продукт';
  const m = (x) => money(x, lang);
  switch (c.kind) {
    case 'price_down':
    case 'price_up':
      return `${p}: ${m(c.before)} → ${m(c.after)} (${pct(c.pct)})`;
    case 'sale_started':
      return en ? `${p} is on sale: ${m(c.after)} instead of ${m(c.before)}` : `${p} е в промоция: ${m(c.after)} вместо ${m(c.before)}`;
    case 'sale_ended':
      return en ? `Sale ended on ${p}, now ${m(c.after)}` : `Промоцията на ${p} приключи, цената е ${m(c.after)}`;
    case 'product_added':
      return (en ? `New product: ${p}` : `Нов продукт: ${p}`) + (c.after !== undefined ? `, ${m(c.after)}` : '');
    case 'product_removed':
      return en ? `Product removed: ${p}` : `Премахнат продукт: ${p}`;
    case 'out_of_stock':
      return en ? `${p} is sold out` : `${p} е изчерпан`;
    case 'back_in_stock':
      return en ? `${p} is back in stock` : `${p} отново е наличен`;
    case 'promo_added':
      return en ? `New offer message: ${q(c.after, lang)}` : `Ново послание за оферта: ${q(c.after, lang)}`;
    case 'promo_removed':
      return en ? `Offer message removed: ${q(c.before, lang)}` : `Махнато послание за оферта: ${q(c.before, lang)}`;
    case 'title_changed':
      return en ? `New site title: ${q(c.after, lang)}` : `Ново заглавие на сайта: ${q(c.after, lang)}`;
    case 'description_changed':
      return en ? `New site description: ${q(c.after, lang)}` : `Ново описание на сайта: ${q(c.after, lang)}`;
    case 'homepage_changed':
      return en ? 'The homepage changed' : 'Началната страница е променена';
    case 'ad_started':
      return (en ? 'New ad' : 'Нова реклама') + adPlacement(c.source, lang) + (c.after ? `: ${q(c.after, lang)}` : '');
    case 'ad_stopped':
      return (en ? 'Ad stopped' : 'Спряна реклама') + adPlacement(c.source, lang) + (c.before ? `: ${q(c.before, lang)}` : '');
    case 'rating_changed':
      return `${en ? 'Google rating' : 'Рейтинг в Google'}: ${Number(c.before).toFixed(1)} → ${Number(c.after).toFixed(1)}`;
    case 'reviews_added': {
      const n = Number(c.after);
      return en ? `${n} new Google review${n === 1 ? '' : 's'}` : `${n} ${n === 1 ? 'нов отзив' : 'нови отзива'} в Google`;
    }
    case 'bad_review': {
      const n = Number(c.before);
      return en ? `New ${n}-star review` : `Нов отзив с ${n} ${n === 1 ? 'звезда' : 'звезди'}`;
    }
    default:
      return en ? 'Something changed' : 'Има промяна';
  }
}

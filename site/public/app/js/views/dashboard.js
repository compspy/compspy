// The overview: getting-started steps, what to do this week, how you compare, and the latest changes.
import { changes as loadChanges } from '../api.js';
import { describeChange, isHot, money, PART_LABEL, PRODUCT_KINDS } from '../changes.js';
import { h } from '../dom.js';
import { checklist, helpButton, tip } from '../guide.js';
import { AD_PLATFORM, getLang, t } from '../i18n.js';
import { accountActive, isAgency, plan, rivalsOf, siteStatus, state, trialDaysLeft } from '../state.js';

export const fmtDate = (iso, opts = { day: 'numeric', month: 'short' }) =>
  iso ? new Intl.DateTimeFormat(getLang() === 'en' ? 'en-GB' : 'bg-BG', opts).format(new Date(iso)) : '–';

/** Google's public Ads Transparency Center for one website, shown for Bulgaria. Free, no API key. */
export const googleAdsUrl = (host) =>
  `https://adstransparency.google.com/?region=BG&domain=${encodeURIComponent(String(host ?? '').replace(/^www\./, ''))}`;

export function googleAdsLink(host, text) {
  return h('a', { href: googleAdsUrl(host), target: '_blank', rel: 'noopener noreferrer', title: t('dash.googleAdsTitle', { site: host }) }, text);
}

export const fmtTime = (iso) => fmtDate(iso, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function pageHead(title, tipId, rerender, extra) {
  return h('div', { class: 'page-head' }, h('h1', {}, title), tipId ? helpButton(tipId, rerender) : null, extra ?? null);
}

export function emptyProject() {
  return h('section', { class: 'card empty' },
    h('h2', {}, t(isAgency() ? 'dash.noClient' : 'dash.noSite')),
    h('p', {}, t(isAgency() ? 'dash.noClientText' : 'dash.noSiteText')),
    h('a', { class: 'btn', href: isAgency() ? '#/clients' : '#/rivals' }, t(isAgency() ? 'clients.add' : 'rivals.addSite')));
}

function stat(label, value, note) {
  return h('div', { class: 'stat' }, h('span', { class: 'label' }, label), h('b', { class: 'mono' }, value), note ? h('small', {}, note) : null);
}

/** The newest crawl status of the project's sites, in one line. */
function readStatus(p, rivals) {
  const hosts = [p.site, ...rivals];
  const st = hosts.map(siteStatus);
  const waiting = st.filter((s) => !s?.crawled_at).length;
  const failed = st.filter((s) => s && s.ok === false).length;
  const last = st.map((s) => s?.crawled_at).filter(Boolean).sort().at(-1);
  if (!accountActive()) return h('p', { class: 'status bad' }, t('dash.paused'));
  if (waiting === hosts.length) return h('p', { class: 'status wait' }, h('span', { class: 'pulse', 'aria-hidden': 'true' }), t('dash.firstRead'));
  return h('p', { class: 'status' },
    t('dash.lastRead', { when: fmtTime(last) }),
    waiting ? ` · ${t(waiting === 1 ? 'dash.waitingOne' : 'dash.waiting', { n: waiting })}` : '',
    failed ? h('span', { class: 'bad' }, ` · ${t(failed === 1 ? 'dash.failedOne' : 'dash.failed', { n: failed })}`) : '');
}

/**
 * One change in a list. Homepage and ad changes open on tap to show the details.
 * `openId` (from #/changes?open=<id>, the link in alerts) starts that row open and scrolls to it.
 */
export function changeRow(c, lang = getLang(), openId = null) {
  const d = { ...c.data, kind: c.kind };
  const open = openId !== null && String(c.id) === String(openId);
  if (c.kind === 'homepage_changed') return homepageRow(c, d, lang, open);
  if (c.kind === 'ad_started' || c.kind === 'ad_stopped') return adRow(c, d, lang, open);
  if (PRODUCT_KINDS.has(c.kind) && (d.productName || d.url)) return productRow(c, d, lang, open);
  const row = h('li', { class: `change ${isHot(c.kind) ? 'hot' : ''}${open ? ' opened' : ''}` },
    h('span', { class: 'tag' }, c.host),
    h('span', { class: 'what' }, describeChange(d, lang)),
    h('time', { datetime: c.at, class: 'muted small' }, fmtDate(c.at)));
  if (open) scrollWhenShown(row);
  return row;
}

/** A homepage change: one line in the list, and on click what exactly is new, gone or reworded. */
function homepageRow(c, d, lang, open) {
  const en = lang === 'en';
  const labels = PART_LABEL[en ? 'en' : 'bg'];
  const parts = d.parts ?? [];
  const site = /^https?:\/\//.test(d.url ?? '') ? d.url : `https://${c.host}/`;
  const text = (s) => h('span', { class: 'part-text' }, s);
  const detail = h('div', { class: 'change-detail', hidden: true },
    parts.length
      ? h('ul', { class: 'parts' }, parts.map((p) => h('li', { class: `part ${p.before && p.after ? 'edit' : p.after ? 'add' : 'del'}` },
          h('span', { class: 'part-kind' }, labels[p.k] ?? labels.text),
          p.before && p.after
            ? h('span', { class: 'part-swap' },
                h('del', {}, p.before), h('span', { class: 'arrow', 'aria-hidden': 'true' }, '→'), h('ins', {}, p.after))
            : p.after
              ? h('ins', {}, h('span', { class: 'sign', 'aria-label': en ? 'added' : 'добавено' }, '+'), text(p.after))
              : h('del', {}, h('span', { class: 'sign', 'aria-label': en ? 'removed' : 'махнато' }, '−'), text(p.before)))))
      : h('p', { class: 'small muted' }, en
          ? 'This change was saved before CompSpy showed details. New homepage changes show exactly what is different.'
          : 'Тази промяна е записана преди CompSpy да показва подробности. Новите промени показват какво точно е различно.'),
    d.more ? h('p', { class: 'small muted' }, en ? `And ${d.more} more smaller changes.` : `И още ${d.more} по-малки промени.`) : null,
    h('p', { class: 'small' }, h('a', { href: site, target: '_blank', rel: 'noopener noreferrer' }, en ? 'Open the website ↗' : 'Отвори сайта ↗')));
  return openableRow(c, d, lang, detail, 'change page', open);
}

/** Scrolls to a row once the screen holding it is on the page. */
function scrollWhenShown(row, tries = 40) {
  if (row.isConnected) setTimeout(() => row.scrollIntoView({ block: 'center', behavior: 'smooth' }), 30);
  else if (tries > 0) setTimeout(() => scrollWhenShown(row, tries - 1), 50);
}

/** A list row whose line opens a detail box underneath. */
function openableRow(c, d, lang, detail, cls, open) {
  detail.hidden = !open;
  const toggle = h('button', {
    type: 'button', class: 'what change-toggle', 'aria-expanded': String(open),
    onclick: () => {
      const now = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(now));
      detail.hidden = !now;
    },
  }, describeChange(d, lang), h('span', { class: 'chev', 'aria-hidden': 'true' }));
  const row = h('li', { class: `${cls}${open ? ' opened' : ''}`, 'data-change': c.id ?? '' },
    h('span', { class: 'tag' }, c.host),
    toggle,
    h('time', { datetime: c.at, class: 'muted small' }, fmtDate(c.at)),
    detail);
  if (open) scrollWhenShown(row);
  return row;
}

/** Only links to web pages and pictures, never javascript: or data: URLs from a crawled site. */
const httpsUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : '');

/**
 * A product change, above all a new product: its picture, name, price, stock and a button to the
 * product on the rival's site. The picture is shown from the rival's own site (we keep only its link).
 */
function productRow(c, d, lang, open) {
  const en = lang === 'en';
  const m = (x) => money(x, lang);
  const info = d.product ?? {};
  const added = c.kind === 'product_added';
  const price = added ? d.after : c.kind === 'product_removed' ? d.before : d.after;
  const regular = info.regularPrice ?? (c.kind === 'sale_started' ? d.before : undefined);
  const stock = c.kind === 'out_of_stock' ? false : c.kind === 'back_in_stock' ? true : info.inStock;
  const link = httpsUrl(d.url);
  const img = httpsUrl(info.image);
  const name = d.productName || (en ? 'Product' : 'Продукт');
  const facts = h('div', { class: 'product-facts' },
    h('b', { class: 'product-name' }, name),
    price !== undefined && price !== null && price !== ''
      ? h('p', { class: 'product-price' },
          h('span', { class: 'mono' }, m(price)),
          regular && Number(regular) > Number(price) ? h('del', { class: 'muted small mono' }, m(regular)) : null,
          c.kind === 'product_removed' ? h('span', { class: 'small muted' }, en ? ' (last price)' : ' (последна цена)') : null)
      : null,
    stock === true || stock === false
      ? h('p', { class: `small ${stock ? 'in-stock' : 'no-stock'}` }, stock ? (en ? 'In stock' : 'В наличност') : (en ? 'Sold out' : 'Изчерпан'))
      : null,
    added ? h('p', { class: 'small muted' }, (en ? 'Added by ' : 'Добавен от ') + c.host + ' · ' + fmtDate(c.at, { day: 'numeric', month: 'long' })) : null);
  const detail = h('div', { class: 'change-detail product-detail' },
    h('div', { class: 'product-card' },
      img ? h('img', { class: 'product-img', src: img, alt: name, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer',
        onerror: (e) => e.target.remove() }) : null,
      facts),
    link ? h('a', { class: 'btn ghost small ad-open', href: link, target: '_blank', rel: 'noopener noreferrer' },
      c.kind === 'product_removed'
        ? (en ? 'Open the old product page ↗' : 'Отвори старата страница на продукта ↗')
        : (en ? 'See it on the competitor’s site ↗' : 'Виж продукта при конкурента ↗')) : null);
  return openableRow(c, d, lang, detail, `change product ${isHot(c.kind) ? 'hot' : ''}`, open);
}

const PLATFORM_NAME = {
  facebook: 'Facebook', instagram: 'Instagram', messenger: 'Messenger', audience_network: 'Audience Network', threads: 'Threads', whatsapp: 'WhatsApp',
  search: 'Google Search', youtube: 'YouTube', shopping: 'Google Shopping', maps: 'Google Maps', play: 'Google Play', bing: 'Bing',
};
const AD_FORMAT = { text: ['Text ad', 'Текстова реклама'], image: ['Image ad', 'Реклама с картинка'], video: ['Video ad', 'Видео реклама'] };

/** Per source: what the "open" button says and where it opens. */
const AD_OPEN = {
  meta: [['See the ad with its picture or video ↗', 'Opens in Meta\'s public Ad Library.'], ['Виж рекламата с картинката или видеото ↗', 'Отваря се в публичната библиотека с реклами на Meta.']],
  google: [['See the ad on Google ↗', 'Opens in Google\'s public Ads Transparency Center, with the ad as people saw it.'], ['Виж рекламата в Google ↗', 'Отваря се в публичния Център за прозрачност на рекламите на Google, с рекламата както я виждат хората.']],
  bing: [['See the ad on Microsoft\'s Ad Library ↗', 'Opens in Microsoft\'s public Ad Library.'], ['Виж рекламата в Microsoft ↗', 'Отваря се в публичната библиотека с реклами на Microsoft.']],
  chatgpt: [['Open the ad in the ChatGPT ad repository ↗', ''], ['Отвори рекламата в регистъра на ChatGPT ↗', '']],
};

/**
 * A new or stopped ad: the full ad text, its headline and link, where and since when it runs,
 * and a link to the ad in the public ad library, where its picture or video is shown.
 * We keep no copies of ad images (the build rules store only changes).
 */
function adRow(c, d, lang, open) {
  const en = lang === 'en';
  const source = AD_OPEN[d.source] ? d.source : 'meta';
  const body = String((c.kind === 'ad_started' ? d.after : d.before) ?? '').trim();
  const ad = d.ad ?? {};
  const title = ad.title && ad.title !== body ? ad.title : '';
  const platforms = (ad.platforms ?? []).map((p) => PLATFORM_NAME[String(p).toLowerCase()] ?? p).join(', ');
  const since = ad.startedAt ? fmtDate(ad.startedAt, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const format = AD_FORMAT[ad.format]?.[en ? 0 : 1] ?? '';
  const facts = [
    format,
    since ? (en ? `Running since ${since}` : `Пусната на ${since}`) : '',
    c.kind === 'ad_stopped' ? (en ? `stopped by ${fmtDate(c.at, { day: 'numeric', month: 'long' })}` : `спряна до ${fmtDate(c.at, { day: 'numeric', month: 'long' })}`) : '',
    platforms ? (en ? `on ${platforms}` : `в ${platforms}`) : '',
  ].filter(Boolean).join(' · ');
  const link = /^https:\/\//.test(d.url ?? '') ? d.url : '';
  const detail = h('div', { class: 'change-detail ad-detail' },
    body ? h('p', { class: 'ad-text' }, body)
      : source === 'google' ? h('p', { class: 'small muted' }, en ? 'Google doesn’t publish the text of its ads. Open the ad to see it.' : 'Google не публикува текста на рекламите си. Отворете рекламата, за да я видите.')
      : h('p', { class: 'small muted' }, en ? 'This ad has no text, only a picture or video.' : 'Тази реклама няма текст, само картинка или видео.'),
    title || ad.caption ? h('div', { class: 'ad-link-box' },
      ad.caption ? h('span', { class: 'ad-caption' }, ad.caption) : null,
      title ? h('b', {}, title) : null) : null,
    facts ? h('p', { class: 'small muted' }, facts) : null,
    link ? h('a', { class: 'btn ghost small ad-open', href: link, target: '_blank', rel: 'noopener noreferrer' }, AD_OPEN[source][en ? 0 : 1][0]) : null,
    link && AD_OPEN[source][en ? 0 : 1][1] ? h('p', { class: 'small muted' }, AD_OPEN[source][en ? 0 : 1][1]) : null);
  return openableRow(c, d, lang, detail, `change ad ${isHot(c.kind) ? 'hot' : ''}`, open);
}

/** The plan at the top right: its name, plus where the account stands (trial days left, active, ended). */
function planBadge() {
  const pl = plan();
  const a = state.account;
  if (!pl || !a) return null;
  const days = trialDaysLeft();
  let detail;
  if (!accountActive()) detail = t('badge.ended');
  else if (a.status === 'past_due') detail = t('badge.pastDue');
  else if (days !== null) detail = days <= 1 ? t('badge.trialOne') : t('badge.trial', { days });
  else detail = isAgency() ? t('badge.activeAgency', { clients: pl.max_projects }) : t('badge.active', { rivals: pl.max_rivals });
  const bad = !accountActive() || a.status === 'past_due';
  return h('a', { class: `plan-badge${bad ? ' bad' : ''}`, href: '#/plans', title: t('badge.title') }, h('b', {}, pl.name), h('small', {}, detail));
}

export async function dashboardView({ project: p, rerender }) {
  const lang = getLang();
  const intro = sessionStorage.getItem('cs-just-set-up')
    ? h('section', { class: 'card welcome' }, h('h2', {}, t('dash.welcome')), h('p', {}, t('dash.welcomeText')))
    : null;
  sessionStorage.removeItem('cs-just-set-up');
  const head = pageHead(p ? (p.prepared_for || p.name || p.site) : t('nav.dashboard'), 'dashboard', rerender,
    p ? planBadge() : null);

  const rivals = p ? rivalsOf(p.id) : [];
  const parts = [head, p ? readStatus(p, rivals) : null, intro, intro ? null : tip('dashboard', t('tip.dashboard.title'), t('tip.dashboard.text')), await checklist()];
  if (!p) return h('div', { class: 'stack-lg' }, parts, emptyProject());

  const sum = p.summary;
  const chatgptRivals = (sum?.rivals ?? []).filter((r) => r.chatgptAds);
  const chatgptTracked = chatgptRivals.length > 0;
  const since = p.last_report_at ?? new Date(Date.now() - 7 * 86_400_000).toISOString();
  const recent = rivals.length ? await loadChanges(rivals, since, 60, chatgptTracked).catch(() => []) : [];

  if (!rivals.length) {
    parts.push(h('section', { class: 'card empty' }, h('h2', {}, t('dash.noRivals')), h('p', {}, t('dash.noRivalsText')), h('a', { class: 'btn', href: '#/rivals' }, t('rivals.add'))));
    return h('div', { class: 'stack-lg' }, parts);
  }

  const dearer = (sum?.matches ?? []).filter((m) => m.pct > 0.02).length;
  const googleCounted = (sum?.rivals ?? []).some((r) => r.googleAds?.status === 'ok');
  const bingTracked = (sum?.rivals ?? []).some((r) => r.bingAds);
  const adSources = ['ads', ...(googleCounted ? ['googleAds'] : []), ...(bingTracked ? ['bingAds'] : [])];
  const ads = (sum?.rivals ?? []).reduce((n, r) => n + adSources.reduce((m, k) => m + (r[k]?.status === 'ok' ? r[k].count : 0), 0), 0);
  const adsNote = adSources.length > 1
    ? t('dash.adsNoteAll', { platforms: [AD_PLATFORM.meta, ...(googleCounted ? [AD_PLATFORM.google] : []), ...(bingTracked ? [AD_PLATFORM.bing] : [])].join(', ') })
    : t('dash.adsNote');
  parts.push(h('section', { class: chatgptTracked ? 'stats stats-with-chatgpt' : 'stats', 'aria-label': t('dash.numbers') },
    stat(t('dash.rivals'), String(rivals.length), t('dash.ofMax', { max: plan()?.max_rivals ?? '–' })),
    stat(t('dash.changes'), String(recent.length), p.last_report_at ? t('dash.sinceReport') : t('dash.lastWeek')),
    stat(t('dash.dearer'), sum ? String(dearer) : '–', t('dash.dearerNote')),
    stat(t('dash.ads'), sum ? String(ads) : '–', adsNote),
    chatgptTracked ? stat(
      t('dash.adsChatgpt', { platform: AD_PLATFORM.chatgpt }),
      chatgptRivals.some((r) => r.chatgptAds.status === 'ok')
        ? String(chatgptRivals.reduce((n, r) => n + r.chatgptAds.count, 0)) : '–',
      t('dash.adsChatgptNote'),
    ) : null));

  if (sum?.actions?.length) {
    parts.push(h('section', { class: 'card' },
      h('h2', {}, t('dash.actions')),
      lang === 'en' ? h('p', { class: 'small muted' }, t('dash.actionsBg')) : null,
      h('ol', { class: 'actions' }, sum.actions.slice(0, 5).map((a) => h('li', { lang: 'bg' }, a.text,
        // Where the fact comes from, and anything we only assume, kept apart from the fact (src/actions.ts).
        a.source ? h('span', { class: 'small muted', style: { display: 'block', marginTop: '4px' } }, `Източник: ${a.source}`) : null,
        a.assumption ? h('span', { class: 'small muted', style: { display: 'block', marginTop: '2px' } }, h('b', {}, 'Предположение: '), a.assumption) : null)))));
  }

  parts.push(h('section', { class: 'card' },
    h('div', { class: 'row' }, h('h2', {}, t('dash.recent')), h('a', { href: '#/changes', class: 'small' }, t('dash.allChanges'))),
    recent.length
      ? h('ul', { class: 'changes' }, recent.slice(0, 8).map((c) => changeRow(c, lang)))
      : h('p', { class: 'muted' }, sum ? t('dash.noChanges') : t('dash.noChangesYet'))));

  if (sum?.rivals?.length) {
    parts.push(h('section', { class: 'card' },
      h('h2', {}, t('dash.compare')),
      h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, [t('dash.col.site'), t('dash.col.products'), t('dash.col.median'), t('dash.col.sale'), t('dash.col.ads'), t('dash.col.googleAds'), ...(bingTracked ? [t('dash.col.bingAds')] : []), ...(chatgptTracked ? [AD_PLATFORM.chatgpt] : []), t('dash.col.rating')].map((c) => h('th', { scope: 'col' }, c)))),
        h('tbody', {}, [sum.self, ...sum.rivals].map((r, i) => h('tr', { class: i === 0 ? 'self' : undefined },
          h('th', { scope: 'row' }, i === 0 ? t('dash.you') : r.name, h('small', {}, r.host), r.ok === false ? h('small', { class: 'bad' }, t('dash.notRead')) : null),
          h('td', { class: 'mono' }, r.productCount || '–'),
          h('td', { class: 'mono' }, money(r.medianPrice, lang)),
          h('td', { class: 'mono' }, r.onSaleCount || '–'),
          h('td', { class: 'mono' }, r.ads?.status === 'ok' ? r.ads.count : '–'),
          h('td', { class: r.googleAds?.status === 'ok' ? 'mono' : undefined }, r.googleAds?.status === 'ok'
            ? [String(r.googleAds.count), ' ', h('small', {}, googleAdsLink(r.host, t('dash.googleAdsLink')))]
            : r.host ? googleAdsLink(r.host, t('dash.googleAdsLink')) : '–'),
          bingTracked ? h('td', { class: 'mono' }, r.bingAds?.status === 'ok' ? r.bingAds.count : '–') : null,
          chatgptTracked ? h('td', { class: 'mono' }, r.chatgptAds?.status === 'ok' ? r.chatgptAds.count : '–') : null,
          h('td', { class: 'mono' }, r.reviews?.rating ? `${Number(r.reviews.rating).toFixed(1)} (${r.reviews.count ?? 0})` : '–')))))),
      h('p', { class: 'small muted' }, t('dash.compareNote')),
      h('p', { class: 'small muted' }, t(googleCounted ? 'dash.googleAdsNoteCounted' : 'dash.googleAdsNote')),
      bingTracked ? h('p', { class: 'small muted' }, t('dash.bingAdsNote')) : null));
  }

  if (sum?.matches?.length) {
    const all = plan()?.id !== 'spy';
    const rows = all ? sum.matches.slice(0, 20) : sum.matches.slice(0, 3);
    parts.push(h('section', { class: 'card' },
      h('h2', {}, t('dash.prices')),
      h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, [t('dash.col.product'), t('dash.col.yours'), t('dash.col.theirs'), t('dash.col.diff')].map((c) => h('th', { scope: 'col' }, c)))),
        h('tbody', {}, rows.map((m) => h('tr', {},
          h('th', { scope: 'row' }, m.name, h('small', {}, m.rivalName ? `${m.rivalHost}: ${m.rivalName}` : m.rivalHost)),
          h('td', { class: 'mono' }, money(m.ownPrice, lang)),
          h('td', { class: 'mono' }, money(m.rivalPrice, lang)),
          h('td', { class: `mono ${m.pct > 0 ? 'bad' : 'good'}` }, Math.round(Math.abs(m.pct) * 100) === 0 ? '0%' : `${m.pct > 0 ? '+' : '−'}${Math.round(Math.abs(m.pct) * 100)}%`)))))),
      all ? null : h('p', { class: 'small muted' }, t('dash.pricesMore', { n: sum.matches.length }), ' ', h('a', { href: '#/plans' }, t('dash.seePlus')))));
  }

  if (sum?.suggestions?.length) {
    parts.push(h('section', { class: 'card' },
      h('h2', {}, t('dash.suggested')),
      h('p', { class: 'small muted' }, t('dash.suggestedText')),
      h('a', { href: '#/rivals', class: 'btn ghost' }, t('dash.reviewSuggested'))));
  }

  if (sum?.generatedAt) parts.push(h('p', { class: 'small muted' }, t('dash.updated', { when: fmtTime(sum.generatedAt) })));
  return h('div', { class: 'stack-lg' }, parts);
}

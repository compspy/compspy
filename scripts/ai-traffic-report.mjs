// Weekly AI traffic report: reads public.ai_traffic (written by site/middleware.js and the free-check form),
// checks every crawler IP against the ranges its operator publishes, checks that each crawled page still
// answers 200, deletes rows older than 400 days, and prints a Markdown report (and emails it when Resend
// is set up). Run by .github/workflows/ai-traffic.yml every Monday. Free: plain fetch, no packages.
//
// What it can't tell you: a crawler visit is not a recommendation, and a visit from ChatGPT is not a sale.
// "Verified" means the IP is in the operator's published list; "unverified" means it isn't, or the operator
// publishes no list. Unverified rows may still be genuine, or may be someone pretending.
//
// Env: SUPABASE_URL, SUPABASE_SECRET_KEY. Optional: RESEND_API_KEY, MAIL_FROM, NOTIFY_EMAIL, SITE (default https://compspy.com),
// DAYS (default 7).
import { appendFileSync } from 'node:fs';

/** Published IP range lists, by operator. Any CIDR string found anywhere in the JSON counts. */
export const IP_LISTS = {
  OpenAI: ['https://openai.com/searchbot.json', 'https://openai.com/gptbot.json', 'https://openai.com/chatgpt-user.json'],
  Anthropic: ['https://claude.com/crawling/bots.json'],
  Perplexity: ['https://www.perplexity.com/perplexitybot.json', 'https://www.perplexity.com/perplexity-user.json'],
  Google: [
    'https://developers.google.com/static/search/apis/ipranges/googlebot.json',
    'https://developers.google.com/static/search/apis/ipranges/special-crawlers.json',
    'https://developers.google.com/static/search/apis/ipranges/user-triggered-fetchers-google.json',
  ],
  Microsoft: ['https://www.bing.com/toolbox/bingbot.json'],
};

/** Every CIDR-looking string inside a JSON value. */
export function cidrsIn(value, out = []) {
  if (typeof value === 'string') {
    if (/^[0-9a-f:.]+\/\d{1,3}$/i.test(value.trim())) out.push(value.trim());
  } else if (Array.isArray(value)) value.forEach((v) => cidrsIn(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => cidrsIn(v, out));
  return out;
}

function ipToBigInt(ip) {
  if (ip.includes('.') && !ip.includes(':')) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((p) => !(p >= 0 && p <= 255))) return null;
    return { v: parts.reduce((a, p) => (a << 8n) | BigInt(p), 0n), bits: 32 };
  }
  if (!ip.includes(':')) return null;
  let [head, tail = ''] = ip.split('::');
  if (!ip.includes('::')) tail = null;
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const fill = tail === null ? [] : Array(8 - h.length - t.length).fill('0');
  const groups = [...h, ...fill, ...t];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  return { v: groups.reduce((a, g) => (a << 16n) | BigInt(parseInt(g, 16)), 0n), bits: 128 };
}

export function inCidr(ip, cidr) {
  const [base, lenStr] = cidr.split('/');
  const a = ipToBigInt(ip);
  const b = ipToBigInt(base);
  if (!a || !b || a.bits !== b.bits) return false;
  const len = Number(lenStr);
  const shift = BigInt(a.bits - len);
  return a.v >> shift === b.v >> shift;
}

async function loadRanges(fetchImpl) {
  const ranges = {};
  for (const [op, urls] of Object.entries(IP_LISTS)) {
    ranges[op] = [];
    for (const url of urls) {
      try {
        const res = await fetchImpl(url, { headers: { accept: 'application/json' } });
        if (res.ok) ranges[op].push(...cidrsIn(await res.json()));
      } catch {
        // A list that can't be read leaves those visits unverified, which the report says.
      }
    }
  }
  return ranges;
}

export function verify(row, ranges) {
  const list = ranges[row.operator];
  if (!row.ip || !list?.length) return 'unverified';
  return list.some((c) => inCidr(String(row.ip), c)) ? 'verified' : 'unverified';
}

const count = (rows, key) => Object.entries(rows.reduce((m, r) => ((m[key(r)] = (m[key(r)] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);
const table = (head, rows) => (rows.length ? [`| ${head.join(' | ')} |`, `|${' --- |'.repeat(head.length)}`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n') : '_None._');

export function buildReport(rows, { ranges, statuses, days, since }) {
  const crawlers = rows.filter((r) => r.kind === 'crawler').map((r) => ({ ...r, check: verify(r, ranges) }));
  const referrals = rows.filter((r) => r.kind === 'referral');
  const conversions = rows.filter((r) => r.kind === 'conversion');
  const byBot = count(crawlers, (r) => `${r.agent}|${r.operator}|${r.purpose}`).map(([k, n]) => {
    const [agent, operator, purpose] = k.split('|');
    const mine = crawlers.filter((r) => r.agent === agent);
    return [agent, operator, purpose, n, mine.filter((r) => r.check === 'verified').length, mine.filter((r) => r.check === 'unverified').length];
  });
  const topPaths = count(crawlers, (r) => r.path).slice(0, 15).map(([p, n]) => [p, n, statuses[p] ?? '?']);
  const machine = crawlers.filter((r) => /\.md$|llms(-full)?\.txt$/.test(r.path));
  const errors = Object.entries(statuses).filter(([, s]) => s !== 200);
  return `# compspy AI traffic, last ${days} days (since ${since.slice(0, 10)})

Crawler visits: ${crawlers.length} (${crawlers.filter((r) => r.check === 'verified').length} verified by IP). Visits from AI assistants: ${referrals.length}. Free-check requests from AI assistants: ${conversions.length}.

A crawler visit is not a recommendation, and a visit is not a customer. "Unverified" means the IP isn't in the operator's published list (or there is no list): it may still be real.

## Crawlers

${table(['Agent', 'Operator', 'Purpose', 'Visits', 'Verified', 'Unverified'], byBot)}

## Most crawled pages (status now)

${table(['Page', 'Crawler visits', 'Status'], topPaths)}

## Markdown and llms.txt requests

${table(['File', 'Agent', 'Visits'], count(machine, (r) => `${r.path}|${r.agent}`).map(([k, n]) => [...k.split('|'), n]))}

## Crawled pages that don't answer 200

${table(['Page', 'Status'], errors)}

## Visits from AI assistants

${table(['Assistant', 'Visits'], count(referrals, (r) => r.agent))}

${table(['Landing page', 'Visits'], count(referrals, (r) => r.path).slice(0, 10))}

## Free-check requests from AI assistants

${table(['Assistant', 'Requests'], count(conversions, (r) => r.agent))}
`;
}

async function main() {
  const url = process.env.SUPABASE_URL?.replace(/\/+$/, '');
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    console.log('SUPABASE_URL and SUPABASE_SECRET_KEY are not set; nothing to report.');
    return;
  }
  const site = process.env.SITE || 'https://compspy.com';
  const days = Number(process.env.DAYS || 7);
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const headers = { apikey: key, 'content-type': 'application/json' };
  if (key.startsWith('eyJ')) headers.authorization = `Bearer ${key}`;

  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const res = await fetch(`${url}/rest/v1/ai_traffic?at=gte.${encodeURIComponent(since)}&order=at.asc&limit=1000&offset=${offset}`, { headers });
    if (res.status === 404) {
      console.log('::warning::Table ai_traffic not found. Run supabase/migrations/20261125000000_ai_traffic.sql in the Supabase SQL editor.');
      return;
    }
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const page = await res.json();
    rows.push(...page);
    if (page.length < 1000) break;
  }

  const ranges = await loadRanges(fetch);
  const statuses = {};
  for (const path of [...new Set(rows.filter((r) => r.kind === 'crawler').map((r) => r.path))].slice(0, 100)) {
    try {
      statuses[path] = (await fetch(site + path, { method: 'HEAD', redirect: 'manual' })).status;
    } catch {
      statuses[path] = 'error';
    }
  }
  const report = buildReport(rows, { ranges, statuses, days, since });
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);

  // Keep 400 days, enough to compare a year.
  const cutoff = new Date(Date.now() - 400 * 864e5).toISOString();
  await fetch(`${url}/rest/v1/ai_traffic?at=lt.${encodeURIComponent(cutoff)}`, { method: 'DELETE', headers });

  const { RESEND_API_KEY, MAIL_FROM, NOTIFY_EMAIL } = process.env;
  if (RESEND_API_KEY && MAIL_FROM && NOTIFY_EMAIL) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: MAIL_FROM, to: NOTIFY_EMAIL, subject: `compspy AI traffic: ${rows.length} rows, last ${days} days`, text: report }),
    });
    if (!res.ok) console.error(`Email not sent: ${res.status}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

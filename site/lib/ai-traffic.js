// AI crawler and AI referral logging for compspy.com (see docs/ai-visibility.md, "Measuring").
//
// Used by site/middleware.js (every page request) and the free-check handler (conversions). Nothing is
// logged for ordinary visitors. Three kinds of rows go to the Supabase table public.ai_traffic:
//   crawler    a request whose user agent names a known search, AI or training crawler. We keep its IP so the
//              weekly report can check it against the operator's published IP ranges: a user agent alone
//              proves nothing.
//   referral   a person who arrived from an AI assistant (by Referer host or utm_source). No IP, no user agent,
//              only the page, the assistant's host and the country Vercel reports.
//   conversion a free-check request sent by someone who arrived from an AI assistant. Only the assistant's
//              host, no link to the lead.
// Writing is best effort: when Supabase isn't set up or fails, the page is served as normal.

/** Most specific first: the first token found in the user agent wins. */
export const BOTS = [
  { token: 'OAI-SearchBot', operator: 'OpenAI', purpose: 'search' },
  { token: 'ChatGPT-User', operator: 'OpenAI', purpose: 'user' },
  { token: 'OAI-AdsBot', operator: 'OpenAI', purpose: 'ads' },
  { token: 'GPTBot', operator: 'OpenAI', purpose: 'training' },
  { token: 'Claude-SearchBot', operator: 'Anthropic', purpose: 'search' },
  { token: 'Claude-User', operator: 'Anthropic', purpose: 'user' },
  { token: 'ClaudeBot', operator: 'Anthropic', purpose: 'training' },
  { token: 'Perplexity-User', operator: 'Perplexity', purpose: 'user' },
  { token: 'PerplexityBot', operator: 'Perplexity', purpose: 'search' },
  { token: 'Google-CloudVertexBot', operator: 'Google', purpose: 'user' },
  { token: 'Google-InspectionTool', operator: 'Google', purpose: 'tool' },
  { token: 'GoogleOther', operator: 'Google', purpose: 'other' },
  { token: 'Googlebot', operator: 'Google', purpose: 'search' },
  { token: 'bingbot', operator: 'Microsoft', purpose: 'search' },
  { token: 'Applebot', operator: 'Apple', purpose: 'search' },
  { token: 'DuckAssistBot', operator: 'DuckDuckGo', purpose: 'user' },
  { token: 'DuckDuckBot', operator: 'DuckDuckGo', purpose: 'search' },
  { token: 'MistralAI-User', operator: 'Mistral', purpose: 'user' },
  { token: 'meta-externalfetcher', operator: 'Meta', purpose: 'user' },
  { token: 'meta-externalagent', operator: 'Meta', purpose: 'training' },
  { token: 'Amazonbot', operator: 'Amazon', purpose: 'search' },
  { token: 'CCBot', operator: 'Common Crawl', purpose: 'training' },
  { token: 'Bytespider', operator: 'ByteDance', purpose: 'training' },
  { token: 'cohere-ai', operator: 'Cohere', purpose: 'user' },
  { token: 'YandexBot', operator: 'Yandex', purpose: 'search' },
];

/** Hosts of AI assistants a visitor can arrive from, mapped to a short name. */
export const AI_HOSTS = {
  'chatgpt.com': 'ChatGPT',
  'chat.openai.com': 'ChatGPT',
  'perplexity.ai': 'Perplexity',
  'claude.ai': 'Claude',
  'gemini.google.com': 'Gemini',
  'copilot.microsoft.com': 'Copilot',
  'copilot.cloud.microsoft': 'Copilot',
  'chat.deepseek.com': 'DeepSeek',
  'grok.com': 'Grok',
  'meta.ai': 'Meta AI',
  'chat.mistral.ai': 'Mistral',
  'you.com': 'You.com',
};

export function matchBot(userAgent) {
  if (!userAgent) return null;
  const ua = userAgent.toLowerCase();
  return BOTS.find((b) => ua.includes(b.token.toLowerCase())) ?? null;
}

/** The AI assistant host for a hostname or utm_source value, or null. Subdomains count (www.perplexity.ai). */
export function aiHost(value) {
  if (!value) return null;
  let host = String(value).toLowerCase().trim();
  try {
    if (host.includes('/')) host = new URL(host.includes('://') ? host : `https://${host}`).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, '');
  for (const known of Object.keys(AI_HOSTS)) if (host === known || host.endsWith(`.${known}`)) return known;
  return null;
}

/** The row to log for a page request, or null when there's nothing to log. */
export function classify(request) {
  const url = new URL(request.url);
  const path = url.pathname.slice(0, 300);
  const bot = matchBot(request.headers.get('user-agent'));
  if (bot) {
    const ip = request.headers.get('x-real-ip') || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || null;
    return { kind: 'crawler', agent: bot.token, operator: bot.operator, purpose: bot.purpose, path, ip };
  }
  const referer = request.headers.get('referer');
  const fromRef = referer ? aiHost(referer) : null;
  const fromUtm = aiHost(url.searchParams.get('utm_source'));
  const host = fromRef || fromUtm;
  if (!host) return null;
  return {
    kind: 'referral',
    agent: AI_HOSTS[host],
    ref_host: host,
    utm_source: fromUtm ? url.searchParams.get('utm_source').slice(0, 60) : null,
    path,
    country: (request.headers.get('x-vercel-ip-country') || '').slice(0, 2) || null,
  };
}

/** Writes one row. Never throws. */
export async function logRow(env, row, fetchImpl = fetch) {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !row) return false;
  const headers = { apikey: key, 'content-type': 'application/json', prefer: 'return=minimal' };
  if (key.startsWith('eyJ')) headers.authorization = `Bearer ${key}`;
  try {
    const res = await fetchImpl(`${url.replace(/\/+$/, '')}/rest/v1/ai_traffic`, { method: 'POST', headers, body: JSON.stringify(row) });
    return res.ok;
  } catch {
    return false;
  }
}

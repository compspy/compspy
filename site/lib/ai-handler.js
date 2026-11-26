// GET /ai/<site_key>/<file>  (rewritten to /api/ai?key=...&file=..., served by api/ai.js on Vercel)
// The files CompSpy AI publishes for a business: llms.txt, schema.json, snippet.html, robots.txt. Read by the
// WordPress plugin and the OpenCart extension (daily) and shown in the app for copy and paste. Public by design: the files hold
// only what the business confirmed for publishing. Cached at the edge for an hour, so a busy plugin costs nothing.
import { aiFile } from './ai-files.js';

const text = (status, body, extra = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...extra } });

export async function handleAiFile(request, env) {
  if (!env.AI) return text(503, 'not configured\n');
  const q = new URL(request.url).searchParams;
  const key = q.get('key') ?? '';
  const file = q.get('file') ?? '';
  if (!/^[a-f0-9]{64}$/.test(key)) return text(404, 'not found\n');
  // The off switch for every CompSpy AI plugin (set AI_PLUGINS_OFF=1 on Vercel). "410 Gone" tells the WordPress
  // plugin and the OpenCart extension to stop adding anything and to remove their own llms.txt. They check once a
  // day, so it takes effect within a day; deleting the variable lets them start again on their next check.
  if (env.OFF) return text(410, 'switched off\n');
  let profile;
  try {
    profile = await env.AI.byKey(key);
  } catch {
    return text(502, 'try again later\n');
  }
  if (!profile) return text(404, 'not found\n');
  // The fixes and add-ons are paid: once the trial ends or the plan is cancelled, the same "410 Gone" switches the
  // business's add-on off cleanly. It comes back on by itself after payment. (Missing "active": an older database
  // function, treated as active.)
  if (profile.active === false) return text(410, 'plan not active\n');
  const out = aiFile(file, { site: profile.site, facts: profile.facts, products: profile.products, updatedAt: profile.confirmed_at });
  if (!out) return text(404, 'not found\n');
  return new Response(out.body, {
    status: 200,
    headers: {
      'content-type': out.type,
      'cache-control': 'public, max-age=300, s-maxage=3600',
      'access-control-allow-origin': '*',
      'x-robots-tag': 'noindex',
    },
  });
}

/** The Supabase lookup, with the server's secret key (never sent to a browser). */
export function aiStore(url, key, fetchImpl = fetch) {
  const headers = { apikey: key, 'content-type': 'application/json' };
  if (key.startsWith('eyJ')) headers.authorization = `Bearer ${key}`;
  return {
    async byKey(siteKey) {
      const res = await fetchImpl(`${url.replace(/\/+$/, '')}/rest/v1/rpc/ai_profile_by_key`, { method: 'POST', headers, body: JSON.stringify({ key: siteKey }) });
      if (!res.ok) throw new Error(`Supabase ${res.status}`);
      const t = await res.text();
      return t && t !== 'null' ? JSON.parse(t) : null;
    },
  };
}

// Form storage on Supabase (free plan, EU region), through its REST API with the project's secret key.
// The leads table and its two functions come from supabase/migrations/20261122000000_leads.sql.
// Needs SUPABASE_URL and SUPABASE_SECRET_KEY (SUPABASE_SERVICE_ROLE_KEY, the older name, works too).
// Both stay on the server: the key never reaches the browser.

// Turns a table row into the record the handlers and emails use.
export function fromRow(r) {
  return {
    id: r.id,
    type: r.kind,
    name: r.name,
    company: r.company,
    eik: r.eik,
    site: r.site,
    rivals: r.rivals ?? [],
    referrer: r.referred_by ?? '',
    email: r.email,
    phone: r.phone,
    optin: r.marketing_optin,
    lang: r.lang,
    status: r.status,
    createdAt: r.created_at,
    confirmedAt: r.confirmed_at,
  };
}

export function supabaseStore(url, key, fetchImpl = fetch) {
  const base = url.replace(/\/+$/, '') + '/rest/v1';
  const headers = { apikey: key, 'content-type': 'application/json' };
  // The older service_role key is a JWT and also goes in Authorization; the newer sb_secret_ key doesn't.
  if (key.startsWith('eyJ')) headers.authorization = `Bearer ${key}`;

  async function call(path, init) {
    const res = await fetchImpl(base + path, { ...init, headers });
    const text = await res.text();
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  }
  const rpc = (fn, args) => call(`/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });

  return {
    // Stores an unconfirmed request. { ok: true, id } or { ok: false, reason: 'eik' | 'site' | 'email' | 'limit' }.
    create: (lead, tokenHash, ttlSeconds) => rpc('submit_free_check', { lead, token_hash: tokenHash, ttl_seconds: ttlSeconds }),
    // Removes an unconfirmed request, used when its confirmation email couldn't be sent.
    remove: (id) => call(`/leads?id=eq.${encodeURIComponent(id)}&status=eq.unconfirmed`, { method: 'DELETE' }),
    // Confirms once. The confirmed record, or null when the token is unknown, used or expired.
    confirm: async (tokenHash) => {
      const rows = await rpc('confirm_free_check', { token_hash: tokenHash });
      return rows?.[0] ? fromRow(rows[0]) : null;
    },
  };
}

// SHA-256 in hex, so only a hash of the emailed token is stored.
export async function hashToken(token) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Builds the request env from process.env (or any object). LEADS is left out when storage isn't set up.
export function envFrom(vars, fetchImpl = fetch) {
  const url = vars.SUPABASE_URL;
  const key = vars.SUPABASE_SECRET_KEY || vars.SUPABASE_SERVICE_ROLE_KEY;
  return { ...vars, LEADS: url && key ? supabaseStore(url, key, fetchImpl) : undefined };
}

// Tiny key-value store on Upstash Redis's REST API (free plan: 500,000 commands a month).
// Create it from the Vercel project's Storage tab (Upstash for Redis), which adds
// KV_REST_API_URL and KV_REST_API_TOKEN to the project. UPSTASH_REDIS_REST_* names work too.

export function upstashStore(url, token, fetchImpl = fetch) {
  async function cmd(...args) {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(args),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) throw new Error(`Upstash ${res.status}: ${data.error ?? 'error'}`);
    return data.result;
  }
  const ex = (o) => (o?.expirationTtl ? ['EX', String(o.expirationTtl)] : []);
  return {
    get: (k) => cmd('GET', k),
    // A plain SET also clears any earlier expiry, which is how confirming makes a request permanent.
    put: (k, v, o) => cmd('SET', k, v, ...ex(o)),
    // Writes only when the key doesn't exist yet. True if it wrote.
    add: async (k, v, o) => (await cmd('SET', k, v, 'NX', ...ex(o))) === 'OK',
    delete: (k) => cmd('DEL', k),
  };
}

// Builds the request env from process.env (or any object). LEADS is left out when storage isn't set up.
export function envFrom(vars, fetchImpl = fetch) {
  const url = vars.KV_REST_API_URL || vars.UPSTASH_REDIS_REST_URL;
  const token = vars.KV_REST_API_TOKEN || vars.UPSTASH_REDIS_REST_TOKEN;
  return { ...vars, LEADS: url && token ? upstashStore(url, token, fetchImpl) : undefined };
}

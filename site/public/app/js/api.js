// Talks to Supabase (logins and the app's tables). The public key only reaches what the database rules allow:
// each customer sees their own account. Settings come from /api/app-config, so no key lives in the code.

let sb;
let config;

const CONFIG_KEY = 'cs-app-config';

export async function loadConfig() {
  try {
    const res = await fetch('/api/app-config', { cache: 'no-store' });
    if (res.ok) {
      config = await res.json();
      try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)); } catch {}
    }
  } catch {}
  if (!config) {
    try { config = JSON.parse(localStorage.getItem(CONFIG_KEY) || 'null'); } catch {}
  }
  if (!config?.supabaseUrl || !config?.supabaseKey) return null;
  sb = window.supabase.createClient(config.supabaseUrl, config.supabaseKey, {
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'cs-auth' },
  });
  return config;
}

export const getConfig = () => config;
export const client = () => sb;

/** Database errors as short codes the screens can explain. */
export function errorCode(e) {
  const m = String(e?.message ?? e ?? '');
  for (const code of ['plan_limit_projects', 'plan_limit_rivals', 'rival_is_own_site', 'account_exists', 'not_owner', 'bad_plan']) {
    if (m.includes(code)) return code;
  }
  if (/duplicate key|already exists|23505/.test(m) || e?.code === '23505') return 'duplicate';
  if (/Invalid login credentials/i.test(m)) return 'bad_login';
  if (/Email not confirmed/i.test(m)) return 'not_confirmed';
  if (/already registered|already been registered/i.test(m)) return 'user_exists';
  if (/Token has expired|invalid.*otp|otp.*invalid|expired/i.test(m)) return 'bad_code';
  if (/Password should|weak.?password/i.test(m)) return 'weak_password';
  if (/rate limit|too many|security purposes/i.test(m)) return 'rate_limit';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'offline';
  return 'unknown';
}

function check({ data, error }) {
  if (error) throw error;
  return data;
}

const appUrl = () => `${location.origin}/app/`;

// ---------- Logins ----------
export const auth = {
  session: async () => (await sb.auth.getSession()).data.session,
  onChange: (fn) => sb.auth.onAuthStateChange((event, session) => fn(event, session)),
  signUp: (email, password, lang) => sb.auth.signUp({ email, password, options: { emailRedirectTo: appUrl(), data: { lang } } }).then(check),
  signIn: (email, password) => sb.auth.signInWithPassword({ email, password }).then(check),
  sendCode: (email) => sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: appUrl() } }).then(check),
  verify: (email, token, type) => sb.auth.verifyOtp({ email, token, type }).then(check),
  resend: (email) => sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: appUrl() } }).then(check),
  sendReset: (email) => sb.auth.resetPasswordForEmail(email, { redirectTo: `${appUrl()}#/new-password` }).then(check),
  setPassword: (password) => sb.auth.updateUser({ password }).then(check),
  signOut: () => sb.auth.signOut(),
};

// ---------- Data ----------
export async function loadAll(userId) {
  const [plans, members, profile] = await Promise.all([
    sb.from('plans').select('*').order('sort').then(check),
    sb.from('account_members').select('account_id, role').eq('user_id', userId).then(check),
    sb.from('profiles').select('*').eq('user_id', userId).maybeSingle().then(check),
  ]);
  const membership = members[0];
  if (!membership) return { plans, profile, account: null, role: null, projects: [], rivals: [], sites: [] };
  const [account, projects] = await Promise.all([
    sb.from('accounts').select('*').eq('id', membership.account_id).single().then(check),
    sb.from('projects').select('*').eq('account_id', membership.account_id).order('created_at').then(check),
  ]);
  const ids = projects.map((p) => p.id);
  const [rivals, sites] = await Promise.all([
    ids.length ? sb.from('project_rivals').select('*').in('project_id', ids).order('added_at').then(check) : [],
    sb.from('sites').select('host, crawled_at, ok, error').then(check),
  ]);
  return { plans, profile, account, role: membership.role, projects, rivals, sites };
}

export const myFreeCheck = () => sb.rpc('my_free_check').then(check);

export const createAccount = (a) =>
  sb.rpc('create_account', { account_name: a.name, account_kind: a.kind, plan_id: a.plan, period: a.period ?? 'month', lang: a.lang, eik: a.eik || null }).then(check);

export const addProject = (accountId, p) =>
  sb.from('projects').insert({ account_id: accountId, site: p.site, name: p.name || null, city: p.city || null, prepared_for: p.prepared_for || null, report_emails: p.report_emails ?? [] }).select().single().then(check);

export const updateProject = (id, fields) => sb.from('projects').update(fields).eq('id', id).select().single().then(check);
export const deleteProject = (id) => sb.from('projects').delete().eq('id', id).then(check);

export const addRival = (projectId, host) => sb.from('project_rivals').insert({ project_id: projectId, host }).select().single().then(check);
export const removeRival = (projectId, host) => sb.from('project_rivals').delete().eq('project_id', projectId).eq('host', host).then(check);

export const updateAccount = (id, fields) => sb.from('accounts').update(fields).eq('id', id).select().single().then(check);

// Update, or create the row the first time (an upsert would need rights on user_id too).
export async function saveProfile(userId, fields) {
  const rows = await sb.from('profiles').update(fields).eq('user_id', userId).select().then(check);
  if (rows.length) return rows[0];
  return sb.from('profiles').insert({ user_id: userId, ...fields }).select().single().then(check);
}

export const choosePlan = (plan, period) => sb.rpc('choose_plan', { plan_id: plan, period }).then(check);
export const deleteMyAccount = () => sb.rpc('delete_my_account').then(check);

export function changes(hosts, sinceIso, limit = 300, chatgptTracked = false) {
  if (!hosts.length) return Promise.resolve([]);
  const query = sb.from('site_changes').select('id, host, at, kind, data').in('host', hosts).gt('at', sinceIso);
  if (!chatgptTracked) query.or('data->>source.is.null,data->>source.neq.chatgpt');
  return query.order('at', { ascending: false }).limit(limit).then(check);
}

// ---------- CompSpy AI ----------
export const aiProfile = (projectId) => sb.from('ai_profiles').select('*').eq('project_id', projectId).maybeSingle().then(check);
export const saveAiProfile = (projectId, facts) => sb.rpc('save_ai_profile', { project: projectId, new_facts: facts }).then(check);
/** One of the business's published AI files. `v` changes on every save, so the edge cache never serves an old copy here. */
export async function aiFileText(key, file, v) {
  const res = await fetch(`/api/ai?key=${encodeURIComponent(key)}&file=${encodeURIComponent(file)}&v=${encodeURIComponent(v)}`);
  if (!res.ok) throw new Error(`ai file ${res.status}`);
  return res.text();
}

export const reportList = (projectId) =>
  sb.from('reports').select('id, created_at, changes').eq('project_id', projectId).order('created_at', { ascending: false }).then(check);
export const reportHtml = (id) => sb.from('reports').select('html').eq('id', id).single().then(check).then((r) => r.html);

export const savePush = (sub) => {
  const j = sub.toJSON();
  return sb.from('push_subscriptions').upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, { onConflict: 'endpoint', ignoreDuplicates: true }).then(check);
};
export const dropPush = (endpoint) => sb.from('push_subscriptions').delete().eq('endpoint', endpoint).then(check);

// ---------- Payments (Stripe) ----------
// With Stripe switched on (/api/app-config says billing: true), choosing a plan opens Stripe Checkout and paying
// customers manage their plan in Stripe's portal; the webhook (site/lib/billing.js) sets the plan here.
// Without it, a plan can be swapped freely during the trial.
async function billingCall(path, body) {
  const token = (await auth.session())?.access_token;
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.url) throw new Error(data.error || 'unknown');
  location.assign(data.url);
  return { ok: true, redirected: true };
}

export async function startCheckout(plan, period) {
  if (config?.billing) return billingCall('/api/billing/checkout', { plan, period, lang: document.documentElement.lang });
  return choosePlan(plan, period);
}

export const openPortal = () => billingCall('/api/billing/portal', { lang: document.documentElement.lang });

// ---------- Connected AI apps ----------
export const myConnections = () => sb.rpc('my_mcp_connections').then(check);
export const disconnectApp = (id) => sb.rpc('revoke_mcp_connection', { id }).then(check);
export const connectionRequest = (requestId) => sb.rpc('my_mcp_request', { request_id: requestId }).then(check);
export const decideConnection = (requestId, accountId) =>
  sb.rpc('approve_mcp_request', { request_id: requestId, account_id: accountId }).then(check);

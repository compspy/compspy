// Payments through Stripe (pay per transaction, no monthly fee). Three Vercel Functions use this:
//   POST /api/billing/checkout  starts Stripe Checkout for a plan (signed-in account owner only)
//   POST /api/billing/portal    opens Stripe's customer portal (change plan, card, invoices, cancel)
//   POST /api/billing/webhook   Stripe tells us about subscriptions; we set the plan in Supabase
// Needs STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, SUPABASE_URL, SUPABASE_SECRET_KEY, SUPABASE_PUBLISHABLE_KEY.
// Prices are found by lookup key (spy_month, spy_year, spy_plus_month, ...), made by `npm run stripe:setup`.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const PLANS = ['spy', 'spy_plus', 'agency', 'ai_basic', 'ai_plus', 'ai_agency'];
/** Plans for agencies (many clients). A business account can't pick these, an agency account can't pick the others. */
export const AGENCY_PLANS = ['agency', 'ai_agency'];
export const PERIODS = ['month', 'year'];
export const lookupKey = (plan, period) => `${plan}_${period}`;

/** "spy_plus_year" -> { plan: "spy_plus", period: "year" }, or null for a price that isn't ours. */
export function planFromLookupKey(key) {
  const m = /^(spy|spy_plus|agency|ai_basic|ai_plus|ai_agency)_(month|year)$/.exec(String(key ?? ''));
  return m ? { plan: m[1], period: m[2] } : null;
}

/** Stripe's subscription status -> the account's status. A Stripe trial means a card is on file. */
export function accountStatus(stripeStatus) {
  if (stripeStatus === 'active' || stripeStatus === 'trialing') return 'active';
  if (stripeStatus === 'past_due' || stripeStatus === 'unpaid') return 'past_due';
  if (stripeStatus === 'incomplete') return null; // first payment still pending: change nothing yet
  return 'canceled';
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// ---------- Stripe API ----------
function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

export function stripeClient(key, fetchImpl = fetch) {
  async function call(method, path, params) {
    const qs = method === 'GET' && params ? `?${form(params)}` : '';
    const res = await fetchImpl(`https://api.stripe.com/v1${path}${qs}`, {
      method,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: method === 'GET' ? undefined : form(params ?? {}).toString(),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(`Stripe ${res.status}: ${body?.error?.message ?? ''}`.slice(0, 200));
    return body;
  }
  return {
    get: (path, params) => call('GET', path, params),
    post: (path, params) => call('POST', path, params),
  };
}

/** Checks the Stripe-Signature header (HMAC-SHA256 over "timestamp.body"), allowing 5 minutes of clock drift. */
export function verifyStripeSignature(rawBody, header, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!header || !secret) return false;
  const parts = {};
  const sigs = [];
  for (const p of String(header).split(',')) {
    const [k, v] = p.split('=');
    if (k === 't') parts.t = v;
    if (k === 'v1') sigs.push(v);
  }
  if (!parts.t || !sigs.length || Math.abs(nowSeconds - Number(parts.t)) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${parts.t}.${rawBody}`).digest();
  return sigs.some((s) => {
    const got = Buffer.from(s, 'hex');
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

// ---------- Supabase ----------
function supabase(env, fetchImpl) {
  const base = env.SUPABASE_URL.replace(/\/+$/, '');
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  const headers = { apikey: key, 'content-type': 'application/json' };
  if (key.startsWith('eyJ')) headers.authorization = `Bearer ${key}`;
  async function call(path, init = {}) {
    const res = await fetchImpl(`${base}/rest/v1${path}`, { ...init, headers });
    const text = await res.text();
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  }
  return {
    /** The signed-in person, from their access token. */
    async user(token) {
      const res = await fetchImpl(`${base}/auth/v1/user`, {
        headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || key, authorization: `Bearer ${token}` },
      });
      return res.ok ? res.json() : null;
    },
    async ownedAccount(userId) {
      const rows = await call(`/account_members?user_id=eq.${encodeURIComponent(userId)}&role=eq.owner&select=accounts(*)`);
      return rows?.[0]?.accounts ?? null;
    },
    setPlan: (args) => call('/rpc/set_account_plan', { method: 'POST', body: JSON.stringify(args) }),
  };
}

async function owner(request, env, fetchImpl) {
  const token = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return { error: json({ error: 'not_signed_in' }, 401) };
  const db = supabase(env, fetchImpl);
  const user = await db.user(token);
  if (!user?.id) return { error: json({ error: 'not_signed_in' }, 401) };
  const account = await db.ownedAccount(user.id);
  if (!account) return { error: json({ error: 'not_owner' }, 403) };
  return { user, account, db };
}

const configured = (env) => env.STRIPE_SECRET_KEY && env.SUPABASE_URL && (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY);
const appUrl = (env) => (env.APP_URL || 'https://compspy.com/app/').replace(/\/?$/, '/');

// ---------- Checkout ----------
export async function handleCheckout(request, env, fetchImpl = fetch, now = Date.now()) {
  if (!configured(env)) return json({ error: 'billing_off' }, 503);
  let input;
  try {
    input = await request.json();
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  const { plan, period } = input ?? {};
  if (!PLANS.includes(plan) || !PERIODS.includes(period)) return json({ error: 'bad_plan' }, 400);
  const who = await owner(request, env, fetchImpl);
  if (who.error) return who.error;
  const { user, account } = who;
  if ((account.kind === 'agency') !== AGENCY_PLANS.includes(plan)) return json({ error: 'wrong_kind' }, 400);
  // Someone already paying changes plan in the portal, so they never end up with two subscriptions.
  if (account.billing_subscription_id && account.status !== 'canceled') return json({ error: 'use_portal' }, 409);

  const stripe = stripeClient(env.STRIPE_SECRET_KEY, fetchImpl);
  const prices = await stripe.get('/prices', { 'lookup_keys[]': lookupKey(plan, period), active: 'true' });
  const price = prices.data?.[0];
  if (!price) return json({ error: 'price_missing' }, 500);

  // Days left in the free trial carry over: the card is charged when the trial would have ended.
  // (Stripe needs at least 48 hours for that; with less left, billing starts now.)
  const trialEnd = account.status === 'trialing' && account.trial_ends_at ? Math.floor(Date.parse(account.trial_ends_at) / 1000) : 0;
  const keepTrial = trialEnd > Math.floor(now / 1000) + 48 * 3600;

  const session = await stripe.post('/checkout/sessions', {
    mode: 'subscription',
    'line_items[0][price]': price.id,
    'line_items[0][quantity]': 1,
    client_reference_id: account.id,
    ...(account.billing_customer_id ? { customer: account.billing_customer_id } : { customer_email: user.email }),
    subscription_data: { metadata: { account_id: account.id }, ...(keepTrial ? { trial_end: trialEnd } : {}) },
    metadata: { account_id: account.id },
    billing_address_collection: 'required',
    tax_id_collection: { enabled: 'true' },
    allow_promotion_codes: 'true',
    locale: input.lang === 'en' ? 'en' : 'bg',
    success_url: `${appUrl(env)}#/plans?paid`,
    cancel_url: `${appUrl(env)}#/plans`,
  });
  return json({ url: session.url });
}

// ---------- Customer portal ----------
export async function handlePortal(request, env, fetchImpl = fetch) {
  if (!configured(env)) return json({ error: 'billing_off' }, 503);
  const who = await owner(request, env, fetchImpl);
  if (who.error) return who.error;
  if (!who.account.billing_customer_id) return json({ error: 'no_customer' }, 409);
  const stripe = stripeClient(env.STRIPE_SECRET_KEY, fetchImpl);
  const lang = (await request.json().catch(() => ({})))?.lang;
  // The portal setup for this kind of account (made by scripts/stripe-setup.mjs), so plans only switch within it.
  const kind = who.account.kind === 'agency' ? 'agency' : 'business';
  const configs = await stripe.get('/billing_portal/configurations', { limit: 100, active: 'true' }).catch(() => ({ data: [] }));
  const configuration = configs.data?.find((c) => c.metadata?.compspy_kind === kind)?.id;
  const session = await stripe.post('/billing_portal/sessions', {
    customer: who.account.billing_customer_id,
    configuration,
    return_url: `${appUrl(env)}#/plans`,
    locale: lang === 'en' ? 'en' : 'bg',
  });
  return json({ url: session.url });
}

// ---------- Webhook ----------
const HANDLED = new Set(['checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted']);

export async function handleWebhook(request, env, fetchImpl = fetch, nowSeconds) {
  if (!configured(env) || !env.STRIPE_WEBHOOK_SECRET) return json({ error: 'billing_off' }, 503);
  const raw = await request.text();
  if (!verifyStripeSignature(raw, request.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET, nowSeconds)) {
    return json({ error: 'bad_signature' }, 400);
  }
  const event = JSON.parse(raw);
  if (!HANDLED.has(event.type)) return json({ received: true });

  const obj = event.data?.object ?? {};
  const subId = event.type === 'checkout.session.completed' ? obj.subscription : obj.id;
  if (!subId) return json({ received: true });

  // Always read the subscription as it is now, so events arriving out of order can't set an old state.
  const stripe = stripeClient(env.STRIPE_SECRET_KEY, fetchImpl);
  const sub = await stripe.get(`/subscriptions/${encodeURIComponent(subId)}`, { 'expand[]': 'items.data.price' });
  const accountId = sub.metadata?.account_id || obj.client_reference_id || obj.metadata?.account_id;
  const item = sub.items?.data?.[0];
  const planInfo = planFromLookupKey(item?.price?.lookup_key);
  const status = accountStatus(sub.status);
  if (!accountId || !planInfo || !status) return json({ received: true, ignored: true });

  const periodEnd = item?.current_period_end ?? sub.current_period_end;
  await supabase(env, fetchImpl).setPlan({
    account: accountId,
    plan_id: planInfo.plan,
    period: planInfo.period,
    new_status: status,
    period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    provider: 'stripe',
    customer_ref: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id ?? null,
    subscription_ref: sub.id,
  });
  return json({ received: true });
}

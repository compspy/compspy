// Sets up Stripe for compspy in one go: the six plans with monthly and yearly prices (EUR), the customer portal
// (change plan, card, invoices, cancel) and the webhook that tells compspy about payments.
// Safe to run again: it only adds what's missing. Run it once with the test key, and again with the live key.
//
//   1. Put STRIPE_SECRET_KEY=sk_test_... (or sk_live_...) in .env on your computer. Never in chat or the repo.
//   2. npm run stripe:setup
//   3. It prints the webhook signing secret once. Put it in Vercel as STRIPE_WEBHOOK_SECRET.
import { stripeClient } from '../site/lib/billing.js';

try { process.loadEnvFile('.env'); } catch {}
const key = process.env.STRIPE_SECRET_KEY;
if (!key || !/^(sk|rk)_(test|live)_/.test(key)) {
  console.error('Put STRIPE_SECRET_KEY in .env first (Stripe: Developers, API keys, Secret key).');
  process.exit(1);
}
const live = key.includes('_live_');
const site = process.env.SITE_URL || 'https://compspy.com';
const stripe = stripeClient(key);

const PLANS = [
  { id: 'spy', name: 'compspy Spy', month: 3900, year: 39000 },
  { id: 'spy_plus', name: 'compspy Spy Plus', month: 8900, year: 89000 },
  { id: 'agency', name: 'compspy Agency', month: 29900, year: 299000 },
  { id: 'ai_basic', name: 'CompSpy AI Basic', month: 1900, year: 19000 },
  { id: 'ai_plus', name: 'CompSpy AI Plus', month: 2900, year: 29000 },
  { id: 'ai_agency', name: 'CompSpy AI Agency', month: 9900, year: 99000 },
];
const AGENCY = ['agency', 'ai_agency'];

console.log(`Stripe ${live ? 'LIVE' : 'test'} mode.\n`);

// Products and prices
const products = (await stripe.get('/products', { limit: 100, active: 'true' })).data;
const portalProducts = [];
for (const plan of PLANS) {
  let product = products.find((p) => p.metadata?.compspy_plan === plan.id);
  if (!product) {
    product = await stripe.post('/products', { name: plan.name, metadata: { compspy_plan: plan.id } });
    console.log(`Created product ${plan.name}`);
  }
  const priceIds = [];
  for (const period of ['month', 'year']) {
    const lookup = `${plan.id}_${period}`;
    let price = (await stripe.get('/prices', { 'lookup_keys[]': lookup, active: 'true' })).data[0];
    if (!price) {
      price = await stripe.post('/prices', {
        product: product.id,
        currency: 'eur',
        unit_amount: plan[period],
        recurring: { interval: period },
        lookup_key: lookup,
        // Prices on compspy.com include VAT (Ross, 2026-11-24).
        tax_behavior: 'inclusive',
        nickname: `${plan.name} ${period === 'month' ? 'monthly' : 'yearly'}`,
      });
      console.log(`Created price ${lookup}: €${plan[period] / 100}`);
    } else if (price.tax_behavior === 'unspecified') {
      // Stripe lets this be set once on an existing price.
      price = await stripe.post(`/prices/${price.id}`, { tax_behavior: 'inclusive' });
      console.log(`Marked price ${lookup} as VAT-inclusive`);
    }
    priceIds.push(price.id);
  }
  portalProducts.push({ product: product.id, prices: priceIds, agency: AGENCY.includes(plan.id) });
}

// Customer portal: switch plan or monthly/yearly, update the card, see invoices, cancel at the end of the period.
// One setup for businesses (Spy, Spy Plus, CompSpy AI Basic and Plus) and one for agencies (Agency, CompSpy AI Agency), so nobody can switch to the other kind.
function portalBody(kind, list) {
  const features = {
    customer_update: { enabled: 'true', 'allowed_updates[0]': 'email', 'allowed_updates[1]': 'address', 'allowed_updates[2]': 'tax_id' },
    invoice_history: { enabled: 'true' },
    payment_method_update: { enabled: 'true' },
    subscription_cancel: { enabled: 'true', mode: 'at_period_end' },
    subscription_update: { enabled: 'true', proration_behavior: 'create_prorations', 'default_allowed_updates[0]': 'price' },
  };
  list.forEach((p, i) => {
    features.subscription_update[`products[${i}][product]`] = p.product;
    p.prices.forEach((price, j) => (features.subscription_update[`products[${i}][prices][${j}]`] = price));
  });
  return { features, business_profile: { headline: 'compspy' }, default_return_url: `${site}/app/#/plans`, metadata: { compspy_kind: kind } };
}
const configs = (await stripe.get('/billing_portal/configurations', { limit: 100, active: 'true' })).data;
for (const [kind, list] of [['business', portalProducts.filter((p) => !p.agency)], ['agency', portalProducts.filter((p) => p.agency)]]) {
  const found = configs.find((c) => c.metadata?.compspy_kind === kind);
  if (found) await stripe.post(`/billing_portal/configurations/${found.id}`, portalBody(kind, list));
  else await stripe.post('/billing_portal/configurations', portalBody(kind, list));
  console.log(`${found ? 'Updated' : 'Created'} the customer portal for ${kind === 'agency' ? 'agencies' : 'businesses'}.`);
}

// Webhook
const url = `${site}/api/billing/webhook`;
const events = ['checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted'];
const hooks = (await stripe.get('/webhook_endpoints', { limit: 100 })).data;
const existing = hooks.find((h) => h.url === url);
if (existing) {
  await stripe.post(`/webhook_endpoints/${existing.id}`, Object.fromEntries(events.map((e, i) => [`enabled_events[${i}]`, e])));
  console.log(`\nThe webhook already exists (${url}). Its signing secret is in Stripe: Developers, Webhooks, the endpoint, "Signing secret".`);
} else {
  const hook = await stripe.post('/webhook_endpoints', { url, description: 'compspy app', ...Object.fromEntries(events.map((e, i) => [`enabled_events[${i}]`, e])) });
  console.log(`\nCreated the webhook ${url}.`);
  console.log('Webhook signing secret (put it in Vercel as STRIPE_WEBHOOK_SECRET; it is shown only once, never paste it in chat):');
  console.log(hook.secret);
}
console.log('\nDone.');

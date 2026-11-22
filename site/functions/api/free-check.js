// Cloudflare Pages Function: POST /api/free-check
//
// Free: Cloudflare Pages Functions (100,000 requests a day), KV and Turnstile, plus Resend (3,000 emails a month).
// Needs, in the Pages project settings (never in the repo):
//   - KV namespace bound as LEADS
//   - secret TURNSTILE_SECRET (the public site key goes in public/index.html, meta turnstile-sitekey)
//   - secret RESEND_API_KEY and variable MAIL_FROM, e.g. "CompSpy <proverka@mail.compspy.com>"
//     (optional: MAIL_REPLY_TO, and NOTIFY_EMAIL to hear about each confirmed request)
// Until all of these are set it answers 503 and the page says the form is not live yet.
//
// A request is kept for 48 hours as "unconfirmed" and a confirmation link is emailed.
// The link opens confirm.html, whose button calls /api/confirm (see confirm.js). Unconfirmed
// requests expire on their own, so nobody can block a company's free check by typing its EIK.

import { validateLead } from '../../public/shared/free-check.js';
import { sendEmail, confirmationEmail } from '../../lib/mail.js';

export const PENDING_TTL = 48 * 3600;

const CONSENT_VERSION = '2026-11-22';
const TURNSTILE_VERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

async function verifyTurnstile(token, secret, ip, fetchImpl) {
  if (!token) return false;
  const form = new FormData();
  form.append('secret', secret);
  form.append('response', token);
  if (ip) form.append('remoteip', ip);
  try {
    const res = await fetchImpl(TURNSTILE_VERIFY, { method: 'POST', body: form });
    const data = await res.json();
    return data.success === true;
  } catch {
    return false;
  }
}

export async function handleFreeCheck(request, env, fetchImpl = fetch) {
  if (!env.LEADS || !env.TURNSTILE_SECRET || !env.RESEND_API_KEY || !env.MAIL_FROM) return json(503, { error: 'not_configured' });

  // Only accept posts from this site's own pages.
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(request.url).host) return json(403, { error: 'origin' });

  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: 'invalid', errors: ['body'] });
  }

  // Hidden field that people never see. Bots that fill it get a quiet "ok" and nothing is stored.
  if (body.hp) return json(200, { status: 'received' });

  const result = validateLead(body);
  if (!result.ok) return json(400, { error: 'invalid', errors: result.errors });
  const lead = result.lead;

  const ip = request.headers.get('cf-connecting-ip') || '';
  if (!(await verifyTurnstile(body.turnstile, env.TURNSTILE_SECRET, ip, fetchImpl))) {
    return json(403, { error: 'turnstile' });
  }

  // One free check per company (first 9 digits of the EIK, so branches count as the company) and per website.
  const eikKey = `eik:${lead.eik.slice(0, 9)}`;
  const siteKey = `site:${lead.site}`;
  const [eikTaken, siteTaken] = await Promise.all([env.LEADS.get(eikKey), env.LEADS.get(siteKey)]);
  if (eikTaken || siteTaken) return json(409, { error: 'duplicate', reason: eikTaken ? 'eik' : 'site' });

  const id = crypto.randomUUID();
  const record = {
    id,
    ...lead,
    status: 'unconfirmed',
    createdAt: new Date().toISOString(),
    consentVersion: CONSENT_VERSION,
    lang: body.lang === 'en' ? 'en' : 'bg',
  };
  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
  const ttl = { expirationTtl: PENDING_TTL };
  await Promise.all([
    env.LEADS.put(`lead:${id}`, JSON.stringify(record), ttl),
    env.LEADS.put(eikKey, id, ttl),
    env.LEADS.put(siteKey, id, ttl),
    env.LEADS.put(`token:${token}`, id, ttl),
  ]);

  const link = `${new URL(request.url).origin}/confirm.html?t=${token}&lang=${record.lang}`;
  try {
    await sendEmail(env, confirmationEmail(record, link), fetchImpl);
  } catch (e) {
    console.error('confirmation email failed', e.message);
    // Undo, so the person can simply try again.
    await Promise.all([`lead:${id}`, eikKey, siteKey, `token:${token}`].map((k) => env.LEADS.delete(k)));
    return json(502, { error: 'email' });
  }

  return json(200, { status: 'received', emailConfirmation: true });
}

export const onRequestPost = ({ request, env }) => handleFreeCheck(request, env);

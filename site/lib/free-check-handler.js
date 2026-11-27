// POST /api/free-check (served by api/free-check.js on Vercel).
//
// env.LEADS is the form storage (lib/store.js, Supabase on its free plan).
// Also needs TURNSTILE_SECRET, RESEND_API_KEY and MAIL_FROM. Until all are set it answers 503
// and the page says the form is not live yet. See docs/domain-setup.md.
//
// A request is kept for 48 hours as "unconfirmed" and a confirmation link is emailed.
// The link opens confirm.html, whose button calls /api/confirm (lib/confirm-handler.js).
// Unconfirmed requests expire on their own, so nobody can block a company's free check by typing its EIK.

import { validateLead, emailKey } from '../public/shared/free-check.js';
import { sendEmail, confirmationEmail } from './mail.js';
import { hashToken } from './store.js';
import { aiHost, AI_HOSTS, logRow } from './ai-traffic.js';

export const PENDING_TTL = 48 * 3600;

const CONSENT_VERSION = '2026-11-22';
const TURNSTILE_VERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

export async function verifyTurnstile(token, secret, ip, fetchImpl) {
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

  const ip = request.headers.get('x-real-ip') || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  if (!(await verifyTurnstile(body.turnstile, env.TURNSTILE_SECRET, ip, fetchImpl))) {
    return json(403, { error: 'turnstile' });
  }

  const record = {
    ...lead,
    eik: lead.eik || null,
    // For the limits in the database: the same inbox written differently counts once, and the visitor's
    // IP is kept only as a salted hash, never as the address itself.
    emailKey: emailKey(lead.email),
    ipHash: ip ? await hashToken(`${env.TURNSTILE_SECRET}:${ip}`) : null,
    status: 'unconfirmed',
    createdAt: new Date().toISOString(),
    consentVersion: CONSENT_VERSION,
    lang: body.lang === 'en' ? 'en' : 'bg',
  };
  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');

  // One free check per website, per company when the EIK is given (first 9 digits, so branches count as
  // the company), one per email address every 30 days, and at most 3 requests a day from one IP.
  // The database checks and writes in one step, so two requests at once can't both get through.
  const made = await env.LEADS.create(record, await hashToken(token), PENDING_TTL);
  if (!made.ok) return json(409, { error: 'duplicate', reason: made.reason });
  record.id = made.id;

  const link = `${new URL(request.url).origin}/confirm.html?t=${token}&lang=${record.lang}`;
  try {
    await sendEmail(env, confirmationEmail(record, link), fetchImpl);
  } catch (e) {
    console.error('confirmation email failed', e.message);
    // Undo, so the person can simply try again.
    await env.LEADS.remove(made.id);
    return json(502, { error: 'email' });
  }

  // Visitors who came from an AI assistant: count the request, with only the assistant's host (no lead link).
  const ai = aiHost(body.ai_source);
  if (ai) await logRow(env, { kind: 'conversion', agent: AI_HOSTS[ai], ref_host: ai, path: '/api/free-check' }, fetchImpl);

  return json(200, { status: 'received', emailConfirmation: true });
}

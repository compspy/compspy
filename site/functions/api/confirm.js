// Cloudflare Pages Function: POST /api/confirm  { token }
// Called by the button on confirm.html (a button, not the email link itself, so email
// scanners that open links can't confirm on someone's behalf).
// Makes the request permanent, keeps the "one free check" markers for good, and
// emails NOTIFY_EMAIL (if set) so the free snapshot can be queued.

import { sendEmail, newLeadEmail } from '../../lib/mail.js';

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

export async function handleConfirm(request, env, fetchImpl = fetch) {
  if (!env.LEADS) return json(503, { error: 'not_configured' });
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(request.url).host) return json(403, { error: 'origin' });

  let token = '';
  try {
    token = String((await request.json()).token ?? '');
  } catch {}
  if (!/^[a-f0-9]{64}$/.test(token)) return json(400, { error: 'invalid' });

  const id = await env.LEADS.get(`token:${token}`);
  const raw = id && (await env.LEADS.get(`lead:${id}`));
  if (!raw) return json(410, { error: 'expired' });

  const lead = JSON.parse(raw);
  if (lead.status !== 'confirmed') {
    lead.status = 'confirmed';
    lead.confirmedAt = new Date().toISOString();
    // Written again without an expiry, so they stay.
    await Promise.all([
      env.LEADS.put(`lead:${id}`, JSON.stringify(lead)),
      env.LEADS.put(`eik:${lead.eik.slice(0, 9)}`, id),
      env.LEADS.put(`site:${lead.site}`, id),
    ]);
    if (env.NOTIFY_EMAIL && env.RESEND_API_KEY && env.MAIL_FROM) {
      try {
        await sendEmail(env, newLeadEmail(lead, env.NOTIFY_EMAIL), fetchImpl);
      } catch (e) {
        console.error('notify email failed', e.message);
      }
    }
  }
  await env.LEADS.delete(`token:${token}`);
  return json(200, { status: 'confirmed', site: lead.site });
}

export const onRequestPost = ({ request, env }) => handleConfirm(request, env);

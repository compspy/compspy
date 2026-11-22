// POST /api/confirm  { token }  (served by api/confirm.js on Vercel)
// Called by the button on confirm.html (a button, not the email link itself, so email
// scanners that open links can't confirm on someone's behalf).
// Makes the request permanent (it keeps blocking a second free check for the company), and
// emails NOTIFY_EMAIL (if set) so the free snapshot can be queued.

import { sendEmail, newLeadEmail } from './mail.js';
import { hashToken } from './store.js';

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

  // Confirms once, and only before the 48 hours run out. The request then stays for good.
  const lead = await env.LEADS.confirm(await hashToken(token));
  if (!lead) return json(410, { error: 'expired' });

  if (env.NOTIFY_EMAIL && env.RESEND_API_KEY && env.MAIL_FROM) {
    try {
      await sendEmail(env, newLeadEmail(lead, env.NOTIFY_EMAIL), fetchImpl);
    } catch (e) {
      console.error('notify email failed', e.message);
    }
  }
  return json(200, { status: 'confirmed', site: lead.site });
}

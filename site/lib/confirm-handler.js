// POST /api/confirm  { token }  (served by api/confirm.js on Vercel)
// Called by the button on confirm.html (a button, not the email link itself, so email
// scanners that open links can't confirm on someone's behalf).
// Makes the request permanent (it keeps blocking a second free check for the company), and
// emails NOTIFY_EMAIL (if set) so the free snapshot can be queued.
//
// With GITHUB_DISPATCH_TOKEN set (a fine-grained token for compspy/compspy with "Actions: Read and write"
// only), it also starts the free-checks job straight away. Without it the report waits for GitHub's own
// schedule, which on the free plan often runs only about once an hour. See docs/domain-setup.md.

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
  await startFreeChecks(env, fetchImpl);
  return json(200, { status: 'confirmed', site: lead.site });
}

export const FREE_CHECKS_DISPATCH = 'https://api.github.com/repos/compspy/compspy/actions/workflows/free-checks.yml/dispatches';

// Asks GitHub to run .github/workflows/free-checks.yml now. A failure only means the report waits for the schedule.
export async function startFreeChecks(env, fetchImpl = fetch) {
  if (!env.GITHUB_DISPATCH_TOKEN) return false;
  try {
    const res = await fetchImpl(FREE_CHECKS_DISPATCH, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'compspy-site',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ref: 'main' }),
    });
    if (!res.ok) console.error('free-checks dispatch failed', res.status);
    return res.ok;
  } catch (e) {
    console.error('free-checks dispatch failed', e.message);
    return false;
  }
}

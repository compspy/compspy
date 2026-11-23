// POST /api/contact (served by api/contact.js on Vercel): the Agency Custom form.
// Checks the fields and Turnstile, then emails the request to NOTIFY_EMAIL (reply goes to the agency).
// Nothing is stored. Needs TURNSTILE_SECRET, RESEND_API_KEY, MAIL_FROM and NOTIFY_EMAIL.

import { validateContact } from '../public/shared/free-check.js';
import { verifyTurnstile } from './free-check-handler.js';
import { sendEmail, contactEmail } from './mail.js';

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

export async function handleContact(request, env, fetchImpl = fetch) {
  if (!env.TURNSTILE_SECRET || !env.RESEND_API_KEY || !env.MAIL_FROM || !env.NOTIFY_EMAIL) return json(503, { error: 'not_configured' });
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(request.url).host) return json(403, { error: 'origin' });

  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: 'invalid', errors: ['body'] });
  }
  if (body.hp) return json(200, { status: 'received' });

  const result = validateContact(body);
  if (!result.ok) return json(400, { error: 'invalid', errors: result.errors });

  const ip = request.headers.get('x-real-ip') || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  if (!(await verifyTurnstile(body.turnstile, env.TURNSTILE_SECRET, ip, fetchImpl))) return json(403, { error: 'turnstile' });

  try {
    await sendEmail(env, contactEmail(result.request, env.NOTIFY_EMAIL), fetchImpl);
  } catch (e) {
    console.error('contact email failed', e.message);
    return json(502, { error: 'email' });
  }
  return json(200, { status: 'received' });
}

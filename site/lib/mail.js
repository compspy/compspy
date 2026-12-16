// Sends email through Resend (resend.com). Free plan: 3,000 emails a month, 100 a day, no card.
// Used by the Pages Functions. The snapshot engine has its own copy in src/email.ts.

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export async function sendEmail(env, { to, subject, html, text, replyTo }, fetchImpl = fetch) {
  const res = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [to],
      subject,
      html,
      text,
      ...(replyTo || env.MAIL_REPLY_TO ? { reply_to: replyTo || env.MAIL_REPLY_TO } : {}),
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).id;
}

// The CompSpy logo on top of customer emails. A PNG, because Gmail and Outlook don't show SVG.
// The alt text keeps the name readable when a mail app blocks pictures. Same as src/email-layout.ts.
export const LOGO_URL = 'https://compspy.com/email/logo.png';
const LOGO = `<p style="margin:0 0 24px"><a href="https://compspy.com/" style="text-decoration:none"><img src="${LOGO_URL}" width="150" height="31" alt="CompSpy" style="display:block;border:0;outline:none;height:31px;width:150px;font-weight:800;font-size:20px;color:#0F2530"></a></p>`;

const COPY = {
  bg: {
    subject: 'Потвърдете заявката си за безплатна проверка',
    hello: (name) => `Здравейте, ${name},`,
    body: 'Получихме заявка за безплатна проверка на конкурентите за',
    button: 'Потвърждавам заявката',
    expiry: 'Линкът важи 48 часа. Ако не сте пращали заявка, просто игнорирайте този имейл и данните ще бъдат изтрити.',
    footer: 'compspy · Бургас, България · Само публични данни',
  },
  en: {
    subject: 'Confirm your free competitor check',
    hello: (name) => `Hello ${name},`,
    body: 'We received a request for a free competitor check for',
    button: 'Confirm my request',
    expiry: 'The link works for 48 hours. If you didn’t ask for this, ignore this email and the details will be deleted.',
    footer: 'compspy · Burgas, Bulgaria · Public data only',
  },
};

export function confirmationEmail(lead, link) {
  const c = COPY[lead.lang === 'en' ? 'en' : 'bg'];
  const html = `<!doctype html><html lang="${lead.lang}"><body style="margin:0;background:#F3F6F5;font-family:Segoe UI,Arial,sans-serif;color:#0F2530">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
${LOGO}
<div style="background:#fff;border:1px solid #D3DDDB;border-radius:12px;padding:24px">
<p style="margin:0 0 12px">${esc(c.hello(lead.name))}</p>
<p style="margin:0 0 20px">${esc(c.body)} <b>${esc(lead.site)}</b>.</p>
<p style="margin:0 0 20px"><a href="${esc(link)}" style="display:inline-block;background:#0F2530;color:#F3F6F5;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px">${esc(c.button)}</a></p>
<p style="margin:0;font-size:13px;color:#4B5E66">${esc(c.expiry)}</p>
</div>
<p style="font-size:12px;color:#4B5E66;margin-top:16px">${esc(c.footer)}</p>
</div></body></html>`;
  const text = `${c.hello(lead.name)}\n\n${c.body} ${lead.site}.\n\n${c.button}: ${link}\n\n${c.expiry}\n\n${c.footer}`;
  return { to: lead.email, subject: c.subject, html, text };
}

// Tells Ross a request was confirmed, so the free snapshot can be queued.
export function newLeadEmail(lead, to) {
  const rows = [
    ['Type', lead.type === 'agency' ? 'agency' : 'business'],
    ['Name', lead.name],
    ['Company', lead.company],
    ['EIK', lead.eik || '-'],
    ['Website', lead.site],
    ['Rivals', (lead.rivals ?? []).join(', ')],
    ['Referred by', lead.referrer || '-'],
    ['Email', lead.email],
    ['Phone', lead.phone || '-'],
    ['Marketing emails', lead.optin ? 'yes' : 'no'],
    ['Language', lead.lang],
    ['Confirmed', lead.confirmedAt],
    ['Lead ID', lead.id],
  ];
  const html = `<table cellpadding="6" style="font-family:Arial,sans-serif;font-size:14px;border-collapse:collapse">${rows
    .map(([k, v]) => `<tr><td style="color:#4B5E66">${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`)
    .join('')}</table>`;
  const text = rows.map(([k, v]) => `${k}: ${v}`).join('\n');
  return { to, subject: `New free check: ${lead.site} (${lead.company})`, html, text, replyTo: lead.email };
}

// Tells Ross about an Agency Custom request from the website.
export function contactEmail(r, to) {
  const rows = [
    ['Name', r.name],
    ['Agency', r.agency],
    ['Email', r.email],
    ['Phone', r.phone || '-'],
    ['Clients', r.clients],
    ['Needs', r.needs],
  ];
  const html = `<table cellpadding="6" style="font-family:Arial,sans-serif;font-size:14px;border-collapse:collapse">${rows
    .map(([k, v]) => `<tr><td style="color:#4B5E66;vertical-align:top">${esc(k)}</td><td><b style="white-space:pre-wrap">${esc(v)}</b></td></tr>`)
    .join('')}</table>`;
  const text = rows.map(([k, v]) => `${k}: ${v}`).join('\n');
  return { to, subject: `Agency Custom request: ${r.agency} (${r.clients} clients)`, html, text, replyTo: r.email };
}

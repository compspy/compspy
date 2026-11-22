/**
 * Emails a finished report through Resend (resend.com). Free plan: 3,000 emails a month, 100 a day, no card.
 * Needs RESEND_API_KEY and MAIL_FROM (an address on a domain verified in Resend). See README.
 */

export interface MailConfig {
  apiKey: string;
  from: string;
  replyTo?: string;
}

export interface ReportMail {
  to: string;
  host: string;
  date: string; // YYYY-MM-DD
  html: string;
  pdf?: Buffer;
  /** Agency name for white-label reports. The email then never mentions CompSpy. */
  brandName?: string;
}

export function mailConfigFromEnv(env: NodeJS.ProcessEnv = process.env): MailConfig | undefined {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) return undefined;
  return { apiKey: env.RESEND_API_KEY, from: env.MAIL_FROM, replyTo: env.MAIL_REPLY_TO || undefined };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function buildReportEmail(m: ReportMail) {
  const date = m.date.split("-").reverse().join(".");
  const who = m.brandName ?? "CompSpy";
  const subject = `Доклад за конкурентите: ${m.host} · ${date}`;
  const attach = m.pdf ? "PDF файл" : "HTML файл (отваря се в браузъра)";
  const text = `Здравейте,\n\nНовият доклад за конкурентите на ${m.host} е прикачен като ${attach}.\n\n${who}`;
  const html = `<!doctype html><html lang="bg"><body style="font-family:Segoe UI,Arial,sans-serif;color:#0F2530;background:#F3F6F5;margin:0">
<div style="max-width:520px;margin:0 auto;padding:28px 20px"><div style="background:#fff;border:1px solid #D3DDDB;border-radius:12px;padding:22px">
<p style="margin:0 0 12px">Здравейте,</p>
<p style="margin:0 0 12px">Новият доклад за конкурентите на <b>${esc(m.host)}</b> е прикачен като ${esc(attach)}.</p>
<p style="margin:0;color:#4B5E66">${esc(who)}</p></div></div></body></html>`;
  const base = `${m.host.replace(/[^a-z0-9.-]/gi, "_")}-${m.date}`;
  const attachments = m.pdf
    ? [{ filename: `${base}.pdf`, content: m.pdf.toString("base64") }]
    : [{ filename: `${base}.html`, content: Buffer.from(m.html).toString("base64") }];
  return { subject, text, html, attachments };
}

export async function sendReportEmail(cfg: MailConfig, m: ReportMail, fetchImpl: typeof fetch = fetch): Promise<string> {
  const mail = buildReportEmail(m);
  const res = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: m.brandName ? cfg.from.replace(/^[^<]*</, `${m.brandName.replace(/[<>"]/g, "")} <`) : cfg.from,
      to: [m.to],
      ...(cfg.replyTo ? { reply_to: cfg.replyTo } : {}),
      ...mail,
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return ((await res.json()) as { id: string }).id;
}

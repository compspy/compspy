/**
 * The frame every customer email shares: the CompSpy logo on top, a white card, a small footer.
 * The logo is a PNG on compspy.com (Gmail and Outlook don't show SVG). Its alt text keeps the
 * name readable when a mail app blocks pictures. White-label agency emails pass brandName and
 * get the agency's name as text instead, with no CompSpy logo.
 */
export const LOGO_URL = "https://compspy.com/email/logo.png";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function emailHeader(brandName?: string): string {
  if (brandName) return `<p style="font-weight:800;font-size:20px;margin:0 0 20px;color:#0F2530">${esc(brandName)}</p>`;
  return `<p style="margin:0 0 20px"><a href="https://compspy.com/" style="text-decoration:none"><img src="${LOGO_URL}" width="150" height="31" alt="CompSpy" style="display:block;border:0;outline:none;height:31px;width:150px;font-weight:800;font-size:20px;color:#0F2530"></a></p>`;
}

export function emailShell(o: { lang: string; body: string; brandName?: string; width?: number }): string {
  return `<!doctype html><html lang="${esc(o.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="font-family:Segoe UI,Arial,sans-serif;color:#0F2530;background:#F3F6F5;margin:0">
<div style="max-width:${o.width ?? 520}px;margin:0 auto;padding:28px 20px">${emailHeader(o.brandName)}<div style="background:#fff;border:1px solid #D3DDDB;border-radius:12px;padding:22px">
${o.body}
</div></div></body></html>`;
}

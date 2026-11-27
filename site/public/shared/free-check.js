// Validation for the free-check form. Used by the page (app.js) and by the
// form backend (lib/free-check-handler.js), so both apply the same rules.

// Bulgarian EIK / BULSTAT: 9 digits, or 13 digits for a branch. The last digit is a check digit.
function checkDigit(digits, weights, fallbackWeights) {
  const sum = (w) => w.reduce((s, wi, i) => s + wi * digits[i], 0) % 11;
  let r = sum(weights);
  if (r === 10) r = sum(fallbackWeights);
  return r === 10 ? 0 : r;
}

export function isValidEik(value) {
  const eik = String(value ?? '').replace(/\s+/g, '');
  if (!/^(\d{9}|\d{13})$/.test(eik)) return false;
  const d = eik.split('').map(Number);
  if (checkDigit(d, [1, 2, 3, 4, 5, 6, 7, 8], [3, 4, 5, 6, 7, 8, 9, 10]) !== d[8]) return false;
  if (eik.length === 9) return true;
  const tail = d.slice(8, 12);
  return checkDigit(tail, [2, 7, 3, 5], [4, 9, 5, 7]) === d[12];
}

// "https://www.Shop.bg/products?x=1" -> "shop.bg". Returns "" when it is not a usable domain.
export function normalizeSite(value) {
  let s = String(value ?? '').trim().toLowerCase();
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = 'https://' + s;
  let host;
  try {
    host = new URL(s).hostname;
  } catch {
    return '';
  }
  host = host.replace(/^www\./, '').replace(/\.$/, '');
  // Needs a dot and a letter-only top-level domain (or punycode), so "localhost" and IPs are refused.
  if (!/^([a-z0-9-]+\.)+([a-z]{2,}|xn--[a-z0-9-]+)$/.test(host)) return '';
  return host;
}

export function normalizePhone(value) {
  const raw = String(value ?? '').trim();
  if (!/^\+?[\d\s()/.-]+$/.test(raw)) return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 15) return '';
  return (raw.startsWith('+') ? '+' : '') + digits;
}

// Rival websites: up to 3, separated by commas, spaces or new lines. Returns normalised hosts,
// without duplicates or the shop's own site, and null when any entry isn't a usable address.
export const MAX_RIVALS = 3;
export function parseRivals(value, ownSite = '') {
  const parts = (Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/)).map((v) => String(v).trim()).filter(Boolean);
  const hosts = [];
  for (const part of parts) {
    const host = normalizeSite(part);
    if (!host) return null;
    if (host !== ownSite && !hosts.includes(host)) hosts.push(host);
  }
  return hosts;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Throwaway inboxes: a free check is a real report for a real business, so these are refused.
// A short list of the common ones; it does not need to be complete, the emailed confirmation link does the rest.
export const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'sharklasers.com', 'grr.la',
  '10minutemail.com', '10minutemail.net', 'temp-mail.org', 'temp-mail.io', 'tempmail.com', 'tempmail.net', 'tempmailo.com',
  'tempail.com', 'tempr.email', 'throwawaymail.com', 'yopmail.com', 'yopmail.net', 'yopmail.fr', 'getnada.com', 'nada.email',
  'dispostable.com', 'maildrop.cc', 'mintemail.com', 'mohmal.com', 'trashmail.com', 'trashmail.de', 'trashmail.net',
  'fakeinbox.com', 'mailnesia.com', 'mailcatch.com', 'emailondeck.com', 'spamgourmet.com', 'mytemp.email',
  'burnermail.io', 'moakt.com', 'inboxkitten.com', 'mail.tm', 'mail.gw', 'emailfake.com', 'fakemail.net',
  'tmpmail.org', 'tmpmail.net', 'tmail.ws', 'discard.email', 'spambox.us', 'mailpoof.com', 'linshiyouxiang.net',
  '33mail.com', 'anonaddy.me', 'harakirimail.com', 'mail7.io', 'mailsac.com', 'mvrht.net', 'owlymail.com',
]);
export function isDisposableEmail(email) {
  const domain = String(email ?? '').toLowerCase().split('@')[1] ?? '';
  return DISPOSABLE_DOMAINS.has(domain) || [...DISPOSABLE_DOMAINS].some((d) => domain.endsWith('.' + d));
}

// The same inbox written differently counts once: case, "+tags", and dots in Gmail names.
export function emailKey(email) {
  let [user = '', domain = ''] = String(email ?? '').trim().toLowerCase().split('@');
  user = user.split('+')[0];
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') user = user.replace(/\./g, '');
  return `${user}@${domain}`;
}

const clean = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

// Returns { ok: true, lead } or { ok: false, errors: [field names] }.
export function validateLead(input) {
  const errors = [];
  const type = input?.type === 'agency' ? 'agency' : 'shop';
  const name = clean(input?.name, 120);
  const company = clean(input?.company, 160);
  const eik = String(input?.eik ?? '').replace(/\s+/g, '');
  const site = normalizeSite(input?.site);
  const email = clean(input?.email, 200).toLowerCase();
  // Phone is optional: we write by email. When given, it must look like a phone number.
  const phoneRaw = String(input?.phone ?? '').trim();
  const phone = phoneRaw ? normalizePhone(phoneRaw) : '';
  const consent = input?.consent === true || input?.consent === 'on' || input?.consent === 'true';
  const optin = input?.optin === true || input?.optin === 'on' || input?.optin === 'true';
  const rivals = parseRivals(input?.rivals, site);
  const refRaw = String(input?.referrer ?? '').trim();
  const referrer = refRaw ? normalizeSite(refRaw) : '';

  if (name.length < 2) errors.push('name');
  if (company.length < 2) errors.push('company');
  // The EIK is optional. When given it must be a real one, and it then counts towards one free check per company.
  if (eik && !isValidEik(eik)) errors.push('eik');
  if (!site) errors.push('site');
  if (!EMAIL.test(email) || isDisposableEmail(email)) errors.push('email');
  if (phoneRaw && !phone) errors.push('phone');
  if (!rivals || rivals.length < 1 || rivals.length > MAX_RIVALS) errors.push('rivals');
  if (refRaw && (!referrer || referrer === site)) errors.push('referrer');
  if (!consent) errors.push('consent');

  if (errors.length) return { ok: false, errors };
  return { ok: true, lead: { type, name, company, eik, site, rivals, referrer, email, phone, consent, optin } };
}

// The Agency Custom contact form. Returns { ok: true, request } or { ok: false, errors }.
export const CLIENT_RANGES = ['11-25', '26-50', '50+'];
export function validateContact(input) {
  const errors = [];
  const name = clean(input?.name, 120);
  const agency = clean(input?.agency, 160);
  const email = clean(input?.email, 200).toLowerCase();
  const phoneRaw = String(input?.phone ?? '').trim();
  const phone = phoneRaw ? normalizePhone(phoneRaw) : '';
  const clients = CLIENT_RANGES.includes(input?.clients) ? input.clients : '';
  const needs = String(input?.needs ?? '').trim().slice(0, 2000);
  const consent = input?.consent === true || input?.consent === 'on' || input?.consent === 'true';
  if (name.length < 2) errors.push('name');
  if (agency.length < 2) errors.push('agency');
  if (!EMAIL.test(email) || isDisposableEmail(email)) errors.push('email');
  if (phoneRaw && !phone) errors.push('phone');
  if (!clients) errors.push('clients');
  if (needs.length < 5) errors.push('needs');
  if (!consent) errors.push('consent');
  if (errors.length) return { ok: false, errors };
  return { ok: true, request: { name, agency, email, phone, clients, needs } };
}

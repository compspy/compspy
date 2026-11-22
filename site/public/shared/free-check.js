// Validation for the free-check form. Used by the page (app.js) and by the
// Cloudflare Pages Function (functions/api/free-check.js), so both apply the same rules.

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

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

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
  const phone = normalizePhone(input?.phone);
  const consent = input?.consent === true || input?.consent === 'on' || input?.consent === 'true';
  const optin = input?.optin === true || input?.optin === 'on' || input?.optin === 'true';

  if (name.length < 2) errors.push('name');
  if (company.length < 2) errors.push('company');
  if (!isValidEik(eik)) errors.push('eik');
  if (!site) errors.push('site');
  if (!EMAIL.test(email)) errors.push('email');
  if (!phone) errors.push('phone');
  if (!consent) errors.push('consent');

  if (errors.length) return { ok: false, errors };
  return { ok: true, lead: { type, name, company, eik, site, email, phone, consent, optin } };
}

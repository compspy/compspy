import { describe, expect, it, vi } from 'vitest';
// @ts-ignore plain JS module shared with the browser
import { isValidEik, normalizeSite, normalizePhone, validateLead } from '../site/public/shared/free-check.js';
// @ts-ignore plain JS Cloudflare Pages Function
import { handleFreeCheck } from '../site/functions/api/free-check.js';

// Builds a valid 13-digit EIK from a valid 9-digit one, using the same rule as the module.
function branchEik(base9: string, mid: string): string {
  const d = (base9 + mid).split('').map(Number).slice(8, 12);
  const s = (w: number[]) => w.reduce((a, wi, i) => a + wi * d[i], 0) % 11;
  let r = s([2, 7, 3, 5]);
  if (r === 10) r = s([4, 9, 5, 7]);
  if (r === 10) r = 0;
  return base9 + mid + r;
}

function eik9(base8: string): string {
  const d = base8.split('').map(Number);
  const s = (w: number[]) => w.reduce((a, wi, i) => a + wi * d[i], 0) % 11;
  let r = s([1, 2, 3, 4, 5, 6, 7, 8]);
  if (r === 10) r = s([3, 4, 5, 6, 7, 8, 9, 10]);
  if (r === 10) r = 0;
  return base8 + r;
}

describe('EIK', () => {
  it('accepts a real 9-digit EIK and refuses a wrong check digit', () => {
    expect(isValidEik('000695406')).toBe(true); // Ministry of Finance
    expect(isValidEik('000695407')).toBe(false);
    expect(isValidEik('12345678')).toBe(false);
    expect(isValidEik('abcdefghi')).toBe(false);
  });
  it('accepts a 13-digit branch EIK', () => {
    const eik = branchEik('000695406', '123');
    expect(isValidEik(eik)).toBe(true);
    expect(isValidEik(eik.slice(0, 12) + ((+eik[12] + 1) % 10))).toBe(false);
  });
});

describe('site and phone', () => {
  it('reduces a URL to its domain', () => {
    expect(normalizeSite('https://www.Shop.bg/products?x=1')).toBe('shop.bg');
    expect(normalizeSite('shop.bg')).toBe('shop.bg');
    expect(normalizeSite('localhost')).toBe('');
    expect(normalizeSite('192.168.1.1')).toBe('');
    expect(normalizeSite('')).toBe('');
  });
  it('keeps phone digits', () => {
    expect(normalizePhone('+359 88 123 4567')).toBe('+359881234567');
    expect(normalizePhone('0881 234 567')).toBe('0881234567');
    expect(normalizePhone('call me')).toBe('');
  });
});

const good = {
  type: 'shop',
  name: 'Иван Петров',
  company: 'Пример ЕООД',
  eik: '000695406',
  site: 'https://www.primer.bg/',
  email: 'Ivan@Primer.bg',
  phone: '+359 88 123 4567',
  consent: true,
  optin: false,
};

describe('validateLead', () => {
  it('normalizes a good lead', () => {
    const r = validateLead(good);
    expect(r.ok).toBe(true);
    expect(r.lead.site).toBe('primer.bg');
    expect(r.lead.email).toBe('ivan@primer.bg');
    expect(r.lead.optin).toBe(false);
  });
  it('needs consent and lists every bad field', () => {
    const r = validateLead({ ...good, consent: false, eik: '1', email: 'x' });
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual(['eik', 'email', 'consent']);
  });
});

function kv() {
  const m = new Map<string, string>();
  return { m, get: async (k: string) => m.get(k) ?? null, put: async (k: string, v: string) => void m.set(k, v) };
}
const req = (body: unknown, origin = 'https://compspy.pages.dev') =>
  new Request('https://compspy.pages.dev/api/free-check', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify(body),
  });
const turnstile = (success: boolean) => vi.fn(async () => new Response(JSON.stringify({ success })));

describe('free-check function', () => {
  it('answers 503 until KV and Turnstile are configured', async () => {
    const res = await handleFreeCheck(req(good), {}, turnstile(true));
    expect(res.status).toBe(503);
  });

  it('stores a lead once per EIK and per website', async () => {
    const LEADS = kv();
    const env = { LEADS, TURNSTILE_SECRET: 's' };
    const ok = await handleFreeCheck(req({ ...good, turnstile: 't' }), env, turnstile(true));
    expect(ok.status).toBe(200);
    const stored = [...LEADS.m.entries()].find(([k]) => k.startsWith('lead:'))!;
    expect(JSON.parse(stored[1])).toMatchObject({ eik: '000695406', site: 'primer.bg', status: 'unconfirmed' });

    const sameEik = await handleFreeCheck(req({ ...good, site: 'other.bg', turnstile: 't' }), env, turnstile(true));
    expect(sameEik.status).toBe(409);
    expect(await sameEik.json()).toMatchObject({ reason: 'eik' });

    const branch = branchEik('000695406', '001');
    const sameCompanyBranch = await handleFreeCheck(req({ ...good, eik: branch, site: 'x.bg', turnstile: 't' }), env, turnstile(true));
    expect(sameCompanyBranch.status).toBe(409);

    const otherEik = eik9('12345678');
    expect(isValidEik(otherEik)).toBe(true);
    const sameSite = await handleFreeCheck(req({ ...good, eik: otherEik, turnstile: 't' }), env, turnstile(true));
    expect(sameSite.status).toBe(409);
    expect(await sameSite.json()).toMatchObject({ reason: 'site' });
  });

  it('refuses failed Turnstile, other origins, bad fields, and silently drops bots', async () => {
    const env = { LEADS: kv(), TURNSTILE_SECRET: 's' };
    expect((await handleFreeCheck(req({ ...good, turnstile: 't' }), env, turnstile(false))).status).toBe(403);
    expect((await handleFreeCheck(req({ ...good, turnstile: 't' }, 'https://evil.example'), env, turnstile(true))).status).toBe(403);
    expect((await handleFreeCheck(req({ ...good, eik: '1', turnstile: 't' }), env, turnstile(true))).status).toBe(400);
    const bot = await handleFreeCheck(req({ ...good, hp: 'x' }), env, turnstile(true));
    expect(bot.status).toBe(200);
    expect(env.LEADS.m.size).toBe(0);
  });
});

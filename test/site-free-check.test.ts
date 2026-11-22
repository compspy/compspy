import { describe, expect, it, vi } from 'vitest';
// @ts-ignore plain JS module shared with the browser
import { isValidEik, normalizeSite, normalizePhone, validateLead } from '../site/public/shared/free-check.js';
// @ts-ignore plain JS form backend
import { handleFreeCheck } from '../site/lib/free-check-handler.js';
// @ts-ignore plain JS form backend
import { handleConfirm } from '../site/lib/confirm-handler.js';
// @ts-ignore plain JS
import { upstashStore, envFrom } from '../site/lib/store.js';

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
  const ttl = new Map<string, number | undefined>();
  return {
    m,
    ttl,
    get: async (k: string) => m.get(k) ?? null,
    put: async (k: string, v: string, o?: { expirationTtl?: number }) => void (m.set(k, v), ttl.set(k, o?.expirationTtl)),
    delete: async (k: string) => void (m.delete(k), ttl.delete(k)),
    add: async (k: string, v: string, o?: { expirationTtl?: number }) => {
      if (m.has(k)) return false;
      m.set(k, v);
      ttl.set(k, o?.expirationTtl);
      return true;
    },
  };
}
const ORIGIN = 'https://compspy.pages.dev';
const req = (body: unknown, origin = ORIGIN, path = '/api/free-check') =>
  new Request(ORIGIN + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify(body),
  });

/** Fake network: Turnstile answers `human`, Resend answers `mailOk` and records each email. */
function net(human = true, mailOk = true) {
  const sent: any[] = [];
  const fetchImpl = vi.fn(async (url: string, init: any) => {
    if (url.includes('turnstile')) return new Response(JSON.stringify({ success: human }));
    sent.push(JSON.parse(init.body));
    return mailOk ? new Response(JSON.stringify({ id: 'mail-' + sent.length })) : new Response('bad', { status: 422 });
  });
  return { fetchImpl, sent };
}
const envWith = (LEADS = kv(), extra = {}) => ({ LEADS, TURNSTILE_SECRET: 's', RESEND_API_KEY: 'k', MAIL_FROM: 'CompSpy <proverka@compspy.bg>', ...extra });
const tokenFrom = (mail: any) => /t=([a-f0-9]{64})/.exec(mail.text)![1];

describe('free-check function', () => {
  it('answers 503 until KV, Turnstile and email are configured', async () => {
    const { fetchImpl } = net();
    expect((await handleFreeCheck(req(good), {}, fetchImpl)).status).toBe(503);
    expect((await handleFreeCheck(req(good), { LEADS: kv(), TURNSTILE_SECRET: 's' }, fetchImpl)).status).toBe(503);
  });

  it('keeps an unconfirmed request for 48 hours and emails a confirmation link', async () => {
    const env = envWith();
    const { fetchImpl, sent } = net();
    const res = await handleFreeCheck(req({ ...good, turnstile: 't' }), env, fetchImpl);
    expect(res.status).toBe(200);
    const [leadKey, raw] = [...env.LEADS.m.entries()].find(([k]) => k.startsWith('lead:'))!;
    expect(JSON.parse(raw)).toMatchObject({ eik: '000695406', site: 'primer.bg', status: 'unconfirmed' });
    expect(env.LEADS.ttl.get(leadKey)).toBe(48 * 3600);
    expect(env.LEADS.ttl.get('eik:000695406')).toBe(48 * 3600);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: ['ivan@primer.bg'], from: 'CompSpy <proverka@compspy.bg>' });
    expect(sent[0].subject).toContain('Потвърдете');
    expect(sent[0].html).toContain(`${ORIGIN}/confirm.html?t=`);
  });

  it('refuses a second check for the same company, branch or website', async () => {
    const env = envWith();
    const { fetchImpl } = net();
    expect((await handleFreeCheck(req({ ...good, turnstile: 't' }), env, fetchImpl)).status).toBe(200);

    const sameEik = await handleFreeCheck(req({ ...good, site: 'other.bg', turnstile: 't' }), env, fetchImpl);
    expect(sameEik.status).toBe(409);
    expect(await sameEik.json()).toMatchObject({ reason: 'eik' });

    const branch = branchEik('000695406', '001');
    expect((await handleFreeCheck(req({ ...good, eik: branch, site: 'x.bg', turnstile: 't' }), env, fetchImpl)).status).toBe(409);

    const otherEik = eik9('12345678');
    expect(isValidEik(otherEik)).toBe(true);
    const sameSite = await handleFreeCheck(req({ ...good, eik: otherEik, turnstile: 't' }), env, fetchImpl);
    expect(sameSite.status).toBe(409);
    expect(await sameSite.json()).toMatchObject({ reason: 'site' });
  });

  it('keeps nothing when the confirmation email fails, so the person can retry', async () => {
    const env = envWith();
    const res = await handleFreeCheck(req({ ...good, turnstile: 't' }), env, net(true, false).fetchImpl);
    expect(res.status).toBe(502);
    expect(env.LEADS.m.size).toBe(0);
  });

  it('refuses failed Turnstile, other origins, bad fields, and silently drops bots', async () => {
    const env = envWith();
    expect((await handleFreeCheck(req({ ...good, turnstile: 't' }), env, net(false).fetchImpl)).status).toBe(403);
    expect((await handleFreeCheck(req({ ...good, turnstile: 't' }, 'https://evil.example'), env, net().fetchImpl)).status).toBe(403);
    expect((await handleFreeCheck(req({ ...good, eik: '1', turnstile: 't' }), env, net().fetchImpl)).status).toBe(400);
    const bot = net();
    expect((await handleFreeCheck(req({ ...good, hp: 'x' }), env, bot.fetchImpl)).status).toBe(200);
    expect(env.LEADS.m.size).toBe(0);
    expect(bot.sent).toHaveLength(0);
  });
});

describe('confirm function', () => {
  it('confirms once, keeps the markers for good and tells Ross', async () => {
    const env = envWith(kv(), { NOTIFY_EMAIL: 'ross@example.com' });
    const n = net();
    await handleFreeCheck(req({ ...good, optin: true, turnstile: 't' }), env, n.fetchImpl);
    const token = tokenFrom(n.sent[0]);

    const res = await handleConfirm(req({ token }, ORIGIN, '/api/confirm'), env, n.fetchImpl);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'confirmed', site: 'primer.bg' });
    const [leadKey, raw] = [...env.LEADS.m.entries()].find(([k]) => k.startsWith('lead:'))!;
    expect(JSON.parse(raw)).toMatchObject({ status: 'confirmed', optin: true });
    expect(env.LEADS.ttl.get(leadKey)).toBeUndefined();
    expect(env.LEADS.ttl.get('eik:000695406')).toBeUndefined();
    expect(env.LEADS.ttl.get('site:primer.bg')).toBeUndefined();
    expect(n.sent[1]).toMatchObject({ to: ['ross@example.com'], reply_to: 'ivan@primer.bg' });
    expect(n.sent[1].subject).toContain('primer.bg');

    // The link works once.
    expect((await handleConfirm(req({ token }, ORIGIN, '/api/confirm'), env, n.fetchImpl)).status).toBe(410);
  });

  it('refuses unknown, malformed and cross-site tokens', async () => {
    const env = envWith();
    const n = net();
    expect((await handleConfirm(req({ token: 'a'.repeat(64) }, ORIGIN, '/api/confirm'), env, n.fetchImpl)).status).toBe(410);
    expect((await handleConfirm(req({ token: 'nope' }, ORIGIN, '/api/confirm'), env, n.fetchImpl)).status).toBe(400);
    expect((await handleConfirm(req({ token: 'a'.repeat(64) }, 'https://evil.example', '/api/confirm'), env, n.fetchImpl)).status).toBe(403);
  });

  it('escapes form text in the emails', async () => {
    const env = envWith(kv(), { NOTIFY_EMAIL: 'ross@example.com' });
    const n = net();
    await handleFreeCheck(req({ ...good, name: '<b>Ivan</b>', company: 'A&B <script>', turnstile: 't' }), env, n.fetchImpl);
    expect(n.sent[0].html).not.toContain('<b>Ivan</b>');
    await handleConfirm(req({ token: tokenFrom(n.sent[0]) }, ORIGIN, '/api/confirm'), env, n.fetchImpl);
    expect(n.sent[1].html).not.toContain('<script>');
    expect(n.sent[1].html).toContain('A&amp;B');
  });
});

describe('Upstash store', () => {
  it('sends Redis commands over REST, with expiry and set-if-free', async () => {
    const calls: unknown[] = [];
    const replies: unknown[] = ['OK', null, 'v', 1];
    const fetchImpl = vi.fn(async (_u: string, init: any) => {
      calls.push(JSON.parse(init.body));
      expect(init.headers.authorization).toBe('Bearer tok');
      return new Response(JSON.stringify({ result: replies.shift() }));
    });
    const s = upstashStore('https://x.upstash.io', 'tok', fetchImpl);
    expect(await s.add('eik:1', 'id', { expirationTtl: 60 })).toBe(true);
    expect(await s.add('eik:1', 'id2', { expirationTtl: 60 })).toBe(false);
    expect(await s.get('k')).toBe('v');
    await s.delete('k');
    expect(calls).toEqual([
      ['SET', 'eik:1', 'id', 'NX', 'EX', '60'],
      ['SET', 'eik:1', 'id2', 'NX', 'EX', '60'],
      ['GET', 'k'],
      ['DEL', 'k'],
    ]);
  });

  it('throws on an Upstash error, and has no store without settings', async () => {
    const s = upstashStore('https://x', 't', vi.fn(async () => new Response(JSON.stringify({ error: 'WRONGPASS' }), { status: 401 })));
    await expect(s.get('k')).rejects.toThrow('Upstash 401');
    expect(envFrom({}).LEADS).toBeUndefined();
    expect(envFrom({ KV_REST_API_URL: 'u', KV_REST_API_TOKEN: 't' }).LEADS).toBeDefined();
    expect(envFrom({ UPSTASH_REDIS_REST_URL: 'u', UPSTASH_REDIS_REST_TOKEN: 't' }).LEADS).toBeDefined();
  });
});

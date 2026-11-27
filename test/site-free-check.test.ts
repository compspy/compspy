import { describe, expect, it, vi } from 'vitest';
// @ts-ignore plain JS module shared with the browser
import { isValidEik, normalizeSite, normalizePhone, validateLead, parseRivals, validateContact, isDisposableEmail, emailKey } from '../site/public/shared/free-check.js';
// @ts-ignore plain JS form backend
import { handleContact } from '../site/lib/contact-handler.js';
// @ts-ignore plain JS form backend
import { handleFreeCheck } from '../site/lib/free-check-handler.js';
// @ts-ignore plain JS form backend
import { handleConfirm } from '../site/lib/confirm-handler.js';
// @ts-ignore plain JS
import { supabaseStore, envFrom, hashToken } from '../site/lib/store.js';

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
  rivals: 'rival1.bg, https://www.Rival2.bg/shop',
  email: 'Ivan@Primer.bg',
  phone: '+359 88 123 4567',
  consent: true,
  optin: false,
};

describe('rivals field', () => {
  it('takes 1 to 3 rival sites, without duplicates or the own site', () => {
    expect(parseRivals('a.bg, https://www.B.bg/x\nc.bg', 'own.bg')).toEqual(['a.bg', 'b.bg', 'c.bg']);
    expect(parseRivals('own.bg a.bg a.bg', 'own.bg')).toEqual(['a.bg']);
    expect(parseRivals(['a.bg', 'b.bg'])).toEqual(['a.bg', 'b.bg']);
    expect(parseRivals('a.bg, not a site')).toBeNull();
    expect(validateLead({ ...good, rivals: '' }).errors).toEqual(['rivals']);
    expect(validateLead({ ...good, rivals: 'a.bg b.bg c.bg d.bg' }).errors).toEqual(['rivals']);
    expect(validateLead({ ...good, rivals: 'primer.bg' }).errors).toEqual(['rivals']);
    expect(validateLead(good).lead.rivals).toEqual(['rival1.bg', 'rival2.bg']);
  });
});

describe('validateLead', () => {
  it('normalizes a good lead', () => {
    const r = validateLead(good);
    expect(r.ok).toBe(true);
    expect(r.lead.site).toBe('primer.bg');
    expect(r.lead.email).toBe('ivan@primer.bg');
    expect(r.lead.optin).toBe(false);
  });
  it('takes the EIK as optional, but checks it when given', () => {
    const r = validateLead({ ...good, eik: '' });
    expect(r.ok).toBe(true);
    expect(r.lead.eik).toBe('');
    expect(validateLead({ ...good, eik: '123' }).errors).toEqual(['eik']);
  });
  it('refuses throwaway inboxes and counts one inbox written differently once', () => {
    expect(validateLead({ ...good, email: 'x@mailinator.com' }).errors).toEqual(['email']);
    expect(validateLead({ ...good, email: 'x@eu.yopmail.com' }).errors).toEqual(['email']);
    expect(isDisposableEmail('ivan@primer.bg')).toBe(false);
    expect(emailKey('I.van+test@GoogleMail.com')).toBe('ivan@gmail.com');
    expect(emailKey('i.van+x@primer.bg')).toBe('i.van@primer.bg');
  });
  it('needs consent and lists every bad field', () => {
    const r = validateLead({ ...good, consent: false, eik: '1', email: 'x' });
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual(['eik', 'email', 'consent']);
  });
});

/** In-memory stand-in for the Supabase leads table, with the same rules as the SQL functions. */
function mem() {
  const rows = new Map<string, any>();
  let now = Date.now();
  const live = (r: any) => r.status === 'confirmed' || r.expiresAt > now;
  return {
    rows,
    advance: (seconds: number) => void (now += seconds * 1000),
    create: async (lead: any, tokenHash: string, ttl: number) => {
      for (const [id, r] of rows) if (!live(r)) rows.delete(id);
      const taken = [...rows.values()];
      if (lead.eik && taken.some((r) => r.eik && r.eik.slice(0, 9) === lead.eik.slice(0, 9))) return { ok: false, reason: 'eik' };
      if (taken.some((r) => r.site === lead.site)) return { ok: false, reason: 'site' };
      if (lead.emailKey && taken.some((r) => r.emailKey === lead.emailKey)) return { ok: false, reason: 'email' };
      if (lead.ipHash && taken.filter((r) => r.ipHash === lead.ipHash).length >= 3) return { ok: false, reason: 'limit' };
      const id = crypto.randomUUID();
      rows.set(id, { ...lead, id, tokenHash, ttl, expiresAt: now + ttl * 1000 });
      return { ok: true, id };
    },
    remove: async (id: string) => void (rows.get(id)?.status === 'unconfirmed' && rows.delete(id)),
    confirm: async (tokenHash: string) => {
      const r = [...rows.values()].find((x) => x.tokenHash === tokenHash && x.status === 'unconfirmed' && x.expiresAt > now);
      if (!r) return null;
      Object.assign(r, { status: 'confirmed', confirmedAt: new Date(now).toISOString(), expiresAt: undefined, tokenHash: null });
      return { ...r };
    },
  };
}
const ORIGIN = 'https://compspy.pages.dev';
const req = (body: unknown, origin = ORIGIN, path = '/api/free-check') =>
  new Request(ORIGIN + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'x-real-ip': '203.0.113.9' },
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
const envWith = (LEADS = mem(), extra = {}) => ({ LEADS, TURNSTILE_SECRET: 's', RESEND_API_KEY: 'k', MAIL_FROM: 'CompSpy <proverka@compspy.bg>', ...extra });
const tokenFrom = (mail: any) => /t=([a-f0-9]{64})/.exec(mail.text)![1];

describe('free-check function', () => {
  it('answers 503 until storage, Turnstile and email are configured', async () => {
    const { fetchImpl } = net();
    expect((await handleFreeCheck(req(good), {}, fetchImpl)).status).toBe(503);
    expect((await handleFreeCheck(req(good), { LEADS: mem(), TURNSTILE_SECRET: 's' }, fetchImpl)).status).toBe(503);
  });

  it('keeps an unconfirmed request for 48 hours and emails a confirmation link', async () => {
    const env = envWith();
    const { fetchImpl, sent } = net();
    const res = await handleFreeCheck(req({ ...good, turnstile: 't' }), env, fetchImpl);
    expect(res.status).toBe(200);
    const [row] = [...env.LEADS.rows.values()];
    expect(row).toMatchObject({ eik: '000695406', site: 'primer.bg', rivals: ['rival1.bg', 'rival2.bg'], status: 'unconfirmed', ttl: 48 * 3600, consentVersion: '2026-11-22' });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: ['ivan@primer.bg'], from: 'CompSpy <proverka@compspy.bg>' });
    expect(sent[0].subject).toContain('Потвърдете');
    expect(sent[0].html).toContain(`${ORIGIN}/confirm.html?t=`);
    // Only a hash of the emailed token is stored.
    const token = tokenFrom(sent[0]);
    expect(row.tokenHash).toBe(await hashToken(token));
    expect(row.tokenHash).not.toBe(token);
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

  it('works without an EIK, limits one email to one check and one IP to 3 requests a day', async () => {
    const env = envWith();
    const { fetchImpl } = net();
    const noEik = { ...good, eik: '', turnstile: 't' };
    expect((await handleFreeCheck(req(noEik), env, fetchImpl)).status).toBe(200);
    const [row] = [...env.LEADS.rows.values()];
    expect(row).toMatchObject({ eik: null, emailKey: 'ivan@primer.bg' });
    expect(row.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain('203.0.113.9');

    const sameEmail = await handleFreeCheck(req({ ...noEik, site: 'b.bg', email: 'IVAN+2@primer.bg' }), env, fetchImpl);
    expect(sameEmail.status).toBe(409);
    expect(await sameEmail.json()).toMatchObject({ reason: 'email' });

    expect((await handleFreeCheck(req({ ...noEik, site: 'c.bg', email: 'c@c.bg' }), env, fetchImpl)).status).toBe(200);
    expect((await handleFreeCheck(req({ ...noEik, site: 'd.bg', email: 'd@d.bg' }), env, fetchImpl)).status).toBe(200);
    const fourth = await handleFreeCheck(req({ ...noEik, site: 'e.bg', email: 'e@e.bg' }), env, fetchImpl);
    expect(fourth.status).toBe(409);
    expect(await fourth.json()).toMatchObject({ reason: 'limit' });
  });

  it('frees the company again once an unconfirmed request has expired', async () => {
    const env = envWith();
    const { fetchImpl } = net();
    expect((await handleFreeCheck(req({ ...good, turnstile: 't' }), env, fetchImpl)).status).toBe(200);
    env.LEADS.advance(48 * 3600 + 1);
    expect((await handleFreeCheck(req({ ...good, turnstile: 't' }), env, fetchImpl)).status).toBe(200);
    expect(env.LEADS.rows.size).toBe(1);
  });

  it('keeps nothing when the confirmation email fails, so the person can retry', async () => {
    const env = envWith();
    const res = await handleFreeCheck(req({ ...good, turnstile: 't' }), env, net(true, false).fetchImpl);
    expect(res.status).toBe(502);
    expect(env.LEADS.rows.size).toBe(0);
  });

  it('refuses failed Turnstile, other origins, bad fields, and silently drops bots', async () => {
    const env = envWith();
    expect((await handleFreeCheck(req({ ...good, turnstile: 't' }), env, net(false).fetchImpl)).status).toBe(403);
    expect((await handleFreeCheck(req({ ...good, turnstile: 't' }, 'https://evil.example'), env, net().fetchImpl)).status).toBe(403);
    expect((await handleFreeCheck(req({ ...good, eik: '1', turnstile: 't' }), env, net().fetchImpl)).status).toBe(400);
    const bot = net();
    expect((await handleFreeCheck(req({ ...good, hp: 'x' }), env, bot.fetchImpl)).status).toBe(200);
    expect(env.LEADS.rows.size).toBe(0);
    expect(bot.sent).toHaveLength(0);
  });
});

describe('confirm function', () => {
  it('confirms once, keeps the request for good and tells Ross', async () => {
    const env = envWith(mem(), { NOTIFY_EMAIL: 'ross@example.com' });
    const n = net();
    await handleFreeCheck(req({ ...good, optin: true, turnstile: 't' }), env, n.fetchImpl);
    const token = tokenFrom(n.sent[0]);

    const res = await handleConfirm(req({ token }, ORIGIN, '/api/confirm'), env, n.fetchImpl);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'confirmed', site: 'primer.bg' });
    const [row] = [...env.LEADS.rows.values()];
    expect(row).toMatchObject({ status: 'confirmed', optin: true, expiresAt: undefined });
    expect(n.sent[1]).toMatchObject({ to: ['ross@example.com'], reply_to: 'ivan@primer.bg' });
    expect(n.sent[1].subject).toContain('primer.bg');
    expect(n.sent[1].text).toContain('Rivals: rival1.bg, rival2.bg');

    // The link works once, and the company stays taken after the 48 hours.
    expect((await handleConfirm(req({ token }, ORIGIN, '/api/confirm'), env, n.fetchImpl)).status).toBe(410);
    env.LEADS.advance(72 * 3600);
    expect((await handleFreeCheck(req({ ...good, turnstile: 't' }), env, n.fetchImpl)).status).toBe(409);
  });

  it('refuses expired, unknown, malformed and cross-site tokens', async () => {
    const env = envWith();
    const n = net();
    await handleFreeCheck(req({ ...good, turnstile: 't' }), env, n.fetchImpl);
    env.LEADS.advance(48 * 3600 + 1);
    expect((await handleConfirm(req({ token: tokenFrom(n.sent[0]) }, ORIGIN, '/api/confirm'), env, n.fetchImpl)).status).toBe(410);
    expect((await handleConfirm(req({ token: 'a'.repeat(64) }, ORIGIN, '/api/confirm'), env, n.fetchImpl)).status).toBe(410);
    expect((await handleConfirm(req({ token: 'nope' }, ORIGIN, '/api/confirm'), env, n.fetchImpl)).status).toBe(400);
    expect((await handleConfirm(req({ token: 'a'.repeat(64) }, 'https://evil.example', '/api/confirm'), env, n.fetchImpl)).status).toBe(403);
  });

  it('escapes form text in the emails', async () => {
    const env = envWith(mem(), { NOTIFY_EMAIL: 'ross@example.com' });
    const n = net();
    await handleFreeCheck(req({ ...good, name: '<b>Ivan</b>', company: 'A&B <script>', turnstile: 't' }), env, n.fetchImpl);
    expect(n.sent[0].html).not.toContain('<b>Ivan</b>');
    await handleConfirm(req({ token: tokenFrom(n.sent[0]) }, ORIGIN, '/api/confirm'), env, n.fetchImpl);
    expect(n.sent[1].html).not.toContain('<script>');
    expect(n.sent[1].html).toContain('A&amp;B');
  });
});

describe('Supabase store', () => {
  const row = {
    id: 'u1', kind: 'shop', name: 'Ivan', company: 'Primer', eik: '000695406', site: 'primer.bg', email: 'ivan@primer.bg',
    phone: '+359888123456', marketing_optin: true, lang: 'bg', status: 'confirmed', created_at: 'c', confirmed_at: 'd',
  };
  function rest(replies: [number, string][]) {
    const calls: any[] = [];
    const fetchImpl = vi.fn(async (url: string, init: any) => {
      calls.push({ url, method: init.method, headers: init.headers, body: init.body && JSON.parse(init.body) });
      const [status, body] = replies.shift()!;
      return new Response(body || null, { status });
    });
    return { calls, fetchImpl };
  }

  it('calls the SQL functions over REST with the secret key', async () => {
    const { calls, fetchImpl } = rest([
      [200, JSON.stringify({ ok: true, id: 'u1' })],
      [200, JSON.stringify([row])],
      [200, '[]'],
      [204, ''],
    ]);
    const s = supabaseStore('https://abc.supabase.co/', 'sb_secret_x', fetchImpl);
    expect(await s.create({ eik: '000695406' }, 'h', 60)).toEqual({ ok: true, id: 'u1' });
    expect(await s.confirm('h')).toMatchObject({ id: 'u1', type: 'shop', optin: true, confirmedAt: 'd' });
    expect(await s.confirm('h')).toBeNull();
    await s.remove('u1');
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST https://abc.supabase.co/rest/v1/rpc/submit_free_check',
      'POST https://abc.supabase.co/rest/v1/rpc/confirm_free_check',
      'POST https://abc.supabase.co/rest/v1/rpc/confirm_free_check',
      'DELETE https://abc.supabase.co/rest/v1/leads?id=eq.u1&status=eq.unconfirmed',
    ]);
    expect(calls[0].body).toEqual({ lead: { eik: '000695406' }, token_hash: 'h', ttl_seconds: 60 });
    expect(calls[0].headers.apikey).toBe('sb_secret_x');
    expect(calls[0].headers.authorization).toBeUndefined();
  });

  it('sends an older JWT key as a bearer too, throws on errors, and has no store without settings', async () => {
    const { calls, fetchImpl } = rest([[401, '{"message":"Invalid API key"}']]);
    const s = supabaseStore('https://abc.supabase.co', 'eyJabc', fetchImpl);
    await expect(s.confirm('h')).rejects.toThrow('Supabase 401');
    expect(calls[0].headers.authorization).toBe('Bearer eyJabc');
    expect(envFrom({}).LEADS).toBeUndefined();
    expect(envFrom({ SUPABASE_URL: 'u' }).LEADS).toBeUndefined();
    expect(envFrom({ SUPABASE_URL: 'u', SUPABASE_SECRET_KEY: 'k' }).LEADS).toBeDefined();
    expect(envFrom({ SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 'k' }).LEADS).toBeDefined();
  });
});

describe('referrer field', () => {
  it('is optional, must be a site, and not your own', () => {
    expect(validateLead(good).lead.referrer).toBe('');
    expect(validateLead({ ...good, referrer: 'https://www.Friend.bg/' }).lead.referrer).toBe('friend.bg');
    expect(validateLead({ ...good, referrer: 'not a site' }).errors).toEqual(['referrer']);
    expect(validateLead({ ...good, referrer: 'primer.bg' }).errors).toEqual(['referrer']);
  });

  it('is stored and shown in the new-request email', async () => {
    const env = envWith(mem(), { NOTIFY_EMAIL: 'ross@example.com' });
    const n = net();
    await handleFreeCheck(req({ ...good, referrer: 'friend.bg', turnstile: 't' }), env, n.fetchImpl);
    expect([...env.LEADS.rows.values()][0].referrer).toBe('friend.bg');
    await handleConfirm(req({ token: tokenFrom(n.sent[0]) }, ORIGIN, '/api/confirm'), env, n.fetchImpl);
    expect(n.sent[1].text).toContain('Referred by: friend.bg');
  });
});

describe('Agency Custom contact form', () => {
  const ok = { name: 'Мария', agency: 'Агенция А', email: 'M@Agency.bg', phone: '', clients: '26-50', needs: 'Около 30 клиента, седмични доклади.', consent: true };

  it('validates the fields', () => {
    expect(validateContact(ok)).toMatchObject({ ok: true, request: { email: 'm@agency.bg', phone: '', clients: '26-50' } });
    expect(validateContact({ ...ok, clients: '5', needs: '', consent: false, phone: 'abc' }).errors).toEqual(['phone', 'clients', 'needs', 'consent']);
  });

  it('emails the request to the owner, with replies going to the agency', async () => {
    const env = { TURNSTILE_SECRET: 's', RESEND_API_KEY: 'k', MAIL_FROM: 'compspy <proverka@compspy.bg>', NOTIFY_EMAIL: 'ross@example.com' };
    const n = net();
    const res = await handleContact(req({ ...ok, turnstile: 't' }, ORIGIN, '/api/contact'), env, n.fetchImpl);
    expect(res.status).toBe(200);
    expect(n.sent[0]).toMatchObject({ to: ['ross@example.com'], reply_to: 'm@agency.bg' });
    expect(n.sent[0].subject).toBe('Agency Custom request: Агенция А (26-50 clients)');
    expect((await handleContact(req({ ...ok, turnstile: 't' }, ORIGIN, '/api/contact'), env, net(false).fetchImpl)).status).toBe(403);
    expect((await handleContact(req({ ...ok, email: 'x' }, ORIGIN, '/api/contact'), env, n.fetchImpl)).status).toBe(400);
    expect((await handleContact(req(ok, ORIGIN, '/api/contact'), { ...env, NOTIFY_EMAIL: '' }, n.fetchImpl)).status).toBe(503);
  });
});

describe('production fixes', () => {
  it('takes the free check without a phone number, but checks one when given', () => {
    const r = validateLead({ ...good, phone: '' });
    expect(r.ok).toBe(true);
    expect(r.lead.phone).toBe('');
    expect(validateLead({ ...good, phone: 'abc' }).errors).toEqual(['phone']);
  });

  it('starts the free-checks job on GitHub when a request is confirmed and a token is set', async () => {
    const env = envWith(mem(), { GITHUB_DISPATCH_TOKEN: 'github_pat_test' });
    const n = net();
    await handleFreeCheck(req({ ...good, phone: '', turnstile: 't' }), env, n.fetchImpl);
    const res = await handleConfirm(req({ token: tokenFrom(n.sent[0]) }, ORIGIN, '/api/confirm'), env, n.fetchImpl);
    expect(res.status).toBe(200);
    const call = n.fetchImpl.mock.calls.find(([url]: any) => String(url).includes('api.github.com'));
    expect(call[0]).toBe('https://api.github.com/repos/compspy/compspy/actions/workflows/free-checks.yml/dispatches');
    expect(call[1].headers.authorization).toBe('Bearer github_pat_test');
    expect(JSON.parse(call[1].body)).toEqual({ ref: 'main' });
  });

  it('still confirms when there is no token or GitHub fails', async () => {
    const env = envWith();
    const n = net();
    await handleFreeCheck(req({ ...good, turnstile: 't' }), env, n.fetchImpl);
    expect((await handleConfirm(req({ token: tokenFrom(n.sent[0]) }, ORIGIN, '/api/confirm'), env, n.fetchImpl)).status).toBe(200);
    expect(n.fetchImpl.mock.calls.some(([url]: any) => String(url).includes('api.github.com'))).toBe(false);

    const env2 = envWith(mem(), { GITHUB_DISPATCH_TOKEN: 'x' });
    const failing = vi.fn(async (url: string, init: any) => (String(url).includes('github') ? new Response('no', { status: 401 }) : n.fetchImpl(url, init)));
    await handleFreeCheck(req({ ...good, turnstile: 't' }), env2, failing);
    const token = tokenFrom(n.sent.at(-1));
    expect((await handleConfirm(req({ token }, ORIGIN, '/api/confirm'), env2, failing)).status).toBe(200);
  });
});

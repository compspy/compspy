import { validateLead } from './shared/free-check.js';

const root = document.documentElement;
const META = {
  bg: {
    title: 'CompSpy · Следете конкурентите на вашия онлайн магазин',
    description:
      'CompSpy следи цените по сайтовете на конкурентите, рекламите им в Meta и отзивите в Google. Казва ви кое се промени и как да отговорите. От €49 на месец.',
  },
  en: {
    title: 'CompSpy · Watch your online shop’s competitors',
    description:
      'CompSpy watches competitors’ website prices, Meta ads and Google reviews. It tells you what changed and how to respond. From €49 a month.',
  },
};

// ---------- language ----------
const phBg = new Map();
document.querySelectorAll('[data-ph-en]').forEach((el) => phBg.set(el, el.placeholder));

function setLang(lang) {
  root.dataset.lang = lang;
  root.lang = lang;
  document.title = META[lang].title;
  document.querySelector('meta[name=description]').content = META[lang].description;
  document.querySelectorAll('button[data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
  phBg.forEach((bg, el) => (el.placeholder = lang === 'en' ? el.dataset.phEn : bg));
  try {
    localStorage.setItem('cs-lang', lang);
  } catch {}
}

let initial = 'bg';
const q = new URLSearchParams(location.search).get('lang');
if (q === 'en' || q === 'bg') initial = q;
else
  try {
    initial = localStorage.getItem('cs-lang') === 'en' ? 'en' : 'bg';
  } catch {}
setLang(initial);
document.querySelectorAll('button[data-lang]').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang)));

// ---------- sample report tabs ----------
const tabs = [...document.querySelectorAll('[role=tab]')];
function selectTab(t) {
  tabs.forEach((o) => {
    o.setAttribute('aria-selected', String(o === t));
    o.tabIndex = o === t ? 0 : -1;
    document.getElementById(o.getAttribute('aria-controls')).hidden = o !== t;
  });
}
tabs.forEach((t, i) => {
  t.tabIndex = t.getAttribute('aria-selected') === 'true' ? 0 : -1;
  t.addEventListener('click', () => selectTab(t));
  t.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = tabs[(i + step + tabs.length) % tabs.length];
    selectTab(next);
    next.focus();
  });
});

// ---------- agency margin calculator ----------
const resell = document.getElementById('resell');
if (resell) {
  const calc = () => {
    const v = +resell.value;
    document.getElementById('resell-out').textContent = '€' + v;
    document.getElementById('m-rev').textContent = '€' + v * 10;
    const n = v * 10 - 299;
    document.getElementById('m-net').textContent = (n < 0 ? '−€' : '€') + Math.abs(n);
  };
  resell.addEventListener('input', calc);
  calc();
}

// ---------- free-check form ----------
const form = document.getElementById('lead');
const sitekey = document.querySelector('meta[name=turnstile-sitekey]')?.content.trim();
let turnstileToken = '';
let turnstileId;

if (sitekey) {
  window.onTurnstileLoad = () => {
    turnstileId = window.turnstile.render('#turnstile', {
      sitekey,
      language: root.lang,
      callback: (t) => (turnstileToken = t),
      'expired-callback': () => (turnstileToken = ''),
    });
  };
  const s = document.createElement('script');
  s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad&render=explicit';
  s.async = true;
  document.head.appendChild(s);
}

function show(msg) {
  form.querySelectorAll('[data-msg]').forEach((p) => (p.hidden = p.dataset.msg !== msg));
}

const FIELD = { name: 'f-name', company: 'f-company', eik: 'f-eik', site: 'f-site', rivals: 'f-rivals', email: 'f-email', phone: 'f-phone', consent: 'f-consent' };

function markInvalid(errors) {
  Object.values(FIELD).forEach((id) => document.getElementById(id).removeAttribute('aria-invalid'));
  errors.forEach((f) => FIELD[f] && document.getElementById(FIELD[f]).setAttribute('aria-invalid', 'true'));
  if (errors[0] && FIELD[errors[0]]) document.getElementById(FIELD[errors[0]]).focus();
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  data.consent = form.consent.checked;
  data.optin = form.optin.checked;
  data.lang = root.lang;
  data.turnstile = turnstileToken;

  const check = validateLead(data);
  if (!check.ok) {
    markInvalid(check.errors);
    show('invalid');
    return;
  }
  markInvalid([]);

  const btn = form.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    const res = await fetch(form.action, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      show('ok');
      form.querySelectorAll('input, button').forEach((el) => (el.disabled = true));
      return;
    }
    if (res.status === 400 && body.errors) {
      markInvalid(body.errors);
      show('invalid');
    } else if (res.status === 409) show('duplicate');
    else if (res.status === 403 && body.error === 'turnstile') show('turnstile');
    // 502: the confirmation email could not be sent; nothing was kept, so they can retry.
    // 404/405: static hosting without the function. 503: function without KV/Turnstile set up.
    else if ([404, 405, 501, 503].includes(res.status)) show('not_live');
    else show('error');
  } catch {
    show('error');
  } finally {
    if (!form.querySelector('[data-msg=ok]').hidden) return;
    btn.disabled = false;
    if (turnstileId !== undefined) {
      window.turnstile.reset(turnstileId);
      turnstileToken = '';
    }
  }
});

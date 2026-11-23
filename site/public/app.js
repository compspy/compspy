import { validateLead, validateContact } from './shared/free-check.js';

const root = document.documentElement;
const META = {
  bg: {
    title: 'Следене на цените и рекламите на конкурентите | compspy',
    description:
      'compspy следи цените, наличността, рекламите в Meta и отзивите в Google на конкурентите ви и ви казва кога нещо се промени. Безплатна проверка. От €49 на месец.',
  },
  en: {
    title: 'Track competitors’ prices and ads | compspy',
    description:
      'compspy tracks your competitors’ prices, stock, Meta ads and Google reviews and tells you when something changes. Free check. From €49 a month.',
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

// Each language has its own address (/ and /en/), so search engines can list both. The page says which one it is.
let initial = root.dataset.lang === 'en' ? 'en' : 'bg';
const q = new URLSearchParams(location.search).get('lang');
if (q === 'en' || q === 'bg') initial = q;
setLang(initial);
showLangInUrl(initial);

// Switching language keeps you where you are on the page and moves the address to that language's page.
function showLangInUrl(lang) {
  const params = new URLSearchParams(location.search);
  params.delete('lang');
  const search = params.toString() ? `?${params}` : '';
  try {
    history.replaceState(null, '', (lang === 'en' ? '/en/' : '/') + search + location.hash);
  } catch {}
}
document.querySelectorAll('button[data-lang]').forEach((b) =>
  b.addEventListener('click', () => {
    setLang(b.dataset.lang);
    showLangInUrl(b.dataset.lang);
  }),
);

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

// ---------- monthly / yearly prices ----------
document.querySelectorAll('[data-billing]').forEach((b) =>
  b.addEventListener('click', () => {
    const yearly = b.dataset.billing === 'year';
    document.querySelectorAll('[data-billing]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    document.querySelectorAll('.amount[data-month]').forEach((a) => {
      a.firstChild.textContent = yearly ? a.dataset.year : a.dataset.month;
    });
    document.querySelectorAll('.amount .per').forEach((p) => {
      p.innerHTML = yearly ? '<span class="bg"> / година</span><span class="en"> / year</span>' : '<span class="bg"> / месец</span><span class="en"> / month</span>';
    });
    document.querySelectorAll('[data-note]').forEach((n) => (n.hidden = n.dataset.note !== (yearly ? 'year' : 'month')));
  }),
);

// ---------- free-check form ----------
const form = document.getElementById('lead');
const sitekey = document.querySelector('meta[name=turnstile-sitekey]')?.content.trim();
let turnstileToken = '';
let turnstileId;
let contactToken = '';
let contactTurnstileId;

if (sitekey) {
  window.onTurnstileLoad = () => {
    const opts = (set) => ({ sitekey, language: root.lang, callback: (t) => set(t), 'expired-callback': () => set('') });
    turnstileId = window.turnstile.render('#turnstile', opts((t) => (turnstileToken = t)));
    if (document.getElementById('turnstile-contact')) {
      contactTurnstileId = window.turnstile.render('#turnstile-contact', opts((t) => (contactToken = t)));
    }
  };
  const s = document.createElement('script');
  s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad&render=explicit';
  s.async = true;
  document.head.appendChild(s);
}

function show(msg) {
  form.querySelectorAll('[data-msg]').forEach((p) => (p.hidden = p.dataset.msg !== msg));
}

const FIELD = { name: 'f-name', company: 'f-company', eik: 'f-eik', site: 'f-site', rivals: 'f-rivals', referrer: 'f-ref', email: 'f-email', phone: 'f-phone', consent: 'f-consent' };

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

// ---------- Agency Custom contact form ----------
const contact = document.getElementById('contact');
if (contact) {
  const C_FIELD = { name: 'c-name', agency: 'c-agency', email: 'c-email', phone: 'c-phone', clients: 'c-clients', needs: 'c-needs', consent: 'c-consent' };
  const cShow = (msg) => contact.querySelectorAll('[data-msg]').forEach((p) => (p.hidden = p.dataset.msg !== msg));
  const cMark = (errors) => {
    Object.values(C_FIELD).forEach((id) => document.getElementById(id).removeAttribute('aria-invalid'));
    errors.forEach((f) => C_FIELD[f] && document.getElementById(C_FIELD[f]).setAttribute('aria-invalid', 'true'));
    if (errors[0] && C_FIELD[errors[0]]) document.getElementById(C_FIELD[errors[0]]).focus();
  };
  contact.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(contact));
    data.consent = contact.consent.checked;
    data.lang = root.lang;
    data.turnstile = contactToken;
    const check = validateContact(data);
    if (!check.ok) {
      cMark(check.errors);
      cShow('invalid');
      return;
    }
    cMark([]);
    const btn = contact.querySelector('button[type=submit]');
    btn.disabled = true;
    let done = false;
    try {
      const res = await fetch(contact.action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        done = true;
        cShow('ok');
        contact.querySelectorAll('input, select, textarea, button').forEach((el) => (el.disabled = true));
      } else if (res.status === 400 && body.errors) {
        cMark(body.errors);
        cShow('invalid');
      } else if (res.status === 403 && body.error === 'turnstile') cShow('turnstile');
      else if ([404, 405, 501, 503].includes(res.status)) cShow('not_live');
      else cShow('error');
    } catch {
      cShow('error');
    } finally {
      if (!done) {
        btn.disabled = false;
        if (contactTurnstileId !== undefined) {
          window.turnstile.reset(contactTurnstileId);
          contactToken = '';
        }
      }
    }
  });
}

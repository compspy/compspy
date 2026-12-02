import { validateLead, validateContact } from './shared/free-check.js';

const root = document.documentElement;
// Each language is its own page (/bg/ and /en/), built by scripts/site-build.mjs, so nothing here switches language.
// <html lang> says which page this is; the forms send it so emails and the report come in that language.

// ---------- phone menu ----------
// The menu is a <details>; a link to a section on this page would leave it open over the content, so close it.
const menu = document.querySelector('.menu');
menu?.addEventListener('click', (e) => { if (e.target.closest('a')) menu.open = false; });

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
// Revenue minus the subscription is gross margin, not profit: the agency's own time, VAT and taxes come after.
export const AGENCY_PRICE = 299;
export const agencyMargin = (clients, price) => ({ revenue: clients * price, margin: clients * price - AGENCY_PRICE });
const resell = document.getElementById('resell');
const clientsIn = document.getElementById('clients');
if (resell && clientsIn) {
  // No thousands comma on Bulgarian pages, where the comma is the decimal mark (€2990, not €2,990).
  const fmt = (n) => (n < 0 ? '−€' : '€') + (document.documentElement.lang === 'bg' ? String(Math.abs(n)) : Math.abs(n).toLocaleString('en-US'));
  const calc = () => {
    const v = +resell.value;
    const c = +clientsIn.value;
    const { revenue, margin } = agencyMargin(c, v);
    document.getElementById('resell-out').textContent = '€' + v;
    document.getElementById('clients-out').textContent = String(c);
    document.getElementById('m-rev').textContent = fmt(revenue);
    const net = document.getElementById('m-net');
    net.textContent = fmt(margin);
    net.classList.toggle('neg', margin < 0);
  };
  resell.addEventListener('input', calc);
  clientsIn.addEventListener('input', calc);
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

// ---------- plans on phones ----------
// Below 640px each row of plans is a sideways swipe. A row of chips above it names every plan with its price,
// and long feature lists show their first 4 lines with a button for the rest. Without script, all of it just shows.
const lang = root.lang === 'en' ? 'en' : 'bg';
const per = (yearly) => (yearly ? { bg: ' / год.', en: ' / yr' } : { bg: ' / мес.', en: ' / mo' })[lang];
const chipRows = [];
document.querySelectorAll('.plans').forEach((row, r) => {
  const cards = [...row.querySelectorAll('.plan')];
  if (cards.length < 2) return;
  row.tabIndex = 0;
  const nav = document.createElement('div');
  nav.className = 'plan-chips';
  cards.forEach((card, i) => {
    card.id ||= `plan-${r}-${i}`;
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-controls', card.id);
    b.addEventListener('click', () => {
      row.scrollTo({ left: card.offsetLeft - row.offsetLeft - parseFloat(getComputedStyle(row).paddingLeft || 0), behavior: 'smooth' });
    });
    nav.append(b);
  });
  row.before(nav);
  chipRows.push({ nav, cards });
  // Mark the chip of the plan in view while swiping.
  const mark = () => {
    const x = row.scrollLeft;
    let best = 0;
    cards.forEach((c, i) => { if (Math.abs(c.offsetLeft - row.offsetLeft - x) < Math.abs(cards[best].offsetLeft - row.offsetLeft - x)) best = i; });
    [...nav.children].forEach((b, i) => b.setAttribute('aria-current', String(i === best)));
  };
  row.addEventListener('scroll', () => requestAnimationFrame(mark), { passive: true });
  mark();
  cards.forEach((card) => {
    const list = card.querySelector('.checks');
    const items = list ? list.children.length : 0;
    if (items <= 5) return;
    list.classList.add('clamp');
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'more';
    more.setAttribute('aria-expanded', 'false');
    const label = (open) => (open ? { bg: 'По-малко', en: 'Show less' } : { bg: `Всички ${items} неща в плана`, en: `All ${items} features` })[lang];
    more.textContent = label(false);
    more.addEventListener('click', () => {
      const open = list.classList.toggle('clamp') === false;
      more.setAttribute('aria-expanded', String(open));
      more.textContent = label(open);
    });
    list.after(more);
  });
});
function fillChips() {
  const yearly = document.querySelector('[data-billing="year"]')?.getAttribute('aria-pressed') === 'true';
  chipRows.forEach(({ nav, cards }) =>
    cards.forEach((card, i) => {
      const amount = card.querySelector('.amount');
      const price = amount?.dataset.month ? amount.firstChild.textContent.trim() : '';
      const name = card.querySelector('h3').textContent.replace(/^Comp AI /, 'AI ');
      nav.children[i].innerHTML = `<b>${name}</b>${price ? price + per(yearly) : (amount?.textContent.trim() ?? '')}`;
    }),
  );
}
fillChips();
document.querySelectorAll('[data-billing]').forEach((b) => b.addEventListener('click', fillChips));

// ---------- website box at the top ----------
// The hero asks only for the website, then hands over to the free-check form with it filled in.
const quick = document.getElementById('quick');
const siteParam = new URLSearchParams(location.search).get('site');
if (siteParam && document.getElementById('f-site')) document.getElementById('f-site').value = siteParam.slice(0, 200);
quick?.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = document.getElementById('q-site');
  const site = q.value.trim();
  if (!site) { q.setAttribute('aria-invalid', 'true'); q.focus(); return; }
  q.removeAttribute('aria-invalid');
  document.getElementById('f-site').value = site;
  document.getElementById('start').scrollIntoView({ behavior: 'smooth', block: 'start' });
  document.getElementById('f-rivals').focus({ preventScroll: true });
});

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
    if (form) turnstileId = window.turnstile.render('#turnstile', opts((t) => (turnstileToken = t)));
    if (document.getElementById('turnstile-contact')) {
      contactTurnstileId = window.turnstile.render('#turnstile-contact', opts((t) => (contactToken = t)));
    }
  };
  // Load the bot check only when a form is close to the screen or touched, so the page itself loads faster.
  let loaded = false;
  const load = () => {
    if (loaded) return;
    loaded = true;
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad&render=explicit';
    s.async = true;
    document.head.appendChild(s);
  };
  const forms = ['lead', 'contact'].map((id) => document.getElementById(id)).filter(Boolean);
  forms.forEach((f) => f.addEventListener('focusin', load, { once: true }));
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        load();
        io.disconnect();
      }
    }, { rootMargin: '600px 0px' });
    forms.forEach((f) => io.observe(f));
  } else load();
  if (/^#(start|custom)$/.test(location.hash)) load();
}

function show(msg) {
  form.querySelectorAll('[data-msg]').forEach((p) => (p.hidden = p.dataset.msg !== msg));
}

// Sending state on a submit button: disabled, a "Sending…" label and aria-busy for screen readers.
function busy(btn, on) {
  btn.disabled = on;
  btn.toggleAttribute('aria-busy', on);
  if (on) {
    btn.dataset.label = btn.innerHTML;
    btn.innerHTML = '<span class="bg">Изпращаме…</span><span class="en">Sending…</span>';
  } else if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
}

const FIELD = { name: 'f-name', company: 'f-company', eik: 'f-eik', site: 'f-site', rivals: 'f-rivals', referrer: 'f-ref', email: 'f-email', phone: 'f-phone', consent: 'f-consent' };

function markInvalid(errors) {
  Object.values(FIELD).forEach((id) => document.getElementById(id).removeAttribute('aria-invalid'));
  errors.forEach((f) => FIELD[f] && document.getElementById(FIELD[f]).setAttribute('aria-invalid', 'true'));
  if (errors[0] && FIELD[errors[0]]) document.getElementById(FIELD[errors[0]]).focus();
}

// Two steps: first the websites, then who to send the report to. Without script, the whole form shows at once.
if (form && form.querySelector('.next')) {
  const next = form.querySelector('.next');
  form.classList.add('stepped');
  next.hidden = false;
  form.querySelectorAll('.step-label').forEach((p) => (p.hidden = false));
  const goOn = () => {
    const check = validateLead(Object.fromEntries(new FormData(form)));
    const errs = check.ok ? [] : check.errors.filter((f) => f === 'site' || f === 'rivals');
    markInvalid(errs);
    if (errs.length) { show('invalid'); return; }
    show('');
    form.classList.remove('stepped');
    next.hidden = true;
    document.getElementById('f-name').focus();
  };
  next.addEventListener('click', goOn);
  // Enter in a step-1 field moves on instead of trying to send a half-filled form.
  ['f-site', 'f-rivals'].forEach((id) => document.getElementById(id).addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && form.classList.contains('stepped')) { e.preventDefault(); goOn(); }
  }));
}

// The free-check form is on the home pages only; the agency pages have just the Agency Custom form.
form?.addEventListener('submit', async (e) => {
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
  if (sitekey && !turnstileToken) {
    // The bot check hasn't finished (or didn't load). Ask again instead of sending a request that will be refused.
    show('turnstile');
    return;
  }
  busy(btn, true);
  show('');
  try {
    const res = await fetch(form.action, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      show('ok');
      busy(btn, false);
      form.querySelectorAll('input, button').forEach((el) => (el.disabled = true));
      return;
    }
    if (res.status === 400 && body.errors) {
      markInvalid(body.errors);
      show('invalid');
    } else if (res.status === 409) show(body.reason === 'email' || body.reason === 'limit' ? 'limit' : 'duplicate');
    else if (res.status === 403 && body.error === 'turnstile') show('turnstile');
    // 502: the confirmation email could not be sent; nothing was kept, so they can retry.
    else if (res.status === 502 && body.error === 'email') show('email');
    // Anything else, including a backend that isn't configured (503): nothing was sent, say so plainly.
    else show('error');
  } catch {
    show('error');
  } finally {
    if (!form.querySelector('[data-msg=ok]').hidden) return;
    busy(btn, false);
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
    if (sitekey && !contactToken) {
      cShow('turnstile');
      return;
    }
    busy(btn, true);
    cShow('');
    let done = false;
    try {
      const res = await fetch(contact.action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        done = true;
        cShow('ok');
        busy(btn, false);
        contact.querySelectorAll('input, select, textarea, button').forEach((el) => (el.disabled = true));
      } else if (res.status === 400 && body.errors) {
        cMark(body.errors);
        cShow('invalid');
      } else if (res.status === 403 && body.error === 'turnstile') cShow('turnstile');
      else cShow('error');
    } catch {
      cShow('error');
    } finally {
      if (!done) {
        busy(btn, false);
        if (contactTurnstileId !== undefined) {
          window.turnstile.reset(contactTurnstileId);
          contactToken = '';
        }
      }
    }
  });
}

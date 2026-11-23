// Sign in, sign up, confirm the email with a code, and reset a password.
// Codes (not only links) are used because a link from an email opens in the browser, not in the installed app.
import { auth, errorCode } from '../api.js';
import { busy, formData, h, mark, toast } from '../dom.js';
import { getLang, setLang, t } from '../i18n.js';
import { go } from '../main.js';

const EMAIL_KEY = 'cs-pending-email';
const pending = {
  get: () => { try { return sessionStorage.getItem(EMAIL_KEY) || ''; } catch { return ''; } },
  set: (v) => { try { sessionStorage.setItem(EMAIL_KEY, v); } catch {} },
};

function shell(title, lead, body, footer) {
  return h('div', { class: 'center' },
    h('div', { class: 'card narrow auth' },
      h('div', { class: 'auth-top' },
        h('a', { class: 'logo', href: getLang() === 'en' ? '/en/' : '/bg/', 'aria-label': 'compspy' }, mark(30), h('span', { class: 'word' }, 'comp', h('span', {}, 'spy'))),
        h('div', { class: 'seg', role: 'group', 'aria-label': 'Език / Language' },
          ['bg', 'en'].map((l) => h('button', { type: 'button', 'aria-pressed': String(getLang() === l), onclick: () => setLang(l) }, l === 'bg' ? 'БГ' : 'EN')))),
      h('h1', {}, title),
      lead ? h('p', { class: 'lead' }, lead) : null,
      body,
      footer ? h('div', { class: 'auth-foot' }, footer) : null));
}

const field = (name, label, attrs = {}) =>
  h('label', { class: 'field' }, h('span', {}, label), h('input', { name, required: true, ...attrs }));

/** A password field with a button that shows or hides what was typed. */
function passwordField(label, attrs = {}) {
  const input = h('input', { name: 'password', type: 'password', required: true, ...attrs });
  const btn = h('button', { type: 'button', class: 'reveal', 'aria-pressed': 'false', 'aria-label': t('auth.showPassword') }, t('auth.show'));
  btn.onclick = () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', String(show));
    btn.setAttribute('aria-label', t(show ? 'auth.hidePassword' : 'auth.showPassword'));
    btn.textContent = t(show ? 'auth.hide' : 'auth.show');
    input.focus();
  };
  return h('label', { class: 'field' }, h('span', {}, label), h('div', { class: 'pw' }, input, btn));
}

function errorBox() {
  return h('p', { class: 'form-error', role: 'alert', hidden: true });
}

function showError(box, e) {
  const code = errorCode(e);
  box.textContent = t(`auth.err.${code}`) || t('auth.err.unknown');
  box.hidden = false;
}

function form(onSubmit, children, submitLabel) {
  const err = errorBox();
  const button = h('button', { class: 'btn wide', type: 'submit' }, submitLabel);
  const f = h('form', {
    class: 'stack',
    onsubmit: async (e) => {
      e.preventDefault();
      err.hidden = true;
      await busy(button, async () => {
        try {
          await onSubmit(formData(f), err);
        } catch (ex) {
          showError(err, ex);
        }
      });
    },
  }, children, err, button);
  return f;
}

function login() {
  return shell(t('auth.loginTitle'), t('auth.loginLead'),
    form(async (d) => {
      pending.set(d.email.trim());
      await auth.signIn(d.email.trim(), d.password);
      go('dashboard');
    }, [
      field('email', t('auth.email'), { type: 'email', autocomplete: 'email', value: pending.get() }),
      passwordField(t('auth.password'), { autocomplete: 'current-password' }),
      h('p', { class: 'small right' }, h('a', { href: '#/reset' }, t('auth.forgot'))),
    ], t('auth.loginButton')),
    [
      h('p', {}, h('a', { href: '#/code' }, t('auth.useCode'))),
      h('p', {}, t('auth.noAccount'), ' ', h('a', { href: '#/signup' }, t('auth.signupLink'))),
    ]);
}

function signup() {
  return shell(t('auth.signupTitle'), t('auth.signupLead'),
    form(async (d) => {
      if (String(d.password).length < 8) throw new Error('weak_password');
      const email = d.email.trim();
      pending.set(email);
      await auth.signUp(email, d.password, getLang());
      go('verify');
    }, [
      field('email', t('auth.email'), { type: 'email', autocomplete: 'email', value: pending.get() }),
      passwordField(t('auth.newPassword'), { autocomplete: 'new-password', minlength: '8' }),
      h('p', { class: 'small muted' }, t('auth.passwordHint')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'terms', required: true }),
        h('span', {}, t('auth.terms'), ' ', h('a', { href: getLang() === 'en' ? '/en/privacy/' : '/bg/poveritelnost/', target: '_blank', rel: 'noopener' }, t('auth.privacy')))),
    ], t('auth.signupButton')),
    [h('p', {}, t('auth.haveAccount'), ' ', h('a', { href: '#/login' }, t('auth.loginLink')))]);
}

const codeField = () => field('token', t('auth.code'), { inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9]{6,10}', maxlength: '10' });

function verify() {
  const email = pending.get();
  const resend = h('button', {
    type: 'button', class: 'link',
    onclick: async (e) => {
      await busy(e.target, async () => {
        try {
          await auth.resend(email);
          toast(t('auth.resent'));
        } catch (ex) {
          toast(t(`auth.err.${errorCode(ex)}`), 'bad');
        }
      });
    },
  }, t('auth.resend'));
  return shell(t('auth.verifyTitle'), t('auth.verifyLead', { email }),
    form(async (d) => {
      await auth.verify(email, String(d.token).trim(), 'signup');
      go('dashboard');
    }, [codeField()], t('auth.verifyButton')),
    [h('p', { class: 'small muted' }, t('auth.verifyLink')), h('p', {}, resend), h('p', {}, h('a', { href: '#/signup' }, t('auth.wrongEmail')))]);
}

function code() {
  const sent = { email: '' };
  const step2 = h('div', { hidden: true },
    form(async (d) => {
      await auth.verify(sent.email, String(d.token).trim(), 'email');
      go('dashboard');
    }, [codeField()], t('auth.loginButton')));
  const step1 = form(async (d) => {
    sent.email = d.email.trim();
    pending.set(sent.email);
    await auth.sendCode(sent.email);
    step1.hidden = true;
    step2.hidden = false;
    toast(t('auth.codeSent'));
  }, [field('email', t('auth.email'), { type: 'email', autocomplete: 'email', value: pending.get() })], t('auth.sendCode'));
  return shell(t('auth.codeTitle'), t('auth.codeLead'), [step1, step2], [h('p', {}, h('a', { href: '#/login' }, t('auth.backToLogin')))]);
}

function reset() {
  const sent = { email: '' };
  const step2 = h('div', { hidden: true },
    form(async (d) => {
      if (String(d.password).length < 8) throw new Error('weak_password');
      await auth.verify(sent.email, String(d.token).trim(), 'recovery');
      await auth.setPassword(d.password);
      toast(t('auth.passwordSaved'));
      go('dashboard');
    }, [codeField(), passwordField(t('auth.newPassword'), { autocomplete: 'new-password', minlength: '8' })], t('auth.savePassword')));
  const step1 = form(async (d) => {
    sent.email = d.email.trim();
    pending.set(sent.email);
    await auth.sendReset(sent.email);
    step1.hidden = true;
    step2.hidden = false;
    toast(t('auth.codeSent'));
  }, [field('email', t('auth.email'), { type: 'email', autocomplete: 'email', value: pending.get() })], t('auth.sendCode'));
  return shell(t('auth.resetTitle'), t('auth.resetLead'), [step1, step2], [h('p', {}, h('a', { href: '#/login' }, t('auth.backToLogin')))]);
}

// After a password-reset link: the person is signed in and picks a new password.
function newPassword() {
  return shell(t('auth.newPasswordTitle'), null,
    form(async (d) => {
      if (String(d.password).length < 8) throw new Error('weak_password');
      await auth.setPassword(d.password);
      toast(t('auth.passwordSaved'));
      go('dashboard');
    }, [passwordField(t('auth.newPassword'), { autocomplete: 'new-password', minlength: '8' })], t('auth.savePassword')));
}

export function authView(screen) {
  return { signup, verify, code, reset, 'new-password': newPassword }[screen]?.() ?? login();
}

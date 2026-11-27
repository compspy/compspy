// Account, report recipients, agency branding, notifications on this device, sign out and delete.
import { auth, deleteMyAccount, updateAccount, updateProject } from '../api.js';
import { busy, h, toast } from '../dom.js';
import { markStep, tip } from '../guide.js';
import { t } from '../i18n.js';
import { go, reload } from '../main.js';
import { canInstall, install, isIOS, isStandalone, pushState, turnOffPush, turnOnPush } from '../push.js';
import { isValidEik } from '/shared/free-check.js';
import { isAgency, isOwner, state } from '../state.js';
import { connectionsCard } from './connect.js';
import { pageHead } from './dashboard.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function section(id, title, ...children) {
  return h('section', { class: 'card', id: `s-${id}` }, h('h2', {}, title), children);
}

function saveForm(fields, onSave) {
  const err = h('p', { class: 'form-error', hidden: true });
  const f = h('form', {
    class: 'stack',
    onsubmit: async (e) => {
      e.preventDefault();
      err.hidden = true;
      await busy(f.querySelector('button[type=submit]'), async () => {
        try {
          const problem = await onSave(new FormData(f));
          if (problem) {
            err.textContent = problem;
            err.hidden = false;
            return;
          }
          toast(t('common.saved'));
          await reload();
        } catch {
          err.textContent = t('auth.err.unknown');
          err.hidden = false;
        }
      });
    },
  }, fields, err, h('div', { class: 'row-end' }, h('button', { class: 'btn', type: 'submit' }, t('common.save'))));
  return f;
}

/** Shrinks a logo to at most 360×120 and returns it as a PNG data URL, so it fits in the database and in reports. */
async function logoDataUrl(file) {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 360 / img.width, 120 / img.height);
  const canvas = h('canvas', { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

function brandingSection() {
  const b = state.account.branding ?? {};
  let logo = b.logoUrl ?? '';
  const preview = h('div', { class: 'brand-preview' });
  const drawPreview = (form) => {
    const d = form ? new FormData(form) : null;
    const ink = d?.get('ink') || b.ink || '#0F2530';
    const accent = d?.get('accent') || b.accent || '#F2BF3A';
    preview.replaceChildren(
      h('div', { class: 'bp-head', style: { background: ink } },
        logo ? h('img', { src: logo, alt: '' }) : null,
        h('b', { style: { color: '#fff' } }, d?.get('name') || b.name || t('settings.brandName'))),
      h('div', { class: 'bp-body' }, h('span', { style: { background: accent } }), t('settings.brandPreview')));
  };
  const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/svg+xml,image/webp', 'aria-label': t('settings.logo') });
  const f = saveForm([
    h('label', { class: 'field' }, h('span', {}, t('settings.brandName')), h('input', { name: 'name', maxlength: '80', value: b.name ?? '' })),
    h('label', { class: 'field' }, h('span', {}, t('settings.logo')), fileInput),
    h('div', { class: 'row gap' },
      h('label', { class: 'inline' }, h('span', {}, t('settings.ink')), h('input', { type: 'color', name: 'ink', value: b.ink ?? '#0F2530' })),
      h('label', { class: 'inline' }, h('span', {}, t('settings.accent')), h('input', { type: 'color', name: 'accent', value: b.accent ?? '#F2BF3A' }))),
    h('label', { class: 'field' }, h('span', {}, t('settings.footer'), ' ', h('small', { class: 'muted' }, t('common.optional'))), h('input', { name: 'footer', maxlength: '200', value: b.footer ?? '' })),
    preview,
    h('p', { class: 'small muted' }, t('settings.brandingHint')),
  ], async (d) => {
    const name = String(d.get('name') ?? '').trim();
    await updateAccount(state.account.id, {
      branding: { name: name || undefined, logoUrl: logo || undefined, ink: d.get('ink'), accent: d.get('accent'), paper: '#FFFFFF', footer: String(d.get('footer') ?? '').trim() || undefined },
    });
    if (name) markStep('branding');
  });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (file.size > 3_000_000) return toast(t('settings.logoTooBig'), 'bad');
    try {
      logo = await logoDataUrl(file);
      drawPreview(f);
    } catch {
      toast(t('settings.logoFailed'), 'bad');
    }
  });
  f.addEventListener('input', () => drawPreview(f));
  drawPreview();
  return section('branding', t('settings.branding'), f);
}

async function alertsSection(rerender) {
  const st = await pushState().catch(() => 'unsupported');
  const box = [];
  if (st === 'on') {
    box.push(h('p', {}, t('settings.pushOn')),
      h('button', { type: 'button', class: 'btn ghost', onclick: (e) => busy(e.target, async () => { await turnOffPush(); rerender(); }) }, t('settings.pushTurnOff')));
  } else if (st === 'off') {
    box.push(h('p', {}, t('settings.pushOff')),
      h('button', {
        type: 'button', class: 'btn',
        onclick: (e) => busy(e.target, async () => {
          try {
            if (await turnOnPush()) {
              await markStep('alerts');
              toast(t('settings.pushTurnedOn'));
            } else toast(t('settings.pushDenied'), 'bad');
          } catch {
            toast(t('settings.pushFailed'), 'bad');
          }
          rerender();
        }),
      }, t('settings.pushTurnOn')));
  } else if (st === 'blocked') box.push(h('p', {}, t('settings.pushBlocked')));
  else if (st === 'needs-install') box.push(h('p', {}, t('settings.pushIOS')));
  else if (st === 'not-set-up') box.push(h('p', { class: 'muted' }, t('settings.pushNotSetUp')));
  else box.push(h('p', { class: 'muted' }, t('settings.pushUnsupported')));

  if (!isStandalone()) {
    if (canInstall()) {
      box.push(h('button', { type: 'button', class: 'btn ghost', onclick: async () => { await install(); rerender(); } }, t('settings.install')));
    } else if (isIOS()) {
      box.push(h('p', { class: 'small muted' }, t('settings.installIOS')));
    } else {
      box.push(h('p', { class: 'small muted' }, t('settings.installOther')));
    }
  }
  if (st !== 'on' && st !== 'not-set-up') {
    box.push(h('button', { type: 'button', class: 'link small', onclick: async () => { await markStep('alerts'); rerender(); } }, t('settings.pushSkip')));
  }
  return section('alerts', t('settings.alerts'), box);
}

function deleteSection() {
  const confirmWord = t('settings.deleteWord');
  const input = h('input', { 'aria-label': t('settings.deleteType', { word: confirmWord }), autocomplete: 'off' });
  const button = h('button', { type: 'button', class: 'btn danger', disabled: true }, t('settings.deleteButton'));
  input.addEventListener('input', () => (button.disabled = input.value.trim().toUpperCase() !== confirmWord.toUpperCase()));
  button.addEventListener('click', () => busy(button, async () => {
    try {
      await turnOffPush().catch(() => {});
      await deleteMyAccount();
      await auth.signOut();
      toast(t('settings.deleted'));
      go('login');
    } catch {
      toast(t('auth.err.unknown'), 'bad');
    }
  }));
  return section('delete', t('settings.delete'),
    h('p', {}, t(isOwner() ? 'settings.deleteText' : 'settings.leaveText')),
    h('label', { class: 'field' }, h('span', {}, t('settings.deleteType', { word: confirmWord })), input),
    button);
}

export async function settingsView({ project: p, rerender }) {
  const a = state.account;
  const owner = isOwner();
  const parts = [pageHead(t('nav.settings'), null, rerender), tip('settings', t('tip.settings.title'), t('tip.settings.text'))];

  parts.push(section('account', t('settings.account'),
    h('p', { class: 'small muted' }, t('settings.signedInAs', { email: state.user?.email ?? '' })),
    owner
      ? saveForm([
          h('label', { class: 'field' }, h('span', {}, t('setup.company')), h('input', { name: 'name', required: true, maxlength: '120', value: a.name })),
          h('label', { class: 'field' }, h('span', {}, t('setup.eik'), ' ', h('small', { class: 'muted' }, t('common.optional'))), h('input', { name: 'eik', inputmode: 'numeric', maxlength: '13', value: a.eik ?? '' })),
        ], async (d) => {
          const eik = String(d.get('eik') ?? '').replace(/\s+/g, '');
          if (eik && !isValidEik(eik)) return t('setup.badEik');
          await updateAccount(a.id, { name: String(d.get('name')).trim(), eik: eik || null });
        })
      : h('p', {}, a.name)));

  if (p) {
    parts.push(section('reports', t('settings.reports'),
      h('p', { class: 'small muted' }, t('settings.reportsText', { site: p.site })),
      saveForm([
        h('label', { class: 'field' }, h('span', {}, t('settings.recipients')),
          h('textarea', { name: 'emails', rows: '2', placeholder: state.user?.email ?? '' }, (p.report_emails ?? []).join(', '))),
        isAgency() ? h('label', { class: 'field' }, h('span', {}, t('setup.clientName')), h('input', { name: 'prepared_for', maxlength: '120', value: p.prepared_for ?? '' })) : null,
      ], async (d) => {
        const emails = [...new Set(String(d.get('emails') ?? '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
        if (emails.length > 5) return t('settings.tooManyEmails');
        const bad = emails.find((x) => !EMAIL.test(x));
        if (bad) return t('settings.badEmail', { what: bad });
        const fields = { report_emails: emails };
        if (isAgency()) fields.prepared_for = String(d.get('prepared_for') ?? '').trim() || null;
        await updateProject(p.id, fields);
        await markStep('recipients');
      })));
  }

  if (isAgency() && owner) parts.push(brandingSection());
  parts.push(...await Promise.all([connectionsCard(rerender), alertsSection(rerender)]));
  parts.push(section('signout', t('settings.signOut'),
    h('button', { type: 'button', class: 'btn ghost', onclick: async () => { await turnOffPush().catch(() => {}); await auth.signOut(); go('login'); } }, t('settings.signOut'))));
  parts.push(deleteSection());

  const el = h('div', { class: 'stack-lg' }, parts);
  const anchor = location.hash.split('?')[1];
  if (anchor) requestAnimationFrame(() => document.getElementById(`s-${anchor}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  return el;
}

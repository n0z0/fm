// Dialog: toast, menu aksi, prompt teks, konfirmasi, info.
import { h } from '../util.js';
import { pushLayer, popLayer, focus } from '../nav.js';

let toastWrap = null;

export function toast(msg, opts) {
  opts = opts || {};
  if (!toastWrap) { toastWrap = h('div', { class: 'toasts' }); document.body.appendChild(toastWrap); }
  const el = h('div', { class: 'toast' + (opts.error ? ' error' : '') }, msg);
  toastWrap.appendChild(el);
  setTimeout(() => el.classList.add('show'), 10);
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, opts.duration || (opts.error ? 5000 : 3000));
}

function overlay(cls) {
  const ov = h('div', { class: 'modal-overlay ' + (cls || '') });
  document.body.appendChild(ov);
  return ov;
}

/**
 * Menu aksi. items: [{ label, icon?, action: fn, danger?, hint? } | null (pemisah)]
 */
const CLOSE_ICON = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z"/></svg>';

export function menu(title, items, subtitle) {
  return new Promise(resolve => {
    const ov = overlay();
    let layer;
    const close = val => { popLayer(layer); ov.remove(); resolve(val); };
    const box = h('div', { class: 'menu' },
      h('div', { class: 'menu-title' }, title),
      subtitle ? h('div', { class: 'menu-sub' }, subtitle) : null,
      h('div', { class: 'menu-items' }, items.filter(Boolean).concat([{ label: 'Tutup', icon: CLOSE_ICON, cancel: true }]).map(it =>
        h('button', {
          class: 'menu-item focusable' + (it.danger ? ' danger' : ''),
          onclick: () => { close(!it.cancel); setTimeout(() => it.action && it.action(), 0); },
        },
        it.icon ? h('span', { class: 'mi-icon', html: it.icon }) : null,
        h('span', { class: 'mi-label' }, it.label),
        it.hint ? h('span', { class: 'mi-hint' }, it.hint) : null)
      )));
    ov.appendChild(box);
    ov.addEventListener('click', e => { if (e.target === ov) close(false); });
    layer = pushLayer({ root: box, onBack: () => close(false), onKey: a => { if (a === 'menu') { close(false); return true; } } });
  });
}

/** Input teks. Mengembalikan string atau null bila batal. */
export function prompt(title, value, opts) {
  opts = opts || {};
  return new Promise(resolve => {
    const ov = overlay();
    let layer;
    const input = h('input', { class: 'focusable text-input', type: opts.type || 'text', value: value || '', placeholder: opts.placeholder || '', autocomplete: 'off', spellcheck: 'false' });
    const close = val => { popLayer(layer); ov.remove(); resolve(val); };
    const ok = () => close(input.value.trim() || (opts.allowEmpty ? '' : null));
    input.addEventListener('keydown', e => { if (e.keyCode === 13) { e.preventDefault(); ok(); } });
    input.addEventListener('submit-input', ok);
    const box = h('div', { class: 'dialog' },
      h('div', { class: 'menu-title' }, title),
      opts.message ? h('p', { class: 'dialog-msg' }, opts.message) : null,
      input,
      h('div', { class: 'dialog-actions' },
        h('button', { class: 'btn focusable', onclick: () => close(null) }, 'Batal'),
        h('button', { class: 'btn primary focusable', onclick: ok }, opts.okLabel || 'OK')));
    ov.appendChild(box);
    layer = pushLayer({ root: box, onBack: () => close(null), focus: input });
    // Pada TV, fokus pada input membuka keyboard layar.
    setTimeout(() => { focus(input); }, 50);
  });
}

export function confirm(title, message, okLabel, danger) {
  return new Promise(resolve => {
    const ov = overlay();
    let layer;
    const close = v => { popLayer(layer); ov.remove(); resolve(v); };
    const okBtn = h('button', { class: 'btn focusable ' + (danger ? 'danger' : 'primary'), onclick: () => close(true) }, okLabel || 'Ya');
    const box = h('div', { class: 'dialog' },
      h('div', { class: 'menu-title' }, title),
      message ? h('p', { class: 'dialog-msg' }, message) : null,
      h('div', { class: 'dialog-actions' },
        h('button', { class: 'btn focusable', onclick: () => close(false) }, 'Batal'),
        okBtn));
    ov.appendChild(box);
    layer = pushLayer({ root: box, onBack: () => close(false), focus: danger ? undefined : okBtn });
  });
}

/** Tabel info sederhana. rows: [[label, value], ...] */
export function info(title, rows) {
  return new Promise(resolve => {
    const ov = overlay();
    let layer;
    const close = () => { popLayer(layer); ov.remove(); resolve(); };
    const box = h('div', { class: 'dialog wide' },
      h('div', { class: 'menu-title' }, title),
      h('table', { class: 'info-table' }, rows.filter(r => r && r[1] !== undefined && r[1] !== '').map(r =>
        h('tr', null, h('th', null, r[0]), h('td', null, String(r[1]))))),
      h('div', { class: 'dialog-actions' }, h('button', { class: 'btn primary focusable', onclick: close }, 'Tutup')));
    ov.appendChild(box);
    layer = pushLayer({ root: box, onBack: close });
  });
}

/** Indikator proses (spinner) dengan pesan; kembalikan fungsi untuk menutup. */
export function busy(message) {
  const ov = overlay('busy');
  ov.appendChild(h('div', { class: 'busy-box' }, h('div', { class: 'spinner' }), h('div', null, message || 'Memuat…')));
  const layer = pushLayer({ root: ov, onKey: () => true });
  return () => { popLayer(layer); ov.remove(); };
}

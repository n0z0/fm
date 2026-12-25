// Panel daftar transfer (unduh/unggah/salin).
import { h, clear, formatSize, bus } from '../util.js';
import { pushLayer, popLayer, focus, current } from '../nav.js';
import { transfers, clearFinished } from '../transfers.js';
import { confirm } from './dialogs.js';

const LABEL = { down: 'Unduh', up: 'Unggah', copy: 'Salin' };
const STATUS = { running: 'Berjalan', done: 'Selesai', error: 'Gagal', cancelled: 'Dibatalkan' };

export function showTransfers() {
  let layer;
  const list = h('div', { class: 'tx-list' });
  const btnClear = h('button', { class: 'btn focusable', onclick: () => { clearFinished(); } }, 'Bersihkan yang selesai');
  const btnClose = h('button', { class: 'btn primary focusable', onclick: () => close() }, 'Tutup');
  const panel = h('div', { class: 'settings' }, h('div', { class: 'menu-title' }, 'Transfer'), list,
    h('div', { class: 'dialog-actions' }, btnClear, btnClose));
  const ov = h('div', { class: 'modal-overlay' }, panel);
  document.body.appendChild(ov);

  const rows = new Map();
  function render() {
    const hadFocus = current();
    const focusId = hadFocus && hadFocus.dataset ? hadFocus.dataset.tx : null;
    clear(list);
    rows.clear();
    if (!transfers.length) list.appendChild(h('div', { class: 'set-about' }, 'Belum ada transfer.'));
    transfers.forEach(t => {
      const bar = h('div', { class: 'tx-fill', style: { width: Math.round((t.progress || 0) * 100) + '%' } });
      const sub = h('div', { class: 'set-desc' }, subText(t));
      const row = h('button', {
        class: 'set-row focusable tx-' + t.status,
        dataset: { tx: t.id },
        onclick: async () => {
          if (t.status === 'running' && t.cancel && await confirm('Batalkan transfer?', t.name, 'Batalkan', true)) { t.cancelled = true; t.cancel(); }
        },
      },
      h('div', { class: 'set-text' }, h('div', { class: 'set-label' }, (LABEL[t.kind] || '') + ' · ' + t.name), sub, h('div', { class: 'tx-bar' }, bar)),
      h('div', { class: 'set-value' }, STATUS[t.status]));
      rows.set(t.id, { bar, sub });
      list.appendChild(row);
      if (t.id === focusId) focus(row);
    });
  }

  function subText(t) {
    if (t.status === 'error') return t.error || '';
    const parts = [];
    if (t.total) parts.push(formatSize(t.received) + ' / ' + formatSize(t.total));
    if (t.dest) parts.push('→ ' + t.dest);
    return parts.join('  ');
  }

  const off = bus.on('transfers', t => {
    // Update ringan untuk progres; render ulang bila daftar berubah
    if (t && rows.has(t.id) && t.status === 'running') {
      const r = rows.get(t.id);
      r.bar.style.width = Math.round((t.progress || 0) * 100) + '%';
      r.sub.textContent = subText(t);
    } else render();
  });

  function close() { off(); popLayer(layer); ov.remove(); }
  render();
  layer = pushLayer({ root: panel, onBack: close, focus: btnClose });
}

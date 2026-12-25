// Layar pengaturan.
import { h, clear, errMsg } from '../util.js';
import { pushLayer, popLayer, focus } from '../nav.js';
import { settings, relayUrl, APP_VERSION } from '../settings.js';
import { account, isSignedIn, signOut } from '../auth.js';
import { PROFILE, hasAvplay } from '../platform.js';
import { prompt, toast, confirm } from './dialogs.js';
import { showPairing } from './pairing.js';

const OPTIONS = {
  openWith: [
    ['never', 'Selalu aplikasi bawaan (Galeri, Pemutar, Office)'],
    ['documents', 'Dokumen di aplikasi sistem bila ada'],
    ['always', 'Utamakan aplikasi sistem untuk semua file'],
  ],
  imageQuality: [['preview', 'Cepat (pratinjau resolusi layar)'], ['original', 'File asli (lebih lambat)']],
  officeMode: [['local', 'Lokal (cepat, tanpa menulis ke Drive)'], ['google', 'Konversi Google (tampilan presisi)']],
  videoEngine: [['auto', 'Otomatis'], ['avplay', 'AVPlay (native Samsung)'], ['html5', 'HTML5']],
  streamMode: [['relay', 'Lewat server relay (disarankan)'], ['direct', 'Langsung ke Google (eksperimental)']],
  slideshowSec: [[3, '3 detik'], [5, '5 detik'], [8, '8 detik'], [15, '15 detik']],
};

export function showSettings() {
  let layer;
  const list = h('div', { class: 'set-list' });
  const panel = h('div', { class: 'settings' }, h('div', { class: 'menu-title' }, 'Pengaturan'), list,
    h('div', { class: 'dialog-actions' }, h('button', { class: 'btn primary focusable', onclick: () => close() }, 'Selesai')));
  const ov = h('div', { class: 'modal-overlay' }, panel);
  document.body.appendChild(ov);

  function close() { popLayer(layer); ov.remove(); }

  function row(label, value, onclick, desc) {
    return h('button', { class: 'set-row focusable', onclick },
      h('div', { class: 'set-text' }, h('div', { class: 'set-label' }, label), desc ? h('div', { class: 'set-desc' }, desc) : null),
      h('div', { class: 'set-value' }, value));
  }

  function cycle(key) {
    const opts = OPTIONS[key];
    const i = opts.findIndex(o => o[0] === settings.get(key));
    settings.set(key, opts[(i + 1) % opts.length][0]);
    render(key);
  }

  function label(key) {
    const o = OPTIONS[key].find(x => x[0] === settings.get(key));
    return o ? o[1] : String(settings.get(key));
  }

  function render(focusKey) {
    clear(list);
    const a = account();
    const rows = [
      h('div', { class: 'set-head' }, 'Akun & server'),
      row('Akun Google', a ? (a.email || a.name) : 'Belum terhubung', async () => {
        if (isSignedIn()) {
          if (await confirm('Keluar dari Google?', null, 'Keluar', true)) { signOut(); render('account'); }
        } else if (await showPairing()) render('account');
      }, a ? 'Pilih untuk keluar' : 'Pilih untuk menghubungkan'),
      row('Server relay', relayUrl() || '(belum diatur)', async () => {
        const v = await prompt('Alamat server relay', relayUrl(), { placeholder: 'https://relay-anda.example.com', okLabel: 'Simpan', allowEmpty: true });
        if (v === null) return;
        settings.set('relayUrl', v);
        if (v) testRelay(v);
        render('relay');
      }, 'Untuk login Google & streaming video', 'relay'),
      h('div', { class: 'set-head' }, 'Membuka file'),
      row('Buka file dengan', label('openWith'), () => cycle('openWith'), null, 'openWith'),
      row('Kualitas gambar Drive', label('imageQuality'), () => cycle('imageQuality'), null, 'imageQuality'),
      row('Dokumen Office', label('officeMode'), () => cycle('officeMode'), 'DOCX/XLSX; PPTX & DOC selalu lewat konversi Google', 'officeMode'),
      row('Mesin video', label('videoEngine'), () => cycle('videoEngine'), hasAvplay ? 'AVPlay mendukung MKV/AVI/HEVC & subtitle' : 'AVPlay hanya ada di TV Samsung', 'videoEngine'),
      row('Mode streaming', label('streamMode'), () => cycle('streamMode'), null, 'streamMode'),
      row('Durasi slideshow', label('slideshowSec'), () => cycle('slideshowSec'), null, 'slideshowSec'),
      h('div', { class: 'set-head' }, 'Tentang'),
      h('div', { class: 'set-about' }, 'Drive FM v' + APP_VERSION + ' · profil ' + PROFILE + (hasAvplay ? ' · AVPlay' : '')),
    ];
    // tandai baris dengan key untuk fokus ulang
    rows.forEach(r => list.appendChild(r));
    const keyed = list.querySelectorAll('.set-row');
    const keys = ['account', 'relay', 'openWith', 'imageQuality', 'officeMode', 'videoEngine', 'streamMode', 'slideshowSec'];
    if (focusKey) { const k = keys.indexOf(focusKey); if (k >= 0 && keyed[k]) focus(keyed[k]); }
  }

  async function testRelay(url) {
    try {
      const r = await fetch(url.replace(/\/+$/, '') + '/health');
      const j = await r.json();
      toast(j.configured ? 'Server relay OK' : 'Relay terhubung tetapi kredensial Google belum diisi', { error: !j.configured });
    } catch (e) {
      toast('Relay tidak bisa dihubungi: ' + errMsg(e), { error: true });
    }
  }

  render();
  layer = pushLayer({ root: panel, onBack: close });
}

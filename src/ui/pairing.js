// Layar "Hubungkan Google Drive": tampilkan QR + kode, tunggu user login di HP/PC.
import { h, clear, errMsg, loadScript, bus } from '../util.js';
import { pushLayer, popLayer, focus } from '../nav.js';
import { startPairing } from '../auth.js';
import { relayUrl, settings } from '../settings.js';
import { prompt, toast } from './dialogs.js';
import { ICONS } from '../filetypes.js';

export function showPairing() {
  return new Promise(resolve => {
    let session = null;
    let countdown = null;
    let layer;
    let finished = false;

    const qrBox = h('div', { class: 'qr' });
    const codeEl = h('div', { class: 'pair-code' });
    const urlEl = h('div', { class: 'pair-url' });
    const statusEl = h('div', { class: 'pair-status' });
    const timerEl = h('div', { class: 'pair-timer' });
    const btnNew = h('button', { class: 'btn primary focusable', onclick: () => begin() }, 'Buat kode baru');
    const btnRelay = h('button', { class: 'btn focusable', onclick: () => editRelay() }, 'Server relay…');
    const btnClose = h('button', { class: 'btn focusable', onclick: () => close(false) }, 'Tutup');

    const card = h('div', { class: 'pair-card' },
      h('div', { class: 'pair-left' }, qrBox, timerEl),
      h('div', { class: 'pair-right' },
        h('div', { class: 'pair-title', html: ICONS.drive + '<span>Hubungkan Google Drive</span>' }),
        h('ol', { class: 'pair-steps' },
          h('li', null, 'Pindai QR dengan kamera HP, atau buka alamat di bawah dari browser mana pun:'),
          urlEl,
          h('li', null, 'Masukkan kode ini bila diminta:'),
          codeEl,
          h('li', null, 'Login dengan akun Google dan izinkan akses Drive.')),
        statusEl,
        h('div', { class: 'dialog-actions' }, btnClose, btnRelay, btnNew)));
    const ov = h('div', { class: 'modal-overlay pairing' }, card);
    document.body.appendChild(ov);
    layer = pushLayer({ root: card, onBack: () => close(false), focus: btnNew });

    const offOpened = bus.on('pairing-opened', () => { statusEl.textContent = 'Menunggu login di browser…'; });

    function close(ok) {
      if (finished) return;
      finished = true;
      if (session) session.cancel();
      clearInterval(countdown);
      offOpened();
      popLayer(layer);
      ov.remove();
      resolve(ok);
    }

    async function editRelay() {
      const v = await prompt('Alamat server relay', relayUrl(), {
        placeholder: 'https://relay-anda.example.com',
        message: 'Server relay menangani login Google & streaming. Lihat README untuk cara menjalankannya.',
        okLabel: 'Simpan',
      });
      if (v === null) return;
      settings.set('relayUrl', v);
      begin();
    }

    async function renderQr(text) {
      await loadScript('lib/qrcode.js');
      const qr = window.qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      qrBox.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    }

    async function begin() {
      if (session) session.cancel();
      clearInterval(countdown);
      clear(qrBox);
      codeEl.textContent = '······';
      urlEl.textContent = '';
      timerEl.textContent = '';
      if (!relayUrl()) {
        statusEl.className = 'pair-status err';
        statusEl.textContent = 'Server relay belum diatur. Pilih "Server relay…" untuk mengisi alamatnya.';
        focus(btnRelay);
        return;
      }
      statusEl.className = 'pair-status';
      statusEl.textContent = 'Meminta kode…';
      try {
        session = await startPairing();
      } catch (e) {
        statusEl.className = 'pair-status err';
        statusEl.textContent = errMsg(e);
        return;
      }
      if (finished) { session.cancel(); return; }
      codeEl.textContent = session.code;
      urlEl.textContent = session.verifyUrl.replace(/^https?:\/\//, '');
      statusEl.textContent = 'Menunggu Anda login…';
      renderQr(session.loginUrl).catch(() => { qrBox.textContent = 'QR tidak tersedia'; });
      const end = Date.now() + session.expiresIn * 1000;
      const tick = () => {
        const s = Math.max(0, Math.round((end - Date.now()) / 1000));
        timerEl.textContent = 'Kode berlaku ' + Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
      };
      tick();
      countdown = setInterval(tick, 1000);
      const mySession = session;
      mySession.done.then(acct => {
        if (finished || mySession !== session) return;
        toast('Terhubung sebagai ' + (acct.email || acct.name));
        close(true);
      }, e => {
        if (finished || mySession !== session) return;
        clearInterval(countdown);
        statusEl.className = 'pair-status err';
        statusEl.textContent = e.message === 'expired' ? 'Kode kedaluwarsa. Buat kode baru.' : 'Login gagal: ' + errMsg(e);
        focus(btnNew);
      });
    }

    begin();
  });
}

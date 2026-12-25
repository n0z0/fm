// Pemutar video & audio.
//  - TV Samsung: webapis.avplay (dukung MKV/AVI/HEVC, trek audio & subtitle tertanam)
//  - Lainnya   : elemen <video>/<audio> HTML5
// Resume otomatis, seek bertahap, playlist (file media lain di folder yang sama),
// subtitle eksternal .srt/.vtt bernama sama di folder yang sama.
import { h, formatTime, formatSize, errMsg } from '../util.js';
import { pushLayer, popLayer } from '../nav.js';
import { hasAvplay, screenSize } from '../platform.js';
import { settings } from '../settings.js';
import { toast, menu } from '../ui/dialogs.js';
import { fileIcon, ICONS } from '../filetypes.js';
import * as drive from '../drive.js';
import { matchSubtitles, loadSubtitle, cuesAt } from './subtitles.js';

// ------------------------------------------------------------------- resume
const RKEY = 'dfm.resume';
function resumeGet(id) {
  try { return (JSON.parse(localStorage.getItem(RKEY) || '{}')[id]) || 0; } catch (e) { return 0; }
}
function resumeSet(id, sec, dur) {
  let m = {};
  try { m = JSON.parse(localStorage.getItem(RKEY) || '{}'); } catch (e) { /* abaikan */ }
  if (!sec || sec < 30 || (dur && sec > dur * 0.95)) delete m[id];
  else m[id] = Math.floor(sec);
  const keys = Object.keys(m);
  if (keys.length > 300) delete m[keys[0]];
  localStorage.setItem(RKEY, JSON.stringify(m));
}

async function mediaUrl(item) {
  if (item.src === 'local') return item.uri;
  return drive.streamUrl(item);
}

// ------------------------------------------------------------------ engines
class Html5Engine {
  constructor(container, isAudio, ev) {
    this.ev = ev;
    this.el = h(isAudio ? 'audio' : 'video', { class: 'pl-media', preload: 'auto' });
    container.appendChild(this.el);
    const el = this.el;
    el.addEventListener('timeupdate', () => ev.time(el.currentTime));
    el.addEventListener('durationchange', () => ev.duration(el.duration));
    el.addEventListener('waiting', () => ev.buffering(true));
    el.addEventListener('playing', () => { ev.buffering(false); ev.state('playing'); });
    el.addEventListener('pause', () => ev.state('paused'));
    el.addEventListener('ended', () => ev.ended());
    el.addEventListener('error', () => ev.error(el.error ? 'Kode ' + el.error.code + (el.error.code === 4 ? ' (format tidak didukung)' : '') : 'Gagal memutar'));
  }
  open(url, startSec) {
    this.el.src = url;
    if (startSec) {
      const once = () => { this.el.currentTime = startSec; this.el.removeEventListener('loadedmetadata', once); };
      this.el.addEventListener('loadedmetadata', once);
    }
    const p = this.el.play();
    if (p && p.catch) p.catch(() => {});
  }
  toggle() { if (this.el.paused) this.el.play(); else this.el.pause(); }
  play() { this.el.play(); }
  pause() { this.el.pause(); }
  seek(sec) { this.el.currentTime = Math.max(0, sec); }
  time() { return this.el.currentTime || 0; }
  duration() { return this.el.duration || 0; }
  paused() { return this.el.paused; }
  tracks() { return null; }
  destroy() { this.el.pause(); this.el.removeAttribute('src'); try { this.el.load(); } catch (e) { /* */ } this.el.remove(); }
}

class AvplayEngine {
  constructor(container, isAudio, ev) {
    this.ev = ev;
    this.av = webapis.avplay;
    this.obj = h('object', { type: 'application/avplayer', class: 'pl-media av' });
    container.appendChild(this.obj);
    this.dur = 0;
    this.cur = 0;
    this.isPaused = false;
  }
  open(url, startSec) {
    const av = this.av, ev = this.ev;
    try { av.close(); } catch (e) { /* belum terbuka */ }
    av.open(url);
    const { w, h: hh } = screenSize();
    av.setDisplayRect(0, 0, w, hh);
    try { av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX'); } catch (e) { /* */ }
    av.setListener({
      onbufferingstart: () => ev.buffering(true),
      onbufferingcomplete: () => ev.buffering(false),
      oncurrentplaytime: ms => { this.cur = ms / 1000; ev.time(this.cur); },
      onstreamcompleted: () => ev.ended(),
      onerror: type => ev.error(String(type), true),
      onsubtitlechange: (duration, text) => ev.subtitle(text, duration),
      onevent: () => {},
    });
    ev.buffering(true);
    av.prepareAsync(() => {
      this.dur = av.getDuration() / 1000;
      ev.duration(this.dur);
      const go = () => { av.play(); this.isPaused = false; ev.state('playing'); ev.buffering(false); };
      if (startSec) av.seekTo(startSec * 1000, go, go); else go();
    }, e => ev.error((e && e.name) || 'Gagal menyiapkan video', true));
  }
  toggle() { if (this.isPaused) this.play(); else this.pause(); }
  play() { try { this.av.play(); this.isPaused = false; this.ev.state('playing'); } catch (e) { /* */ } }
  pause() { try { this.av.pause(); this.isPaused = true; this.ev.state('paused'); } catch (e) { /* */ } }
  seek(sec) {
    sec = Math.max(0, Math.min(sec, this.dur ? this.dur - 1 : sec));
    this.ev.buffering(true);
    try { this.av.seekTo(sec * 1000, () => this.ev.buffering(false), () => this.ev.buffering(false)); } catch (e) { this.ev.buffering(false); }
  }
  time() { return this.cur; }
  duration() { return this.dur; }
  paused() { return this.isPaused; }
  /** { audio: [...], text: [...] } dari trek tertanam. */
  tracks() {
    try {
      const all = this.av.getTotalTrackInfo();
      const out = { audio: [], text: [] };
      for (let i = 0; i < all.length; i++) {
        const t = all[i];
        let extra = {};
        try { extra = JSON.parse(t.extra_info); } catch (e) { /* */ }
        if (t.type === 'AUDIO') out.audio.push({ index: t.index, label: extra.language || ('Audio ' + (out.audio.length + 1)) });
        if (t.type === 'TEXT') out.text.push({ index: t.index, label: extra.track_lang || extra.language || ('Subtitle ' + (out.text.length + 1)) });
      }
      return out;
    } catch (e) { return null; }
  }
  selectTrack(type, index) { try { this.av.setSelectTrack(type, index); return true; } catch (e) { return false; } }
  silentSubtitle(off) { try { this.av.setSilentSubtitle(off); } catch (e) { /* */ } }
  destroy() {
    try { this.av.stop(); } catch (e) { /* */ }
    try { this.av.close(); } catch (e) { /* */ }
    this.obj.remove();
  }
}

// ------------------------------------------------------------------- player
/**
 * Buka pemutar. items = playlist (semua video ATAU audio), index = yang dipilih.
 * opts.subFiles = file .srt/.vtt di folder yang sama (untuk subtitle eksternal).
 */
export function openPlayer(items, index, mode, opts) {
  const isAudio = mode === 'audio';
  const subFiles = (opts && opts.subFiles) || [];
  let i = index;
  let engine = null;
  let forceHtml5 = false;
  let dur = 0, cur = 0;
  let osdTimer = null;
  let seekTarget = null, seekTimer = null, seekPresses = 0, lastSeekAt = 0;
  let audioIdx = 0;
  let closed = false;
  // Subtitle: sel = { type: 'auto' | 'off' | 'ext' | 'emb', ... }
  let extSubs = [];          // [{ item, label }] untuk video saat ini
  let subSel = { type: 'auto' };
  let extCues = null;        // cue subtitle eksternal yang aktif
  let subOffset = 0;         // detik; positif = subtitle muncul lebih lambat
  let lastT = 0, lastAt = 0, subHtml = '';
  let subLoadSeq = 0;

  const stage = h('div', { class: 'pl-stage' });
  const title = h('div', { class: 'pl-title' });
  const sub = h('div', { class: 'pl-subinfo' });
  const fill = h('div', { class: 'pl-fill' });
  const seekMark = h('div', { class: 'pl-seekmark' });
  const bar = h('div', { class: 'pl-bar' }, fill, seekMark);
  const tCur = h('span', { class: 'pl-time' }, '0:00');
  const tDur = h('span', { class: 'pl-time' }, '0:00');
  const stateIcon = h('div', { class: 'pl-state' });
  const spinner = h('div', { class: 'spinner pl-spinner' });
  const subtitle = h('div', { class: 'pl-subtitle' });
  const errBox = h('div', { class: 'pl-error' });
  const hint = h('div', { class: 'pl-hint' },
    'OK putar/jeda   ◀ ▶ mundur/maju   ▲ ▼ ', isAudio ? 'lagu sebelumnya/berikutnya' : 'video sebelumnya/berikutnya',
    isAudio ? null : ['   ', h('b', { class: 'k-green' }, '■'), ' subtitle   ', h('b', { class: 'k-yellow' }, '■'), ' atur subtitle   ', h('b', { class: 'k-blue' }, '■'), ' audio'],
    '   ', h('b', { class: 'k-red' }, '■'), ' dari awal   Tahan OK = menu / kembali');
  const backBtn = h('button', { class: 'v-back focusable', onclick: e => { e.stopPropagation(); close(); } },
    h('span', { html: ICONS.back }), h('span', null, 'Kembali'));
  const osd = h('div', { class: 'pl-osd' },
    backBtn,
    h('div', { class: 'pl-top' }, title, sub),
    h('div', { class: 'pl-bottom' }, h('div', { class: 'pl-row' }, tCur, bar, tDur), hint));

  // Tampilan khusus audio: sampul + daftar putar
  const cover = isAudio ? h('div', { class: 'au-cover', html: fileIcon('audio') }) : null;
  const plist = isAudio ? h('div', { class: 'au-list' }) : null;
  const root = h('div', { class: 'viewer player' + (isAudio ? ' audio' : '') },
    stage, isAudio ? h('div', { class: 'au-wrap' }, cover, plist) : null,
    subtitle, stateIcon, spinner, errBox, osd);
  document.body.appendChild(root);

  if (isAudio) {
    items.forEach((it, k) => plist.appendChild(h('div', { class: 'au-item', onclick: () => go(k) },
      h('span', { class: 'au-n' }, String(k + 1)), h('span', { class: 'au-name' }, it.name), h('span', { class: 'au-size' }, formatSize(it.size)))));
  }

  const events = {
    time(t) { cur = t; lastT = t; lastAt = Date.now(); if (seekTarget === null) render(); },
    duration(d) { if (isFinite(d)) { dur = d; render(); } },
    buffering(b) { spinner.style.display = b ? '' : 'none'; },
    state(s) { root.classList.toggle('paused', s === 'paused'); if (s === 'paused') showOsd(true); },
    ended() { save(true); if (i + 1 < items.length) go(i + 1); else close(); },
    subtitle(text, durMs) {
      if (subSel.type === 'ext' || subSel.type === 'off') return; // subtitle tertanam diabaikan
      subtitle.innerHTML = '';
      subtitle.textContent = (text || '').replace(/<[^>]+>/g, '');
      clearTimeout(subtitle._t);
      subtitle._t = setTimeout(() => { subtitle.textContent = ''; }, Math.max(1000, Number(durMs) || 3000));
    },
    error(msg, fromAvplay) {
      if (closed) return;
      if (fromAvplay && !forceHtml5) {
        // AVPlay gagal -> coba pemutar HTML5
        forceHtml5 = true;
        start(true);
        return;
      }
      spinner.style.display = 'none';
      errBox.textContent = 'Tidak bisa memutar: ' + msg;
      showOsd(true);
    },
  };

  function render() {
    tCur.textContent = formatTime(seekTarget !== null ? seekTarget : cur);
    tDur.textContent = formatTime(dur);
    fill.style.width = (dur ? Math.min(100, (cur / dur) * 100) : 0) + '%';
    if (seekTarget !== null && dur) {
      seekMark.style.display = 'block';
      seekMark.style.left = Math.min(100, (seekTarget / dur) * 100) + '%';
    } else {
      seekMark.style.display = 'none';
    }
  }

  function showOsd(sticky) {
    root.classList.add('osd-on');
    clearTimeout(osdTimer);
    if (!sticky || (engine && !engine.paused())) {
      osdTimer = setTimeout(() => { if (!engine || !engine.paused()) root.classList.remove('osd-on'); }, 4000);
    }
  }

  function save(ended) {
    const it = items[i];
    if (it && dur) resumeSet(it.src + ':' + it.id, ended ? 0 : cur, dur);
  }

  async function start(retry) {
    const it = items[i];
    errBox.textContent = '';
    subtitle.textContent = ''; subHtml = '';
    title.textContent = it.name;
    sub.textContent = (items.length > 1 ? (i + 1) + ' / ' + items.length + '  ·  ' : '') + formatSize(it.size);
    cur = 0; dur = it.duration ? it.duration / 1000 : 0; render();
    audioIdx = 0;
    if (!retry) setupSubtitles(it);
    if (plist) {
      Array.prototype.forEach.call(plist.children, (c, k) => c.classList.toggle('active', k === i));
      const a = plist.children[i];
      if (a) plist.scrollTop = a.offsetTop - plist.clientHeight / 2;
    }
    if (engine) { engine.destroy(); engine = null; }
    const useAv = !isAudio && !forceHtml5 && hasAvplay && settings.get('videoEngine') !== 'html5';
    root.classList.toggle('avplay', useAv);
    document.body.classList.toggle('avplaying', useAv);
    engine = useAv ? new AvplayEngine(stage, isAudio, events) : new Html5Engine(stage, isAudio, events);
    spinner.style.display = '';
    try {
      const url = await mediaUrl(it);
      if (closed) return;
      const resume = retry ? cur : resumeGet(it.src + ':' + it.id);
      engine.open(url, resume);
      if (resume && !retry) toast('Melanjutkan dari ' + formatTime(resume) + ' — tekan Merah untuk mulai dari awal');
    } catch (e) {
      events.error(errMsg(e));
    }
    showOsd();
  }

  function go(k) {
    if (k < 0 || k >= items.length) return;
    save();
    i = k;
    forceHtml5 = false;
    start();
  }

  function queueSeek(delta) {
    if (!engine || !dur) return;
    const now = Date.now();
    seekPresses = now - lastSeekAt < 700 ? seekPresses + 1 : 0;
    lastSeekAt = now;
    const step = seekPresses > 12 ? 120 : seekPresses > 6 ? 60 : seekPresses > 2 ? 30 : 10;
    const base = seekTarget !== null ? seekTarget : cur;
    seekTarget = Math.max(0, Math.min(dur - 1, base + delta * step));
    render();
    showOsd();
    clearTimeout(seekTimer);
    seekTimer = setTimeout(() => {
      engine.seek(seekTarget);
      cur = seekTarget;
      seekTarget = null;
      render();
    }, 800);
  }

  function cycleAudio() {
    const t = engine && engine.tracks && engine.tracks();
    if (!t || t.audio.length < 2) return toast('Hanya ada satu trek audio');
    audioIdx = (audioIdx + 1) % t.audio.length;
    engine.selectTrack('AUDIO', t.audio[audioIdx].index);
    toast('Audio: ' + t.audio[audioIdx].label);
  }

  // ---------------------------------------------------------- subtitle
  function setupSubtitles(it) {
    subLoadSeq++;
    extCues = null; subOffset = 0;
    extSubs = isAudio ? [] : matchSubtitles(it, subFiles, items.length);
    subSel = { type: 'auto' };
    applySubSize();
    if (extSubs.length) selectSub({ type: 'ext', idx: 0 }, true);
  }

  /** Pilihan subtitle: eksternal, tertanam (bila mesin mendukung), lalu mati. */
  function subOptions() {
    const opts = extSubs.map((s, k) => ({ type: 'ext', idx: k, label: s.label }));
    const t = engine && engine.tracks && engine.tracks();
    if (t) t.text.forEach((tr, k) => opts.push({ type: 'emb', idx: k, index: tr.index, label: tr.label + ' (tertanam)' }));
    opts.push({ type: 'off', label: 'Mati' });
    return opts;
  }

  function sameSel(a, b) { return a.type === b.type && (a.idx === undefined || a.idx === b.idx); }

  async function selectSub(sel, quiet) {
    // Menu lama bisa masih terbuka setelah pindah video: abaikan pilihan yang sudah tidak ada.
    if (sel.type === 'ext' && !extSubs[sel.idx]) return;
    subSel = sel;
    subtitle.innerHTML = ''; subHtml = '';
    if (sel.type === 'emb') {
      extCues = null;
      if (engine && engine.silentSubtitle) engine.silentSubtitle(false);
      if (engine && engine.selectTrack) engine.selectTrack('TEXT', sel.index);
      if (!quiet) toast('Subtitle: ' + sel.label);
      return;
    }
    if (engine && engine.silentSubtitle) engine.silentSubtitle(true);
    if (sel.type === 'off') { extCues = null; if (!quiet) toast('Subtitle: mati'); return; }
    // eksternal
    const s = extSubs[sel.idx];
    const seq = ++subLoadSeq;
    extCues = null;
    try {
      const cues = await loadSubtitle(s.item);
      if (seq !== subLoadSeq || closed) return;
      extCues = cues;
      toast('Subtitle: ' + s.label);
    } catch (e) {
      if (seq !== subLoadSeq || closed) return;
      toast('Gagal memuat subtitle ' + s.item.name + ': ' + errMsg(e), { error: true });
    }
  }

  function cycleSubtitle() {
    const opts = subOptions();
    if (opts.length === 1) return toast('Tidak ada subtitle untuk video ini');
    const k = opts.findIndex(o => sameSel(o, subSel));
    // Dari 'auto' (tertanam bawaan): mulai dari pilihan pertama
    selectSub(opts[k < 0 ? 0 : (k + 1) % opts.length]);
  }

  function shiftSub(delta) {
    subOffset = Math.round((subOffset + delta) * 10) / 10;
    toast('Geser subtitle: ' + (subOffset > 0 ? '+' : '') + subOffset.toFixed(1).replace('.', ',') + ' dtk' +
      (subOffset > 0 ? ' (lebih lambat)' : subOffset < 0 ? ' (lebih awal)' : ''));
    subHtml = null; // paksa render ulang
  }

  const SIZES = [['s', 'Kecil'], ['m', 'Sedang'], ['l', 'Besar'], ['xl', 'Sangat besar']];
  function applySubSize() {
    const v = settings.get('subtitleSize') || 'm';
    SIZES.forEach(([k]) => subtitle.classList.toggle('size-' + k, k === v));
  }

  function subMenu() {
    if (isAudio) return showOsd();
    const opts = subOptions();
    const sizeNow = settings.get('subtitleSize') || 'm';
    const sizeLabel = (SIZES.find(x => x[0] === sizeNow) || SIZES[1])[1];
    const offLabel = (subOffset > 0 ? '+' : '') + subOffset.toFixed(1).replace('.', ',') + ' dtk';
    menu('Subtitle', [
      ...opts.map(o => ({ label: (sameSel(o, subSel) ? '✓  ' : '     ') + o.label, action: () => selectSub(o) })),
      extCues ? { label: 'Muncul lebih awal (−0,5 dtk)', hint: offLabel, action: () => { shiftSub(-0.5); subMenu(); } } : null,
      extCues ? { label: 'Muncul lebih lambat (+0,5 dtk)', hint: offLabel, action: () => { shiftSub(0.5); subMenu(); } } : null,
      extCues && subOffset ? { label: 'Kembalikan waktu semula', action: () => shiftSub(-subOffset) } : null,
      { label: 'Ukuran teks', hint: sizeLabel, action: () => {
        const k = SIZES.findIndex(x => x[0] === sizeNow);
        settings.set('subtitleSize', SIZES[(k + 1) % SIZES.length][0]);
        applySubSize(); subMenu();
      } },
    ], subFiles.length || opts.length > 1 ? null : 'Letakkan file .srt bernama sama dengan video di folder yang sama, mis. Film.mkv + Film.srt atau Film.id.srt');
  }

  // Render subtitle eksternal; waktu diinterpolasi di antara laporan mesin.
  const subTimer = setInterval(() => {
    if (closed) { clearInterval(subTimer); return; }
    if (!extCues || subSel.type !== 'ext') return;
    let t = lastT;
    if (engine && !engine.paused() && lastAt) t += Math.min(1.5, (Date.now() - lastAt) / 1000);
    if (seekTarget !== null) t = seekTarget;
    const html = cuesAt(extCues, t - subOffset).map(c => c.html).join('<br>');
    if (html !== subHtml) { subHtml = html; subtitle.innerHTML = html; }
  }, 100);

  /** Menu pemutar (tahan OK): pengganti tombol Kembali yang rusak, dll. */
  function playerMenu() {
    menu(items[i] ? items[i].name : 'Pemutar', [
      { label: 'Kembali ke folder', icon: ICONS.back, action: () => close() },
      { label: engine && engine.paused() ? 'Putar' : 'Jeda', action: () => { if (engine) engine.toggle(); showOsd(); } },
      !isAudio ? { label: 'Subtitle…', action: () => subMenu() } : null,
      !isAudio ? { label: 'Ganti trek audio', action: () => cycleAudio() } : null,
      { label: 'Putar dari awal', action: () => { if (engine) { engine.seek(0); cur = 0; render(); } } },
      i + 1 < items.length ? { label: (isAudio ? 'Lagu' : 'Video') + ' berikutnya', action: () => go(i + 1) } : null,
      i > 0 ? { label: (isAudio ? 'Lagu' : 'Video') + ' sebelumnya', action: () => go(i - 1) } : null,
    ]);
  }

  function close() {
    if (closed) return;
    closed = true;
    save();
    clearTimeout(osdTimer); clearTimeout(seekTimer); clearInterval(subTimer);
    if (engine) engine.destroy();
    document.removeEventListener('visibilitychange', onVis);
    document.body.classList.remove('avplaying');
    popLayer(layer);
    root.remove();
  }

  const layer = pushLayer({
    root,
    onKey(a) {
      switch (a) {
        case 'enter': case 'playpause': if (engine) engine.toggle(); showOsd(); break;
        case 'play': if (engine) engine.play(); showOsd(); break;
        case 'pause': if (engine) engine.pause(); break;
        case 'left': case 'rw': queueSeek(a === 'rw' ? -3 : -1); break;
        case 'right': case 'ff': queueSeek(a === 'ff' ? 3 : 1); break;
        case 'up': case 'prev': go(i - 1); break;
        case 'down': case 'next': go(i + 1); break;
        case 'red': if (engine) { engine.seek(0); cur = 0; render(); toast('Diputar dari awal'); } break;
        case 'green': cycleSubtitle(); break;
        case 'blue': cycleAudio(); break;
        case 'yellow': subMenu(); break;
        case 'menu': playerMenu(); break;
        case 'info': showOsd(); break;
        case 'back': case 'stop':
          if (a === 'back' && seekTarget !== null) { clearTimeout(seekTimer); seekTarget = null; render(); break; }
          close(); break;
      }
      return true;
    },
  });

  // Klik pada progress bar (pointer)
  bar.addEventListener('click', e => {
    const r = bar.getBoundingClientRect();
    if (engine && dur) engine.seek(((e.clientX - r.left) / r.width) * dur);
  });
  root.addEventListener('click', e => { if (e.target === root || e.target === stage) { if (engine) engine.toggle(); showOsd(); } });

  // Simpan posisi berkala & saat aplikasi disembunyikan
  const saver = setInterval(() => { if (closed) clearInterval(saver); else save(); }, 15000);
  const onVis = () => { if (document.hidden && !closed && engine) { engine.pause(); save(); } };
  document.addEventListener('visibilitychange', onVis);

  start();
}

// Galeri: lihat gambar dalam folder, geser kiri/kanan, zoom, putar, slideshow.
import { h, clear, formatSize, formatDate, errMsg } from '../util.js';
import { pushLayer, popLayer } from '../nav.js';
import { toast, menu } from '../ui/dialogs.js';
import { ICONS } from '../filetypes.js';
import { settings } from '../settings.js';
import { screenSize } from '../platform.js';
import * as drive from '../drive.js';
import * as localfs from '../localfs.js';

const cache = new Map(); // id -> objectURL / url

async function srcFor(item, wantOriginal) {
  const key = item.src + ':' + item.id + (wantOriginal ? ':o' : '');
  if (cache.has(key)) return cache.get(key);
  let url;
  if (item.src === 'local') {
    url = item.uri;
  } else {
    const isGif = /gif$/i.test(item.mime || '');
    const { w, h: hh } = screenSize();
    const px = Math.round(Math.max(w, hh) * (window.devicePixelRatio || 1));
    if (!wantOriginal && !isGif && settings.get('imageQuality') === 'preview' && item.thumb) {
      url = drive.sizedThumb(item.thumb, Math.min(px, 2560));
    } else {
      url = URL.createObjectURL(await drive.blob(item));
    }
  }
  cache.set(key, url);
  if (cache.size > 40) {
    const [k, v] = cache.entries().next().value;
    if (v.indexOf('blob:') === 0) URL.revokeObjectURL(v);
    cache.delete(k);
  }
  return url;
}

export function openGallery(items, index) {
  let i = index;
  let zoom = 1, rot = 0, panX = 0, panY = 0;
  let slideshow = null;
  let osdTimer = null;
  let token = 0;

  const img = h('img', { class: 'gal-img', alt: '' });
  const spinner = h('div', { class: 'spinner gal-spinner' });
  const err = h('div', { class: 'gal-error' });
  const title = h('div', { class: 'gal-title' });
  const meta = h('div', { class: 'gal-meta' });
  const counter = h('div', { class: 'gal-counter' });
  const strip = h('div', { class: 'gal-strip' });
  const hint = h('div', { class: 'gal-hint' },
    '◀ ▶ geser   ▲ zoom   OK info   ', h('b', { class: 'k-yellow' }, '■'), ' slideshow   ',
    h('b', { class: 'k-red' }, '■'), ' putar   ', h('b', { class: 'k-green' }, '■'), ' kualitas asli   Tahan OK = menu / kembali');
  const backBtn = h('button', { class: 'v-back focusable', onclick: e => { e.stopPropagation(); close(); } },
    h('span', { html: ICONS.back }), h('span', null, 'Kembali'));
  const osd = h('div', { class: 'gal-osd' }, backBtn, h('div', { class: 'gal-top' }, title, counter), meta, strip, hint);
  const root = h('div', { class: 'viewer gallery' }, img, spinner, err, osd);
  document.body.appendChild(root);

  // Filmstrip thumbnail
  const thumbs = items.map((it, k) => {
    const t = h('div', { class: 'gal-thumb', onclick: () => go(k) });
    if (it.src === 'drive' && it.thumb) t.style.backgroundImage = 'url("' + it.thumb + '")';
    else if (it.src === 'local') t.style.backgroundImage = 'url("' + it.uri + '")';
    strip.appendChild(t);
    return t;
  });

  function applyTransform() {
    img.style.transform = 'translate(' + panX + 'px,' + panY + 'px) rotate(' + rot + 'deg) scale(' + zoom + ')';
  }

  function showOsd() {
    root.classList.add('osd-on');
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => root.classList.remove('osd-on'), 3500);
  }

  async function load(original) {
    const it = items[i];
    const my = ++token;
    zoom = 1; rot = 0; panX = 0; panY = 0; applyTransform();
    title.textContent = it.name;
    counter.textContent = (i + 1) + ' / ' + items.length;
    meta.textContent = [it.width && it.height ? it.width + '×' + it.height : '', formatSize(it.size), formatDate(it.mtime)].filter(Boolean).join('  ·  ');
    thumbs.forEach((t, k) => t.classList.toggle('active', k === i));
    const at = thumbs[i];
    if (at) strip.scrollLeft = at.offsetLeft - strip.clientWidth / 2 + at.clientWidth / 2;
    err.textContent = '';
    spinner.style.display = '';
    img.classList.add('loading');
    try {
      const url = await srcFor(it, original);
      if (my !== token) return;
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('Gagal menampilkan gambar'));
        img.src = url;
      });
    } catch (e) {
      if (my !== token) return;
      // Pratinjau gagal (mis. thumbnail kedaluwarsa) -> coba file asli.
      if (!original && it.src === 'drive') return load(true);
      err.textContent = errMsg(e);
    }
    if (my !== token) return;
    spinner.style.display = 'none';
    img.classList.remove('loading');
    // Preload tetangga
    [i + 1, i - 1].forEach(k => { if (items[k]) srcFor(items[k]).then(u => { const p = new Image(); p.src = u; }).catch(() => {}); });
  }

  function go(k) {
    if (k < 0 || k >= items.length) return;
    i = k;
    load();
    showOsd();
  }

  function toggleSlideshow() {
    if (slideshow) { clearInterval(slideshow); slideshow = null; root.classList.remove('playing'); showOsd(); return; }
    root.classList.add('playing');
    slideshow = setInterval(() => go(i + 1 < items.length ? i + 1 : 0), (settings.get('slideshowSec') || 5) * 1000);
    root.classList.remove('osd-on');
  }

  function close() {
    clearInterval(slideshow);
    clearTimeout(osdTimer);
    token++;
    popLayer(layer);
    root.remove();
    clear(strip);
  }

  const layer = pushLayer({
    root,
    onKey(a) {
      const step = 160;
      if (zoom > 1) {
        // Mode zoom: panah = geser gambar, OK = perbesar lagi, Kembali = reset zoom.
        switch (a) {
          case 'left': panX += step; applyTransform(); return true;
          case 'right': panX -= step; applyTransform(); return true;
          case 'up': panY += step; applyTransform(); return true;
          case 'down': panY -= step; applyTransform(); return true;
          case 'enter': zoom = zoom >= 4 ? 1 : zoom + 1; if (zoom === 1) { panX = 0; panY = 0; } applyTransform(); return true;
          case 'back': zoom = 1; panX = 0; panY = 0; applyTransform(); return true;
        }
      }
      switch (a) {
        case 'left': go(i - 1); break;
        case 'right': go(i + 1); break;
        case 'up': zoom = 2; applyTransform(); toast('Zoom: panah untuk geser, OK perbesar, Kembali untuk reset'); break;
        case 'down': showOsd(); break;
        case 'enter': case 'info': root.classList.contains('osd-on') ? root.classList.remove('osd-on') : showOsd(); break;
        case 'red': rot = (rot + 90) % 360; applyTransform(); break;
        case 'green': load(true); break;
        case 'yellow': case 'play': case 'playpause': case 'pause': toggleSlideshow(); break;
        case 'next': case 'ff': go(i + 1); break;
        case 'prev': case 'rw': go(i - 1); break;
        case 'back': case 'stop': close(); break;
        case 'menu':
          menu(items[i] ? items[i].name : 'Galeri', [
            { label: 'Kembali ke folder', icon: ICONS.back, action: () => close() },
            { label: 'Slideshow mulai/berhenti', action: () => toggleSlideshow() },
            { label: 'Putar 90°', action: () => { rot = (rot + 90) % 360; applyTransform(); } },
            { label: 'Kualitas asli', action: () => load(true) },
          ]);
          break;
      }
      return true;
    },
  });

  // Gestur sentuh/klik sederhana
  let sx = null;
  root.addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
  root.addEventListener('touchend', e => {
    if (sx === null) return;
    const dx = e.changedTouches[0].clientX - sx;
    if (Math.abs(dx) > 50) go(dx < 0 ? i + 1 : i - 1); else showOsd();
    sx = null;
  });
  root.addEventListener('wheel', e => { go(e.deltaY > 0 ? i + 1 : i - 1); });

  load();
  showOsd();
}

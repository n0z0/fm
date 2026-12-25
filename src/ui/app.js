// Shell aplikasi: sidebar sumber, breadcrumb, daftar file, aksi file.
import { h, clear, formatSize, formatDate, errMsg, bus } from '../util.js';
import { focus, current, setGlobalHandler, focusables } from '../nav.js';
import { exitApp, isTizen } from '../platform.js';
import { settings } from '../settings.js';
import { isSignedIn, account, signOut } from '../auth.js';
import { fileIcon, ICONS, KIND_LABEL, kindColor } from '../filetypes.js';
import * as drive from '../drive.js';
import * as localfs from '../localfs.js';
import { openItem, openWithMenu } from '../opener.js';
import { toast, menu, prompt, confirm, info, busy } from './dialogs.js';
import { showPairing } from './pairing.js';
import { showSettings } from './settings-view.js';
import { showTransfers } from './transfers-view.js';
import * as tx from '../transfers.js';

// ----------------------------------------------------------------- state
let loc = null;            // lokasi aktif
let stack = [];            // riwayat dalam satu sumber (breadcrumb)
let items = [];
let nextToken = null;
let loading = false;
let loadSeq = 0;
let localRoots = [];
let clipboard = null;      // { op: 'copy'|'cut', items: [...] }

// ------------------------------------------------------------------ DOM
const el = {};

export function initApp() {
  el.sidebar = h('nav', { class: 'sidebar' });
  el.crumbs = h('div', { class: 'crumbs' });
  el.count = h('div', { class: 'count' });
  el.acct = h('div', { class: 'acct' });
  el.txBadge = h('button', { class: 'tb-btn focusable tx-badge', onclick: () => showTransfers(), title: 'Transfer', html: ICONS.transfer });
  el.list = h('div', { class: 'list' });
  el.empty = h('div', { class: 'empty' });
  el.main = h('main', { class: 'main' },
    h('div', { class: 'toolbar' },
      el.backBtn = h('button', { class: 'tb-btn tb-back focusable', title: 'Kembali ke folder sebelumnya', onclick: () => goBack() },
        h('span', { class: 'tb-ico', html: ICONS.back }), h('span', null, 'Kembali')),
      el.crumbs,
      el.count,
      h('button', { class: 'tb-btn focusable', title: 'Segarkan', html: ICONS.refresh, onclick: () => reload() }),
      h('button', { class: 'tb-btn focusable', title: 'Urutkan', html: ICONS.sort, onclick: () => sortMenu() }),
      el.viewBtn = h('button', { class: 'tb-btn focusable', title: 'Tampilan', onclick: () => toggleView() }),
      h('button', { class: 'tb-btn focusable', title: 'Menu folder', html: ICONS.more, onclick: () => folderMenu() })),
    el.list, el.empty);
  el.hints = h('footer', { class: 'hints' },
    h('span', null, h('b', { class: 'k-red' }, '■'), ' Menu file'),
    h('span', null, h('b', { class: 'k-green' }, '■'), ' Menu folder'),
    h('span', null, h('b', { class: 'k-yellow' }, '■'), ' Grid/Daftar'),
    h('span', null, h('b', { class: 'k-blue' }, '■'), ' Cari'),
    h('span', null, 'Tahan OK = menu'));
  const header = h('header', { class: 'topbar' },
    h('div', { class: 'brand', html: ICONS.drive + '<span>Drive FM</span>' }),
    h('div', { class: 'spacer' }), el.txBadge, el.acct);
  document.getElementById('app').append(header, h('div', { class: 'body' }, el.sidebar, el.main), el.hints);

  el.list.addEventListener('scroll', () => {
    if (el.list.scrollTop + el.list.clientHeight > el.list.scrollHeight - 400) loadMore();
  });

  setGlobalHandler(onGlobalKey);
  bus.on('auth', () => { renderAccount(); renderSidebar(); if (loc && loc.src === 'drive') reload(); });
  bus.on('settings', k => { if (k === 'sort' || k === 'showHidden') reload(); if (k === 'view') applyView(); });
  bus.on('transfers', renderTxBadge);
  bus.on('changed', c => {
    if (!loc) return;
    if ((c.src === 'local' && loc.src === 'local' && (!c.path || c.path === loc.path)) ||
        (c.src === 'drive' && loc.src === 'drive' && (!c.id || c.id === (loc.id || 'root')))) reload(true);
  });

  applyView();
  renderAccount();
  renderTxBadge();
  start();
}

async function start() {
  localRoots = await localfs.roots().catch(() => []);
  renderSidebar();
  if (isSignedIn()) navigate(driveLoc('folder', null, 'Drive Saya'), true);
  else if (localRoots.length) navigate(localLoc(localRoots[0]), true);
  else navigate(driveLoc('folder', null, 'Drive Saya'), true);
}

// ------------------------------------------------------------- locations
function driveLoc(view, id, title, extra) {
  return Object.assign({ src: 'drive', view, id, title }, extra || {});
}
function localLoc(root) {
  return { src: 'local', path: root.id, title: root.name, rootId: root.id };
}
function sameRoot(a, b) {
  if (!a || !b || a.src !== b.src) return false;
  if (a.src === 'local') return a.rootId === b.rootId;
  return a.view === b.view && (a.view !== 'folder' || (a.root || 'root') === (b.root || 'root'));
}

// ---------------------------------------------------------------- sidebar
function sideBtn(label, icon, active, onclick, extra) {
  return h('button', { class: 'side-item focusable' + (active ? ' active' : ''), onclick },
    h('span', { class: 'side-icon', html: icon }), h('span', { class: 'side-label' }, label), extra || null);
}

function renderSidebar() {
  clear(el.sidebar);
  const root = stack[0];
  const isAct = (src, view, rootId) => root && root.src === src && (src === 'local' ? root.rootId === rootId : root.view === view && !root.sharedDriveRoot);
  el.sidebar.append(
    h('div', { class: 'side-head' }, 'Google Drive'),
    sideBtn('Drive Saya', ICONS.drive, isAct('drive', 'folder'), () => navigate(driveLoc('folder', null, 'Drive Saya'), true)),
    sideBtn('Dibagikan', ICONS.shared, isAct('drive', 'shared'), () => navigate(driveLoc('shared', null, 'Dibagikan dengan saya'), true)),
    sideBtn('Berbintang', ICONS.star, isAct('drive', 'starred'), () => navigate(driveLoc('starred', null, 'Berbintang'), true)),
    sideBtn('Terbaru', ICONS.recent, isAct('drive', 'recent'), () => navigate(driveLoc('recent', null, 'Terbaru'), true)),
    sideBtn('Drive Bersama', ICONS.team, isAct('drive', 'drives'), () => navigate(driveLoc('drives', null, 'Drive Bersama'), true)),
    sideBtn('Cari', ICONS.search, isAct('drive', 'search'), () => searchDrive()));
  if (localRoots.length) {
    el.sidebar.append(h('div', { class: 'side-head' }, 'Perangkat'));
    localRoots.forEach(r => el.sidebar.append(sideBtn(r.name, r.icon, isAct('local', null, r.id), () => navigate(localLoc(r), true))));
  } else if (!isTizen) {
    el.sidebar.append(h('div', { class: 'side-head' }, 'Perangkat'), h('div', { class: 'side-note' }, 'File lokal hanya tersedia di perangkat Tizen'));
  }
  el.sidebar.append(
    h('div', { class: 'side-head' }, 'Lainnya'),
    sideBtn('Transfer', ICONS.transfer, false, () => showTransfers()),
    sideBtn('Pengaturan', ICONS.settings, false, () => showSettings()),
    isSignedIn()
      ? sideBtn('Keluar akun', ICONS.user, false, () => logout())
      : sideBtn('Hubungkan Google', ICONS.user, false, () => login()));
}

function renderAccount() {
  clear(el.acct);
  const a = account();
  if (a) {
    el.acct.append(h('span', { class: 'acct-dot' }, (a.name || a.email || '?').charAt(0).toUpperCase()), h('span', { class: 'acct-mail' }, a.email || a.name));
  } else {
    el.acct.append(h('button', { class: 'btn primary focusable small', onclick: () => login() }, 'Hubungkan Google Drive'));
  }
}

function renderTxBadge() {
  const n = tx.activeCount();
  el.txBadge.classList.toggle('busy', n > 0);
  el.txBadge.setAttribute('data-count', n ? String(n) : '');
}

async function login() {
  const ok = await showPairing();
  if (ok) navigate(driveLoc('folder', null, 'Drive Saya'), true);
}

async function logout() {
  if (await confirm('Keluar dari Google?', 'Akses aplikasi ke Google Drive akan dicabut dari perangkat ini.', 'Keluar', true)) {
    signOut();
    toast('Sudah keluar');
  }
}

// ------------------------------------------------------------ navigation
function navigate(newLoc, reset) {
  if (reset) stack = [newLoc];
  else stack.push(newLoc);
  loc = newLoc;
  renderSidebar();
  renderCrumbs();
  reload();
}

function goBack() {
  if (stack.length > 1) {
    const from = stack.pop();
    loc = stack[stack.length - 1];
    renderCrumbs();
    reload(false, from);
    return true;
  }
  return false;
}

function renderCrumbs() {
  if (el.backBtn) el.backBtn.classList.toggle('dim', stack.length <= 1);
  clear(el.crumbs);
  stack.forEach((l, k) => {
    if (k) el.crumbs.append(h('span', { class: 'crumb-sep' }, '›'));
    el.crumbs.append(h('span', { class: 'crumb' + (k === stack.length - 1 ? ' cur' : '') }, l.title));
  });
}

async function reload(keepFocus, focusItem) {
  const seq = ++loadSeq;
  const prevFocusId = keepFocus && current() && current().dataset && current().dataset.idx ? (items[+current().dataset.idx] || {}).id : null;
  items = [];
  nextToken = null;
  clear(el.list);
  el.empty.style.display = 'none';
  el.count.textContent = '';

  if (loc.src === 'drive' && !isSignedIn()) {
    showEmpty('Google Drive belum terhubung', 'Hubungkan akun Google untuk menjelajah dan memutar file Drive langsung di sini.', 'Hubungkan sekarang', login);
    return;
  }
  loading = true;
  el.list.classList.add('loading');
  try {
    const r = loc.src === 'drive' ? await drive.list(loc) : await localfs.list(loc.path);
    if (seq !== loadSeq) return;
    items = r.items;
    nextToken = r.next;
    renderItems(0);
    if (!items.length) showEmpty('Folder kosong', loc.view === 'search' ? 'Tidak ada hasil untuk "' + loc.query + '".' : 'Tidak ada file di sini.');
    // Fokus: item yang sebelumnya dibuka / item pertama
    const want = focusItem ? focusItem.id : prevFocusId;
    const idx = want ? items.findIndex(x => x.id === want || x.path === want) : -1;
    const target = el.list.children[idx >= 0 ? idx : 0];
    if (target && !isInModal()) focus(target);
    else if (!items.length && !isInModal()) focusFirstInMain();
  } catch (e) {
    if (seq !== loadSeq) return;
    if (e && e.scope) {
      showEmpty('Izin Drive belum diberikan', errMsg(e), 'Login ulang', () => { signOut(); login(); });
    } else {
      showEmpty('Gagal memuat', errMsg(e), 'Coba lagi', () => reload());
    }
  } finally {
    if (seq === loadSeq) { loading = false; el.list.classList.remove('loading'); updateCount(); }
  }
}

function isInModal() {
  return !!document.querySelector('.modal-overlay, .viewer');
}

function focusFirstInMain() {
  const f = focusables(el.main)[0];
  if (f) focus(f);
}

function showEmpty(title, msg, btnLabel, action) {
  clear(el.empty).append(h('div', { class: 'empty-t' }, title), h('div', { class: 'empty-m' }, msg),
    btnLabel ? h('button', { class: 'btn primary focusable', onclick: action }, btnLabel) : null);
  el.empty.style.display = '';
  if (btnLabel && !isInModal()) setTimeout(() => focus(el.empty.querySelector('button')), 0);
}

async function loadMore() {
  if (loading || !nextToken || loc.src !== 'drive') return;
  loading = true;
  const seq = loadSeq;
  try {
    const r = await drive.list(loc, nextToken);
    if (seq !== loadSeq) return;
    const start = items.length;
    items = items.concat(r.items);
    nextToken = r.next;
    renderItems(start);
  } catch (e) {
    toast('Gagal memuat lagi: ' + errMsg(e), { error: true });
  } finally {
    loading = false;
    updateCount();
  }
}

function updateCount() {
  el.count.textContent = items.length ? items.length + (nextToken ? '+' : '') + ' item' : '';
}

// ------------------------------------------------------------------ list
let thumbObserver = null;
function observeThumb(node) {
  if (!('IntersectionObserver' in window)) { loadThumb(node); return; }
  if (!thumbObserver) {
    thumbObserver = new IntersectionObserver(entries => {
      entries.forEach(en => { if (en.isIntersecting) { thumbObserver.unobserve(en.target); loadThumb(en.target); } });
    }, { root: el.list, rootMargin: '300px' });
  }
  thumbObserver.observe(node);
}

function loadThumb(node) {
  const url = node.getAttribute('data-thumb');
  if (!url) return;
  const img = new Image();
  img.onload = () => { node.style.backgroundImage = 'url("' + url + '")'; node.classList.add('has-thumb'); };
  img.src = url;
}

function renderItems(from) {
  const frag = document.createDocumentFragment();
  for (let k = from; k < items.length; k++) frag.appendChild(renderItem(items[k], k));
  el.list.appendChild(frag);
}

function renderItem(it, idx) {
  const thumbUrl = it.src === 'drive' && it.thumb ? drive.sizedThumb(it.thumb, 400)
    : it.src === 'local' && it.kind === 'image' && (it.size || 0) < 8 * 1024 * 1024 ? it.uri : null;
  const icon = h('div', { class: 'it-icon', html: fileIcon(it.kind) });
  const thumb = h('div', { class: 'it-thumb', 'data-thumb': thumbUrl || '' }, icon,
    it.kind === 'video' ? h('div', { class: 'it-play' }, '▶') : null,
    it.duration ? h('div', { class: 'it-dur' }, fmtDur(it.duration)) : null);
  if (thumbUrl) observeThumb(thumb);
  const meta = it.isDir ? (it.sharedDrive ? 'Drive bersama' : 'Folder')
    : [formatSize(it.size), formatDate(it.mtime)].filter(Boolean).join(' · ') || KIND_LABEL[it.kind];
  const node = h('div', {
    class: 'item focusable kind-' + it.kind,
    tabindex: '-1',
    dataset: { idx: String(idx) },
    style: { '--kc': kindColor(it.kind) },
    onclick: () => activate(it),
  },
  thumb,
  h('div', { class: 'it-text' },
    h('div', { class: 'it-name' }, it.starred ? h('span', { class: 'it-star', html: ICONS.star }) : null, it.name),
    h('div', { class: 'it-meta' }, meta)),
  h('div', { class: 'it-size' }, it.isDir ? '' : formatSize(it.size)),
  h('div', { class: 'it-date' }, formatDate(it.mtime)));
  node.addEventListener('itemmenu', e => { e.stopPropagation(); itemMenu(it); });
  node.addEventListener('focus', () => { if (idx > items.length - 15) loadMore(); });
  return node;
}

function fmtDur(ms) {
  const s = Math.round(ms / 1000), m = Math.floor(s / 60);
  return m >= 60 ? Math.floor(m / 60) + ':' + pad(m % 60) + ':' + pad(s % 60) : m + ':' + pad(s % 60);
}
function pad(n) { return (n < 10 ? '0' : '') + n; }

function applyView() {
  const v = settings.get('view');
  el.list.className = 'list view-' + v;
  el.viewBtn.innerHTML = v === 'grid' ? ICONS.list : ICONS.grid;
}

function toggleView() {
  settings.set('view', settings.get('view') === 'grid' ? 'list' : 'grid');
  const c = current();
  if (c) focus(c);
}

// ---------------------------------------------------------------- actions
function activate(it) {
  if (it.isDir) {
    if (it.src === 'drive') {
      navigate(driveLoc('folder', it.id, it.name, { driveId: it.sharedDrive ? it.id : (it.driveId || loc.driveId), sharedDriveRoot: it.sharedDrive }));
    } else {
      navigate({ src: 'local', path: it.path, title: it.name, rootId: loc.rootId });
    }
    return;
  }
  openItem(it, items).catch(e => toast(errMsg(e), { error: true }));
}

function currentItem() {
  const c = current();
  if (c && c.dataset && c.dataset.idx !== undefined && el.list.contains(c)) return items[+c.dataset.idx];
  return null;
}

function canWriteHere() {
  if (loc.src === 'local') return true;
  return loc.view === 'folder';
}

function folderTarget() {
  // Folder tujuan untuk lokasi saat ini
  return loc.src === 'local' ? { src: 'local', path: loc.path } : { src: 'drive', id: loc.id || 'root' };
}

function itemMenu(it) {
  const isDrive = it.src === 'drive';
  const acts = [
    stack.length > 1 ? { label: 'Kembali ke folder sebelumnya', icon: ICONS.back, action: () => goBack() } : null,
    { label: it.isDir ? 'Buka folder' : 'Buka', action: () => activate(it) },
    !it.isDir ? { label: 'Buka dengan…', action: () => openWithMenu(it, null, items) } : null,
    isDrive && !it.isDir ? { label: 'Unduh ke perangkat', icon: ICONS.download, action: () => downloadItem(it) } : null,
    !isDrive && !it.isDir && isSignedIn() ? { label: 'Unggah ke Drive Saya', icon: ICONS.drive, action: () => uploadItems([it], 'root') } : null,
    !it.sharedDrive ? { label: 'Salin', action: () => setClipboard('copy', it) } : null,
    !it.sharedDrive && (it.caps.canTrash !== false) ? { label: 'Potong (pindahkan)', action: () => setClipboard('cut', it) } : null,
    it.isDir && clipboard ? { label: 'Tempel ke folder ini', action: () => paste(it.src === 'local' ? { src: 'local', path: it.path } : { src: 'drive', id: it.id }) } : null,
    it.caps.canRename !== false && !it.sharedDrive ? { label: 'Ganti nama', action: () => renameItem(it) } : null,
    isDrive && !it.sharedDrive ? { label: it.starred ? 'Hapus bintang' : 'Beri bintang', icon: ICONS.star, action: () => toggleStar(it) } : null,
    { label: 'Info', action: () => showInfo(it) },
    it.caps.canTrash !== false && !it.sharedDrive ? { label: isDrive ? 'Pindahkan ke sampah' : 'Hapus', danger: true, action: () => deleteItem(it) } : null,
  ];
  menu(it.name, acts, KIND_LABEL[it.kind] + (it.size ? ' · ' + formatSize(it.size) : ''));
}

function folderMenu() {
  menu(loc.title, [
    stack.length > 1 ? { label: 'Kembali ke folder sebelumnya', icon: ICONS.back, action: () => goBack() } : null,
    canWriteHere() ? { label: 'Folder baru', action: () => newFolder() } : null,
    clipboard && canWriteHere() ? { label: 'Tempel di sini (' + clipboard.items.length + ' item)', action: () => paste(folderTarget()) } : null,
    clipboard ? { label: 'Kosongkan clipboard', action: () => { clipboard = null; toast('Clipboard dikosongkan'); } } : null,
    loc.src === 'drive' && loc.view === 'folder' && localRoots.length ? { label: 'Unggah file dari perangkat ke sini…', action: () => toast('Pilih file di bagian Perangkat → Salin, lalu kembali ke sini dan pilih Tempel', { duration: 6000 }) } : null,
    { label: 'Segarkan', action: () => reload(true) },
    { label: 'Urutkan…', action: () => sortMenu() },
    { label: settings.get('view') === 'grid' ? 'Tampilan daftar' : 'Tampilan grid', action: () => toggleView() },
    loc.src === 'local' ? { label: settings.get('showHidden') ? 'Sembunyikan file tersembunyi' : 'Tampilkan file tersembunyi', action: () => settings.set('showHidden', !settings.get('showHidden')) } : null,
    { label: 'Cari di Google Drive', action: () => searchDrive() },
  ]);
}

function sortMenu() {
  const s = settings.get('sort');
  const mk = (k, label) => ({ label: (s === k ? '● ' : '○ ') + label, action: () => settings.set('sort', k) });
  menu('Urutkan berdasarkan', [mk('name', 'Nama'), mk('modified', 'Terakhir diubah'), mk('size', 'Ukuran')]);
}

async function searchDrive() {
  if (!isSignedIn()) return login();
  const q = await prompt('Cari di Google Drive', loc && loc.view === 'search' ? loc.query : '', { placeholder: 'Nama file atau isi dokumen…', okLabel: 'Cari' });
  if (!q) return;
  navigate(driveLoc('search', null, 'Cari: ' + q, { query: q }), true);
}

async function newFolder() {
  const name = await prompt('Folder baru', 'Folder baru', { okLabel: 'Buat' });
  if (!name) return;
  try {
    if (loc.src === 'drive') await drive.mkdir(loc.id || 'root', name);
    else await localfs.mkdir(loc.path, name);
    toast('Folder dibuat');
    reload(true);
  } catch (e) { toast('Gagal: ' + errMsg(e), { error: true }); }
}

async function renameItem(it) {
  const name = await prompt('Ganti nama', it.name, { okLabel: 'Simpan' });
  if (!name || name === it.name) return;
  try {
    if (it.src === 'drive') await drive.rename(it, name);
    else await localfs.rename(it, name);
    toast('Nama diubah');
    reload(true);
  } catch (e) { toast('Gagal: ' + errMsg(e), { error: true }); }
}

async function deleteItem(it) {
  const isDrive = it.src === 'drive';
  const ok = await confirm(isDrive ? 'Pindahkan ke sampah?' : 'Hapus permanen?',
    '"' + it.name + '"' + (isDrive ? ' akan dipindahkan ke sampah Google Drive.' : (it.isDir ? ' beserta seluruh isinya' : '') + ' akan dihapus dari perangkat.'),
    isDrive ? 'Pindahkan' : 'Hapus', true);
  if (!ok) return;
  try {
    if (isDrive) await drive.trash(it);
    else await localfs.remove(it);
    toast('Dihapus');
    reload(true);
  } catch (e) { toast('Gagal: ' + errMsg(e), { error: true }); }
}

async function toggleStar(it) {
  try {
    await drive.setStar(it, !it.starred);
    it.starred = !it.starred;
    toast(it.starred ? 'Diberi bintang' : 'Bintang dihapus');
    reload(true);
  } catch (e) { toast('Gagal: ' + errMsg(e), { error: true }); }
}

async function chooseLocalDest() {
  if (!localRoots.length) {
    if (!isTizen) return 'downloads';
    throw new Error('Tidak ada penyimpanan lokal yang bisa ditulisi');
  }
  if (localRoots.length === 1) return localRoots[0].id;
  return new Promise(resolve => {
    menu('Simpan ke…', localRoots.map(r => ({ label: r.name, icon: r.icon, action: () => resolve(r.id) })))
      .then(chosen => { if (!chosen) resolve(null); });
  });
}

async function downloadItem(it, dest) {
  try {
    dest = dest || await chooseLocalDest();
    if (!dest) return;
    toast('Mengunduh "' + it.name + '"…');
    await tx.download(it, dest);
    toast('Selesai diunduh: ' + it.name);
  } catch (e) { toast('Unduhan gagal: ' + errMsg(e), { error: true }); }
}

async function uploadItems(list, parentId) {
  for (const it of list) {
    if (it.isDir) { toast('Unggah folder belum didukung: ' + it.name, { error: true }); continue; }
    try {
      toast('Mengunggah "' + it.name + '"…');
      await tx.upload(it, parentId);
      toast('Terunggah: ' + it.name);
    } catch (e) { toast('Unggah gagal: ' + errMsg(e), { error: true }); }
  }
}

function setClipboard(op, it) {
  clipboard = { op, items: [it] };
  toast((op === 'copy' ? 'Disalin' : 'Dipotong') + ': ' + it.name + ' — buka folder tujuan, lalu Hijau → Tempel');
}

async function paste(dest) {
  if (!clipboard) return;
  const { op, items: list } = clipboard;
  if (op === 'cut') clipboard = null;
  for (const it of list) {
    try {
      if (it.src === 'local' && dest.src === 'local') {
        await tx.task(it.name, 'copy', () => op === 'cut' ? localfs.moveTo(it, dest.path) : localfs.copyTo(it, dest.path));
      } else if (it.src === 'drive' && dest.src === 'drive') {
        if (it.isDir && op === 'copy') throw new Error('Google Drive tidak mendukung menyalin folder');
        await tx.task(it.name, 'copy', () => op === 'cut' ? drive.moveTo(it, dest.id) : drive.copy(it, dest.id));
      } else if (it.src === 'local' && dest.src === 'drive') {
        await uploadItems([it], dest.id);
        if (op === 'cut' && !it.isDir) await localfs.remove(it);
      } else if (it.src === 'drive' && dest.src === 'local') {
        if (it.isDir) throw new Error('Unduh folder belum didukung');
        await downloadItem(it, dest.path);
      }
    } catch (e) {
      toast('Gagal "' + it.name + '": ' + errMsg(e), { error: true });
    }
  }
  toast('Selesai');
  reload(true);
}

function showInfo(it) {
  info(it.name, [
    ['Jenis', KIND_LABEL[it.kind] + (it.mime && it.mime !== 'folder' ? ' (' + it.mime + ')' : '')],
    ['Ukuran', formatSize(it.size)],
    ['Diubah', it.mtime ? new Date(it.mtime).toLocaleString() : ''],
    ['Resolusi', it.width && it.height ? it.width + ' × ' + it.height : ''],
    ['Durasi', it.duration ? fmtDur(it.duration) : ''],
    ['Pemilik', it.owner],
    ['Lokasi', it.src === 'local' ? it.path : 'Google Drive' + (it.shortcut ? ' (pintasan)' : '')],
  ]);
}

// ---------------------------------------------------------------- keys
let exitAsk = 0;
function onGlobalKey(a) {
  switch (a) {
    case 'red': case 'menu': {
      const it = currentItem();
      if (it) itemMenu(it); else folderMenu();
      return true;
    }
    case 'green': folderMenu(); return true;
    case 'yellow': toggleView(); return true;
    case 'blue': searchDrive(); return true;
    case 'back': {
      // Dari sidebar/toolbar -> kembali ke daftar; lalu naik folder; lalu konfirmasi keluar.
      const c = current();
      if (c && !el.list.contains(c) && el.list.firstChild) { focus(el.list.firstChild); return true; }
      if (goBack()) return true;
      if (Date.now() - exitAsk < 2500) { exitApp(); return true; }
      exitAsk = Date.now();
      toast('Tekan Kembali sekali lagi untuk keluar');
      return true;
    }
    case 'left': {
      // Dari kolom paling kiri daftar -> sidebar item aktif
      const c = current();
      if (c && el.list.contains(c)) {
        const r = c.getBoundingClientRect(), lr = el.list.getBoundingClientRect();
        if (r.left - lr.left < 40) {
          const act = el.sidebar.querySelector('.side-item.active') || el.sidebar.querySelector('.side-item');
          if (act) { focus(act); return true; }
        }
      }
      return false;
    }
    case 'next': if (el.list.contains(current())) { el.list.scrollTop += el.list.clientHeight; focusNearestVisible(); } return true;
    case 'prev': if (el.list.contains(current())) { el.list.scrollTop -= el.list.clientHeight; focusNearestVisible(); } return true;
  }
  return false;
}

function focusNearestVisible() {
  const lr = el.list.getBoundingClientRect();
  const kids = el.list.children;
  for (let k = 0; k < kids.length; k++) {
    const r = kids[k].getBoundingClientRect();
    if (r.top >= lr.top) { focus(kids[k]); return; }
  }
}


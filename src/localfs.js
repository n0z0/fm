// Akses file lokal perangkat lewat Tizen Filesystem API.
import { isTizen } from './platform.js';
import { kindOf, mimeFromName, ICONS } from './filetypes.js';
import { tz, extOf } from './util.js';
import { settings } from './settings.js';

export const available = isTizen && !!(window.tizen && tizen.filesystem);

const VIRTUAL_ROOTS = [
  { id: 'downloads', name: 'Unduhan', icon: ICONS.download },
  { id: 'documents', name: 'Dokumen', icon: ICONS.doc },
  { id: 'images', name: 'Gambar', icon: ICONS.image },
  { id: 'videos', name: 'Video', icon: ICONS.video },
  { id: 'music', name: 'Musik', icon: ICONS.music },
];

function resolve(path, mode) {
  return tz((ok, err) => tizen.filesystem.resolve(path, ok, err, mode || 'r'));
}

/** Daftar root yang tersedia di perangkat ini (termasuk USB/SD). */
export async function roots() {
  if (!available) return [];
  const out = [];
  for (const r of VIRTUAL_ROOTS) {
    try { await resolve(r.id); out.push({ id: r.id, name: r.name, icon: r.icon, removable: false }); } catch (e) { /* tidak ada */ }
  }
  try {
    const storages = await tz((ok, err) => tizen.filesystem.listStorages(ok, err));
    let n = 1;
    for (const s of storages) {
      if (s.type === 'EXTERNAL' && s.state === 'MOUNTED') {
        try {
          await resolve(s.label);
          out.push({ id: s.label, name: storageName(s.label, n++), icon: ICONS.usb, removable: true });
        } catch (e) { /* belum bisa diakses */ }
      }
    }
  } catch (e) { /* listStorages tidak didukung */ }
  return out;
}

function storageName(label, n) {
  if (/sdcard/i.test(label)) return 'Kartu SD';
  if (/usb/i.test(label)) return 'USB ' + n;
  return 'Penyimpanan ' + n;
}

function toItem(f) {
  const isDir = f.isDirectory;
  const mime = isDir ? 'folder' : mimeFromName(f.name);
  const fullPath = f.fullPath;
  return {
    src: 'local',
    id: fullPath,
    path: fullPath,
    parentPath: fullPath.slice(0, fullPath.lastIndexOf('/')),
    name: f.name,
    isDir,
    mime,
    kind: kindOf(mime, f.name, isDir),
    size: isDir ? undefined : f.fileSize,
    mtime: f.modified ? f.modified.getTime() : undefined,
    uri: f.toURI(),
    caps: { canRename: true, canTrash: true, canAddChildren: isDir },
  };
}

const SORTERS = {
  name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  modified: (a, b) => (b.mtime || 0) - (a.mtime || 0),
  size: (a, b) => (b.size || 0) - (a.size || 0),
};

export async function list(path) {
  const dir = await resolve(path);
  const files = await tz((ok, err) => dir.listFiles(ok, err));
  const showHidden = settings.get('showHidden');
  const sorter = SORTERS[settings.get('sort')] || SORTERS.name;
  const items = files.filter(f => showHidden || f.name.charAt(0) !== '.').map(toItem);
  items.sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : sorter(a, b)));
  return { items, next: null };
}

/** Baca sebagian file sebagai Blob. */
export async function readChunk(item, offset, size) {
  if (tizen.filesystem.openFile) {
    const fh = tizen.filesystem.openFile(item.path, 'r');
    try {
      if (offset) fh.seek(offset);
      return fh.readBlob(size);
    } finally {
      try { fh.close(); } catch (e) { /* abaikan */ }
    }
  }
  const file = await resolve(item.path);
  const stream = await tz((ok, err) => file.openStream('r', ok, err));
  try {
    stream.position = offset;
    const b64 = stream.readBase64(size);
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: item.mime });
  } finally {
    stream.close();
  }
}

/** Baca seluruh file sebagai Blob (untuk dokumen). */
export async function blob(item) {
  const size = item.size || 0;
  if (size <= 16 * 1024 * 1024) {
    const b = await readChunk(item, 0, size);
    return b.type ? b : new Blob([b], { type: item.mime });
  }
  const parts = [];
  const CH = 4 * 1024 * 1024;
  for (let off = 0; off < size; off += CH) parts.push(await readChunk(item, off, Math.min(CH, size - off)));
  return new Blob(parts, { type: item.mime });
}

export async function mkdir(parentPath, name) {
  const dir = await resolve(parentPath, 'rw');
  return toItem(dir.createDirectory(name));
}

export async function remove(item) {
  const parent = await resolve(item.parentPath, 'rw');
  if (item.isDir) await tz((ok, err) => parent.deleteDirectory(item.path, true, ok, err));
  else await tz((ok, err) => parent.deleteFile(item.path, ok, err));
}

export async function rename(item, name) {
  const parent = await resolve(item.parentPath, 'rw');
  await tz((ok, err) => parent.moveTo(item.path, item.parentPath + '/' + name, false, ok, err));
}

export async function copyTo(item, destDir) {
  const dir = await resolve(destDir, 'rw');
  await tz((ok, err) => dir.copyTo(item.path, destDir + '/' + item.name, false, ok, err));
}

export async function moveTo(item, destDir) {
  const dir = await resolve(destDir, 'rw');
  await tz((ok, err) => dir.moveTo(item.path, destDir + '/' + item.name, false, ok, err));
}

/** Path nyata (untuk tujuan tizen.download). */
export async function realPath(path) {
  const f = await resolve(path);
  return f.toURI().replace(/^file:\/\//, '');
}

export function isImageName(name) {
  return /^(jpe?g|png|gif|bmp|webp)$/.test(extOf(name));
}

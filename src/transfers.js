// Antrian transfer: unduh (Drive -> perangkat), unggah (perangkat -> Drive),
// salin/pindah antar folder.
import { bus, uid, errMsg } from './util.js';
import { isTizen } from './platform.js';
import * as drive from './drive.js';
import * as localfs from './localfs.js';

export const transfers = [];

function add(t) {
  t.id = uid();
  t.progress = 0;
  t.status = 'running';
  transfers.unshift(t);
  if (transfers.length > 50) transfers.pop();
  bus.emit('transfers');
  return t;
}

function update(t, patch) {
  Object.assign(t, patch);
  bus.emit('transfers', t);
}

export function activeCount() {
  return transfers.filter(t => t.status === 'running').length;
}

export function clearFinished() {
  for (let i = transfers.length - 1; i >= 0; i--) if (transfers[i].status !== 'running') transfers.splice(i, 1);
  bus.emit('transfers');
}

/** Unduh file Drive ke folder lokal (path virtual, mis. "downloads"). */
export async function download(item, destPath) {
  const t = add({ kind: 'down', name: item.name, dest: destPath || 'downloads' });
  try {
    const spec = await drive.downloadSpec(item);
    t.name = spec.name;
    if (isTizen && window.tizen && tizen.download) {
      const req = new tizen.DownloadRequest(spec.url, t.dest, spec.name, 'ALL', spec.headers);
      await new Promise((resolve, reject) => {
        const dlId = tizen.download.start(req, {
          onprogress: (id, received, total) => update(t, { progress: total ? received / total : 0, received, total }),
          oncompleted: (id, path) => { update(t, { path }); resolve(); },
          onpaused: () => {},
          oncanceled: () => reject(new Error('Dibatalkan')),
          onfailed: (id, err) => reject(new Error((err && err.message) || 'Unduhan gagal')),
        });
        t.cancel = () => { try { tizen.download.cancel(dlId); } catch (e) { /* */ } };
      });
    } else {
      // Mode browser (pengembangan): unduh via Blob
      const r = await fetch(spec.url, { headers: spec.headers });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const b = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = spec.name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }
    update(t, { status: 'done', progress: 1 });
    bus.emit('changed', { src: 'local', path: t.dest });
  } catch (e) {
    update(t, { status: t.cancelled ? 'cancelled' : 'error', error: errMsg(e) });
    throw e;
  }
  return t;
}

/** Unggah file lokal ke folder Drive. */
export async function upload(item, parentId) {
  const t = add({ kind: 'up', name: item.name, dest: 'Google Drive' });
  t.cancel = () => { t.cancelled = true; };
  try {
    const res = await drive.uploadResumable(
      item.name, item.mime || 'application/octet-stream', item.size || 0, parentId,
      (offset, size) => localfs.readChunk(item, offset, size),
      (sent, total) => update(t, { progress: total ? sent / total : 1, received: sent, total }),
      () => t.cancelled);
    update(t, { status: 'done', progress: 1 });
    bus.emit('changed', { src: 'drive', id: parentId });
    return res;
  } catch (e) {
    update(t, { status: t.cancelled ? 'cancelled' : 'error', error: errMsg(e) });
    throw e;
  }
}

/** Operasi singkat (salin/pindah) yang tetap ditampilkan di daftar transfer. */
export async function task(label, kind, fn) {
  const t = add({ kind, name: label, dest: '' });
  try {
    const r = await fn();
    update(t, { status: 'done', progress: 1 });
    return r;
  } catch (e) {
    update(t, { status: 'error', error: errMsg(e) });
    throw e;
  }
}

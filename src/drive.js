// Klien Google Drive API v3.
import { getAccessToken, getStreamTicket } from './auth.js';
import { settings, relayUrl } from './settings.js';
import { kindOf, G } from './filetypes.js';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FILE_FIELDS = 'id,name,mimeType,size,modifiedTime,viewedByMeTime,thumbnailLink,starred,parents,driveId,' +
  'shortcutDetails(targetId,targetMimeType),videoMediaMetadata(width,height,durationMillis),' +
  'imageMediaMetadata(width,height),owners(displayName,emailAddress),capabilities(canRename,canTrash,canAddChildren,canDownload)';
const LIST_FIELDS = 'nextPageToken,files(' + FILE_FIELDS + ')';

const ORDER = {
  name: 'folder,name_natural',
  modified: 'folder,modifiedTime desc',
  size: 'folder,quotaBytesUsed desc',
};

// Ekspor Google Docs native -> format Office untuk diunduh / dibuka app lain.
export const EXPORT_OFFICE = {
  [G.DOC]: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' },
  [G.SHEET]: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' },
  [G.SLIDE]: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: 'pptx' },
  [G.DRAWING]: { mime: 'image/png', ext: 'png' },
};

// File Office -> tipe Google untuk konversi (pratinjau presisi via export PDF).
const CONVERT_TARGET = {
  doc: G.DOC, sheet: G.SHEET, slide: G.SLIDE,
};

function qs(params) {
  const parts = [];
  for (const k in params) {
    if (params[k] === undefined || params[k] === null || params[k] === '') continue;
    parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
  }
  return parts.length ? '?' + parts.join('&') : '';
}

async function request(url, opts, retried) {
  opts = opts || {};
  const token = await getAccessToken(retried);
  const headers = Object.assign({ Authorization: 'Bearer ' + token }, opts.headers || {});
  const r = await fetch(url, { method: opts.method || 'GET', headers, body: opts.body });
  if (r.status === 401 && !retried) return request(url, opts, true);
  if (!r.ok) {
    let msg = 'HTTP ' + r.status;
    try {
      const j = await r.json();
      if (j.error) msg = j.error.message || msg;
    } catch (e) { /* abaikan */ }
    if (r.status === 403 && /insufficient authentication scope|insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(msg)) {
      msg = 'Akses Google Drive belum diizinkan. Keluar lalu login ulang, dan centang izin Google Drive di layar persetujuan Google.';
    }
    const err = new Error(msg);
    err.status = r.status;
    if (/Akses Google Drive belum diizinkan/.test(msg)) err.scope = true;
    throw err;
  }
  return r;
}

async function api(path, params, opts) {
  const r = await request(API + path + qs(params), opts);
  if (r.status === 204) return null;
  return r.json();
}

/** Ubah objek file Drive menjadi item seragam. */
export function normalize(f) {
  let id = f.id, mime = f.mimeType, shortcut = false;
  if (mime === G.SHORTCUT && f.shortcutDetails) {
    id = f.shortcutDetails.targetId;
    mime = f.shortcutDetails.targetMimeType;
    shortcut = true;
  }
  const isDir = mime === G.FOLDER;
  return {
    src: 'drive',
    id,
    fileId: f.id,
    name: f.name,
    isDir,
    mime,
    kind: kindOf(mime, f.name, isDir),
    size: f.size ? Number(f.size) : undefined,
    mtime: f.modifiedTime ? Date.parse(f.modifiedTime) : undefined,
    thumb: f.thumbnailLink || null,
    starred: !!f.starred,
    shortcut,
    parents: f.parents || [],
    driveId: f.driveId,
    duration: f.videoMediaMetadata && Number(f.videoMediaMetadata.durationMillis) || undefined,
    width: (f.imageMediaMetadata || f.videoMediaMetadata || {}).width,
    height: (f.imageMediaMetadata || f.videoMediaMetadata || {}).height,
    owner: f.owners && f.owners[0] ? f.owners[0].displayName : '',
    caps: f.capabilities || {},
    native: mime.indexOf('application/vnd.google-apps.') === 0 && !isDir,
  };
}

/**
 * Daftar isi sebuah "lokasi" Drive.
 * loc: { view: 'folder'|'shared'|'starred'|'recent'|'search'|'drives', id?, driveId?, query? }
 */
export async function list(loc, pageToken) {
  const sort = settings.get('sort');
  const p = {
    pageSize: 200,
    pageToken,
    fields: LIST_FIELDS,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  };
  const notTrashed = 'trashed = false';
  switch (loc.view) {
    case 'drives': {
      const r = await api('/drives', { pageSize: 100, pageToken, fields: 'nextPageToken,drives(id,name)' });
      return {
        items: (r.drives || []).map(d => ({
          src: 'drive', id: d.id, name: d.name, isDir: true, kind: 'folder', mime: G.FOLDER, driveId: d.id, sharedDrive: true, caps: {},
        })),
        next: r.nextPageToken,
      };
    }
    case 'shared':
      p.q = 'sharedWithMe = true and ' + notTrashed;
      p.orderBy = sort === 'name' ? 'name_natural' : 'sharedWithMeTime desc';
      break;
    case 'starred':
      p.q = 'starred = true and ' + notTrashed;
      p.orderBy = ORDER[sort];
      break;
    case 'recent':
      p.q = "mimeType != '" + G.FOLDER + "' and " + notTrashed;
      p.orderBy = 'viewedByMeTime desc';
      break;
    case 'search': {
      const s = loc.query.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      p.q = "(name contains '" + s + "' or fullText contains '" + s + "') and " + notTrashed;
      break;
    }
    case 'kind': {
      // filter per jenis (mis. semua video di Drive)
      p.q = loc.mimeQuery + ' and ' + notTrashed;
      p.orderBy = 'modifiedTime desc';
      break;
    }
    default: {
      const id = loc.id || 'root';
      p.q = "'" + id + "' in parents and " + notTrashed;
      p.orderBy = ORDER[sort];
      if (loc.driveId) { p.corpora = 'drive'; p.driveId = loc.driveId; }
    }
  }
  const r = await api('/files', p);
  return { items: (r.files || []).map(normalize), next: r.nextPageToken };
}

export async function get(id) {
  return normalize(await api('/files/' + id, { fields: FILE_FIELDS, supportsAllDrives: true }));
}

export async function about() {
  return api('/about', { fields: 'user(displayName,emailAddress,photoLink),storageQuota(limit,usage)' });
}

/** URL media (tanpa header) — untuk <video>, AVPlay, app eksternal. */
export async function streamUrl(item, exportMime) {
  const relay = relayUrl();
  if (settings.get('streamMode') === 'direct' || !relay) {
    const tok = await getAccessToken();
    if (exportMime) return API + '/files/' + item.id + '/export' + qs({ mimeType: exportMime, access_token: tok });
    return API + '/files/' + item.id + qs({ alt: 'media', supportsAllDrives: true, access_token: tok });
  }
  const ticket = await getStreamTicket();
  // Nama file di path membantu pemutar mengenali format (mkv, mp4, ...).
  const safeName = encodeURIComponent(item.name.replace(/[/\\?#]/g, '_'));
  return relay + '/stream/' + item.id + '/' + safeName + qs({ k: ticket, export: exportMime });
}

/** Unduh isi file sebagai Blob (untuk gambar/dokumen). */
export async function blob(item, exportMime) {
  const url = exportMime
    ? API + '/files/' + item.id + '/export' + qs({ mimeType: exportMime })
    : API + '/files/' + item.id + qs({ alt: 'media', supportsAllDrives: true });
  const r = await request(url);
  return r.blob();
}

/** URL + header untuk tizen.download (unduh ke perangkat). */
export async function downloadSpec(item) {
  const tok = await getAccessToken();
  let url, name = item.name;
  if (item.native) {
    const ex = EXPORT_OFFICE[item.mime] || { mime: 'application/pdf', ext: 'pdf' };
    url = API + '/files/' + item.id + '/export' + qs({ mimeType: ex.mime });
    if (!/\.\w+$/.test(name) || name.split('.').pop() !== ex.ext) name += '.' + ex.ext;
  } else {
    url = API + '/files/' + item.id + qs({ alt: 'media', supportsAllDrives: true });
  }
  return { url, name, headers: { Authorization: 'Bearer ' + tok } };
}

/** Ekspor Google Docs/Sheets/Slides ke PDF. */
export function exportPdf(item) {
  return blob(item, 'application/pdf');
}

/**
 * Konversi file Office (docx/pptx/xlsx/doc/ppt/...) ke PDF via Google:
 * salin sebagai dokumen Google -> ekspor PDF -> hapus salinan sementara.
 */
export async function convertToPdf(item) {
  const target = CONVERT_TARGET[item.kind];
  if (!target) throw new Error('Format ini tidak bisa dikonversi');
  const copy = await api('/files/' + item.id + '/copy', { fields: 'id', supportsAllDrives: true }, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '[Drive FM preview] ' + item.name, mimeType: target }),
  });
  try {
    return await blob({ id: copy.id }, 'application/pdf');
  } finally {
    api('/files/' + copy.id, { supportsAllDrives: true }, { method: 'DELETE' }).catch(() => {});
  }
}

/** Unggah Blob lalu konversi ke PDF (untuk file Office lokal). */
export async function convertBlobToPdf(data, name, kind) {
  const target = CONVERT_TARGET[kind];
  if (!target) throw new Error('Format ini tidak bisa dikonversi');
  const meta = { name: '[Drive FM preview] ' + name, mimeType: target };
  const f = await uploadMultipart(data, meta);
  try {
    return await blob({ id: f.id }, 'application/pdf');
  } finally {
    api('/files/' + f.id, {}, { method: 'DELETE' }).catch(() => {});
  }
}

async function uploadMultipart(data, meta) {
  const boundary = 'dfm' + Date.now();
  const body = new Blob([
    '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n',
    '--' + boundary + '\r\nContent-Type: ' + (data.type || 'application/octet-stream') + '\r\n\r\n',
    data,
    '\r\n--' + boundary + '--',
  ]);
  const r = await request(UPLOAD + '/files' + qs({ uploadType: 'multipart', fields: 'id', supportsAllDrives: true }), {
    method: 'POST',
    headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
    body,
  });
  return r.json();
}

export function rename(item, name) {
  return api('/files/' + item.fileId, { supportsAllDrives: true, fields: FILE_FIELDS }, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
  }).then(normalize);
}

export function trash(item) {
  return api('/files/' + item.fileId, { supportsAllDrives: true, fields: 'id' }, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }),
  });
}

export function setStar(item, starred) {
  return api('/files/' + item.fileId, { fields: 'id,starred' }, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ starred }),
  });
}

export function mkdir(parentId, name) {
  return api('/files', { supportsAllDrives: true, fields: FILE_FIELDS }, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: G.FOLDER, parents: [parentId || 'root'] }),
  }).then(normalize);
}

export function copy(item, parentId) {
  return api('/files/' + item.id + '/copy', { supportsAllDrives: true, fields: FILE_FIELDS }, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: item.name, parents: [parentId || 'root'] }),
  }).then(normalize);
}

export async function moveTo(item, parentId) {
  const meta = await api('/files/' + item.fileId, { fields: 'parents', supportsAllDrives: true });
  return api('/files/' + item.fileId, {
    addParents: parentId || 'root',
    removeParents: (meta.parents || []).join(','),
    supportsAllDrives: true,
    fields: FILE_FIELDS,
  }, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(normalize);
}

/**
 * Unggah resumable. readChunk(offset, size) -> Promise<Blob>.
 * onProgress(sent, total). Mengembalikan item Drive.
 */
export async function uploadResumable(name, mime, total, parentId, readChunk, onProgress, isCancelled) {
  const init = await request(UPLOAD + '/files' + qs({ uploadType: 'resumable', supportsAllDrives: true, fields: FILE_FIELDS }), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(total) },
    body: JSON.stringify({ name, parents: [parentId || 'root'] }),
  });
  const session = init.headers.get('Location');
  if (!session) throw new Error('Server Drive tidak memberi sesi unggah');
  const CHUNK = 8 * 256 * 1024; // 2 MB (kelipatan 256 KB)
  let offset = 0;
  if (total === 0) {
    const r = await fetch(session, { method: 'PUT', body: new Blob([]) });
    return normalize(await r.json());
  }
  while (offset < total) {
    if (isCancelled && isCancelled()) {
      fetch(session, { method: 'DELETE' }).catch(() => {});
      throw new Error('Dibatalkan');
    }
    const size = Math.min(CHUNK, total - offset);
    const chunk = await readChunk(offset, size);
    const r = await fetch(session, {
      method: 'PUT',
      headers: { 'Content-Range': 'bytes ' + offset + '-' + (offset + size - 1) + '/' + total },
      body: chunk,
    });
    if (r.status === 308) {
      const range = r.headers.get('Range');
      offset = range ? Number(range.split('-')[1]) + 1 : offset + size;
    } else if (r.ok) {
      onProgress && onProgress(total, total);
      return normalize(await r.json());
    } else {
      throw new Error('Unggah gagal (HTTP ' + r.status + ')');
    }
    onProgress && onProgress(offset, total);
  }
  throw new Error('Unggah tidak selesai');
}

/** Ukuran thumbnail Google lebih besar (=s220 -> =s1920). */
export function sizedThumb(link, px) {
  if (!link) return null;
  return /=s\d+[^/]*$/.test(link) ? link.replace(/=s\d+[^/]*$/, '=s' + px) : link + '=s' + px;
}

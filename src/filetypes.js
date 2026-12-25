// Klasifikasi file -> jenis (menentukan aplikasi yang membuka) + ikon SVG.
import { extOf } from './util.js';

export const G = {
  FOLDER: 'application/vnd.google-apps.folder',
  DOC: 'application/vnd.google-apps.document',
  SHEET: 'application/vnd.google-apps.spreadsheet',
  SLIDE: 'application/vnd.google-apps.presentation',
  DRAWING: 'application/vnd.google-apps.drawing',
  SHORTCUT: 'application/vnd.google-apps.shortcut',
};

const EXT = {
  image: 'jpg jpeg png gif bmp webp heic heif svg ico tif tiff avif',
  video: 'mp4 mkv avi mov wmv flv webm m4v 3gp ts m2ts mts mpg mpeg vob ogv divx asf',
  audio: 'mp3 aac m4a wav flac ogg oga opus wma amr mid midi ac3',
  pdf: 'pdf',
  doc: 'doc docx odt rtf dot dotx',
  sheet: 'xls xlsx ods csv tsv xlsm',
  slide: 'ppt pptx odp pps ppsx',
  text: 'txt md log json xml html htm css js ts ini cfg conf yml yaml srt vtt sub ass sh py java c cpp h kt go rs php sql',
  archive: 'zip rar 7z tar gz tgz bz2 xz',
  app: 'apk tpk wgt',
};
const extMap = {};
for (const kind in EXT) EXT[kind].split(' ').forEach(e => { extMap[e] = kind; });

const MIME_BY_EXT = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp',
  heic: 'image/heic', svg: 'image/svg+xml',
  mp4: 'video/mp4', m4v: 'video/mp4', mkv: 'video/x-matroska', avi: 'video/x-msvideo', mov: 'video/quicktime',
  webm: 'video/webm', wmv: 'video/x-ms-wmv', flv: 'video/x-flv', ts: 'video/mp2t', '3gp': 'video/3gpp', mpg: 'video/mpeg',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/opus',
  pdf: 'application/pdf',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation', rtf: 'application/rtf', csv: 'text/csv',
  txt: 'text/plain', json: 'application/json', xml: 'text/xml', html: 'text/html', md: 'text/markdown',
  zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed',
  apk: 'application/vnd.android.package-archive', tpk: 'application/x-tizen-tpk', wgt: 'application/widget',
};

export function mimeFromName(name) {
  return MIME_BY_EXT[extOf(name)] || 'application/octet-stream';
}

/** Tentukan jenis file dari mime + nama. */
export function kindOf(mime, name, isDir) {
  if (isDir || mime === G.FOLDER) return 'folder';
  if (mime === G.DOC) return 'gdoc';
  if (mime === G.SHEET) return 'gsheet';
  if (mime === G.SLIDE) return 'gslide';
  if (mime === G.DRAWING) return 'gdraw';
  const e = extOf(name);
  if (extMap[e]) return extMap[e];
  if (mime) {
    if (mime.indexOf('image/') === 0) return 'image';
    if (mime.indexOf('video/') === 0) return 'video';
    if (mime.indexOf('audio/') === 0) return 'audio';
    if (mime === 'application/pdf') return 'pdf';
    if (mime.indexOf('text/') === 0) return 'text';
  }
  return 'other';
}

/** Kategori besar untuk memilih "aplikasi": galeri, pemutar video, musik, office. */
export function appFor(kind) {
  switch (kind) {
    case 'image': return 'gallery';
    case 'video': return 'video';
    case 'audio': return 'music';
    case 'pdf': case 'doc': case 'sheet': case 'slide': case 'text':
    case 'gdoc': case 'gsheet': case 'gslide': case 'gdraw':
      return 'office';
    default: return 'external';
  }
}

export const KIND_LABEL = {
  folder: 'Folder', image: 'Gambar', video: 'Video', audio: 'Audio', pdf: 'PDF', doc: 'Dokumen',
  sheet: 'Spreadsheet', slide: 'Presentasi', text: 'Teks', archive: 'Arsip', app: 'Aplikasi',
  gdoc: 'Google Dokumen', gsheet: 'Google Spreadsheet', gslide: 'Google Slide', gdraw: 'Google Drawing', other: 'File',
};

// ---------------------------------------------------------------------- ikon
const COLORS = {
  folder: '#f4b400', image: '#e85d75', video: '#9b6bff', audio: '#ff8a3d', pdf: '#ea4335', doc: '#4285f4',
  sheet: '#0f9d58', slide: '#f4a300', text: '#8a94a6', archive: '#a1887f', app: '#3ddc84',
  gdoc: '#4285f4', gsheet: '#0f9d58', gslide: '#f4b400', gdraw: '#db4437', other: '#8a94a6',
};
const BADGE = {
  pdf: 'PDF', doc: 'DOC', sheet: 'XLS', slide: 'PPT', text: 'TXT', archive: 'ZIP', app: 'APP',
  gdoc: 'DOC', gsheet: 'XLS', gslide: 'PPT', gdraw: 'DRW', other: '',
};

export function kindColor(kind) {
  return COLORS[kind] || COLORS.other;
}

export function fileIcon(kind) {
  const c = kindColor(kind);
  if (kind === 'folder') {
    return `<svg viewBox="0 0 48 48"><path fill="${c}" d="M4 12a4 4 0 0 1 4-4h11l4 4h17a4 4 0 0 1 4 4v20a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z"/><path fill="#000" opacity=".12" d="M4 18h40v2H4z"/></svg>`;
  }
  const page = `<path fill="${c}" d="M10 4h20l10 10v28a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><path fill="#fff" opacity=".35" d="M30 4v8a2 2 0 0 0 2 2h8z"/>`;
  let inner = '';
  if (kind === 'image') inner = '<circle cx="18" cy="22" r="3.2" fill="#fff"/><path fill="#fff" d="M12 38l8-10 5 6 4-4 7 8z"/>';
  else if (kind === 'video') inner = '<path fill="#fff" d="M19 22v14l12-7z"/>';
  else if (kind === 'audio') inner = '<path fill="#fff" d="M28 18v13.5a4 4 0 1 1-2-3.46V22l-8 2v9.5a4 4 0 1 1-2-3.46V21z"/>';
  else if (BADGE[kind]) inner = `<text x="24" y="34" fill="#fff" font-family="Arial,sans-serif" font-weight="700" font-size="10" text-anchor="middle">${BADGE[kind]}</text>`;
  else inner = '<path fill="#fff" opacity=".8" d="M15 24h18v2H15zm0 5h18v2H15zm0 5h12v2H15z"/>';
  return `<svg viewBox="0 0 48 48">${page}${inner}</svg>`;
}

export const ICONS = {
  drive: '<svg viewBox="0 0 24 24"><path fill="#7aa9ff" d="M6.5 19h11a4.5 4.5 0 0 0 .6-8.96A6 6 0 0 0 6.3 8.6 5.2 5.2 0 0 0 6.5 19z"/></svg>',
  shared: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm7 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM9 13c-3.3 0-7 1.6-7 4v3h14v-3c0-2.4-3.7-4-7-4zm7 0c-.4 0-.8 0-1.3.1 1.4.9 2.3 2.2 2.3 3.9v3h5v-3c0-2.4-3.4-4-6-4z"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="m12 17.3 6.2 3.7-1.6-7 5.4-4.7-7.2-.6L12 2 9.2 8.7 2 9.3l5.4 4.7-1.6 7z"/></svg>',
  recent: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 10.6 4 2.4-.8 1.3L11 13V6h2z"/></svg>',
  team: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm9 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zm-5 9h10c0-2-2.5-3-5-3s-5 1-5 3z"/></svg>',
  search: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M10 3a7 7 0 0 1 5.6 11.2l5.6 5.6-1.4 1.4-5.6-5.6A7 7 0 1 1 10 3zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10z"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M11 3h2v9.2l3.3-3.3 1.4 1.4L12 16l-5.7-5.7 1.4-1.4 3.3 3.3zM4 18h16v2H4z"/></svg>',
  doc: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm8 1.5V8h4.5zM8 12v2h8v-2zm0 4v2h6v-2z"/></svg>',
  image: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm1 13h14l-4.5-6-3.5 4.5-2.5-3z"/></svg>',
  video: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M4 5h12a2 2 0 0 1 2 2v2.5l4-3v11l-4-3V17a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/></svg>',
  music: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M20 3v12.5a3.5 3.5 0 1 1-2-3.16V7l-9 2v8.5a3.5 3.5 0 1 1-2-3.16V5z"/></svg>',
  usb: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M8 2h8v6h1a1 1 0 0 1 1 1v9a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h1zm2 2v4h4V4z"/></svg>',
  device: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M3 4h18a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-7v2h3v2H7v-2h3v-2H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/></svg>',
  transfer: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M7 3 3 7l4 4V8h9V6H7zm10 10v3H8v2h9v3l4-4z"/></svg>',
  settings: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.3 7.3 0 0 0-1.7-1L15 3h-4l-.3 2.9a7.3 7.3 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.3 7.3 0 0 0 1.7 1L11 21h4l.3-2.9a7.3 7.3 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"/></svg>',
  user: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm0 2c-4 0-9 2-9 5v3h18v-3c0-3-5-5-9-5z"/></svg>',
  grid: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M3 3h8v8H3zm10 0h8v8h-8zM3 13h8v8H3zm10 0h8v8h-8z"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M3 5h18v2H3zm0 6h18v2H3zm0 6h18v2H3z"/></svg>',
  sort: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M3 6h18v2H3zm0 5h12v2H3zm0 5h6v2H3z"/></svg>',
  more: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 7a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm0 7a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm0 7a2 2 0 1 1 0-4 2 2 0 0 1 0 4z"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M11 20V7.8l-5.6 5.6L4 12l8-8 8 8-1.4 1.4L13 7.8V20z"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M17.6 6.4A8 8 0 1 0 20 12h-2a6 6 0 1 1-1.8-4.2L13 11h7V4z"/></svg>',
};

// Subtitle eksternal (.srt / .vtt) untuk pemutar video.
//  - Mencari file subtitle bernama sama di folder yang sama
//    (Film.mkv -> Film.srt, Film.id.srt, Film.en.forced.vtt, ...)
//  - Mengunduh dari Google Drive / penyimpanan lokal
//  - Deteksi encoding (UTF-8, UTF-16, fallback Windows-1252)
//  - Parse SRT & WebVTT menjadi daftar cue { start, end, html }
import * as drive from '../drive.js';
import * as localfs from '../localfs.js';
import { blobToArrayBuffer } from '../util.js';

export const SUB_RE = /\.(srt|vtt)$/i;

const LANGS = {
  id: 'Indonesia', ind: 'Indonesia', in: 'Indonesia', indo: 'Indonesia', indonesian: 'Indonesia',
  en: 'English', eng: 'English', english: 'English',
  ms: 'Melayu', may: 'Melayu', msa: 'Melayu', malay: 'Melayu',
  ar: 'Arab', ara: 'Arab', zh: 'Mandarin', chi: 'Mandarin', zho: 'Mandarin',
  ja: 'Jepang', jpn: 'Jepang', ko: 'Korea', kor: 'Korea',
  es: 'Spanyol', spa: 'Spanyol', fr: 'Prancis', fre: 'Prancis', fra: 'Prancis',
  de: 'Jerman', ger: 'Jerman', deu: 'Jerman', pt: 'Portugis', por: 'Portugis',
  th: 'Thai', tha: 'Thai', vi: 'Vietnam', vie: 'Vietnam',
};
const PREFERRED = ['Indonesia', 'English'];

function stem(name) { return String(name || '').replace(/\.[^.]+$/, '').toLowerCase(); }

/** Label ramah dari sisa nama setelah nama video, mis. ".id.forced" -> "Indonesia (forced)". */
function labelFor(suffix, fileName) {
  const parts = suffix.split(/[.\-_ ]+/).filter(Boolean);
  if (!parts.length) return 'Subtitle';
  const lang = parts.map(p => LANGS[p.toLowerCase()]).filter(Boolean)[0];
  const rest = parts.filter(p => !LANGS[p.toLowerCase()]);
  if (lang) return lang + (rest.length ? ' (' + rest.join(' ') + ')' : '');
  return parts.join(' ') || fileName;
}

/**
 * Subtitle yang cocok untuk video. subFiles = item subtitle di folder yang sama.
 * Bila folder hanya berisi satu video, semua subtitle di folder dianggap cocok.
 * Hasil: [{ item, label }] dengan bahasa pilihan (Indonesia, English) di depan.
 */
export function matchSubtitles(video, subFiles, videoCount) {
  const base = stem(video.name);
  const out = [];
  subFiles.forEach(f => {
    const s = stem(f.name);
    if (s === base) out.push({ item: f, label: 'Subtitle', rank: 0 });
    else if (s.indexOf(base + '.') === 0 || s.indexOf(base + '_') === 0 || s.indexOf(base + '-') === 0) {
      out.push({ item: f, label: labelFor(f.name.replace(/\.[^.]+$/, '').slice(base.length), f.name), rank: 1 });
    }
  });
  if (!out.length && videoCount === 1) {
    subFiles.forEach(f => out.push({ item: f, label: f.name.replace(SUB_RE, ''), rank: 2 }));
  }
  const pref = l => { const k = PREFERRED.findIndex(p => l.indexOf(p) === 0); return k < 0 ? PREFERRED.length : k; };
  out.sort((a, b) => pref(a.label) - pref(b.label) || a.rank - b.rank || a.label.localeCompare(b.label));
  // Label ganda -> tambahkan nama file
  out.forEach(o => { if (out.filter(x => x.label === o.label).length > 1) o.label += ' — ' + o.item.name; });
  return out.map(o => ({ item: o.item, label: o.label }));
}

// ------------------------------------------------------------------ decoding
function decode(buf) {
  const b = new Uint8Array(buf);
  const tryDec = (enc, fatal) => { try { return new TextDecoder(enc, { fatal: !!fatal }).decode(b); } catch (e) { return null; } };
  if (b[0] === 0xFF && b[1] === 0xFE) return tryDec('utf-16le') || '';
  if (b[0] === 0xFE && b[1] === 0xFF) return tryDec('utf-16be') || '';
  if (typeof TextDecoder === 'undefined') {
    // Tanpa TextDecoder: anggap Latin-1
    let s = '';
    for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return s;
  }
  return tryDec('utf-8', true) || tryDec('windows-1252') || tryDec('utf-8') || '';
}

// ------------------------------------------------------------------- parsing
const TIME = '(?:(\\d+):)?(\\d{1,2}):(\\d{1,2})(?:[,.](\\d{1,3}))?';
const CUE_RE = new RegExp('^\\s*' + TIME + '\\s*-->\\s*' + TIME);

function toSec(h, m, s, ms) {
  return (Number(h) || 0) * 3600 + Number(m) * 60 + Number(s) + (ms ? Number((ms + '00').slice(0, 3)) / 1000 : 0);
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Teks cue -> HTML aman: hanya <i>, <b>, <u> dan baris baru yang dipertahankan. */
function cueHtml(text) {
  let t = text
    .replace(/\{\\[^}]*\}/g, '')            // tag gaya ASS di SRT, mis. {\an8}
    .replace(/<\/?(font|c|v|lang|ruby|rt|span)[^>]*>/gi, '')
    .replace(/<\d+:\d+[^>]*>/g, '');        // timestamp karaoke VTT
  t = escapeHtml(t)
    .replace(/&lt;(\/?)([ibu])&gt;/gi, '<$1$2>')
    .replace(/&lt;[^&]*?&gt;/g, '')         // tag lain dibuang
    .replace(/&amp;(nbsp|amp|lt|gt);/g, '&$1;')
    .replace(/\n/g, '<br>');
  return t.trim();
}

/** Parse SRT atau WebVTT. Hasil: cue terurut [{ start, end, html }]. */
export function parseSubtitles(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const cues = [];
  for (let i = 0; i < lines.length; i++) {
    const m = CUE_RE.exec(lines[i]);
    if (!m) continue;
    const start = toSec(m[1], m[2], m[3], m[4]);
    const end = toSec(m[5], m[6], m[7], m[8]);
    const body = [];
    for (i++; i < lines.length && lines[i].trim() !== ''; i++) {
      if (CUE_RE.test(lines[i])) { i--; break; } // file rusak tanpa baris kosong
      body.push(lines[i]);
    }
    // Buang nomor urut SRT yang terselip di akhir (blok berikutnya tanpa baris kosong)
    if (body.length > 1 && /^\d+$/.test(body[body.length - 1].trim()) && CUE_RE.test(lines[i + 1] || '')) body.pop();
    const html = cueHtml(body.join('\n'));
    if (html && end > start) cues.push({ start, end, html });
  }
  cues.sort((a, b) => a.start - b.start);
  return cues;
}

/** Cue aktif pada detik t (bisa lebih dari satu bila tumpang tindih). */
export function cuesAt(cues, t) {
  // Cari cue terakhir yang start <= t (binary search), lalu mundur.
  let lo = 0, hi = cues.length - 1, k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= t) { k = mid; lo = mid + 1; } else hi = mid - 1;
  }
  const out = [];
  for (let j = k; j >= 0 && j > k - 20; j--) if (cues[j].end > t) out.unshift(cues[j]);
  return out;
}

const cache = {};
/** Unduh & parse subtitle (di-cache per sesi). */
export async function loadSubtitle(item) {
  const key = item.src + ':' + (item.id || item.path);
  if (cache[key]) return cache[key];
  const blob = item.src === 'local' ? await localfs.blob(item) : await drive.blob(item);
  const cues = parseSubtitles(decode(await blobToArrayBuffer(blob)));
  if (!cues.length) throw new Error('Format subtitle tidak dikenali');
  cache[key] = cues;
  return cues;
}

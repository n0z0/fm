// Pengaturan aplikasi (localStorage).
import { isTV } from './platform.js';
import { bus } from './util.js';

/* global __RELAY_URL__, __APP_VERSION__ */
export const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';
export const DEFAULT_RELAY = typeof __RELAY_URL__ !== 'undefined' ? __RELAY_URL__ : '';

const KEY = 'dfm.settings';

const defaults = {
  relayUrl: DEFAULT_RELAY,
  // 'never'  : selalu pakai penampil bawaan (galeri, pemutar video, office viewer)
  // 'documents': dokumen/arsip dibuka di aplikasi sistem bila ada, media tetap bawaan
  // 'always' : coba aplikasi sistem dulu untuk semua jenis
  openWith: isTV ? 'never' : 'documents',
  imageQuality: 'preview', // 'preview' (cepat, via thumbnail Google) | 'original'
  officeMode: 'local',     // 'local' (mammoth/SheetJS) | 'google' (konversi via Google, lebih presisi)
  videoEngine: 'auto',     // 'auto' | 'avplay' | 'html5'
  streamMode: 'relay',     // 'relay' | 'direct' (eksperimental, tanpa proxy)
  view: 'grid',            // 'grid' | 'list'
  sort: 'name',            // 'name' | 'modified' | 'size'
  showHidden: false,
  slideshowSec: 5,
  subtitleSize: 'm',       // 's' | 'm' | 'l' | 'xl'
};

let data = Object.assign({}, defaults);
try {
  Object.assign(data, JSON.parse(localStorage.getItem(KEY) || '{}'));
} catch (e) { /* abaikan */ }
if (!data.relayUrl && DEFAULT_RELAY) data.relayUrl = DEFAULT_RELAY;

export const settings = {
  get(k) { return data[k]; },
  set(k, v) {
    data[k] = v;
    localStorage.setItem(KEY, JSON.stringify(data));
    bus.emit('settings', k, v);
  },
  all() { return Object.assign({}, data); },
};

export function relayUrl() {
  return (data.relayUrl || '').trim().replace(/\/+$/, '');
}

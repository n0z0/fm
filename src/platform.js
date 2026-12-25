// Deteksi platform Tizen, registrasi tombol remote, keluar aplikasi.

export const isTizen = typeof window.tizen !== 'undefined';
export const hasAvplay = !!(window.webapis && window.webapis.avplay);

let profile = 'browser';
if (isTizen) {
  try {
    profile = String(tizen.systeminfo.getCapability('http://tizen.org/feature/profile')).toLowerCase();
  } catch (e) {
    profile = 'unknown';
  }
}
/** 'tv' | 'mobile' | 'wearable' | 'browser' | ... */
export const PROFILE = profile;
export const isTV = profile === 'tv' || hasAvplay;

export const KEY = {
  LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, ESC: 27, BACKSPACE: 8,
  BACK: 10009, PAGE_UP: 33, PAGE_DOWN: 34,
  RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406,
  PLAY: 415, PAUSE: 19, PLAY_PAUSE: 10252, STOP: 413, FF: 417, RW: 412,
  NEXT: 10233, PREV: 10232, CH_UP: 427, CH_DOWN: 428, INFO: 457, TOOLS: 10135,
  IME_DONE: 65376, IME_CANCEL: 65385,
};

/** Normalisasi keyCode ke nama aksi. */
export function keyAction(e) {
  const k = e.keyCode;
  switch (k) {
    case KEY.LEFT: return 'left';
    case KEY.RIGHT: return 'right';
    case KEY.UP: return 'up';
    case KEY.DOWN: return 'down';
    case KEY.ENTER: return 'enter';
    case KEY.BACK: case KEY.ESC: return 'back';
    case KEY.BACKSPACE: return 'back';
    case KEY.RED: return 'red';
    case KEY.GREEN: return 'green';
    case KEY.YELLOW: return 'yellow';
    case KEY.BLUE: return 'blue';
    case KEY.PLAY: return 'play';
    case KEY.PAUSE: return 'pause';
    case KEY.PLAY_PAUSE: return 'playpause';
    case KEY.STOP: return 'stop';
    case KEY.FF: return 'ff';
    case KEY.RW: return 'rw';
    case KEY.NEXT: case KEY.CH_UP: case KEY.PAGE_DOWN: return 'next';
    case KEY.PREV: case KEY.CH_DOWN: case KEY.PAGE_UP: return 'prev';
    case KEY.INFO: return 'info';
    case KEY.TOOLS: return 'menu';
  }
  if (e.key === ' ') return 'playpause';
  if (e.key === 'ContextMenu') return 'menu';
  return null;
}

export function registerKeys() {
  if (!isTizen || !tizen.tvinputdevice) return;
  const names = ['ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue',
    'MediaPlay', 'MediaPause', 'MediaPlayPause', 'MediaStop', 'MediaFastForward', 'MediaRewind',
    'MediaTrackNext', 'MediaTrackPrevious', 'ChannelUp', 'ChannelDown', 'Info', 'Tools'];
  names.forEach(n => {
    try { tizen.tvinputdevice.registerKey(n); } catch (e) { /* tombol tidak ada di model ini */ }
  });
}

export function exitApp() {
  try {
    if (isTizen) tizen.application.getCurrentApplication().exit();
    else window.close();
  } catch (e) { /* abaikan */ }
}

export function screenSize() {
  return { w: window.innerWidth || 1920, h: window.innerHeight || 1080 };
}

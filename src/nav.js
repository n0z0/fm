// Navigasi spasial untuk remote TV (D-pad) + tumpukan layer (dialog/viewer).
//
// Elemen yang bisa difokus diberi class "focusable". Setiap layer punya root
// element; hanya focusable di layer teratas yang bisa dipilih. Layer bisa
// menangani tombol sendiri lewat onKey(action, event) -> true bila tertangani.
import { keyAction } from './platform.js';

const layers = [];
let longPressTimer = null;
let enterDownAt = 0;
let longPressFired = false;

export function pushLayer(layer) {
  // layer: { root, onKey?, onBack?, focus? (elemen awal), restoreFocus? }
  layer.prevFocus = document.activeElement;
  layers.push(layer);
  const first = layer.focus || firstFocusable(layer.root);
  if (first) focus(first);
  return layer;
}

export function popLayer(layer) {
  const i = layers.indexOf(layer);
  if (i < 0) return;
  layers.splice(i, 1);
  if (i === layers.length && layer.prevFocus && document.body.contains(layer.prevFocus)) {
    focus(layer.prevFocus);
  } else if (!current()) {
    const top = topLayer();
    if (top) { const f = firstFocusable(top.root); if (f) focus(f); }
  }
}

export function topLayer() {
  return layers[layers.length - 1];
}

function isVisible(el) {
  if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

export function focusables(root) {
  const list = (root || document).querySelectorAll('.focusable');
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const el = list[i];
    if (!el.disabled && !el.classList.contains('disabled') && isVisible(el)) out.push(el);
  }
  return out;
}

export function firstFocusable(root) {
  return focusables(root)[0] || null;
}

export function current() {
  const a = document.activeElement;
  const top = topLayer();
  if (a && a.classList && a.classList.contains('focusable') && (!top || top.root.contains(a))) return a;
  return null;
}

export function focus(el, opts) {
  if (!el) return;
  if (!el.hasAttribute('tabindex') && !/^(INPUT|BUTTON|SELECT|TEXTAREA|A)$/.test(el.tagName)) el.setAttribute('tabindex', '-1');
  el.focus({ preventScroll: true });
  if (!opts || opts.scroll !== false) ensureVisible(el);
}

/** Gulir container terdekat agar elemen terlihat. */
export function ensureVisible(el) {
  let p = el.parentElement;
  while (p && p !== document.body) {
    const cs = getComputedStyle(p);
    const scrollY = (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && p.scrollHeight > p.clientHeight;
    const scrollX = (cs.overflowX === 'auto' || cs.overflowX === 'scroll') && p.scrollWidth > p.clientWidth;
    if (scrollY || scrollX) {
      const pr = p.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const pad = 16;
      if (scrollY) {
        if (r.top < pr.top + pad) p.scrollTop -= pr.top + pad - r.top;
        else if (r.bottom > pr.bottom - pad) p.scrollTop += r.bottom - pr.bottom + pad;
      }
      if (scrollX) {
        if (r.left < pr.left + pad) p.scrollLeft -= pr.left + pad - r.left;
        else if (r.right > pr.right - pad) p.scrollLeft += r.right - pr.right + pad;
      }
    }
    p = p.parentElement;
  }
}

/** Cari elemen terbaik pada arah tertentu dari elemen sekarang. */
export function findInDirection(from, dir, root) {
  const cands = focusables(root);
  if (!from) return cands[0] || null;
  const a = from.getBoundingClientRect();
  const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  let best = null, bestScore = Infinity;
  for (const el of cands) {
    if (el === from) continue;
    const b = el.getBoundingClientRect();
    const bx = b.left + b.width / 2, by = b.top + b.height / 2;
    let primary, secondary;
    switch (dir) {
      case 'left':
        if (b.right > a.left + 1 && bx >= ax) continue;
        primary = Math.max(0, a.left - b.right); secondary = overlapDist(a.top, a.bottom, b.top, b.bottom); break;
      case 'right':
        if (b.left < a.right - 1 && bx <= ax) continue;
        primary = Math.max(0, b.left - a.right); secondary = overlapDist(a.top, a.bottom, b.top, b.bottom); break;
      case 'up':
        if (b.bottom > a.top + 1 && by >= ay) continue;
        primary = Math.max(0, a.top - b.bottom); secondary = overlapDist(a.left, a.right, b.left, b.right); break;
      case 'down':
        if (b.top < a.bottom - 1 && by <= ay) continue;
        primary = Math.max(0, b.top - a.bottom); secondary = overlapDist(a.left, a.right, b.left, b.right); break;
      default: continue;
    }
    // Utamakan yang sejajar (secondary = 0), lalu yang paling dekat.
    const score = primary + secondary * 3 + (secondary > 0 ? 400 : 0);
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
}

function overlapDist(a1, a2, b1, b2) {
  if (b2 < a1) return a1 - b2;
  if (b1 > a2) return b1 - a2;
  return 0;
}

export function move(dir) {
  const top = topLayer();
  const root = top ? top.root : document;
  const cur = current();
  const next = findInDirection(cur, dir, root);
  if (next) { focus(next); return true; }
  if (!cur) { const f = firstFocusable(root); if (f) { focus(f); return true; } }
  return false;
}

// ------------------------------------------------------------------ keyboard
function onKeyDown(e) {
  const action = keyAction(e);
  const target = e.target;
  const inInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');

  if (inInput) {
    // Biarkan input menangani panah kiri/kanan & backspace; IME Done/Cancel.
    if (e.keyCode === 65376 || e.keyCode === 13) { target.blur(); target.dispatchEvent(new Event('submit-input')); }
    if (e.keyCode === 65385 || e.keyCode === 10009 || e.keyCode === 27) { target.blur(); e.preventDefault(); }
    if (action === 'up' || action === 'down') { e.preventDefault(); target.blur(); move(action); }
    return;
  }
  if (!action) return;

  const top = topLayer();
  if (action === 'enter') {
    e.preventDefault();
    if (e.repeat) return;
    enterDownAt = Date.now();
    longPressFired = false;
    clearTimeout(longPressTimer);
    longPressTimer = setTimeout(() => {
      longPressFired = true;
      dispatch('menu', e, top);
    }, 700);
    return;
  }

  e.preventDefault();
  dispatch(action, e, top);
}

function onKeyUp(e) {
  if (keyAction(e) !== 'enter') return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  clearTimeout(longPressTimer);
  if (!enterDownAt) return;
  enterDownAt = 0;
  if (longPressFired) return;
  e.preventDefault();
  dispatch('enter', e, topLayer());
}

function dispatch(action, e, top) {
  if (top && top.onKey && top.onKey(action, e) === true) return;
  if (!top && globalHandler && globalHandler(action, e) === true) return;
  switch (action) {
    case 'left': case 'right': case 'up': case 'down':
      move(action); break;
    case 'enter': {
      const c = current();
      if (c) c.click();
      break;
    }
    case 'menu': {
      const c = current();
      if (c) c.dispatchEvent(new CustomEvent('itemmenu', { bubbles: true }));
      break;
    }
    case 'back':
      if (top && top.onBack) top.onBack();
      break;
  }
}

let globalHandler = null;
/** Handler cadangan bila layer teratas tidak menangani tombol. */
export function setGlobalHandler(fn) { globalHandler = fn; }

export function initNav() {
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keyup', onKeyUp);
  // Pointer (mouse/touch/Magic Remote): hover memindah fokus.
  document.addEventListener('mouseover', e => {
    const el = e.target.closest && e.target.closest('.focusable');
    const top = topLayer();
    if (el && (!top || top.root.contains(el)) && el !== document.activeElement) focus(el, { scroll: false });
  });
  document.addEventListener('contextmenu', e => {
    const el = e.target.closest && e.target.closest('.focusable');
    if (el) {
      e.preventDefault();
      el.dispatchEvent(new CustomEvent('itemmenu', { bubbles: true }));
    }
  });
}

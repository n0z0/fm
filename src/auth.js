// Autentikasi Google lewat server relay.
//  - startPairing(): minta kode ke relay, tampilkan QR, polling sampai user login.
//  - getAccessToken(): kembalikan access token valid (refresh otomatis).
import { relayUrl } from './settings.js';
import { bus } from './util.js';

const KEY = 'dfm.auth';
let state = null;
try { state = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { state = null; }

function save() {
  if (state) localStorage.setItem(KEY, JSON.stringify(state));
  else localStorage.removeItem(KEY);
}

export function isSignedIn() {
  return !!(state && state.refresh_token);
}

export function account() {
  return state ? { email: state.email, name: state.name, picture: state.picture } : null;
}

export function refreshToken() {
  return state && state.refresh_token;
}

async function relayFetch(path, opts) {
  const base = relayUrl();
  if (!base) throw new Error('Alamat server relay belum diatur (Pengaturan).');
  let r;
  try {
    r = await fetch(base + path, opts);
  } catch (e) {
    throw new Error('Tidak bisa menghubungi server relay: ' + base);
  }
  let data = {};
  try { data = await r.json(); } catch (e) { /* bukan JSON */ }
  if (!r.ok) {
    const err = new Error(data.error || ('HTTP ' + r.status));
    err.status = r.status;
    err.code = data.error;
    throw err;
  }
  return data;
}

function postJson(path, body) {
  return relayFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
}

/**
 * Mulai pairing. Mengembalikan objek { code, loginUrl, verifyUrl, expiresIn, cancel(), done: Promise }.
 */
export async function startPairing() {
  const p = await postJson('/api/pair');
  let cancelled = false;
  let timer = null;
  const deadline = Date.now() + p.expiresIn * 1000;
  const done = new Promise((resolve, reject) => {
    const poll = async () => {
      if (cancelled) return;
      if (Date.now() > deadline) return reject(new Error('expired'));
      try {
        const r = await relayFetch('/api/pair/' + p.pairId + '?secret=' + encodeURIComponent(p.secret));
        if (r.status === 'done') {
          state = {
            refresh_token: r.refresh_token,
            access_token: r.access_token,
            expires_at: Date.now() + (r.expires_in || 3600) * 1000,
            email: r.email, name: r.name, picture: r.picture,
          };
          save();
          bus.emit('auth', true);
          return resolve(account());
        }
        if (r.status === 'error') return reject(new Error(r.error || 'Login gagal'));
        if (r.status === 'expired') return reject(new Error('expired'));
        if (r.status === 'opened') bus.emit('pairing-opened');
      } catch (e) {
        if (e.status === 404) return reject(new Error('expired'));
        // gangguan jaringan sementara: lanjut polling
      }
      timer = setTimeout(poll, (p.interval || 3) * 1000);
    };
    timer = setTimeout(poll, 2000);
  });
  return {
    code: p.code,
    loginUrl: p.loginUrl,
    verifyUrl: p.verifyUrl,
    expiresIn: p.expiresIn,
    done,
    cancel() { cancelled = true; clearTimeout(timer); },
  };
}

let refreshing = null;

export async function getAccessToken(force) {
  if (!isSignedIn()) throw new Error('Belum login Google Drive');
  if (!force && state.access_token && state.expires_at - 60000 > Date.now()) return state.access_token;
  if (!refreshing) {
    refreshing = postJson('/api/token', { refresh_token: state.refresh_token })
      .then(r => {
        state.access_token = r.access_token;
        state.expires_at = Date.now() + (r.expires_in || 3600) * 1000;
        save();
        return r.access_token;
      })
      .catch(e => {
        if (e.status === 401) { signOut(true); throw new Error('Sesi Google berakhir, silakan login ulang.'); }
        throw e;
      })
      .then(v => { refreshing = null; return v; }, e => { refreshing = null; throw e; });
  }
  return refreshing;
}

let ticketCache = null;
/** Tiket stream berumur panjang dari relay (untuk video/audio/app eksternal). */
export async function getStreamTicket() {
  if (ticketCache && ticketCache.exp - 30 * 60000 > Date.now() && ticketCache.rt === state.refresh_token) return ticketCache.ticket;
  let r;
  try {
    r = await postJson('/api/ticket', { refresh_token: state.refresh_token });
  } catch (e) {
    if (e.status === 401) throw new Error('Sesi Google tidak valid — silakan login ulang (Pengaturan → Akun).');
    throw e;
  }
  ticketCache = { ticket: r.ticket, exp: Date.now() + r.expires_in * 1000, rt: state.refresh_token };
  return r.ticket;
}

export function signOut(expired) {
  const rt = state && state.refresh_token;
  state = null;
  ticketCache = null;
  save();
  if (rt && !expired) postJson('/api/revoke', { token: rt }).catch(() => {});
  bus.emit('auth', false);
}

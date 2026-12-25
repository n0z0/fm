/**
 * Drive FM Relay — versi Cloudflare Workers (gratis, tanpa VPS).
 *
 * API sama dengan relay-server/ (Node), jadi aplikasi Tizen tidak perlu diubah:
 *   POST /api/pair            TV minta kode pairing
 *   GET  /api/pair/:id        TV polling hasil login
 *   GET  /l/:code, /          halaman login (dari QR / ketik kode)
 *   GET  /oauth2callback      callback Google
 *   POST /api/token           refresh token -> access token
 *   POST /api/ticket          tiket stream (refresh token terenkripsi, tanpa penyimpanan)
 *   POST /api/revoke          cabut akses
 *   GET  /stream/:id/:name    proxy streaming (HTTP Range) — opsional, lihat README
 *   GET  /health
 *
 * Pairing disimpan di Durable Object (konsisten, tersedia di paket gratis).
 * Secret: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (wrangler secret put ...).
 */
import { DurableObject } from 'cloudflare:workers';

const PAIR_TTL_MS = 10 * 60 * 1000;
const TICKET_TTL_MS = 12 * 60 * 60 * 1000;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DEFAULT_SCOPES = 'openid email profile https://www.googleapis.com/auth/drive';

// ------------------------------------------------------------ Durable Object
/** Satu instance per kode pairing. */
export class Pairing extends DurableObject {
  async create(pair) {
    const existing = await this.ctx.storage.get('p');
    if (existing && Date.now() - existing.created < PAIR_TTL_MS) return false;
    await this.ctx.storage.put('p', pair);
    await this.ctx.storage.setAlarm(Date.now() + PAIR_TTL_MS);
    return true;
  }
  async read() {
    const p = await this.ctx.storage.get('p');
    if (!p || Date.now() - p.created > PAIR_TTL_MS) return null;
    return p;
  }
  async update(patch) {
    const p = await this.read();
    if (!p) return null;
    Object.assign(p, patch);
    await this.ctx.storage.put('p', p);
    return p;
  }
  async remove() {
    await this.ctx.storage.deleteAll();
  }
  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

function pairStub(env, code) {
  return env.PAIRS.get(env.PAIRS.idFromName(code));
}

// --------------------------------------------------------------------- utils
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Range',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type',
};

function json(status, obj) {
  return new Response(JSON.stringify(obj), {
    status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function html(status, title, inner) {
  return new Response(page(title, inner), {
    status, headers: { ...CORS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function randomCode() {
  const b = crypto.getRandomValues(new Uint8Array(6));
  let s = '';
  for (let i = 0; i < 6; i++) s += CODE_CHARS[b[i] % CODE_CHARS.length];
  return s;
}

function randomHex(n) {
  return [...crypto.getRandomValues(new Uint8Array(n))].map(x => x.toString(16).padStart(2, '0')).join('');
}

async function readBody(req) {
  const type = req.headers.get('content-type') || '';
  try {
    if (type.includes('application/json')) return await req.json();
    return Object.fromEntries(new URLSearchParams(await req.text()));
  } catch (e) {
    return {};
  }
}

function decodeJwtPayload(jwt) {
  try {
    const b64 = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
  } catch (e) {
    return {};
  }
}

async function googleToken(env, params) {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...params }),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

// ------------------------------------------------- tiket stream (stateless)
// Tiket = refresh token + masa berlaku, dienkripsi AES-GCM dengan kunci yang
// diturunkan dari GOOGLE_CLIENT_SECRET (atau TICKET_SECRET bila di-set).
const b64url = {
  enc: buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0)),
};

let keyCache = null;
async function ticketKey(env) {
  const secret = env.TICKET_SECRET || env.GOOGLE_CLIENT_SECRET;
  if (keyCache && keyCache.secret === secret) return keyCache.key;
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('drivefm-ticket:' + secret));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  keyCache = { secret, key };
  return key;
}

async function makeTicket(env, refreshToken) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify({ rt: refreshToken, exp: Date.now() + TICKET_TTL_MS }));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await ticketKey(env), plain);
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ct), 12);
  return b64url.enc(out);
}

async function openTicket(env, ticket) {
  try {
    const data = b64url.dec(ticket);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12) }, await ticketKey(env), data.slice(12));
    const obj = JSON.parse(new TextDecoder().decode(pt));
    return obj.exp > Date.now() ? obj.rt : null;
  } catch (e) {
    return null;
  }
}

// Cache access token per isolate (mengurangi panggilan refresh saat seek).
const tokenCache = new Map();
async function ticketAccessToken(env, ticket) {
  const hit = tokenCache.get(ticket);
  if (hit && hit.exp - 60000 > Date.now()) return hit.token;
  const rt = await openTicket(env, ticket);
  if (!rt) return null;
  const r = await googleToken(env, { refresh_token: rt, grant_type: 'refresh_token' });
  if (!r.ok) return null;
  if (tokenCache.size > 500) tokenCache.clear();
  tokenCache.set(ticket, { token: r.data.access_token, exp: Date.now() + (r.data.expires_in || 3600) * 1000 });
  return r.data.access_token;
}

// --------------------------------------------------------------------- pages
function page(title, inner) {
  return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Drive FM</title>
<style>
 body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0f1115;color:#e8eaf0;
      display:flex;min-height:100vh;align-items:center;justify-content:center}
 .card{background:#181b22;border:1px solid #2a2f3a;border-radius:16px;padding:32px;max-width:420px;width:calc(100% - 48px)}
 h1{font-size:22px;margin:0 0 8px} p{color:#a9afbd;line-height:1.5}
 input{width:100%;box-sizing:border-box;font-size:28px;letter-spacing:.3em;text-align:center;text-transform:uppercase;
       padding:14px;border-radius:10px;border:1px solid #3a4150;background:#0f1115;color:#fff;margin:12px 0}
 button{display:block;width:100%;padding:14px;font-size:17px;border:0;border-radius:10px;background:#4c8dff;color:#fff;cursor:pointer}
 .ok{color:#5fd38d} .err{color:#ff6b6b} code{background:#0f1115;padding:2px 6px;border-radius:6px}
</style></head><body><div class="card">${inner}</div></body></html>`;
}

function codeForm(msg) {
  return `<h1>Hubungkan Google Drive</h1>
<p>Masukkan kode 6 karakter yang tampil di layar TV/perangkat Tizen Anda.</p>
${msg ? `<p class="err">${esc(msg)}</p>` : ''}
<form method="get" action="/l"><input name="code" maxlength="6" autocomplete="off" autofocus required>
<button type="submit">Lanjut login Google</button></form>`;
}

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
function hasDriveScope(scope) {
  return String(scope || '').split(/\s+/).indexOf(DRIVE_SCOPE) !== -1;
}

function scopePage(code) {
  return `<h1 class="err">Izin Google Drive belum dicentang</h1>
<p>Login berhasil, tetapi akses ke Google Drive tidak diberikan sehingga Drive FM tidak bisa membaca file Anda.</p>
<p>Tekan <b>Coba lagi</b>. Di layar izin Google, <b>centang kotak</b>
"Lihat, edit, buat, dan hapus semua file Google Drive Anda" (atau "Pilih semua"), lalu tekan <b>Lanjutkan</b>.</p>
<p><a href="/l/${esc(code)}"><button type="button">Coba lagi</button></a></p>`;
}

// -------------------------------------------------------------------- routes
async function handle(req, env) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(req.url);
  const origin = url.origin;
  const redirectUri = origin + '/oauth2callback';
  const p = url.pathname;
  const configured = !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

  if (p === '/health') return json(200, { ok: true, configured, runtime: 'cloudflare-workers' });
  if (p === '/' && req.method === 'GET') return html(200, 'Login', codeForm());

  // --- TV minta kode pairing
  if (p === '/api/pair' && req.method === 'POST') {
    if (!configured) return json(500, { error: 'server_not_configured' });
    for (let i = 0; i < 5; i++) {
      const code = randomCode();
      const pair = { code, secret: randomHex(24), created: Date.now(), status: 'pending' };
      if (await pairStub(env, code).create(pair)) {
        return json(200, {
          code, pairId: code, secret: pair.secret,
          loginUrl: `${origin}/l/${code}`, verifyUrl: origin,
          expiresIn: PAIR_TTL_MS / 1000, interval: 3,
        });
      }
    }
    return json(503, { error: 'busy' });
  }

  // --- TV polling
  let m = p.match(/^\/api\/pair\/([A-Z0-9]{6})$/);
  if (m && req.method === 'GET') {
    const stub = pairStub(env, m[1]);
    const pair = await stub.read();
    if (!pair || pair.secret !== url.searchParams.get('secret')) return json(404, { status: 'expired' });
    if (pair.status === 'done') {
      await stub.remove(); // diserahkan sekali saja
      return json(200, { status: 'done', ...pair.result });
    }
    if (pair.status === 'error') return json(200, { status: 'error', error: pair.error });
    return json(200, { status: pair.status });
  }

  // --- link login dari QR / form kode
  m = p.match(/^\/l\/?([A-Za-z0-9]*)$/);
  if (m && req.method === 'GET') {
    const code = (m[1] || url.searchParams.get('code') || '').toUpperCase().trim();
    const pair = /^[A-Z0-9]{6}$/.test(code) ? await pairStub(env, code).read() : null;
    if (!pair || (pair.status !== 'pending' && pair.status !== 'opened')) {
      return html(404, 'Kode tidak valid', codeForm(code ? 'Kode tidak ditemukan atau sudah kedaluwarsa.' : ''));
    }
    await pairStub(env, code).update({ status: 'opened' });
    const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    auth.search = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: env.GOOGLE_SCOPES || DEFAULT_SCOPES,
      access_type: 'offline',
      prompt: 'consent select_account',
      include_granted_scopes: 'true',
      state: code,
    }).toString();
    return Response.redirect(auth.toString(), 302);
  }

  // --- callback Google
  if (p === '/oauth2callback' && req.method === 'GET') {
    const code = url.searchParams.get('state') || '';
    const stub = /^[A-Z0-9]{6}$/.test(code) ? pairStub(env, code) : null;
    const pair = stub ? await stub.read() : null;
    if (!pair) return html(400, 'Gagal', '<h1 class="err">Sesi kedaluwarsa</h1><p>Ulangi dari perangkat Tizen.</p>');
    const err = url.searchParams.get('error');
    if (err) {
      await stub.update({ status: 'error', error: err });
      return html(400, 'Dibatalkan', `<h1 class="err">Login dibatalkan</h1><p>${esc(err)}</p>`);
    }
    const t = await googleToken(env, { code: url.searchParams.get('code') || '', redirect_uri: redirectUri, grant_type: 'authorization_code' });
    if (!t.ok || !t.data.refresh_token) {
      const e = t.data.error || 'no_refresh_token';
      await stub.update({ status: 'error', error: e });
      return html(400, 'Gagal', `<h1 class="err">Gagal menukar token</h1><p><code>${esc(e)}</code></p>`);
    }
    if (!hasDriveScope(t.data.scope)) {
      // Izin Drive tidak dicentang di layar persetujuan Google: cabut token,
      // biarkan TV tetap menunggu, dan minta pengguna mengulang.
      fetch('https://oauth2.googleapis.com/revoke', { method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: t.data.refresh_token }) }).catch(() => {});
      await stub.update({ status: 'opened' });
      return html(403, 'Izin Drive belum diberikan', scopePage(code));
    }
    const info = decodeJwtPayload(t.data.id_token || '');
    await stub.update({
      status: 'done',
      result: {
        refresh_token: t.data.refresh_token,
        access_token: t.data.access_token,
        expires_in: t.data.expires_in,
        scope: t.data.scope,
        email: info.email || '',
        name: info.name || '',
        picture: info.picture || '',
      },
    });
    return html(200, 'Berhasil', `<h1 class="ok">✓ Berhasil terhubung</h1>
<p>Akun <b>${esc(info.email || '')}</b> sudah tersambung. Silakan kembali ke TV / perangkat Tizen Anda.</p>`);
  }

  // --- refresh token -> access token
  if (p === '/api/token' && req.method === 'POST') {
    const body = await readBody(req);
    if (!body.refresh_token) return json(400, { error: 'missing_refresh_token' });
    const t = await googleToken(env, { refresh_token: body.refresh_token, grant_type: 'refresh_token' });
    if (!t.ok) return json(t.status === 400 ? 401 : 502, { error: t.data.error || 'refresh_failed' });
    return json(200, { access_token: t.data.access_token, expires_in: t.data.expires_in });
  }

  // --- tiket stream
  if (p === '/api/ticket' && req.method === 'POST') {
    const body = await readBody(req);
    if (!body.refresh_token) return json(400, { error: 'missing_refresh_token' });
    const ticket = await makeTicket(env, body.refresh_token);
    if (!(await ticketAccessToken(env, ticket))) return json(401, { error: 'invalid_grant' });
    return json(200, { ticket, expires_in: TICKET_TTL_MS / 1000 });
  }

  // --- cabut akses
  if (p === '/api/revoke' && req.method === 'POST') {
    const body = await readBody(req);
    if (body.token) {
      await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(body.token), { method: 'POST' }).catch(() => {});
    }
    return json(200, { ok: true });
  }

  // --- proxy streaming
  m = p.match(/^\/stream\/([A-Za-z0-9_-]{10,})(?:\/[^/]*)?$/);
  if (m && (req.method === 'GET' || req.method === 'HEAD')) {
    if (env.DISABLE_STREAM === 'true') return json(403, { error: 'stream_disabled' });
    return proxyStream(req, env, m[1], url);
  }

  return json(404, { error: 'not_found' });
}

const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];

async function proxyStream(req, env, fileId, url) {
  const ticket = url.searchParams.get('k');
  const token = ticket
    ? await ticketAccessToken(env, ticket)
    : url.searchParams.get('t') || (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return json(401, { error: ticket ? 'invalid_ticket' : 'missing_token' });

  const exportMime = url.searchParams.get('export');
  const target = exportMime
    ? `${DRIVE_API}/files/${fileId}/export?mimeType=${encodeURIComponent(exportMime)}`
    : `${DRIVE_API}/files/${fileId}?alt=media&supportsAllDrives=true`;
  const headers = { Authorization: `Bearer ${token}` };
  const range = req.headers.get('range');
  if (range && !exportMime) headers.Range = range;

  const up = await fetch(target, { headers });
  const out = new Headers(CORS);
  for (const h of PASS_HEADERS) {
    const v = up.headers.get(h);
    if (v) out.set(h, v);
  }
  if (!exportMime && up.ok && !out.has('accept-ranges')) out.set('accept-ranges', 'bytes');
  const dl = url.searchParams.get('dl');
  if (dl) out.set('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(dl)}`);
  out.set('cache-control', 'private, max-age=0');
  return new Response(req.method === 'HEAD' ? null : up.body, { status: up.status, headers: out });
}

export default {
  async fetch(req, env) {
    try {
      return await handle(req, env);
    } catch (e) {
      console.error(e);
      return json(500, { error: 'internal' });
    }
  },
};

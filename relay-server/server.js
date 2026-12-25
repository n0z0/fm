#!/usr/bin/env node
/**
 * Drive FM Relay Server
 * ---------------------
 * Jembatan antara aplikasi Tizen dan Google:
 *   1. Pairing/login: TV menampilkan kode + QR, user login Google di HP/PC,
 *      server menukar authorization code menjadi refresh token lalu
 *      menyerahkannya ke TV (client secret tidak pernah disimpan di TV).
 *   2. Refresh token -> access token.
 *   3. Proxy streaming (mendukung HTTP Range) supaya pemutar video/audio
 *      dan aplikasi eksternal bisa memutar file Drive lewat URL biasa.
 *
 * Tanpa dependensi: cukup Node.js 18+.
 */
'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

// ---------------------------------------------------------------- konfigurasi
loadDotEnv(path.join(__dirname, '.env'));

const PORT = parseInt(process.env.PORT || '8787', 10);
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const SCOPES = process.env.GOOGLE_SCOPES ||
  'openid email profile https://www.googleapis.com/auth/drive';
const REDIRECT_URI = `${PUBLIC_URL}/oauth2callback`;
// Hanya untuk pengujian: ganti endpoint Drive API.
const DRIVE_API = (process.env.DRIVE_API_BASE || 'https://www.googleapis.com/drive/v3').replace(/\/+$/, '');
const PAIR_TTL_MS = 10 * 60 * 1000;
const MAX_PAIRS = 2000;

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.warn('[!] GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET belum di-set. Lihat README.');
}

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}

// ------------------------------------------------------------------- pairing
/** code -> { code, pairId, secret, created, status, result, error } */
const pairs = new Map();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function newCode() {
  let s = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) s += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  return s;
}

function sweepPairs() {
  const now = Date.now();
  for (const [code, p] of pairs) if (now - p.created > PAIR_TTL_MS) pairs.delete(code);
}
setInterval(sweepPairs, 60 * 1000).unref();

// ------------------------------------------------------------- stream ticket
// Tiket berumur panjang untuk URL streaming: server menyimpan refresh token
// di memori dan memperbarui access token sendiri, sehingga film > 1 jam
// tidak terputus saat access token kedaluwarsa.
const TICKET_TTL_MS = 12 * 60 * 60 * 1000;
/** ticket -> { refresh_token, access_token, exp, created } */
const tickets = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [k, t] of tickets) if (now - t.created > TICKET_TTL_MS) tickets.delete(k);
}, 10 * 60 * 1000).unref();

async function ticketAccessToken(ticket) {
  const t = tickets.get(ticket);
  if (!t) return null;
  if (t.access_token && t.exp - 60000 > Date.now()) return t.access_token;
  if (!t.pending) {
    t.pending = googleToken({ refresh_token: t.refresh_token, grant_type: 'refresh_token' }).then(r => {
      t.pending = null;
      if (!r.ok) { tickets.delete(ticket); return null; }
      t.access_token = r.data.access_token;
      t.exp = Date.now() + (r.data.expires_in || 3600) * 1000;
      return t.access_token;
    });
  }
  return t.pending;
}

function findPairById(pairId) {
  for (const p of pairs.values()) if (p.pairId === pairId) return p;
  return null;
}

// --------------------------------------------------------------------- utils
function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Range');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type');
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function sendHtml(res, status, title, inner) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(page(title, inner));
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        if ((req.headers['content-type'] || '').includes('application/json')) resolve(JSON.parse(raw));
        else resolve(Object.fromEntries(new URLSearchParams(raw)));
      } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function decodeJwtPayload(jwt) {
  try {
    const part = jwt.split('.')[1];
    return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch (_) { return {}; }
}

async function googleToken(params) {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...params }).toString(),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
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
 button,.btn{display:block;width:100%;padding:14px;font-size:17px;border:0;border-radius:10px;background:#4c8dff;color:#fff;
       cursor:pointer;text-align:center;text-decoration:none}
 .ok{color:#5fd38d} .err{color:#ff6b6b} code{background:#0f1115;padding:2px 6px;border-radius:6px}
</style></head><body><div class="card">${inner}</div></body></html>`;
}

function codeFormPage(msg) {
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
async function handle(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const url = new URL(req.url, PUBLIC_URL);
  const p = url.pathname;

  if (p === '/health') return sendJson(res, 200, { ok: true, configured: !!(CLIENT_ID && CLIENT_SECRET) });

  if (p === '/' && req.method === 'GET') return sendHtml(res, 200, 'Login', codeFormPage());

  // --- TV meminta kode pairing baru
  if (p === '/api/pair' && req.method === 'POST') {
    if (!CLIENT_ID) return sendJson(res, 500, { error: 'server_not_configured' });
    sweepPairs();
    if (pairs.size >= MAX_PAIRS) return sendJson(res, 503, { error: 'busy' });
    let code;
    do { code = newCode(); } while (pairs.has(code));
    const pair = {
      code,
      pairId: crypto.randomUUID(),
      secret: crypto.randomBytes(24).toString('hex'),
      created: Date.now(),
      status: 'pending',
    };
    pairs.set(code, pair);
    return sendJson(res, 200, {
      code, pairId: pair.pairId, secret: pair.secret,
      loginUrl: `${PUBLIC_URL}/l/${code}`, verifyUrl: PUBLIC_URL,
      expiresIn: PAIR_TTL_MS / 1000, interval: 3,
    });
  }

  // --- TV polling status pairing
  let m = p.match(/^\/api\/pair\/([0-9a-f-]{36})$/);
  if (m && req.method === 'GET') {
    const pair = findPairById(m[1]);
    if (!pair || pair.secret !== url.searchParams.get('secret')) return sendJson(res, 404, { status: 'expired' });
    if (pair.status === 'done') {
      pairs.delete(pair.code); // hanya diserahkan sekali
      return sendJson(res, 200, { status: 'done', ...pair.result });
    }
    if (pair.status === 'error') return sendJson(res, 200, { status: 'error', error: pair.error });
    return sendJson(res, 200, { status: pair.status });
  }

  // --- user membuka link login (dari QR atau form kode)
  m = p.match(/^\/l\/?([A-Za-z0-9]*)$/);
  if (m && req.method === 'GET') {
    const code = (m[1] || url.searchParams.get('code') || '').toUpperCase().trim();
    const pair = pairs.get(code);
    if (!pair || (pair.status !== 'pending' && pair.status !== 'opened')) {
      return sendHtml(res, 404, 'Kode tidak valid', codeFormPage(code ? 'Kode tidak ditemukan atau sudah kedaluwarsa.' : ''));
    }
    pair.status = 'opened';
    const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    auth.search = new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      response_type: 'code',
      scope: SCOPES,
      access_type: 'offline',
      prompt: 'consent select_account',
      include_granted_scopes: 'true',
      state: code,
    }).toString();
    res.writeHead(302, { Location: auth.toString() });
    return res.end();
  }

  // --- callback dari Google
  if (p === '/oauth2callback' && req.method === 'GET') {
    const code = url.searchParams.get('state') || '';
    const pair = pairs.get(code);
    if (!pair) return sendHtml(res, 400, 'Gagal', '<h1 class="err">Sesi kedaluwarsa</h1><p>Ulangi dari perangkat Tizen.</p>');
    const err = url.searchParams.get('error');
    if (err) {
      pair.status = 'error'; pair.error = err;
      return sendHtml(res, 400, 'Dibatalkan', `<h1 class="err">Login dibatalkan</h1><p>${esc(err)}</p>`);
    }
    const t = await googleToken({ code: url.searchParams.get('code') || '', redirect_uri: REDIRECT_URI, grant_type: 'authorization_code' });
    if (!t.ok || !t.data.refresh_token) {
      pair.status = 'error'; pair.error = t.data.error || 'no_refresh_token';
      return sendHtml(res, 400, 'Gagal', `<h1 class="err">Gagal menukar token</h1><p><code>${esc(pair.error)}</code></p>`);
    }
    if (!hasDriveScope(t.data.scope)) {
      // Izin Drive tidak dicentang: cabut token, TV tetap menunggu, minta ulang.
      fetch('https://oauth2.googleapis.com/revoke', { method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: t.data.refresh_token }) }).catch(() => {});
      pair.status = 'opened';
      return sendHtml(res, 403, 'Izin Drive belum diberikan', scopePage(code));
    }
    const info = decodeJwtPayload(t.data.id_token || '');
    pair.result = {
      refresh_token: t.data.refresh_token,
      access_token: t.data.access_token,
      expires_in: t.data.expires_in,
      scope: t.data.scope,
      email: info.email || '',
      name: info.name || '',
      picture: info.picture || '',
    };
    pair.status = 'done';
    return sendHtml(res, 200, 'Berhasil', `<h1 class="ok">✓ Berhasil terhubung</h1>
<p>Akun <b>${esc(info.email || '')}</b> sudah tersambung. Silakan kembali ke TV / perangkat Tizen Anda.</p>`);
  }

  // --- refresh token -> access token
  if (p === '/api/token' && req.method === 'POST') {
    const body = await readBody(req).catch(() => ({}));
    if (!body.refresh_token) return sendJson(res, 400, { error: 'missing_refresh_token' });
    const t = await googleToken({ refresh_token: body.refresh_token, grant_type: 'refresh_token' });
    if (!t.ok) return sendJson(res, t.status === 400 ? 401 : 502, { error: t.data.error || 'refresh_failed' });
    return sendJson(res, 200, { access_token: t.data.access_token, expires_in: t.data.expires_in });
  }

  // --- tiket streaming
  if (p === '/api/ticket' && req.method === 'POST') {
    const body = await readBody(req).catch(() => ({}));
    if (!body.refresh_token) return sendJson(res, 400, { error: 'missing_refresh_token' });
    if (tickets.size > 10000) return sendJson(res, 503, { error: 'busy' });
    const ticket = crypto.randomBytes(24).toString('base64url');
    tickets.set(ticket, { refresh_token: body.refresh_token, created: Date.now() });
    const tok = await ticketAccessToken(ticket);
    if (!tok) return sendJson(res, 401, { error: 'invalid_grant' });
    return sendJson(res, 200, { ticket, expires_in: TICKET_TTL_MS / 1000 });
  }

  // --- cabut akses
  if (p === '/api/revoke' && req.method === 'POST') {
    const body = await readBody(req).catch(() => ({}));
    if (body.token) {
      await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(body.token), { method: 'POST' }).catch(() => {});
    }
    return sendJson(res, 200, { ok: true });
  }

  // --- proxy streaming: /stream/<fileId>/<namaFile>?t=<accessToken>[&export=<mime>]
  m = p.match(/^\/stream\/([A-Za-z0-9_-]{10,})(?:\/[^/]*)?$/);
  if (m && (req.method === 'GET' || req.method === 'HEAD')) {
    return proxyStream(req, res, m[1], url);
  }

  sendJson(res, 404, { error: 'not_found' });
}

const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];

async function proxyStream(req, res, fileId, url) {
  const ticket = url.searchParams.get('k');
  const token = ticket
    ? await ticketAccessToken(ticket)
    : url.searchParams.get('t') || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return sendJson(res, 401, { error: ticket ? 'invalid_ticket' : 'missing_token' });

  const exportMime = url.searchParams.get('export');
  const target = exportMime
    ? `${DRIVE_API}/files/${fileId}/export?mimeType=${encodeURIComponent(exportMime)}`
    : `${DRIVE_API}/files/${fileId}?alt=media&supportsAllDrives=true&acknowledgeAbuse=false`;

  const headers = { Authorization: `Bearer ${token}` };
  if (req.headers.range && !exportMime) headers.Range = req.headers.range;
  if (req.headers['if-range']) headers['If-Range'] = req.headers['if-range'];

  const ac = new AbortController();
  res.on('close', () => ac.abort());

  let upstream;
  try {
    upstream = await fetch(target, { headers, signal: ac.signal });
  } catch (e) {
    if (!res.headersSent) sendJson(res, 502, { error: 'upstream_failed' });
    return;
  }

  const out = {};
  for (const h of PASS_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) out[h] = v;
  }
  if (!exportMime && !out['accept-ranges'] && upstream.ok) out['accept-ranges'] = 'bytes';
  const dl = url.searchParams.get('dl');
  if (dl) out['content-disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(dl)}`;
  out['cache-control'] = 'private, max-age=0';
  res.writeHead(upstream.status, out);

  if (req.method === 'HEAD' || !upstream.body) { ac.abort(); return res.end(); }
  Readable.fromWeb(upstream.body)
    .on('error', () => res.destroy())
    .pipe(res);
}

// -------------------------------------------------------------------- server
const server = http.createServer((req, res) => {
  handle(req, res).catch(err => {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: 'internal' });
    else res.destroy();
  });
});

server.listen(PORT, () => {
  console.log(`Drive FM relay berjalan di port ${PORT}`);
  console.log(`  PUBLIC_URL   : ${PUBLIC_URL}`);
  console.log(`  Redirect URI : ${REDIRECT_URI}  (daftarkan di Google Cloud Console)`);
});

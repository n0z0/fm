# Relay Drive FM di Cloudflare Workers (gratis, tanpa VPS)

Relay ini punya fungsi yang sama dengan `relay-server/` (versi Node), tetapi berjalan di Cloudflare Workers. Aplikasi di TV tidak perlu diubah, cukup isi alamat Worker sebagai "Server relay".

- **Gratis**: paket Workers Free mencakup 100.000 request per hari, jauh lebih dari cukup untuk pemakaian pribadi.
- **Otomatis HTTPS** di `https://drivefm-relay.<subdomain-anda>.workers.dev`, sehingga login lewat QR dari HP langsung jalan.
- **Tanpa perangkat yang harus menyala** di rumah.
- **Bisa di-deploy sepenuhnya dari GitHub Actions**: tidak perlu memasang Node, cukup klik-klik di browser.

---

## Langkah 1 — Akun Cloudflare

1. Daftar gratis di <https://dash.cloudflare.com/sign-up>.
2. Buka **Workers & Pages → Create application → Start with Hello World!**, beri nama Worker **`fm`**, lalu klik **Deploy**. Langkah ini sekaligus membuat subdomain workers.dev Anda. Alamat yang muncul, misalnya `https://fm.budi.workers.dev`, adalah alamat relay. Nama Worker harus sama dengan `name` di `wrangler.toml` (saat ini `fm`); GitHub Actions nanti mengganti isi Worker Hello World ini dengan kode relay.
3. Catat **Account ID**. Lokasinya di halaman **Workers & Pages**, kolom kanan, atau di URL dashboard `dash.cloudflare.com/<ACCOUNT_ID>/...`.

## Langkah 2 — Kredensial Google

1. Buka <https://console.cloud.google.com/> lalu buat project (atau pakai project yang sudah ada).
2. **APIs & Services → Library**: cari **Google Drive API**, lalu klik **Enable**.
3. **OAuth consent screen**:
   - Pilih tipe **External**, isi nama aplikasi dan email.
   - Di **Test users**, tambahkan akun Gmail yang akan dipakai di TV.
4. **Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**
   - Authorized redirect URIs: `https://fm.budi.workers.dev/oauth2callback` (ganti `budi` dengan subdomain Anda)
5. Catat **Client ID** dan **Client secret**.

> Selama consent screen berstatus *Testing*, login di TV kedaluwarsa setiap 7 hari dan harus diulang. Agar tidak kedaluwarsa, klik **Publish app** (status *In production*). Untuk pemakaian pribadi, verifikasi Google tidak wajib. Google hanya menampilkan peringatan "aplikasi belum diverifikasi" saat login, yang bisa dilewati lewat *Advanced → Go to …*.

## Langkah 3 — Deploy

### Cara A: lewat GitHub Actions (tanpa install apa pun)

1. Buat **API token** Cloudflare:
   - Buka <https://dash.cloudflare.com/profile/api-tokens>, lalu **Create Token**.
   - Pilih template **Edit Cloudflare Workers**, lalu **Continue to summary → Create Token**.
   - Salin token yang muncul.
2. Di GitHub buka repo → **Settings → Secrets and variables → Actions → New repository secret**, lalu tambahkan:

   | Secret | Isi |
   |---|---|
   | `CLOUDFLARE_API_TOKEN` | token dari langkah 1 |
   | `CLOUDFLARE_ACCOUNT_ID` | Account ID Cloudflare |
   | `GOOGLE_CLIENT_ID` | Client ID Google |
   | `GOOGLE_CLIENT_SECRET` | Client secret Google |

3. Masih di halaman yang sama, buka tab **Variables** dan tambahkan `RELAY_URL` = `https://fm.budi.workers.dev`. Alamat ini akan ditanam ke aplikasi, jadi TV tidak perlu diisi manual.
4. Buka tab **Actions → Build & Release → Run workflow**, atau cukup push commit apa saja ke `main`. Job **deploy-worker** akan men-deploy Worker dan memasang kredensial Google. Job **build** akan membuat `.wgt` baru yang sudah berisi alamat relay.

### Cara B: dari komputer sendiri (butuh Node.js)

```bash
cd relay-worker
npm install
npx wrangler login                       # buka browser, izinkan akses
npx wrangler deploy                      # mencetak URL Worker
npx wrangler secret put GOOGLE_CLIENT_ID      # tempel Client ID
npx wrangler secret put GOOGLE_CLIENT_SECRET  # tempel Client secret
```

## Langkah 4 — Cek

Buka `https://fm.budi.workers.dev/health` di browser. Hasilnya harus:

```json
{"ok":true,"configured":true,"runtime":"cloudflare-workers"}
```

Kalau `configured` bernilai `false`, berarti secret Google belum terpasang. Ulangi Langkah 3.

## Langkah 5 — Pakai di TV

1. Buka **Drive FM** lalu pilih **Hubungkan Google Drive**.
2. Bila diminta, isi **Server relay** dengan `https://fm.budi.workers.dev`. Tidak perlu bila Anda sudah mengisi variable `RELAY_URL`.
3. Pindai QR dengan HP, login Google, lalu izinkan akses. TV akan tersambung otomatis.

## Streaming video: dua pilihan

Di aplikasi, buka **Pengaturan → Mode streaming**:

- **Langsung ke Google (eksperimental)**: video diambil TV langsung dari Google, tidak lewat Worker. Coba ini dulu. Kalau video bisa diputar, inilah yang paling hemat.
- **Lewat server relay**: video diteruskan oleh Worker. Pasti jalan, tetapi semua data video lewat Cloudflare. Menyajikan video dalam jumlah besar lewat Workers berpotensi dianggap melanggar ketentuan layanan Cloudflare. Untuk pemakaian pribadi sesekali biasanya tidak masalah, tetapi risikonya ada. Kalau ingin mematikan proxy ini sepenuhnya, ubah `DISABLE_STREAM = "true"` di `wrangler.toml`.

Login, daftar file, gambar, dan dokumen tidak terpengaruh pilihan ini.

## Pertanyaan umum

**`*.workers.dev` tidak bisa dibuka dari ISP saya.**
Hubungkan domain sendiri ke Worker: **Workers & Pages → fm → Settings → Domains & Routes → Add Custom Domain**. Setelah itu ganti juga redirect URI di Google dan alamat relay di aplikasi.

**Apakah token saya tersimpan di Cloudflare?**
Hanya sebentar. Hasil login disimpan di Durable Object maksimal 10 menit sampai diambil TV, lalu langsung dihapus. Tiket stream tidak disimpan di mana pun: isinya refresh token yang dienkripsi (AES-GCM) dan hanya bisa dibuka oleh Worker Anda sendiri.

**Mau ganti nama Worker?**
Ubah `name` di `wrangler.toml`. Alamatnya akan berubah, jadi sesuaikan juga redirect URI di Google dan `RELAY_URL`.

**Batas paket gratis?**
Untuk satu rumah tangga hampir tidak mungkin tercapai. Login hanya memakan beberapa puluh request. Satu film lewat proxy memakan puluhan sampai ratusan request, karena setiap *seek* dihitung satu request.

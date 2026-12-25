# Drive FM — File Manager Tizen dengan Google Drive

File manager untuk **Tizen OS** (dioptimalkan untuk TV Samsung, tetap bisa dipakai dengan sentuhan/mouse) yang tersambung langsung ke **Google Drive**. File di Drive bisa dijelajahi dan **di-stream langsung** tanpa diunduh dulu. Setiap file otomatis dibuka di "aplikasi" yang cocok:

| Jenis file | Dibuka dengan |
|---|---|
| Gambar (jpg, png, gif, webp, heic, …) | **Galeri**: geser kiri/kanan, zoom, putar, slideshow, filmstrip |
| Video (mp4, mkv, avi, mov, ts, webm, …) | **Pemutar video**: AVPlay native Samsung (MKV/HEVC, subtitle & trek audio tertanam) atau HTML5, subtitle eksternal `.srt`/`.vtt` bernama sama di folder yang sama (`Film.srt`, `Film.id.srt`), lanjut dari posisi terakhir, playlist satu folder |
| Audio (mp3, flac, m4a, ogg, wav, …) | **Pemutar musik** dengan daftar putar |
| PDF | **Office viewer** (pdf.js) |
| DOCX | Office viewer (mammoth), atau konversi Google agar tampilan lebih presisi |
| XLSX / XLS / ODS / CSV | Office viewer (SheetJS): tabel dan tab sheet |
| PPTX / PPT / DOC / ODT / ODP / RTF | Dikonversi lewat Google Drive menjadi PDF |
| Google Docs / Sheets / Slides | Diekspor ke PDF atau XLSX |
| Teks / kode / subtitle | Penampil teks |
| Lainnya (zip, apk, …) | Aplikasi sistem Tizen (AppControl) bila ada |

Di Pengaturan, pilihan **"Buka file dengan"** menentukan apakah file dibuka di aplikasi sistem Tizen (galeri, video player, atau office bawaan perangkat) atau di penampil bawaan Drive FM. Menu **"Buka dengan…"** tersedia untuk setiap file.

Fitur lain:
- **Drive**: Drive Saya, Dibagikan, Berbintang, Terbaru, Drive Bersama, Cari (nama + isi), ganti nama, hapus ke sampah, beri bintang, folder baru, pintasan (shortcut)
- **Perangkat**: Unduhan, Dokumen, Gambar, Video, Musik, USB/SD. Bisa ganti nama, hapus, folder baru, dan file tersembunyi
- **Salin/Potong → Tempel** lintas sumber: Drive→perangkat (unduh), perangkat→Drive (unggah resumable), Drive↔Drive, dan perangkat↔perangkat
- Panel **Transfer** dengan progres dan tombol batal
- Navigasi penuh dengan **remote TV**: D-pad, tombol warna, tombol media, dan tahan OK untuk membuka menu

## Arsitektur

```
 TV / perangkat Tizen                    Server relay (Node.js)              Google
┌─────────────────────┐  pairing/token  ┌──────────────────────┐  OAuth   ┌───────────┐
│ Drive FM (.wgt)     │ ──────────────▶ │ /api/pair, /api/token│ ───────▶ │ accounts  │
│  daftar file  ──────┼─────────── Drive API (langsung) ──────────────────▶│ Drive API │
│  video/audio  ──────┼──▶ /stream/<id> (proxy HTTP Range) ───────────────▶│           │
└─────────────────────┘                 └──────────────────────┘          └───────────┘
        ▲ QR / kode
  HP/PC: login Google
```

Kenapa perlu **server relay**?
1. **Login**: Google tidak mengizinkan halaman login di dalam webview TV. Alur "OAuth untuk TV" bawaan Google juga hanya memberi akses ke file yang dibuat aplikasi sendiri. Karena itu TV menampilkan QR atau kode, lalu Anda login di HP/PC. Relay menukar kode login itu menjadi token. *Client secret* tetap di server, tidak pernah disimpan di TV.
2. **Streaming**: pemutar video (AVPlay/`<video>`) dan aplikasi lain tidak bisa mengirim header `Authorization`. Relay meneruskan stream Drive lewat URL biasa dengan dukungan *seek* (HTTP Range). Relay juga memakai "tiket stream" yang memperbarui token sendiri, sehingga film berdurasi lebih dari 1 jam tidak terputus.

Daftar file, gambar, dan dokumen diambil **langsung** dari Google API tanpa lewat relay. Relay hanya dilewati saat login dan saat streaming media.

## 1. Siapkan Google Cloud

1. Buka <https://console.cloud.google.com/>, buat project, lalu aktifkan **Google Drive API**.
2. **OAuth consent screen**: pilih tipe *External*, lalu tambahkan akun Google Anda di *Test users*. Mode *Testing* cukup untuk dipakai sendiri, dengan batas 100 pengguna. Catatan: refresh token di mode Testing kedaluwarsa setelah 7 hari. Untuk pemakaian jangka panjang, ubah ke *In production* (scope `drive` memerlukan verifikasi Google bila dipakai publik).
3. **Credentials → Create credentials → OAuth client ID**, lalu pilih tipe **Web application**.
   - *Authorized redirect URIs*: `https://<alamat-relay-anda>/oauth2callback`
   - Untuk uji lokal: `http://localhost:8787/oauth2callback`
4. Catat **Client ID** dan **Client secret**.

## 2. Jalankan server relay

> **Paling mudah, tanpa VPS dan tanpa install apa pun:** deploy relay ke **Cloudflare Workers** (gratis) langsung dari GitHub Actions. Ikuti panduan [relay-worker/README.md](relay-worker/README.md). Bagian di bawah ini untuk menjalankan relay Node di perangkat sendiri.


Butuh Node.js 18 atau lebih baru. Relay tidak punya dependensi tambahan.

```bash
cd relay-server
cp .env.example .env     # isi PUBLIC_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
node server.js
```

Atau pakai Docker:

```bash
docker build -t drivefm-relay relay-server
docker run -d -p 8787:8787 --env-file relay-server/.env drivefm-relay
```

Pilihan tempat menjalankan relay:
- **Publik (disarankan)**: VPS, Render, Railway, Fly.io, atau tunnel seperti Cloudflare Tunnel. Wajib HTTPS agar QR bisa dipindai dari HP.
- **Lokal di PC**: set `PUBLIC_URL=http://localhost:8787`. Di TV, isi alamat relay dengan IP PC, misalnya `http://192.168.1.10:8787`. Login Google harus dilakukan dari browser di PC tersebut: buka `http://localhost:8787` lalu ketik kode yang tampil di TV. Google hanya menerima redirect `http` untuk `localhost`.

Cek relay dengan membuka `https://<relay>/health`. Hasilnya harus `{"ok":true,"configured":true}`.

## 3. Pasang aplikasi di TV

Cara termudah: unduh `DriveFM-vX.Y.Z.wgt` dari halaman **[Releases](../../releases)**.

1. Aktifkan **Developer Mode** di TV: buka *Apps*, ketik `12345` dengan remote, aktifkan, isi IP PC Anda, lalu restart TV.
2. Di PC yang sudah terpasang Tizen Studio atau CLI:
   ```bash
   sdb connect <IP-TV>
   tizen install -n DriveFM-v1.0.0.wgt -t <nama-perangkat dari `sdb devices`>
   ```
3. Buka **Drive FM**, pilih **Hubungkan Google Drive**, isi alamat relay bila diminta, lalu pindai QR.

> **Sertifikat Samsung**: TV Samsung asli hanya mau memasang `.wgt` yang ditandatangani **sertifikat Samsung** (dibuat di Tizen Studio → Certificate Manager, terikat ke DUID TV Anda). `.wgt` yang ditandatangani sertifikat publik Tizen hanya bisa dipakai di emulator. Lihat bagian [Sertifikat](#sertifikat-untuk-tv-asli).

## 4. Build sendiri

```bash
npm install
npm run build                 # hasil di app/ (app/js/app.js + app/lib)
RELAY_URL=https://relay-anda.example.com npm run build   # tanam alamat relay default
npm run serve                 # dev server http://localhost:8000 (UI bisa dicoba di Chrome)
```

Kemas menjadi `.wgt` dengan Tizen CLI:

```bash
TIZEN=~/tizen-studio/tools/ide/bin/tizen \
AUTHOR_P12=/path/author.p12 AUTHOR_PASSWORD=xxx \
DISTRIBUTOR_P12=/path/distributor.p12 DISTRIBUTOR_PASSWORD=yyy \
./scripts/package-wgt.sh      # hasil: dist/DriveFM-v<versi>.wgt
```

Tanpa `AUTHOR_P12`, skrip membuat sertifikat author sementara. Tanpa `DISTRIBUTOR_P12`, skrip memakai distributor publik Tizen dari SDK. Folder `app/` juga bisa di-*import* ke Tizen Studio (*File → Import → Tizen → Tizen Project*) setelah menjalankan `npm run build`.

## GitHub Actions: build, auto-tag, dan release

Workflow `.github/workflows/build-release.yml` berjalan setiap **push ke `main`**:

1. Menghitung versi berikutnya dari tag terakhir. Dua angka depan diambil dari `package.json` (`1.0`), angka patch naik otomatis: `v1.0.0`, `v1.0.1`, dan seterusnya.
2. Build aplikasi lalu memasang Tizen Studio CLI (di-cache) dan mengemas `.wgt` bertanda tangan.
3. Membuat **tag** dan **GitHub Release** berisi `DriveFM-vX.Y.Z.wgt`, `drivefm-relay-vX.Y.Z.zip`, dan `SHA256SUMS.txt`.

Perubahan yang hanya menyentuh `*.md` atau `LICENSE` tidak memicu release. Pull request hanya di-build, dan hasilnya bisa diunduh sebagai artefak. Untuk menaikkan versi minor atau mayor, ubah `version` di `package.json`, misalnya menjadi `1.1.0`.

Isi di **Settings → Secrets and variables → Actions**:

| Nama | Jenis | Isi |
|---|---|---|
| `RELAY_URL` | Variable | Alamat relay default yang ditanam ke aplikasi (opsional) |
| `TIZEN_AUTHOR_P12` | Secret | `base64 -w0 author.p12` |
| `TIZEN_AUTHOR_PASSWORD` | Secret | Password sertifikat author |
| `TIZEN_DISTRIBUTOR_P12` | Secret | `base64 -w0 distributor.p12` (sertifikat Samsung, opsional) |
| `TIZEN_DISTRIBUTOR_PASSWORD` | Secret | Password distributor |
| `TIZEN_DISTRIBUTOR_CA` | Secret | `base64 -w0` sertifikat CA distributor (opsional) |

Tanpa secret sertifikat, workflow tetap berjalan, tetapi tiap release ditandatangani sertifikat sementara yang berbeda-beda. Akibatnya, untuk memperbarui aplikasi di perangkat, versi lama harus di-uninstall dulu.

Sertifikat author permanen cukup dibuat sekali, lalu disimpan sebagai `TIZEN_AUTHOR_P12` dan `TIZEN_AUTHOR_PASSWORD`. Jangan memakai `tizen certificate`: perintah itu selalu memasang tanggal akhir 1 Januari 2027. Terbitkan langsung dari kunci "Tizen Developers CA" bawaan SDK.

Rantainya harus berakar di **"Tizen Developers Root"** (sertifikat CA di `scripts/certs/tizen-developers-ca.pem`). TV Samsung Tizen ≤6 tidak mengenal root baru ("Root Class") dan menolaknya dengan `Check certificate error: Invalid certificate chain (-12)`. TV juga tidak memeriksa tanggal kedaluwarsa rantai, sehingga distributor publik lama tetap dipakai. `package-wgt.sh` otomatis mengemas ulang rantai author dengan CA ini.

```bash
DEV=~/tizen-studio/tools/certificate-generator/certificates/developer
CAPW=$(sed -n 's/^PASSWD_OF_ISSUER_FOR_DEV=//p' $DEV/conf.ini | tr -d '\r')
openssl rsa -in $DEV/tizen-developer-ca-privatekey.pem -passin "pass:$CAPW" -out ca.key
printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=codeSigning\n' > ext.cnf
openssl req -new -newkey rsa:2048 -nodes -keyout author.key -subj "/C=ID/CN=Drive FM" -out author.csr
openssl x509 -req -in author.csr -CA scripts/certs/tizen-developers-ca.pem -CAkey ca.key -sha512 -days 5450 \
  -set_serial 0x$(openssl rand -hex 8) -extfile ext.cnf -out author.pem
openssl pkcs12 -export -inkey author.key -in author.pem -certfile scripts/certs/tizen-developers-ca.pem \
  -name drivefm -out author.p12 -certpbe PBE-SHA1-3DES -keypbe PBE-SHA1-3DES -macalg sha1   # password: pakai minimal satu '-'
rm ca.key author.key
```

TV Samsung 2023 ke atas (Tizen 7+) butuh sertifikat Samsung. TizenBrew Installer membuatnya otomatis dan menandatangani ulang aplikasi.

### Sertifikat untuk TV asli

1. Di Tizen Studio buka **Tools → Certificate Manager**, buat profil baru tipe **Samsung**, pilih **TV**, lalu login akun Samsung dan masukkan **DUID** TV. DUID terlihat di Device Manager setelah `sdb connect`.
2. Hasilnya `author.p12` dan `distributor.p12` di `~/SamsungCertificate/<profil>/`.
3. Encode ke base64, lalu simpan sebagai secret di atas.

## Tombol remote

| Tombol | Daftar file | Galeri | Pemutar | Dokumen |
|---|---|---|---|---|
| OK | buka | info | putar/jeda | halaman berikutnya |
| Tahan OK | menu file | menu (Kembali, slideshow…) | menu (Kembali, subtitle, audio…) | menu (Kembali) |
| 🔴 Merah / Tools | menu file | putar gambar | dari awal | ke halaman 1 |
| 🟢 Hijau | menu folder (folder baru, tempel, urutkan…) | kualitas asli | subtitle | — |
| 🟡 Kuning | grid ↔ daftar | slideshow | pengaturan subtitle (bahasa, geser waktu, ukuran) | zoom pas lebar/tinggi |
| 🔵 Biru | cari di Drive | — | trek audio | sheet berikutnya |
| ◀ ▶ | pindah | gambar sebelumnya/berikutnya | mundur/maju (makin cepat bila ditekan berulang) | halaman |
| ▲ ▼ | pindah | zoom (▲) | file sebelumnya/berikutnya | gulir |
| CH± / ⏮⏭ | halaman daftar | gambar | file | halaman/sheet |
| Kembali | naik folder, tekan 2× untuk keluar | tutup | tutup | tutup |

Tombol Kembali di remote rusak? Pakai tombol **◀ Kembali** di layar (kiri atas daftar file, kanan atas pemutar/galeri, kiri atas dokumen), pilihan **Kembali ke folder** di menu Tahan OK, atau **Tutup** di setiap menu.

## Keamanan & privasi

- Refresh token disimpan di `localStorage` perangkat. Client secret hanya ada di server relay.
- Relay tidak menyimpan file. Pairing hanya disimpan di memori (10 menit), begitu juga tiket stream (12 jam).
- Saat streaming, URL berisi tiket. Gunakan **HTTPS** untuk relay publik.
- Scope default adalah `drive` (baca dan tulis) untuk fitur rename, hapus, dan unggah. Bila cukup baca saja, set `GOOGLE_SCOPES=openid email profile https://www.googleapis.com/auth/drive.readonly` di `.env` relay. Perlu diingat, konversi PPTX/DOC ke PDF butuh akses tulis sementara.

## Struktur proyek

```
app/                 proyek Tizen (config.xml, index.html, css, ikon) — hasil build masuk ke sini
src/                 kode sumber aplikasi (ES modules, di-bundle esbuild → app/js/app.js)
  ui/                shell, dialog, login QR, pengaturan, transfer
  viewers/           galeri, pemutar video/audio, office viewer
relay-server/        server relay (Node.js tanpa dependensi)
relay-worker/        server relay versi Cloudflare Workers (gratis, tanpa VPS)
scripts/             build.mjs, package-wgt.sh
.github/workflows/   CI: build, auto-tag, release
```

Target minimum adalah **Tizen 4.0** (TV Samsung 2018 ke atas). Bundle ditranspile ke Chromium 56. Untuk profil lain (mobile/wearable), ubah `<tizen:profile>` di `app/config.xml`.

## Lisensi

GPL-3.0 — lihat [LICENSE](LICENSE).

#!/usr/bin/env bash
# Kemas app/ menjadi .wgt bertanda tangan dengan Tizen CLI.
#
# Env (semua opsional):
#   TIZEN            path ke biner `tizen` (default: tizen di PATH atau ~/tizen-studio)
#   VERSION          versi untuk nama file (default: dari app/config.xml)
#   OUT_DIR          folder hasil (default: dist)
#   AUTHOR_P12       sertifikat author (.p12). Bila kosong dibuat sertifikat sementara.
#   AUTHOR_PASSWORD  password sertifikat author
#   DISTRIBUTOR_P12  sertifikat distributor (mis. sertifikat Samsung untuk TV asli).
#                    Default: distributor publik Tizen dari SDK.
#   DISTRIBUTOR_PASSWORD, DISTRIBUTOR_CA (opsional)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="${OUT_DIR:-$ROOT/dist}"
TIZEN="${TIZEN:-$(command -v tizen || echo "$HOME/tizen-studio/tools/ide/bin/tizen")}"
[ -x "$TIZEN" ] || { echo "Tizen CLI tidak ditemukan ($TIZEN)"; exit 1; }
SDK="$(cd "$(dirname "$TIZEN")/../../.." && pwd)"
VERSION="${VERSION:-$(sed -n 's/.*<widget[^>]*[[:space:]]version="\([^"]*\)".*/\1/p' "$ROOT/app/config.xml" | head -1)}"
[ -f "$ROOT/app/js/app.js" ] || { echo "app/js/app.js belum ada — jalankan 'npm run build' dulu"; exit 1; }

WORK="$(mktemp -d)"
[ -n "${KEEP_WORK:-}" ] || trap 'rm -rf "$WORK"' EXIT

# --- sertifikat author
if [ -z "${AUTHOR_P12:-}" ]; then
  echo "::warning::AUTHOR_P12 tidak diset — memakai sertifikat author sementara (update di perangkat perlu uninstall dulu)."
  AUTHOR_PASSWORD="Dfm-$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 17)"
  # Diterbitkan langsung dari "Tizen Developers CA" milik SDK. `tizen certificate`
  # memasang tanggal akhir tetap 2027-01-01, jadi tidak dipakai.
  DEV="$SDK/tools/certificate-generator/certificates/developer"
  CAPW="$(sed -n 's/^PASSWD_OF_ISSUER_FOR_DEV=//p' "$DEV/conf.ini" | tr -d '\r\n')"
  cp "$ROOT/scripts/certs/tizen-developers-ca.pem" "$WORK/ca.pem"
  CAPW="$CAPW" openssl rsa -in "$DEV/tizen-developer-ca-privatekey.pem" -passin env:CAPW -out "$WORK/ca.key" 2>/dev/null
  printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=codeSigning\n' > "$WORK/ext.cnf"
  openssl genrsa -out "$WORK/author.key" 2048 2>/dev/null
  openssl req -new -key "$WORK/author.key" -subj "/C=ID/CN=DriveFM" -out "$WORK/author.csr"
  openssl x509 -req -in "$WORK/author.csr" -CA "$WORK/ca.pem" -CAkey "$WORK/ca.key" -sha512 -days 3650 \
    -set_serial "0x$(openssl rand -hex 8)" -extfile "$WORK/ext.cnf" -out "$WORK/author.pem" 2>/dev/null
  AP="$AUTHOR_PASSWORD" openssl pkcs12 -export -inkey "$WORK/author.key" -in "$WORK/author.pem" \
    -certfile "$WORK/ca.pem" -name drivefm -passout env:AP -out "$WORK/author.p12" \
    -certpbe PBE-SHA1-3DES -keypbe PBE-SHA1-3DES -macalg sha1
  rm -f "$WORK/ca.key" "$WORK/author.key"
  AUTHOR_P12="$WORK/author.p12"
fi

# --- sertifikat distributor (default: distributor publik Tizen dari SDK)
if [ -z "${DISTRIBUTOR_P12:-}" ]; then
  DDIR="$SDK/tools/certificate-generator/certificates/distributor"
  # Sengaja distributor publik LAMA (habis 2022): TV Samsung Tizen <=6 hanya
  # mengenal root-nya dan tidak memeriksa tanggal kedaluwarsa. Versi "-new"
  # berakar di "Tizen Studio Public Root Class" dan ditolak TV dengan
  # "Invalid certificate chain" (-12). TizenBrew memakai rantai yang sama.
  DISTRIBUTOR_P12="$DDIR/tizen-distributor-signer.p12"
  DISTRIBUTOR_CA="${DISTRIBUTOR_CA:-$DDIR/tizen-distributor-ca.cer}"
  # Password bawaan SDK (Tizen Studio 6.x); versi lama memakai "tizenpkcs12passfortestsigning".
  DISTRIBUTOR_PASSWORD=""
  for p in tizenpkcs12passfordsigner tizenpkcs12passfortestsigning; do
    if openssl pkcs12 -in "$DISTRIBUTOR_P12" -passin "pass:$p" -noout -legacy >/dev/null 2>&1 ||
       openssl pkcs12 -in "$DISTRIBUTOR_P12" -passin "pass:$p" -noout >/dev/null 2>&1; then
      DISTRIBUTOR_PASSWORD="$p"; break
    fi
  done
  [ -n "$DISTRIBUTOR_PASSWORD" ] || DISTRIBUTOR_PASSWORD="tizenpkcs12passfordsigner"
fi

# --- profil keamanan
# Password ditulis plaintext ke profiles.xml (CI tidak punya keyring untuk
# `secret-tool`). Catatan: CLI menganggap password yang panjangnya kelipatan 4
# dan hanya berisi karakter base64 sebagai password terenkripsi. Bila begitu,
# sertifikat dikemas ulang dengan password aman.
looks_b64() { local p="$1"; [ $(( ${#p} % 4 )) -eq 0 ] && [[ "$p" =~ ^[A-Za-z0-9+/=]+$ ]]; }
repack() { # repack <in.p12> <oldpass> <out.p12> <newpass>
  local pem="$WORK/repack.pem"
  OLD="$2" openssl pkcs12 -in "$1" -passin env:OLD -nodes -legacy -out "$pem" 2>/dev/null ||
    OLD="$2" openssl pkcs12 -in "$1" -passin env:OLD -nodes -out "$pem"
  NEW="$4" openssl pkcs12 -export -in "$pem" -out "$3" -passout env:NEW \
    -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 2>/dev/null ||
    NEW="$4" openssl pkcs12 -export -in "$pem" -out "$3" -passout env:NEW -legacy
  rm -f "$pem"
}
# Rantai author: TV Tizen <=6 hanya mengenal "Tizen Developers Root". Sertifikat
# yang diterbitkan "Tizen Developers CA" dikemas ulang dengan sertifikat CA lama
# (scripts/certs, kunci sama dengan CA 2041 yang berakar di "Root Class").
AP="$AUTHOR_PASSWORD" openssl pkcs12 -in "$AUTHOR_P12" -passin env:AP -nodes -legacy -out "$WORK/author-all.pem" 2>/dev/null ||
  AP="$AUTHOR_PASSWORD" openssl pkcs12 -in "$AUTHOR_P12" -passin env:AP -nodes -out "$WORK/author-all.pem" 2>/dev/null || true
if [ -s "$WORK/author-all.pem" ] &&
   openssl x509 -in "$WORK/author-all.pem" -noout -issuer 2>/dev/null | grep -q "CN *= *Tizen Developers CA$"; then
  openssl x509 -in "$WORK/author-all.pem" -out "$WORK/author-leaf.pem"
  openssl pkey -in "$WORK/author-all.pem" -out "$WORK/author-leaf.key"
  AP="$AUTHOR_PASSWORD" openssl pkcs12 -export -inkey "$WORK/author-leaf.key" -in "$WORK/author-leaf.pem" \
    -certfile "$ROOT/scripts/certs/tizen-developers-ca.pem" -name drivefm -passout env:AP \
    -out "$WORK/author-chain.p12" -certpbe PBE-SHA1-3DES -keypbe PBE-SHA1-3DES -macalg sha1
  AUTHOR_P12="$WORK/author-chain.p12"
fi
rm -f "$WORK/author-all.pem" "$WORK/author-leaf.key"

if looks_b64 "$AUTHOR_PASSWORD"; then
  NEWPW="Dfm-$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 17)"
  repack "$AUTHOR_P12" "$AUTHOR_PASSWORD" "$WORK/author-repack.p12" "$NEWPW"
  AUTHOR_P12="$WORK/author-repack.p12"; AUTHOR_PASSWORD="$NEWPW"
fi
if looks_b64 "$DISTRIBUTOR_PASSWORD"; then
  NEWPW="Dfm-$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 17)"
  repack "$DISTRIBUTOR_P12" "$DISTRIBUTOR_PASSWORD" "$WORK/dist-repack.p12" "$NEWPW"
  DISTRIBUTOR_P12="$WORK/dist-repack.p12"; DISTRIBUTOR_PASSWORD="$NEWPW"
fi

PROFILES="$WORK/profiles.xml"
AUTHOR_P12="$AUTHOR_P12" AUTHOR_PASSWORD="$AUTHOR_PASSWORD" \
DISTRIBUTOR_P12="$DISTRIBUTOR_P12" DISTRIBUTOR_PASSWORD="$DISTRIBUTOR_PASSWORD" DISTRIBUTOR_CA="${DISTRIBUTOR_CA:-}" \
python3 - "$PROFILES" <<'PY'
import os, sys
from xml.sax.saxutils import quoteattr as q
e = os.environ
xml = f'''<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<profiles active="drivefm" version="3.1">
<profile name="drivefm">
<profileitem ca="" distributor="0" key={q(e["AUTHOR_P12"])} password={q(e["AUTHOR_PASSWORD"])} rootca=""/>
<profileitem ca={q(e.get("DISTRIBUTOR_CA",""))} distributor="1" key={q(e["DISTRIBUTOR_P12"])} password={q(e["DISTRIBUTOR_PASSWORD"])} rootca=""/>
<profileitem ca="" distributor="2" key="" password="" rootca=""/>
</profile>
</profiles>
'''
open(sys.argv[1], "w").write(xml)
PY
"$TIZEN" cli-config "profiles.path=$PROFILES" >/dev/null

# --- build & package
cp -r "$ROOT/app" "$WORK/app"
rm -rf "$WORK/app/.buildResult"
"$TIZEN" build-web -- "$WORK/app" >/dev/null 2>&1 || true   # build-web kadang mencetak stacktrace walau berhasil
[ -f "$WORK/app/.buildResult/config.xml" ] || { echo "build-web gagal"; exit 1; }
"$TIZEN" package -t wgt -s drivefm -- "$WORK/app/.buildResult" < /dev/null

WGT="$(ls "$WORK/app/.buildResult/"*.wgt | head -1)"
[ -f "$WGT" ] || { echo "Packaging gagal"; exit 1; }
mkdir -p "$OUT_DIR"
cp "$WGT" "$OUT_DIR/DriveFM-v$VERSION.wgt"
echo "OK: $OUT_DIR/DriveFM-v$VERSION.wgt"

#!/usr/bin/env node
// Build aplikasi Tizen:
//  - salin library viewer (pdf.js, mammoth, SheetJS, QR) ke app/lib
//  - bundle src/ -> app/js/app.js (ditranspile agar jalan di Tizen 4.0+ / Chromium 56)
//  - opsional: set versi di app/config.xml (APP_VERSION=1.2.3)
//
// Env: RELAY_URL      URL default server relay yang ditanam ke aplikasi
//      APP_VERSION    versi x.y.z untuk config.xml
// Arg: --watch | --serve (server dev di http://localhost:8000)
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.join(root, 'app');
const nm = path.join(root, 'node_modules');
const args = new Set(process.argv.slice(2));

const vendor = [
  ['pdfjs-dist/legacy/build/pdf.min.js', 'lib/pdfjs/pdf.min.js'],
  ['pdfjs-dist/legacy/build/pdf.worker.min.js', 'lib/pdfjs/pdf.worker.min.js'],
  ['mammoth/mammoth.browser.min.js', 'lib/mammoth.browser.min.js'],
  ['xlsx/dist/xlsx.full.min.js', 'lib/xlsx.full.min.js'],
  ['qrcode-generator/dist/qrcode.js', 'lib/qrcode.js'],
];
for (const [from, to] of vendor) {
  const dst = path.join(app, to);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(path.join(nm, from), dst);
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = process.env.APP_VERSION || pkg.version;
if (!/^\d{1,3}\.\d{1,3}\.\d{1,5}$/.test(version)) {
  console.error(`APP_VERSION tidak valid untuk Tizen (harus x.y.z): ${version}`);
  process.exit(1);
}
if (process.env.APP_VERSION) {
  const cfg = path.join(app, 'config.xml');
  const xml = fs.readFileSync(cfg, 'utf8').replace(/(<widget[^>]*\sversion=")[^"]*(")/, `$1${version}$2`);
  fs.writeFileSync(cfg, xml);
}

const options = {
  entryPoints: [path.join(root, 'src/main.js')],
  bundle: true,
  outfile: path.join(app, 'js/app.js'),
  format: 'iife',
  target: ['chrome56'], // Tizen 4.0 (TV 2018) ke atas
  minify: !args.has('--watch') && !args.has('--serve'),
  sourcemap: args.has('--watch') || args.has('--serve') ? 'inline' : false,
  legalComments: 'none',
  define: {
    __RELAY_URL__: JSON.stringify(process.env.RELAY_URL || ''),
    __APP_VERSION__: JSON.stringify(version),
  },
  logLevel: 'info',
};

if (args.has('--watch') || args.has('--serve')) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  if (args.has('--serve')) {
    const { port } = await ctx.serve({ servedir: app, port: 8000 });
    console.log(`Dev server: http://localhost:${port}`);
  }
} else {
  await esbuild.build(options);
  console.log(`Build selesai: versi ${version}${process.env.RELAY_URL ? `, relay ${process.env.RELAY_URL}` : ''}`);
}

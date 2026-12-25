// Penampil dokumen ("office"):
//  PDF               -> pdf.js
//  DOCX              -> mammoth (lokal) atau konversi Google -> PDF (presisi)
//  XLSX/XLS/ODS/CSV  -> SheetJS (tabel + tab sheet)
//  PPT/PPTX/DOC/ODT… -> konversi via Google Drive -> PDF
//  Google Docs/Slides/Drawing -> ekspor PDF; Google Sheets -> ekspor XLSX
//  Teks/kode         -> tampilan teks
import { h, clear, loadScript, errMsg, extOf, blobToArrayBuffer, blobToText } from '../util.js';
import { pushLayer, popLayer } from '../nav.js';
import { menu } from '../ui/dialogs.js';
import { ICONS } from '../filetypes.js';
import { settings } from '../settings.js';
import { isSignedIn } from '../auth.js';
import * as drive from '../drive.js';
import * as localfs from '../localfs.js';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function getBlob(item, exportMime) {
  return item.src === 'local' ? localfs.blob(item) : drive.blob(item, exportMime);
}

async function pdfBlobFor(item) {
  if (item.src === 'drive') {
    if (item.native) return drive.exportPdf(item);
    return drive.convertToPdf(item);
  }
  if (!isSignedIn()) throw new Error('Format ini butuh konversi via Google Drive — login Google dulu.');
  return drive.convertBlobToPdf(await localfs.blob(item), item.name, item.kind);
}

/** Tentukan renderer untuk item. */
function planFor(item) {
  const ext = extOf(item.name);
  const google = settings.get('officeMode') === 'google' && (item.src === 'drive' || isSignedIn());
  switch (item.kind) {
    case 'pdf': return 'pdf';
    case 'gdoc': case 'gslide': case 'gdraw': return 'pdf-export';
    case 'gsheet': return 'sheet-export';
    case 'doc': return ext === 'docx' && !google ? 'docx' : 'pdf-convert';
    case 'sheet': return google && ext !== 'csv' && ext !== 'tsv' ? 'pdf-convert' : 'sheet';
    case 'slide': return 'pdf-convert';
    case 'text': return 'text';
    default: return 'text';
  }
}

export function openOffice(item) {
  let closed = false;
  let keyHandler = null;
  let cleanup = null;

  const title = h('div', { class: 'doc-title' }, item.name);
  const status = h('div', { class: 'doc-status' });
  const tools = h('div', { class: 'doc-tools' });
  const body = h('div', { class: 'doc-body' });
  const loading = h('div', { class: 'doc-loading' }, h('div', { class: 'spinner' }), h('div', { class: 'doc-loading-msg' }, 'Membuka dokumen…'));
  const root = h('div', { class: 'viewer office' },
    h('div', { class: 'doc-bar' },
      h('button', { class: 'v-back focusable', onclick: () => close() }, h('span', { html: ICONS.back }), h('span', null, 'Kembali')),
      title, status, tools), body, loading);
  document.body.appendChild(root);

  function setLoading(msg) {
    loading.style.display = msg ? '' : 'none';
    if (msg) loading.querySelector('.doc-loading-msg').textContent = msg;
  }

  function fail(e) {
    setLoading(null);
    clear(body).appendChild(h('div', { class: 'doc-error' },
      h('div', { class: 'doc-error-t' }, 'Dokumen tidak bisa ditampilkan'), h('div', null, errMsg(e))));
  }

  function scrollBy(dy, dx) {
    body.scrollTop += dy || 0;
    body.scrollLeft += dx || 0;
  }

  function close() {
    if (closed) return;
    closed = true;
    if (cleanup) try { cleanup(); } catch (e) { /* */ }
    popLayer(layer);
    root.remove();
  }

  const layer = pushLayer({
    root,
    onKey(a) {
      if (a === 'back' || a === 'stop') { close(); return true; }
      if (a === 'menu') {
        menu(item.name, [{ label: 'Kembali ke folder', icon: ICONS.back, action: () => close() }],
          'Tahan OK kapan saja untuk membuka menu ini');
        return true;
      }
      if (keyHandler && keyHandler(a) === true) return true;
      const page = body.clientHeight * 0.85;
      switch (a) {
        case 'up': scrollBy(-body.clientHeight * 0.25); break;
        case 'down': scrollBy(body.clientHeight * 0.25); break;
        case 'left': scrollBy(0, -body.clientWidth * 0.25); break;
        case 'right': scrollBy(0, body.clientWidth * 0.25); break;
        case 'prev': scrollBy(-page); break;
        case 'next': case 'enter': scrollBy(page); break;
      }
      return true;
    },
  });

  const plan = planFor(item);
  (async () => {
    try {
      if (plan === 'pdf') {
        setLoading('Mengunduh PDF…');
        await renderPdf(await getBlob(item));
      } else if (plan === 'pdf-export') {
        setLoading('Mengekspor dari Google…');
        await renderPdf(await drive.exportPdf(item));
      } else if (plan === 'pdf-convert') {
        setLoading('Mengonversi via Google Drive…');
        await renderPdf(await pdfBlobFor(item));
      } else if (plan === 'docx') {
        setLoading('Membuka dokumen Word…');
        await renderDocx(await getBlob(item));
      } else if (plan === 'sheet-export') {
        setLoading('Mengekspor spreadsheet…');
        await renderSheet(await drive.blob(item, XLSX_MIME));
      } else if (plan === 'sheet') {
        setLoading('Membuka spreadsheet…');
        await renderSheet(await getBlob(item), extOf(item.name));
      } else {
        setLoading('Membuka file teks…');
        await renderText(await getBlob(item));
      }
      setLoading(null);
    } catch (e) {
      if (!closed) fail(e);
    }
  })();

  // ------------------------------------------------------------------ PDF
  async function renderPdf(blob) {
    await loadScript('lib/pdfjs/pdf.min.js');
    const pdfjsLib = window.pdfjsLib;
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdfjs/pdf.worker.min.js';
    const data = new Uint8Array(await blobToArrayBuffer(blob));
    if (closed) return;
    const doc = await pdfjsLib.getDocument({ data, isEvalSupported: false }).promise;
    if (closed) { doc.destroy(); return; }
    cleanup = () => doc.destroy();
    let pageNo = 1;
    let fit = 'height'; // 'height' | 'width'
    let rendering = null;
    const canvas = h('canvas', { class: 'pdf-canvas' });
    const wrap = h('div', { class: 'pdf-wrap' }, canvas);
    clear(body).appendChild(wrap);
    body.classList.add('pdf');
    clear(tools).appendChild(h('span', { class: 'doc-hint' },
      '◀ ▶ halaman   ▲ ▼ gulir   ', h('b', { class: 'k-yellow' }, '■'), ' zoom'));

    async function render() {
      const page = await doc.getPage(pageNo);
      const vp1 = page.getViewport({ scale: 1 });
      const availW = body.clientWidth - 32, availH = body.clientHeight - 32;
      let scale = fit === 'width' ? availW / vp1.width : Math.min(availW / vp1.width, availH / vp1.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const vp = page.getViewport({ scale: scale * dpr });
      canvas.width = vp.width; canvas.height = vp.height;
      canvas.style.width = vp.width / dpr + 'px';
      canvas.style.height = vp.height / dpr + 'px';
      if (rendering) try { rendering.cancel(); } catch (e) { /* */ }
      rendering = page.render({ canvasContext: canvas.getContext('2d'), viewport: vp });
      try { await rendering.promise; } catch (e) { /* dibatalkan */ }
      status.textContent = 'Halaman ' + pageNo + ' / ' + doc.numPages;
    }
    function goto(n, atBottom) {
      if (n < 1 || n > doc.numPages) return;
      pageNo = n;
      render().then(() => { body.scrollTop = atBottom ? body.scrollHeight : 0; });
    }
    keyHandler = a => {
      const atTop = body.scrollTop <= 2;
      const atBottom = body.scrollTop + body.clientHeight >= body.scrollHeight - 2;
      switch (a) {
        case 'left': case 'prev': goto(pageNo - 1); return true;
        case 'right': case 'next': case 'enter': goto(pageNo + 1); return true;
        case 'up': if (atTop) goto(pageNo - 1, true); else body.scrollTop -= body.clientHeight * 0.3; return true;
        case 'down': if (atBottom) goto(pageNo + 1); else body.scrollTop += body.clientHeight * 0.3; return true;
        case 'yellow': fit = fit === 'height' ? 'width' : 'height'; render(); return true;
        case 'red': goto(1); return true;
      }
      return false;
    };
    body.addEventListener('wheel', e => {
      if (e.deltaY > 0 && body.scrollTop + body.clientHeight >= body.scrollHeight - 2) goto(pageNo + 1);
      else if (e.deltaY < 0 && body.scrollTop <= 2) goto(pageNo - 1, true);
    });
    await render();
  }

  // ----------------------------------------------------------------- DOCX
  async function renderDocx(blob) {
    await loadScript('lib/mammoth.browser.min.js');
    const res = await window.mammoth.convertToHtml({ arrayBuffer: await blobToArrayBuffer(blob) });
    if (closed) return;
    const paper = h('div', { class: 'paper', html: res.value || '<p><i>(dokumen kosong)</i></p>' });
    // Tautan dalam dokumen jangan membuka navigasi keluar app
    Array.prototype.forEach.call(paper.querySelectorAll('a'), a => a.removeAttribute('href'));
    clear(body).appendChild(paper);
    status.textContent = 'Word';
    clear(tools).appendChild(h('span', { class: 'doc-hint' }, '▲ ▼ gulir   CH± / OK halaman'));
  }

  // ---------------------------------------------------------------- Sheet
  async function renderSheet(blob, ext) {
    await loadScript('lib/xlsx.full.min.js');
    const XLSX = window.XLSX;
    let wb;
    if (ext === 'csv' || ext === 'tsv') {
      wb = XLSX.read(await blobToText(blob), { type: 'string', FS: ext === 'tsv' ? '\t' : undefined });
    } else {
      wb = XLSX.read(new Uint8Array(await blobToArrayBuffer(blob)), { type: 'array', cellDates: true });
    }
    if (closed) return;
    let si = 0;
    const tabs = h('div', { class: 'sheet-tabs' });
    const holder = h('div', { class: 'sheet-holder' });
    clear(body).append(holder);
    clear(tools).append(tabs, h('span', { class: 'doc-hint' }, '◀ ▶ ▲ ▼ gulir   CH± sheet'));
    wb.SheetNames.forEach((n, k) => tabs.appendChild(h('span', { class: 'sheet-tab', onclick: () => show(k) }, n)));
    function show(k) {
      si = k;
      const ws = wb.Sheets[wb.SheetNames[k]];
      holder.innerHTML = XLSX.utils.sheet_to_html(ws, { editable: false });
      const tbl = holder.querySelector('table');
      if (tbl) tbl.className = 'sheet-table';
      Array.prototype.forEach.call(tabs.children, (t, j) => t.classList.toggle('active', j === k));
      body.scrollTop = 0; body.scrollLeft = 0;
      status.textContent = 'Sheet ' + (k + 1) + ' / ' + wb.SheetNames.length;
    }
    keyHandler = a => {
      if (a === 'next' || a === 'blue') { show((si + 1) % wb.SheetNames.length); return true; }
      if (a === 'prev' || a === 'yellow') { show((si - 1 + wb.SheetNames.length) % wb.SheetNames.length); return true; }
      return false;
    };
    show(0);
  }

  // ----------------------------------------------------------------- Teks
  async function renderText(blob) {
    if (blob.size > 5 * 1024 * 1024) throw new Error('File teks terlalu besar untuk ditampilkan (> 5 MB).');
    const text = await blobToText(blob);
    if (closed) return;
    clear(body).appendChild(h('pre', { class: 'text-view' }, text));
    status.textContent = text.split('\n').length + ' baris';
  }
}

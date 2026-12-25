// Membuka file dengan "aplikasi" yang sesuai jenisnya:
//   gambar -> Galeri, video -> Pemutar video, audio -> Pemutar musik,
//   dokumen (docx/xlsx/pptx/pdf/Google Docs) -> Office viewer,
//   lainnya -> aplikasi sistem Tizen (AppControl) bila ada.
// Pengaturan "openWith" bisa mengutamakan aplikasi sistem Tizen.
import { isTizen } from './platform.js';
import { settings, relayUrl } from './settings.js';
import { appFor, KIND_LABEL } from './filetypes.js';
import { openGallery } from './viewers/gallery.js';
import { openPlayer } from './viewers/player.js';
import { SUB_RE } from './viewers/subtitles.js';
import { openOffice } from './viewers/office.js';
import { toast, menu } from './ui/dialogs.js';
import { errMsg, tz } from './util.js';
import * as drive from './drive.js';

const VIEW = 'http://tizen.org/appcontrol/operation/view';

/** URI yang bisa diakses aplikasi lain. */
async function externalUri(item) {
  if (item.src === 'local') return { uri: item.uri, mime: item.mime };
  if (!relayUrl() && settings.get('streamMode') !== 'direct') throw new Error('Butuh server relay untuk membuka file Drive di aplikasi lain');
  if (item.native) {
    const ex = drive.EXPORT_OFFICE[item.mime] || { mime: 'application/pdf' };
    return { uri: await drive.streamUrl(item, ex.mime), mime: ex.mime };
  }
  return { uri: await drive.streamUrl(item), mime: item.mime };
}

/** Cari aplikasi sistem yang bisa membuka. Mengembalikan daftar appInfo. */
export async function findApps(item) {
  if (!isTizen || !tizen.application || !tizen.application.findAppControl) return [];
  try {
    const { uri, mime } = await externalUri(item);
    const ctrl = new tizen.ApplicationControl(VIEW, uri, mime || null);
    const found = await tz((ok, err) => tizen.application.findAppControl(ctrl, (infos) => ok(infos), err));
    return (found || []).filter(a => a.id !== tizen.application.getAppInfo().id);
  } catch (e) {
    return [];
  }
}

/** Luncurkan aplikasi sistem. appId opsional (null = pilihan sistem). */
export async function launchExternal(item, appId) {
  if (!isTizen) throw new Error('Aplikasi sistem hanya tersedia di perangkat Tizen');
  const { uri, mime } = await externalUri(item);
  const ctrl = new tizen.ApplicationControl(VIEW, uri, mime || null, null, []);
  await tz((ok, err) => tizen.application.launchAppControl(ctrl, appId || null, ok, err, null));
}

function wantExternal(app) {
  const mode = settings.get('openWith');
  if (mode === 'always') return true;
  if (mode === 'documents') return app === 'office' || app === 'external';
  return app === 'external';
}

/**
 * Buka item. siblings = isi folder saat ini (untuk playlist/galeri).
 */
export async function openItem(item, siblings, opts) {
  const app = appFor(item.kind);
  siblings = siblings || [item];

  if (!(opts && opts.builtin) && wantExternal(app) && isTizen) {
    const apps = await findApps(item);
    if (apps.length) {
      try {
        await launchExternal(item, apps.length === 1 ? apps[0].id : null);
        return;
      } catch (e) {
        if (app === 'external') { toast('Gagal membuka: ' + errMsg(e), { error: true }); return; }
        // jatuh ke penampil bawaan
      }
    }
  }

  switch (app) {
    case 'gallery': {
      const list = siblings.filter(x => x.kind === 'image');
      return openGallery(list, Math.max(0, list.indexOf(item)));
    }
    case 'video': {
      const list = siblings.filter(x => x.kind === 'video');
      const subFiles = siblings.filter(x => x.kind !== 'folder' && SUB_RE.test(x.name || ''));
      return openPlayer(list, Math.max(0, list.indexOf(item)), 'video', { subFiles });
    }
    case 'music': {
      const list = siblings.filter(x => x.kind === 'audio');
      return openPlayer(list, Math.max(0, list.indexOf(item)), 'audio');
    }
    case 'office':
      return openOffice(item);
    default:
      return noViewer(item);
  }
}

async function noViewer(item) {
  const apps = await findApps(item);
  const label = KIND_LABEL[item.kind] || 'File';
  menu('Tidak ada penampil bawaan', [
    apps.length ? { label: 'Buka dengan aplikasi sistem…', action: () => openWithMenu(item, apps) } : null,
    { label: 'Coba buka sebagai teks', action: () => openOffice(Object.assign({}, item, { kind: 'text' })) },
    { label: 'Tutup', action: () => {} },
  ], label + ' · ' + item.name);
}

/** Menu "Buka dengan…" daftar aplikasi sistem + penampil bawaan. */
export async function openWithMenu(item, apps, siblings) {
  apps = apps || await findApps(item);
  const items = apps.map(a => ({ label: a.name || a.id, action: () => launchExternal(item, a.id).catch(e => toast(errMsg(e), { error: true })) }));
  const builtin = { gallery: 'Galeri (bawaan)', video: 'Pemutar video (bawaan)', music: 'Pemutar musik (bawaan)', office: 'Office viewer (bawaan)' }[appFor(item.kind)];
  if (builtin) {
    items.unshift({
      label: builtin,
      action: () => openItem(item, siblings, { builtin: true }),
    });
  }
  items.push({ label: 'Sebagai teks', action: () => openOffice(Object.assign({}, item, { kind: 'text' })) });
  if (!apps.length && isTizen) items.push({ label: '(tidak ada aplikasi sistem yang cocok)', action: () => {} });
  return menu('Buka dengan…', items, item.name);
}

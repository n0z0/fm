// Titik masuk aplikasi Drive FM (Tizen Web App).
import { initNav } from './nav.js';
import { registerKeys, isTV, PROFILE } from './platform.js';
import { initApp } from './ui/app.js';

function boot() {
  document.body.classList.add('profile-' + PROFILE);
  if (isTV) document.body.classList.add('tv');
  registerKeys();
  initNav();
  initApp();
}

window.addEventListener('error', e => console.error('[DriveFM]', e.message));
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

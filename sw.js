// Cache name comes from js/version.js. Bump APP_VERSION there on every release.
import { CACHE_NAME as CACHE } from './js/version.js';
const ASSETS = ['./', './index.html', './css/app.css', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png',
  './js/version.js', './js/app.js', './js/units.js', './js/calc.js', './js/csv.js', './js/model.js', './js/store.js', './js/templates.js',
  './js/media.js', './js/forms.js', './js/ble.js', './js/live.js', './js/s50-link.js', './js/room-capture.js', './js/sanity.js', './js/repeat.js', './js/estimate.js', './js/grok.js', './js/photos.js', './js/annotate.js', './js/sketch.js', './js/sketch-geom.js', './js/shape.js', './js/scan-import.js', './js/dxf.js', './js/xlsx.js', './js/report.js', './js/pdf-doc.js', './js/pdf-report.js', './js/icons.js', './js/guide.js', './js/jobs.js', './js/trim.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('measureledger-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // cache-first, fall back to network, then to the app shell for navigations
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => (e.request.mode === 'navigate' ? caches.match('./index.html') : Response.error()))));
});

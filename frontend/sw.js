// iComfort service worker: uygulamayı yüklenebilir yapar ve KENDİNİ GÜNCELLER.
// Güncelleme mantığı: kabuk dosyaları (html/js/manifest) önce ağdan alınır, böylece
// yeni sürüm yayınlanınca bir sonraki açılışta gelir; ağ yoksa son kopya kullanılır.
// Bu dosyanın içeriği değişince tarayıcı yeni worker'ı kendiliğinden kurar.
const SURUM = 'icomfort-v2';
const KABUK = ['./', 'index.html', 'app.js', 'rota-mantik.js', 'demo-veri.js', 'manifest.webmanifest',
               'ikon/icon-192.png', 'ikon/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SURUM).then((c) => c.addAll(KABUK)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SURUM).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.pathname.includes('/api/v1')) return;                       // API her zaman canlı
  if (u.hostname.endsWith('tile.openstreetmap.org')) return;         // harita karoları tarayıcı önbelleğinde

  if (u.origin === location.origin) {                                // kabuk: önce ağ, olmazsa önbellek
    e.respondWith(
      fetch(e.request).then((r) => {
        if (r.ok) { const k = r.clone(); caches.open(SURUM).then((c) => c.put(e.request, k)); }
        return r;
      }).catch(() => caches.match(e.request).then((r) => r || caches.match('index.html')))
    );
    return;
  }
  // CDN (Vue, Leaflet, yazı tipleri): önbellekten ver, arkada tazele
  e.respondWith(
    caches.match(e.request).then((onb) => {
      const ag = fetch(e.request).then((r) => {
        if (r.ok || r.type === 'opaque') { const k = r.clone(); caches.open(SURUM).then((c) => c.put(e.request, k)); }
        return r;
      }).catch(() => onb);
      return onb || ag;
    })
  );
});

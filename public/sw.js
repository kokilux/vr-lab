/* ラボいる? Service Worker — ルート/サブパス(GitHub Pages等)両対応 */
const CACHE = 'labiru-v8';
const CORE = [
  './',
  './index.html',
  './manifest.json',
  './holo.js',
  './assets/logo-192.png',
  './assets/logo.png',
  './assets/empty.jpg',
  './assets/active.jpg',
  './vendor/pixelfx/core/index.js',
  './vendor/pixelfx/core/act.js',
  './vendor/pixelfx/core/actor.js',
  './vendor/pixelfx/core/chain.js',
  './vendor/pixelfx/core/color.js',
  './vendor/pixelfx/core/font.js',
  './vendor/pixelfx/core/fx.js',
  './vendor/pixelfx/core/math.js',
  './vendor/pixelfx/core/painter.js',
  './vendor/pixelfx/core/particles.js',
  './vendor/pixelfx/core/poses.js',
  './vendor/pixelfx/core/rig.js',
  './vendor/pixelfx/core/scene.js',
  './vendor/pixelfx/core/shapes.js',
  './vendor/pixelfx/core/sim.js',
  './vendor/pixelfx/fx/arcane/_lib.js',
  './vendor/pixelfx/fx/arcane/rune-circle.js',
  './vendor/pixelfx/fx/scifi/_lib.js',
  './vendor/pixelfx/fx/scifi/hologram.js',
  './vendor/pixelfx/fx/scifi/teleporter-pad.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // 外部オリジン(Supabase API等)・非GET・API要求は一切キャッシュ介入せず素通し
  if (url.origin !== self.location.origin) return;
  const scopePath = new URL(self.registration.scope).pathname;
  const relPath = url.pathname.startsWith(scopePath)
    ? url.pathname.slice(scopePath.length)
    : url.pathname.replace(/^\//, '');

  if (e.request.method !== 'GET' || relPath.startsWith('api/') || url.pathname.startsWith('/api/')) return;

  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && url.origin === self.location.origin) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(async () => {
        const hit = await caches.match(e.request);
        if (hit) return hit;
        // HTMLシェルへのフォールバックはナビゲーション要求時のみ(ESモジュール等へのHTML返却を防止)
        if (e.request.mode === 'navigate') {
          const shell = (await caches.match('./')) || (await caches.match('./index.html'));
          if (shell) return shell;
        }
        return Response.error();
      })
  );
});

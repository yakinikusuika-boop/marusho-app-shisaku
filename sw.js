// 試作品用：画面の部品だけを端末に覚えておき、電波が弱くても開けるようにする
var CACHE = 'marusho-app-shisaku-20261209e';
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(['./', 'index.html', 'app.css?v=20261209e', 'app.js?v=20261209e', 'sample-data.js?v=20261209e', 'manifest.json', 'icon-192.png', 'sample/logo_marusho.png']);
  }));
  self.skipWaiting();
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }));
  self.clients.claim();
});
// 新しいものを優先し、つながらないときだけ覚えたものを出す
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then(function (res) {
    var copy = res.clone();
    caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
    return res;
  }).catch(function () { return caches.match(e.request); }));
});

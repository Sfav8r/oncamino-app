/* OnCamino app offline: the app, its data and the map tiles you have already seen keep working without a signal. */
var V = "oncamino-app-2", A = "/wp-content/plugins/oncamino-map/parts/oncamino-app/";
var CORE = ["/app/", "/app/data/route-line.json", "/app/data/beds.json", "/app/manifest.webmanifest", A + "app.css", A + "app.js", A + "oncamino-engine.js", A + "vendor/leaflet.js", A + "vendor/leaflet.css", A + "icon-192.png"];
self.addEventListener("install", function (e) { e.waitUntil(caches.open(V).then(function (c) { return c.addAll(CORE); }).then(function () { return self.skipWaiting(); })); });
self.addEventListener("activate", function (e) { e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== V && k !== "oncamino-tiles"; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); })); });
self.addEventListener("fetch", function (e) {
  var u = e.request.url;
  if (e.request.method !== "GET") { return; }
  if (/tile\.openstreetmap\.org/.test(u)) {
    e.respondWith(caches.open("oncamino-tiles").then(function (c) { return c.match(e.request).then(function (hit) { return hit || fetch(e.request).then(function (r) { if (r.ok) { c.put(e.request, r.clone()); } return r; }); }); }));
    return;
  }
  if (new URL(u).origin !== location.origin) { return; }
  /* app files: network first (so updates arrive), cache when offline */
  e.respondWith(fetch(e.request).then(function (r) { if (r.ok) { var c2 = r.clone(); caches.open(V).then(function (c) { c.put(e.request, c2); }); } return r; }).catch(function () { return caches.match(e.request).then(function (m) { return m || caches.match("/app/"); }); }));
});

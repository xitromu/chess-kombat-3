/* Волшебные шахматы 3 — офлайн (работа 5A). Версия кэша привязана к сборке. */
'use strict';
const CACHE = 'ck3-app-1e8b2636139d';
const APP = new URL('index.html', self.location).href;
const OFFLINE_HTML = '<!doctype html><meta charset="utf-8"><title>Волшебные шахматы</title>'
  + '<p style="font:16px/1.5 sans-serif;padding:24px">Нужен интернет для первой загрузки — дальше игра работает офлайн.</p>';

function storeFresh() {
  return fetch(new Request(APP, { cache: 'reload' })).then(function (response) {
    if (!response.ok) throw new Error('Failed to fetch app: HTTP ' + response.status);
    return caches.open(CACHE).then(function (cache) {
      return cache.put(APP, response.clone()).then(function () { return response; });
    });
  });
}

self.addEventListener('install', function (event) {
  event.waitUntil(storeFresh().then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (key) {
        return key.indexOf('ck3-app-') === 0 && key !== CACHE;
      }).map(function (key) { return caches.delete(key); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  var url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (url.origin !== self.location.origin) return;
  if (url.href !== APP && request.mode !== 'navigate') return;
  event.respondWith(
    caches.open(CACHE).then(function (cache) {
      return cache.match(APP).then(function (cached) {
        if (cached) {
          if (self.navigator.onLine) event.waitUntil(storeFresh().catch(function () {}));
          return cached;
        }
        return storeFresh().catch(function () {
          return new Response(OFFLINE_HTML, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        });
      });
    })
  );
});

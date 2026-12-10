/**
 * SlololoW Service Worker
 * Strategy: Network-first for shell, never cache /api/* routes
 * Provides instant shell loading on repeat visits
 * Offline: serve /offline.html when navigation fails
 */

const CACHE_NAME = 'slololow-v3';
const SHELL_URLS = ['/', '/index.html', '/app.js', '/manifest.json', '/offline.html'];

// Install: pre-cache the app shell + offline page
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL_URLS))
  );
  self.skipWaiting();
});

// Activate: delete old caches
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Fetch strategy
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  // NEVER intercept API calls — always network
  if (url.pathname.startsWith('/api/')) return;

  // Network-first for navigation (HTML) — fallback to offline page
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() =>
        caches.match(request).then(cached => cached || caches.match('/offline.html'))
      )
    );
    return;
  }

  // Cache-first for shell assets (JS, manifest, icons)
  event.respondWith(
    caches.match(request).then(cached => {
      if (cached) return cached;
      return fetch(request).then(response => {
        if (response.ok && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(c => c.put(request, clone));
        }
        return response;
      });
    })
  );
});

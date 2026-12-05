// =============================================
// Service Worker - دليل اليمن PWA (Versioned)
// =============================================

const BUILD_VERSION = '20261205213549';
const CACHE_PREFIX = 'dalil-yemen-static-';
const CACHE_NAME = `${CACHE_PREFIX}${BUILD_VERSION}`;
const OFFLINE_FALLBACK = '/index.html';
const APP_SHELL = [
  OFFLINE_FALLBACK,
  '/admin.html',
  '/manifest.json',
  `/app/styles.css?v=20261205213549`,
  `/app/build-meta.js`,
  `/app/version-manager.js?v=20261205213549`,
  `/app/error-tracker.js?v=20261205213549`,
  `/app/data-firestore.js?v=20261205213549`,
  `/app/image-storage.js?v=20261205213549`,
  `/app/auth-firestore.js?v=20261205213549`,
  `/app/admin-firestore.js?v=20261205213549`,
  `/app/ads-firestore.js?v=20261205213549`,
  `/app/lucide-local.js?v=20261205213549`,
  `/app/app.js?v=20261205213549`
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

async function cleanupOldCaches() {
  const keys = await caches.keys();
  await Promise.all(
    keys
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key))
  );
}

async function broadcastVersionActivated() {
  const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clientsList) {
    client.postMessage({ type: 'DY_VERSION_ACTIVATED', version: BUILD_VERSION });
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    cleanupOldCaches()
      .then(() => self.clients.claim())
      .then(() => broadcastVersionActivated())
  );
});

function isNavigationRequest(request) {
  return request.mode === 'navigate' || request.destination === 'document';
}

async function networkFirst(request, fallbackUrl = null) {
  try {
    const response = await fetch(request, { cache: 'no-store' });
    if (response && response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await caches.match(request);
    if (cached) return cached;
    if (fallbackUrl) {
      const fallback = await caches.match(fallbackUrl);
      if (fallback) return fallback;
    }
    throw error;
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    const cache = await caches.open(CACHE_NAME);
    cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // Let Cloudinary images load natively; do not proxy/cache opaque image responses in the SW.
  if (url.origin !== self.location.origin && url.hostname === 'res.cloudinary.com' && event.request.destination === 'image') {
    return;
  }

  if (url.origin !== self.location.origin) {
    // Never cache Firebase Auth, Firestore, Storage, or Google API calls
    const host = url.hostname;
    // Let OpenStreetMap tile images load natively. Opaque cross-origin image
    // responses cannot be safely handled by the generic cache/network fallback.
    if (host === 'tile.openstreetmap.org' || host.endsWith('.tile.openstreetmap.org') || host === 'tile.openstreetmap.de') return;
    // Google Identity helper and profile avatars must load natively; the generic
    // SW fallback can fail third-party script/image requests without a cache hit.
    if (host === 'apis.google.com' || host === 'googleusercontent.com' ||
        host.endsWith('.googleusercontent.com')) return;
    if (host.includes('googleapis.com') || host.includes('firebaseio.com') ||
        host.includes('firebase.google.com') || host.includes('gstatic.com/firebase')) {
      event.respondWith(fetch(event.request, { cache: 'no-store' }));
      return;
    }
    event.respondWith(networkFirst(event.request).catch(() => caches.match(event.request)));
    return;
  }

  // Always fetch these from network (never cache)
  if (url.pathname === '/sw.js' || url.pathname === '/app/build-meta.js' ||
      url.pathname === '/manifest.json' || url.pathname === '/app/firebase-config.js') {
    event.respondWith(fetch(event.request, { cache: 'no-store' }));
    return;
  }

  // Navigation requests: network-first with offline fallback preserving hash
  if (isNavigationRequest(event.request)) {
    event.respondWith(
      networkFirst(event.request, OFFLINE_FALLBACK).catch(() => {
        return caches.match(OFFLINE_FALLBACK);
      })
    );
    return;
  }

  // Static assets: cache-first
  event.respondWith(cacheFirst(event.request));
});

self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : {};
  event.waitUntil(
    self.registration.showNotification(data.title || 'الدليل اليمني التجاري', {
      body: data.body || 'إشعار جديد',
      icon: '/manifest.json',
      vibrate: [200, 100, 200],
      data: data.url || '/'
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(clients.openWindow(event.data || '/'));
});

const CACHE_NAME = 'supermartkera-v10';
const APP_SHELL = [
  '/',
  '/index.html',
  '/runtime-config.js',
  '/asset-manifest.json',
  '/manifest.webmanifest',
  '/images/supermarketera-apk.jpg',
  '/icons/supermarketera-192.png',
  '/icons/supermarketera-512.png'
];

// How long a non-navigation same-origin request may wait before using its
// saved copy. Navigations serve the saved app shell immediately below.
const NETWORK_TIMEOUT_MS = 5000;

function unavailableResponse(request) {
  const headers = { 'Cache-Control': 'no-store' };
  if (request.mode === 'navigate') {
    headers['Content-Type'] = 'text/html; charset=utf-8';
    return new Response(
      '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connection unavailable</title><body style="font:16px system-ui,sans-serif;max-width:36rem;margin:12vh auto;padding:0 1.25rem;color:#1f2937"><h1>Connection unavailable</h1><p>This page is not saved on this device yet. Reconnect to the internet and refresh.</p></body></html>',
      { status: 503, headers }
    );
  }

  headers['Content-Type'] = 'text/plain; charset=utf-8';
  return new Response('Connection unavailable and no saved copy exists.', { status: 503, headers });
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Cache shell entries independently. Cache.addAll() rejects the whole
    // batch when one optional image or deployment file is missing, which can
    // otherwise leave an installed phone with no offline document at all.
    await Promise.allSettled(APP_SHELL.map(async (url) => {
      const response = await fetch(new Request(url, { cache: 'reload' }));
      if (response.ok) await cache.put(url, response);
    }));
    // Do not activate this worker until every app chunk is on the device.
    // Otherwise a phone can receive the new shell, lose its connection, and
    // be left with an empty page when it tries to open a lazy-loaded portal.
    await precacheApp({ requireComplete: true, pruneStale: false });
  })());
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
    )).then(() => self.clients.claim())
  );
});

// The cashier portal asks for this once it has loaded online. Runtime caching
// below only saves the chunks a session happened to open, so a lazily-loaded
// modal never opened before going offline would be missing. asset-manifest.json
// (written at build time, see vite.config.js) lists every JS/CSS file of this
// build; this stores all of them, and drops files from older builds.
async function precacheApp({ requireComplete = false, pruneStale = true } = {}) {
  const response = await fetch('/asset-manifest.json', { cache: 'no-store' });
  if (!response.ok) {
    if (requireComplete) throw new Error(`Could not load the app asset manifest: ${response.status}`);
    return;
  }
  const { files } = await response.json();
  if (!Array.isArray(files) || files.length === 0) {
    if (requireComplete) throw new Error('The app asset manifest is empty.');
    return;
  }

  const cache = await caches.open(CACHE_NAME);
  const wanted = new Set(files.map((file) => new URL(file, self.location.origin).href));

  const cacheFile = async (file) => {
    if (await cache.match(file)) return; // content-hashed name: same name = same bytes
    const asset = await fetch(file);
    if (!asset.ok) throw new Error(`Could not save app asset ${file}: ${asset.status}`);
    await cache.put(file, asset);
  };
  if (requireComplete) await Promise.all(files.map(cacheFile));
  else await Promise.allSettled(files.map(cacheFile));

  if (!pruneStale) return;

  const stale = (await cache.keys()).filter((request) => {
    const { pathname, href } = new URL(request.url);
    return pathname.startsWith('/assets/') && !wanted.has(href);
  });
  await Promise.all(stale.map((request) => cache.delete(request)));
}

self.addEventListener('message', (event) => {
  if (event.data?.type === 'PRECACHE_APP') {
    event.waitUntil(precacheApp().catch(() => undefined));
  }
});

async function networkFirst(request) {
  let cache;
  try {
    cache = await caches.open(CACHE_NAME);
  } catch {
    try {
      return await fetch(request);
    } catch {
      return unavailableResponse(request);
    }
  }
  const network = fetch(request).then((response) => {
    if (response.ok) cache.put(request, response.clone()).catch(() => undefined);
    return response;
  });
  network.catch(() => undefined); // if the timeout below wins, don't leave this as an unhandled rejection

  try {
    return await Promise.race([
      network,
      new Promise((_, reject) => setTimeout(() => reject(new Error('slow network')), NETWORK_TIMEOUT_MS))
    ]);
  } catch {
    let cached;
    try {
      cached = await cache.match(request)
        // Any app route (/cashier-portal, /login, ...) is the same SPA shell.
        || (request.mode === 'navigate' ? (await cache.match('/index.html') || await cache.match('/')) : undefined);
    } catch {
      // Continue with the network result if this device cannot read its cache.
    }
    if (cached) return cached;
    // Keep waiting for the original request after a slow-network timeout, but
    // never let an offline rejection escape respondWith() as a failed FetchEvent.
    try {
      return await network;
    } catch {
      return unavailableResponse(request);
    }
  }
}

async function refreshCachedRequest(request) {
  if (!self.navigator.onLine) return;
  const cache = await caches.open(CACHE_NAME);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1200);
  try {
    const response = await fetch(request, { cache: 'no-store', signal: controller.signal });
    if (response.ok) await cache.put(request, response);
  } finally {
    clearTimeout(timeout);
  }
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  // The Era API and its developer page always go straight to the network: never cached, never answered with the app shell.
  if (/^\/(api\/v1(\/|$)|developers(\/|$))/.test(new URL(event.request.url).pathname)) return;

  if (event.request.mode === 'navigate') {
    // Opening the installed app should not sit through the network timeout.
    // Return the saved shell immediately, while refreshing this route in the
    // background when a connection is available for the next launch.
    event.waitUntil(refreshCachedRequest(event.request).catch(() => undefined));

    event.respondWith((async () => {
      try {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(event.request)
          || await cache.match('/index.html')
          || await cache.match('/');
        if (cached) return cached;
      } catch {
        // Fall through to the network if Cache Storage is unavailable.
      }
      return networkFirst(event.request);
    })());
    return;
  }

  // runtime-config.js is a parser-blocking script in index.html. Serve its
  // saved copy first as well, or an offline PWA can still wait on the network
  // before React gets a chance to render.
  if (new URL(event.request.url).pathname === '/runtime-config.js') {
    event.waitUntil(refreshCachedRequest(event.request).catch(() => undefined));
    event.respondWith((async () => {
      try {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(event.request);
        if (cached) return cached;
      } catch {
        // Try the network below if Cache Storage is unavailable.
      }
      return networkFirst(event.request);
    })());
    return;
  }

  // Build output is content-hashed (/assets/name-HASH.js), so a saved copy is
  // always the right one — serve it instantly, no network wait, and fetch only
  // on a miss.
  if (new URL(event.request.url).pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(event.request);
        if (cached) return cached;
        const response = await fetch(event.request);
        if (response.ok) cache.put(event.request, response.clone()).catch(() => undefined);
        return response;
      }).catch(() => unavailableResponse(event.request))
    );
    return;
  }

  event.respondWith(networkFirst(event.request));
});

// ---- Push alerts (ICANera relay) --------------------------------------------
// The relay sends { title, body, tag, url, urgent, data }. Like a chat app, a
// system banner is only shown when the person is NOT looking at the app - when
// the portal is in front it gets a message instead and shows its own banner.
// (iPhone requires every push to show a notification, so it always does.)
self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = { body: event.data ? event.data.text() : '' }; }

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    windows.forEach((client) => client.postMessage({ type: 'PUSH_RECEIVED', ...payload }));

    const inFront = windows.some((client) => client.visibilityState === 'visible' && client.focused);
    const isIos = /iPhone|iPad|iPod/i.test(self.navigator.userAgent || '');
    if (inFront && !isIos) return;

    await self.registration.showNotification(payload.title || 'SupermartKera', {
      body: payload.body || 'You have a new notification.',
      icon: '/icons/supermarketera-192.png',
      badge: '/icons/supermarketera-192.png',
      tag: payload.tag || 'supermartkera-notification',
      renotify: true,
      requireInteraction: Boolean(payload.urgent),
      vibrate: payload.urgent ? [300, 150, 300, 150, 300] : [200, 100, 200],
      data: { url: payload.url || '/', ...(payload.data || {}) }
    });
  })());
});

// Tapping a notification brings the portal forward (or opens it) and tells it
// what was tapped, so a supplier-payment alert can open the approvals panel.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = data.url || '/';
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (!open) return self.clients.openWindow(target);
    try {
      if ('navigate' in open && new URL(target, self.location.origin).pathname !== new URL(open.url).pathname) {
        await open.navigate(target);
      }
    } catch { /* cross-page navigation not allowed - just focus */ }
    open.postMessage({ type: 'NOTIFICATION_CLICK', ...data, url: target });
    return open.focus();
  })());
});

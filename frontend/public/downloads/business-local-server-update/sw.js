// Bump this whenever a local-server app release changes the shell or lazy
// chunks. Otherwise an installed PWA can keep serving the previous Admin
// bundle even after the local update bridge has replaced the files on disk.
const CACHE_NAME = 'supermartkera-v15';
// Installer archives are durable user downloads. Keep them in their own
// cache so normal app deploys, Supabase outages, and app-shell cache cleanup
// can never remove an archive an administrator already downloaded.
const DOWNLOAD_CACHE_NAME = 'supermartkera-downloads-v1';
const APP_SHELL = [
  '/',
  '/index.html',
  '/runtime-config.js',
  '/asset-manifest.json',
  '/manifest.webmanifest',
  '/images/supermarketera-apk.jpg',
  '/app-icon.svg',
  '/icons/supermarketera-192.png',
  '/icons/supermarketera-512.png'
];

// How long a non-navigation same-origin request may wait before using its
// saved copy. Navigations serve the saved app shell immediately below.
const NETWORK_TIMEOUT_MS = 5000;
const PRECACHE_TIMEOUT_MS = 12000;
const PRECACHE_CONCURRENCY = 4;
const PRECACHE_ATTEMPTS = 3;

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function fetchWithTimeout(url, init = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PRECACHE_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchWithRetry(url, init = {}) {
  let lastError;
  for (let attempt = 0; attempt < PRECACHE_ATTEMPTS; attempt += 1) {
    try {
      return await fetchWithTimeout(url, init);
    } catch (error) {
      lastError = error;
      if (attempt + 1 < PRECACHE_ATTEMPTS) await wait(500 * (attempt + 1));
    }
  }
  throw lastError;
}

async function fetchAndCache(cache, url, init = {}) {
  let lastError;
  for (let attempt = 0; attempt < PRECACHE_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetchWithTimeout(url, init);
      if (!response.ok) throw new Error('Could not save app file: ' + response.status);
      await cache.put(url, response);
      return;
    } catch (error) {
      lastError = error;
      if (attempt + 1 < PRECACHE_ATTEMPTS) await wait(500 * (attempt + 1));
    }
  }
  throw lastError;
}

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
    await Promise.allSettled(APP_SHELL.map((url) => fetchAndCache(cache, url, { cache: 'reload' })));
    // Activate after the small shell only. Waiting for every lazy chunk made
    // first install extremely slow and could leave phones stuck on a blank
    // page when one optional asset timed out. Opened chunks are cached by the
    // fetch handler, and the full cache remains available on demand.
    if (!(await cache.match('/index.html')) && !(await cache.match('/'))) {
      throw new Error('Could not save the app shell for offline use.');
    }
  })());
  // First install activates immediately so a new install can open offline.
  // On later installs, keep the new worker waiting until the user accepts the
  // update prompt; this avoids unexpectedly reloading an active till.
  if (!self.registration.active) self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const downloadCache = await caches.open(DOWNLOAD_CACHE_NAME);

    // Migrate ZIPs that an older service worker may have placed in the normal
    // app cache before installer downloads got their durable cache.
    for (const key of keys.filter((name) => name !== CACHE_NAME && name !== DOWNLOAD_CACHE_NAME)) {
      try {
        const oldCache = await caches.open(key);
        const requests = await oldCache.keys();
        await Promise.all(requests.filter(isOfflineInstallerDownload).map(async (request) => {
          if (await downloadCache.match(request)) return;
          const response = await oldCache.match(request);
          if (response) await downloadCache.put(request, response);
        }));
      } catch { /* an old cache may disappear during an update */ }
    }

    await Promise.all(
      keys.filter((key) => key !== CACHE_NAME && key !== DOWNLOAD_CACHE_NAME).map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

// The cashier portal asks for this once it has loaded online. Runtime caching
// below only saves the chunks a session happened to open, so a lazily-loaded
// modal never opened before going offline would be missing. asset-manifest.json
// (written at build time, see vite.config.js) lists every bundled browser
// asset; this stores all of them, and drops files from older builds.
async function precacheApp({ requireComplete = false, pruneStale = true } = {}) {
  const response = await fetchWithRetry('/asset-manifest.json', { cache: 'no-store' });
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
    await fetchAndCache(cache, file);
  };

  let nextFile = 0;
  const failures = [];
  const workers = Array.from({ length: Math.min(PRECACHE_CONCURRENCY, files.length) }, async () => {
    while (nextFile < files.length) {
      const file = files[nextFile++];
      try {
        await cacheFile(file);
      } catch (error) {
        failures.push({ file, error });
      }
    }
  });
  await Promise.all(workers);
  if (requireComplete && failures.length) {
    throw new Error('Could not save all app files for offline use. ' + failures[0].file);
  }

  if (!pruneStale) return;

  const stale = (await cache.keys()).filter((request) => {
    const { pathname, href } = new URL(request.url);
    return pathname.startsWith('/assets/') && !wanted.has(href);
  });
  await Promise.all(stale.map((request) => cache.delete(request)));
}

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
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
  const controller = new AbortController();
  const network = fetch(request, { signal: controller.signal }).then((response) => {
    if (response.ok) cache.put(request, response.clone()).catch(() => undefined);
    return response;
  });
  network.catch(() => undefined); // if the timeout below wins, don't leave this as an unhandled rejection

  let timeoutId;
  try {
    const response = await Promise.race([
      network,
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort();
          reject(new Error('slow network'));
        }, NETWORK_TIMEOUT_MS);
      })
    ]);
    clearTimeout(timeoutId);
    return response;
  } catch {
    clearTimeout(timeoutId);
    let cached;
    try {
      cached = await cache.match(request)
        // Any app route (/cashier-portal, /login, ...) is the same SPA shell.
        || (request.mode === 'navigate' ? (await cache.match('/index.html') || await cache.match('/')) : undefined);
    } catch {
      // Continue with the network result if this device cannot read its cache.
    }
    if (cached) return cached;
    // Stop waiting once the offline deadline expires. A slow original fetch
    // must not keep a screen or lazy-loaded page stuck indefinitely.
    return unavailableResponse(request);
  }
}

function isOfflineInstallerDownload(request) {
  const { pathname } = new URL(request.url);
  return pathname.startsWith('/downloads/') && pathname.toLowerCase().endsWith('.zip');
}

async function refreshInstallerDownload(request) {
  const cache = await caches.open(DOWNLOAD_CACHE_NAME);
  const response = await fetchWithTimeout(request, { cache: 'no-store' });
  if (response.ok) await cache.put(request, response.clone());
}

// Cache-first is intentional for installer archives. A successful download is
// an artifact the administrator explicitly asked to keep on this machine. If
// the app is online later, refresh it in the background; if Supabase or the
// connection is degraded, the saved archive remains the response.
async function installerDownload(event) {
  const cache = await caches.open(DOWNLOAD_CACHE_NAME);
  const cached = await cache.match(event.request);
  if (cached) {
    event.waitUntil(refreshInstallerDownload(event.request).catch(() => undefined));
    return cached;
  }

  try {
    const response = await fetchWithTimeout(event.request, { cache: 'no-store' });
    if (response.ok) await cache.put(event.request, response.clone());
    return response;
  } catch {
    return unavailableResponse(event.request);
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
  if (isOfflineInstallerDownload(event.request)) {
    event.respondWith(installerDownload(event));
    return;
  }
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

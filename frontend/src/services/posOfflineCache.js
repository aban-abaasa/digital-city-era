import { classifySupabaseError, RESILIENCE_CLASSIFICATION } from './supabaseResilience';

// ===================================================
// 🧾📦 POS OFFLINE CACHE (Cashier portal)
// ===================================================
// The sale queue (posOfflineQueue.js) lets a cash sale be *recorded* with no
// connection, but the till also has to be able to *open* and *show products*
// with no connection, or there's nothing to sell. This keeps the last
// successfully loaded copy of everything the till needs on this device:
//
//   - product catalog (+ stock) per supermarket  -> IndexedDB
//   - cashier profile                             -> IndexedDB
//   - "who is signed in and what role" identity   -> localStorage (read
//     synchronously by RoleProtectedRoute before the app can render)
//
// It is a local-first display cache: the last good copy paints immediately,
// then every reachable live load overwrites it. This keeps the till usable
// while a phone waits for a slow connection without hiding fresh server data.

const DB_NAME = 'CashierPosCacheDB';
const DB_VERSION = 1;
const STORE = 'kv';

let dbPromise = null;
const PORTAL_MEMORY_TTL_MS = 30 * 1000;
const portalSnapshotMemory = new Map();
const portalSnapshotReads = new Map();
const POS_DRAFT_PREFIX = 'pos-draft:';
const POS_DRAFT_SYNC_PREFIX = 'pos-draft-sync:';
const posDraftOperations = new Map();

function enqueuePosDraftOperation(key, operation) {
  const previous = posDraftOperations.get(key) || Promise.resolve();
  const next = previous.catch(() => undefined).then(operation);
  posDraftOperations.set(key, next);
  return next.finally(() => {
    if (posDraftOperations.get(key) === next) posDraftOperations.delete(key);
  });
}

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

async function kvGet(key) {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('[POS offline cache] read failed:', err);
    return null;
  }
}

async function kvSet(key, value) {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[POS offline cache] write failed:', err);
  }
}

// True when an error/message means "couldn't reach the backend" (as opposed
// to the backend answering with a real rejection like a validation or RLS
// error). Supabase-js reports fetch failures as message strings
// ("TypeError: Failed to fetch"), not always as thrown errors, so this takes
// either. A queued sale is only ever retried for these — a genuine rejection
// would fail identically on every retry.
const NETWORK_FAILURE_RE = /failed to fetch|networkerror|network request failed|network error|load failed|fetch failed|failed to connect|could not connect|cannot connect|connection (?:refused|reset|closed)|server unreachable|supabase.*(?:unavailable|offline|connect)|timeout|timed out|err_internet|err_network|econn|enotfound|bad gateway|service unavailable|gateway time-?out|\b(502|503|504|522|523|524)\b/i;
export function isNetworkFailure(errOrMessage) {
  if (!errOrMessage) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (classifySupabaseError(errOrMessage) === RESILIENCE_CLASSIFICATION.TRANSIENT_DEGRADED) return true;
  if (errOrMessage.name === 'AuthRetryableFetchError') return true;
  if (errOrMessage.name === 'AbortError' && /signal is aborted|aborted without reason|timeout|timed out/i.test(errOrMessage.message || '')) return true;
  const message = typeof errOrMessage === 'string' ? errOrMessage : errOrMessage.message;
  return NETWORK_FAILURE_RE.test(message || '');
}

export function createOfflineUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (!globalThis.crypto?.getRandomValues) return null;
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// ---- Product catalog ----

export async function saveCatalog(supermarketId, products, { keepSavedAt = false } = {}) {
  if (!supermarketId || !Array.isArray(products)) return;
  const key = `catalog:${supermarketId}`;
  let savedAt = Date.now();
  if (keepSavedAt) {
    const existing = await kvGet(key);
    if (existing?.savedAt) savedAt = existing.savedAt;
  }
  await kvSet(key, { products, savedAt });
}

// -> { products, savedAt } | null
export async function loadCatalog(supermarketId) {
  if (!supermarketId) return null;
  const entry = await kvGet(`catalog:${supermarketId}`);
  return entry && Array.isArray(entry.products) ? entry : null;
}

// Portal snapshots are namespaced by role, account, and section so admin and
// supplier caches can coexist on a shared till without leaking between users.
export async function savePortalSnapshot(portal, userId, section, value) {
  if (!portal || !userId || !section) return;
  const key = `portal:${portal}:${userId}:${section}`;
  const entry = { value, savedAt: Date.now() };
  portalSnapshotMemory.set(key, { entry, cachedAt: Date.now() });
  await kvSet(key, entry);
}

export async function loadPortalSnapshot(portal, userId, section) {
  if (!portal || !userId || !section) return null;
  const key = `portal:${portal}:${userId}:${section}`;
  const memory = portalSnapshotMemory.get(key);
  if (memory && Date.now() - memory.cachedAt < PORTAL_MEMORY_TTL_MS) return memory.entry;

  if (portalSnapshotReads.has(key)) return portalSnapshotReads.get(key);
  const read = kvGet(key)
    .then((entry) => {
      const valid = entry && Object.prototype.hasOwnProperty.call(entry, 'value') ? entry : null;
      if (valid) portalSnapshotMemory.set(key, { entry: valid, cachedAt: Date.now() });
      return valid;
    })
    .finally(() => portalSnapshotReads.delete(key));
  portalSnapshotReads.set(key, read);
  return read;
}

export function clearPortalSnapshotMemory(portal, userId, section) {
  if (portal && userId && section) {
    portalSnapshotMemory.delete(`portal:${portal}:${userId}:${section}`);
    return;
  }
  portalSnapshotMemory.clear();
}

// The active basket is a draft, not disposable React state. IndexedDB is the
// durable copy; localStorage is a synchronous last-second mirror so a browser
// refresh immediately after a scan still has something to restore.
export function getPosDraftKey({ businessId, userId, scope = 'pos' } = {}) {
  if (!businessId || !userId) return null;
  return `${scope}:${businessId}:${userId}`;
}

function readSynchronousPosDraft(key) {
  try {
    const raw = localStorage.getItem(`${POS_DRAFT_SYNC_PREFIX}${key}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeSynchronousPosDraft(key, value) {
  try {
    localStorage.setItem(`${POS_DRAFT_SYNC_PREFIX}${key}`, JSON.stringify({ value, savedAt: Date.now() }));
  } catch { /* IndexedDB remains the durable fallback. */ }
}

export async function savePosDraft(key, value) {
  if (!key || !value) return;
  writeSynchronousPosDraft(key, value);
  await requestPersistentStorage();
  await enqueuePosDraftOperation(key, () => kvSet(`${POS_DRAFT_PREFIX}${key}`, { value, savedAt: Date.now() }));
}

export async function loadPosDraft(key) {
  if (!key) return null;
  const synchronous = readSynchronousPosDraft(key);
  if (synchronous?.value) return synchronous;
  return kvGet(`${POS_DRAFT_PREFIX}${key}`);
}

export async function clearPosDraft(key) {
  if (!key) return;
  try { localStorage.removeItem(`${POS_DRAFT_SYNC_PREFIX}${key}`); } catch { /* storage unavailable */ }
  await enqueuePosDraftOperation(key, async () => {
    try {
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE, 'readwrite');
        const request = transaction.objectStore(STORE).delete(`${POS_DRAFT_PREFIX}${key}`);
        request.onerror = () => reject(request.error);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || request.error);
      });
    } catch (err) {
      console.warn('[POS offline cache] draft clear failed:', err);
    }
  });
}

// ---- Cashier profile ----

export async function saveCachedProfile(profile) {
  if (!profile?.user_id) return;
  await kvSet('profile', profile);
}

export async function loadCachedProfile() {
  return kvGet('profile');
}

// ---- Signed-in identity (localStorage, synchronous) ----
// RoleProtectedRoute needs to decide "may this person see this portal" on
// the very first render, before any async work; and supabase-js can't
// answer that offline once the access token has expired (it tries to
// refresh it over the network and returns no session). The role was already
// verified against the users table the last time the till was online.
const IDENTITY_KEY = 'pos_offline_identity_v1';

export function getCachedIdentity() {
  try {
    const raw = localStorage.getItem(IDENTITY_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// Supabase is configured with this persistent storage key in supabase.js.
// Reading the user ID synchronously lets offline routing avoid a network
// refresh without accidentally reusing another account's remembered role.
export function getCachedAuthUserId() {
  try {
    const raw = localStorage.getItem('supabase.auth.token');
    const session = raw ? JSON.parse(raw) : null;
    return session?.user?.id || session?.currentSession?.user?.id || null;
  } catch {
    return null;
  }
}

export function saveCachedIdentity(partial) {
  try {
    const existing = getCachedIdentity() || {};
    // A different person signing in on this device starts from a clean slate —
    // never inherit the previous cashier's role or supermarket.
    const base = partial?.userId && existing.userId && partial.userId !== existing.userId ? {} : existing;
    // Loader calls often only know one field at a time. Do not let an
    // unavailable network response overwrite a good supermarket/role with
    // `undefined`; that was why a refreshed cashier could end up with
    // "Loading products for supermarket: undefined" while the catalog was
    // already stored on the device.
    const definedPartial = Object.fromEntries(
      Object.entries(partial || {}).filter(([, value]) => value !== undefined)
    );
    const merged = { ...base, ...definedPartial, savedAt: Date.now() };
    localStorage.setItem(IDENTITY_KEY, JSON.stringify(merged));
  } catch { /* storage unavailable */ }
}

export function clearCachedIdentity() {
  try { localStorage.removeItem(IDENTITY_KEY); } catch { /* storage unavailable */ }
}

// Tells the service worker to download the whole app build (every lazy chunk)
// onto this device. Cheap to repeat: it skips files it already has.
export async function precacheAppForOffline() {
  try {
    if (!navigator.onLine || !('serviceWorker' in navigator)) return;
    const registration = await navigator.serviceWorker.ready;
    registration.active?.postMessage({ type: 'PRECACHE_APP' });
  } catch { /* no service worker — nothing to download into */ }
}

export const isInstalledApp = () => {
  try {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  } catch {
    return false;
  }
};

// Ask the browser not to evict this origin's storage under disk pressure.
// The pending-sales queue is real money that hasn't reached the server yet;
// best-effort storage can be silently wiped, persistent storage can't.
export async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch { /* unsupported — nothing more to do */ }
}

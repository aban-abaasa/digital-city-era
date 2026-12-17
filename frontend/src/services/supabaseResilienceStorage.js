// Small IndexedDB store used by the resilience layer. It intentionally lives
// outside the cashier cache so public/customer/admin snapshots do not collide
// with POS records or require a portal-specific schema migration.

const DB_NAME = 'SupermartkeraSupabaseResilienceDB';
const DB_VERSION = 1;
const SNAPSHOTS = 'snapshots';
const OUTBOX = 'outbox';

let dbPromise = null;

function storageAvailable() {
  return typeof indexedDB !== 'undefined';
}

function openDB() {
  if (!storageAvailable()) return Promise.reject(new Error('IndexedDB is unavailable.'));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SNAPSHOTS)) db.createObjectStore(SNAPSHOTS, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(OUTBOX)) db.createObjectStore(OUTBOX, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { dbPromise = null; reject(request.error); };
  });
  return dbPromise;
}

async function read(storeName, key) {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const request = db.transaction(storeName, 'readonly').objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error);
    });
  } catch {
    return null;
  }
}

async function write(storeName, value) {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      transaction.objectStore(storeName).put(value);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction aborted.'));
    });
    return value;
  } catch (error) {
    console.warn('[Supabase resilience] local persistence failed:', error);
    return null;
  }
}

async function all(storeName) {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const request = db.transaction(storeName, 'readonly').objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  } catch {
    return [];
  }
}

async function remove(storeName, key) {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      transaction.objectStore(storeName).delete(key);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
  } catch (error) {
    console.warn('[Supabase resilience] local delete failed:', error);
  }
}

export async function saveSupabaseReadSnapshot(key, body, metadata = {}) {
  if (!key || typeof body !== 'string' || body.length > 2_000_000) return null;
  return write(SNAPSHOTS, {
    key,
    body,
    data: (() => {
      try { return JSON.parse(body); } catch { return body; }
    })(),
    status: metadata.status || 200,
    statusText: metadata.statusText || 'OK',
    headers: metadata.headers || { 'content-type': 'application/json' },
    cachedAt: metadata.cachedAt || Date.now(),
    source: metadata.source || 'supabase'
  });
}

export function loadSupabaseReadSnapshot(key) {
  return read(SNAPSHOTS, key);
}

export async function saveSupabaseOutboxItem(item) {
  if (!item?.id || !item?.idempotencyKey) return null;
  return write(OUTBOX, item);
}

export function loadSupabaseOutboxItem(id) {
  return read(OUTBOX, id);
}

export async function listSupabaseOutboxItems(status = null) {
  const records = await all(OUTBOX);
  return records
    .filter((record) => !status || record.status === status)
    .sort((a, b) => a.createdAt - b.createdAt || String(a.id).localeCompare(String(b.id)));
}

export function updateSupabaseOutboxItem(item) {
  return saveSupabaseOutboxItem(item);
}

export function removeSupabaseOutboxItem(id) {
  return remove(OUTBOX, id);
}


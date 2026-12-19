// Local-server cash sales must be accepted even when the browser cannot reach
// the local PostgREST endpoint for a moment. The local RPC remains the source
// of truth: this queue only holds the already-collected sale until that RPC is
// reachable again, then replays it with the same idempotency key.

import { isNetworkFailure, requestPersistentStorage } from './posOfflineCache';
import { recordLocalCashSale } from './localCashSaleService';

const DB_NAME = 'BusinessLocalCashSaleQueueDB';
const DB_VERSION = 1;
const STORE = 'pending_local_sales';

let dbPromise = null;
let syncing = false;
const listeners = new Set();

const createLocalId = () => `local_pending_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE, { keyPath: 'localId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });
  return dbPromise;
}

const runStoreRequest = async (mode, operation) => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    let result;
    try {
      result = operation(transaction.objectStore(STORE));
    } catch (error) {
      reject(error);
      return;
    }
    let value;
    result.onsuccess = () => { value = result.result; };
    result.onerror = () => reject(result.error);
    transaction.oncomplete = () => resolve(value);
    transaction.onerror = () => reject(transaction.error || result.error);
    transaction.onabort = () => reject(transaction.error || result.error || new Error('Local sale queue transaction was aborted.'));
  });
};

const notify = (state) => {
  listeners.forEach((listener) => {
    try { listener(state); } catch (error) { console.warn('[local cash sale queue] listener failed:', error); }
  });
};

export function onLocalCashSaleSyncStateChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function queueLocalCashSale(sale) {
  if (!sale?.clientTransactionId) throw new Error('The local sale has no idempotency key.');
  await requestPersistentStorage();
  const existing = (await runStoreRequest('readonly', (store) => store.getAll()))
    .find((item) => item.clientTransactionId === sale.clientTransactionId);
  if (existing) return existing;

  const record = {
    localId: createLocalId(),
    clientTransactionId: sale.clientTransactionId,
    sale,
    queuedAt: Date.now(),
    attemptCount: 0,
    status: 'pending',
    errorReason: null,
  };
  await runStoreRequest('readwrite', (store) => store.add(record));
  return record;
}

export async function getPendingLocalCashSales() {
  const records = await runStoreRequest('readonly', (store) => store.getAll());
  return (records || []).filter((record) => record.status === 'pending');
}

export async function getPendingLocalCashSalesCount() {
  return (await getPendingLocalCashSales()).length;
}

async function updateRecord(record) {
  await runStoreRequest('readwrite', (store) => store.put(record));
}

async function removeRecord(localId) {
  await runStoreRequest('readwrite', (store) => store.delete(localId));
}

// Queue first, then try the local RPC. A sale is never dependent on the
// browser being connected at the exact moment the cashier presses Complete.
// The server RPC remains idempotent through clientTransactionId, so a request
// that reached the server just before a disconnect is safe to replay.
export async function commitLocalCashSale(sale) {
  const record = await queueLocalCashSale(sale);
  try {
    const saved = await recordLocalCashSale(sale);
    await removeRecord(record.localId);
    return { status: 'saved', sale: saved };
  } catch (error) {
    await updateRecord({
      ...record,
      attemptCount: (record.attemptCount || 0) + 1,
      errorReason: error?.message || 'Local server did not accept the sale yet.',
    });
    return { status: 'queued', record, error };
  }
}

export async function syncPendingLocalCashSales({ quiet = false } = {}) {
  if (syncing) return;
  syncing = true;
  try {
    const pending = (await getPendingLocalCashSales()).sort((a, b) => a.queuedAt - b.queuedAt);
    if (!pending.length) return;
    if (!quiet) notify({ status: 'syncing', pendingCount: pending.length });

    let synced = 0;
    let failed = 0;
    for (const record of pending) {
      try {
        await recordLocalCashSale(record.sale);
        await removeRecord(record.localId);
        synced += 1;
      } catch (error) {
        failed += 1;
        await updateRecord({
          ...record,
          attemptCount: (record.attemptCount || 0) + 1,
          errorReason: error?.message || 'Local server did not accept the queued sale.',
        });
        // A network failure affects every later record. Keep them in order and
        // let the next retry happen when the server is reachable again.
        if (isNetworkFailure(error)) break;
      }
    }

    if (!(quiet && synced === 0)) {
      notify({
        status: failed === 0 ? 'synced' : 'sync-error',
        synced,
        failed,
        pendingCount: await getPendingLocalCashSalesCount(),
      });
    }
  } finally {
    syncing = false;
  }
}

export function initLocalCashSaleSync() {
  const trigger = () => syncPendingLocalCashSales();
  const retry = () => syncPendingLocalCashSales({ quiet: true });
  window.addEventListener('online', trigger);
  window.addEventListener('focus', trigger);
  window.addEventListener('visibilitychange', trigger);
  const timer = window.setInterval(retry, 15_000);
  trigger();
  return () => {
    window.removeEventListener('online', trigger);
    window.removeEventListener('focus', trigger);
    window.removeEventListener('visibilitychange', trigger);
    window.clearInterval(timer);
  };
}

// The queue is deliberately independent of browser navigator.onLine: a local
// LAN server can be reachable while the browser says the internet is offline.
export function startGlobalLocalCashSaleSync() {
  if (typeof window === 'undefined' || !window.__APP_RUNTIME_CONFIG__?.localBusinessServer) return;
  requestPersistentStorage();
  const retry = () => syncPendingLocalCashSales({ quiet: true }).catch(() => undefined);
  window.addEventListener('online', retry);
  window.addEventListener('focus', retry);
  window.setInterval(retry, 15_000);
  retry();
}

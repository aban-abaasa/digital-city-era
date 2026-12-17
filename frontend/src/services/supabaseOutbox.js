import {
  classifySupabaseError,
  classifySupabaseResponse,
  RESILIENCE_CLASSIFICATION,
  setPendingOutboxCount,
  subscribeSupabaseResilience
} from './supabaseResilience';
import {
  listSupabaseOutboxItems,
  saveSupabaseOutboxItem,
  updateSupabaseOutboxItem
} from './supabaseResilienceStorage';

let replayHandler = null;
let replaying = false;
let cleanup = null;

const makeId = () => globalThis.crypto?.randomUUID?.()
  || `supabase-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

function refreshCount() {
  return listSupabaseOutboxItems().then((items) => {
    setPendingOutboxCount(
      items.filter((item) => item.status !== 'synced').length,
      items.filter((item) => item.status === 'blocked').length
    );
    return items;
  });
}

export function createSupabaseIdempotencyKey(prefix = 'mutation') {
  return `${prefix}:${makeId()}`;
}

export async function enqueueSupabaseMutation({
  url,
  method = 'POST',
  headers = {},
  body = null,
  userId = null,
  service = 'supabase',
  reason = 'Request failed',
  classification = RESILIENCE_CLASSIFICATION.TRANSIENT_DEGRADED,
  idempotencyKey = createSupabaseIdempotencyKey(service)
}) {
  if (!url || !idempotencyKey) return null;
  const status = classification === RESILIENCE_CLASSIFICATION.RESTRICTED_OR_DENIED ? 'blocked' : 'pending';
  const item = {
    id: idempotencyKey,
    idempotencyKey,
    createdAt: Date.now(),
    attemptCount: 0,
    status,
    errorReason: reason,
    lastAttemptAt: null,
    url: String(url),
    method: String(method).toUpperCase(),
    headers,
    body,
    userId,
    service,
    classification,
    source: 'supabase-fetch'
  };
  const saved = await saveSupabaseOutboxItem(item);
  await refreshCount();
  if (saved) {
    try { window.dispatchEvent(new CustomEvent('supabase-outbox-change', { detail: saved })); } catch { /* non-browser */ }
  }
  return saved;
}

export async function getSupabaseOutbox({ status = null } = {}) {
  return listSupabaseOutboxItems(status);
}

async function updateItem(item, patch) {
  const updated = { ...item, ...patch };
  await updateSupabaseOutboxItem(updated);
  return updated;
}

export async function replaySupabaseOutbox() {
  if (replaying || !replayHandler) return { synced: 0, pending: 0, blocked: 0 };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { synced: 0, pending: 0, blocked: 0 };
  replaying = true;
  let synced = 0;
  let pending = 0;
  let blocked = 0;
  try {
    const items = await listSupabaseOutboxItems('pending');
    for (const item of items) {
      try {
        const result = await replayHandler(item);
        const response = result?.response || result;
        const status = Number(response?.status || 0);
        const classification = response
          ? classifySupabaseResponse(response)
          : classifySupabaseError(result?.error || result);
        if (response?.ok || (status >= 200 && status < 300)) {
          await updateItem(item, {
            status: 'synced',
            attemptCount: item.attemptCount || 0,
            errorReason: null,
            syncedAt: Date.now(),
            classification: RESILIENCE_CLASSIFICATION.HEALTHY
          });
          synced += 1;
          continue;
        }

        const reason = result?.error?.message || response?.statusText || `HTTP ${status || 'unknown'}`;
        const attempts = (item.attemptCount || 0) + 1;
        if (classification === RESILIENCE_CLASSIFICATION.RESTRICTED_OR_DENIED) {
          await updateItem(item, {
            status: 'blocked',
            attemptCount: attempts,
            errorReason: reason,
            lastAttemptAt: Date.now(),
            classification
          });
          blocked += 1;
          continue;
        }

        await updateItem(item, {
          status: 'pending',
          attemptCount: attempts,
          errorReason: reason,
          lastAttemptAt: Date.now(),
          classification: classification || RESILIENCE_CLASSIFICATION.TRANSIENT_DEGRADED
        });
        pending += 1;
        break;
      } catch (error) {
        const classification = classifySupabaseError(error);
        const attempts = (item.attemptCount || 0) + 1;
        const patch = {
          attemptCount: attempts,
          errorReason: error?.message || 'Replay failed',
          lastAttemptAt: Date.now(),
          classification
        };
        if (classification === RESILIENCE_CLASSIFICATION.RESTRICTED_OR_DENIED) {
          patch.status = 'blocked';
          blocked += 1;
        } else {
          patch.status = 'pending';
          pending += 1;
        }
        await updateItem(item, patch);
        if (patch.status === 'pending') break;
      }
    }
    await refreshCount();
    if (synced) {
      try { window.dispatchEvent(new CustomEvent('supabase-outbox-synced', { detail: { synced } })); } catch { /* non-browser */ }
    }
    return { synced, pending, blocked };
  } finally {
    replaying = false;
  }
}

export async function retryBlockedSupabaseMutation(id) {
  const items = await listSupabaseOutboxItems('blocked');
  const item = items.find((candidate) => candidate.id === id);
  if (!item) return null;
  await updateItem(item, { status: 'pending', errorReason: null });
  await refreshCount();
  return replaySupabaseOutbox();
}

export async function retryAllBlockedSupabaseMutations() {
  const items = await listSupabaseOutboxItems('blocked');
  await Promise.all(items.map((item) => updateItem(item, { status: 'pending', errorReason: null })));
  await refreshCount();
  return replaySupabaseOutbox();
}

export function configureSupabaseOutbox({ replay } = {}) {
  replayHandler = replay || null;
  if (cleanup || typeof window === 'undefined') return cleanup;
  const run = () => replaySupabaseOutbox().catch((error) => console.warn('[Supabase resilience] outbox replay failed:', error));
  const interval = window.setInterval(run, 30_000);
  window.addEventListener('online', run);
  let previousMode = null;
  const unsubscribeHealth = subscribeSupabaseResilience((state) => {
    if (state.mode === 'healthy' && previousMode !== 'healthy') run();
    previousMode = state.mode;
  });
  cleanup = () => {
    window.clearInterval(interval);
    window.removeEventListener('online', run);
    unsubscribeHealth();
    cleanup = null;
  };
  run();
  return cleanup;
}


import { auth, supabase } from './supabase';
import { uploadDeduplicatedProductPhoto } from './productPhotoCache';
import { isNetworkFailure } from './posOfflineCache';
import { classifySupabaseError, RESILIENCE_CLASSIFICATION } from './supabaseResilience';

const DB_NAME = 'DcePortalOfflineQueue';
const DB_VERSION = 2;
const STORE = 'mutations';
const META = 'meta';
const RETRY_INTERVAL_MS = 30 * 1000;

let dbPromise;
let syncing = false;

const makeId = () => globalThis.crypto?.randomUUID?.()
  || `offline-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const coalesceKeyFor = (kind, payload = {}) => {
  switch (kind) {
    case 'admin-product-create':
    case 'admin-product-update':
      return payload.productId || payload.product?.id || null;
    case 'supplier-profile-update':
      return payload.supplierUserId || payload.authUserId || null;
    case 'supplier-catalog-save':
    case 'supplier-catalog-update':
    case 'supplier-catalog-delete':
      return payload.itemId || payload.editingId || null;
    case 'supplier-catalog-batch-save':
    case 'supplier-catalog-batch-delete':
      return payload.batch?.id || (payload.itemId && `${payload.itemId}:${payload.batch?.batch_number || payload.batch?.batchNumber || ''}`) || null;
    case 'supplier-payment-confirm':
      return payload.txnId || null;
    case 'supplier-order-dispatch':
    case 'supplier-order-quote':
    case 'supplier-order-confirm':
    case 'supplier-order-reject':
    case 'supplier-delivery-confirm':
      return payload.orderId || null;
    default:
      return null;
  }
};

const mergeMutationPayload = (kind, previous = {}, next = {}) => {
  if (kind === 'supplier-profile-update' || kind === 'admin-product-update' || kind === 'supplier-catalog-update') {
    return { ...previous, ...next, updates: { ...(previous.updates || {}), ...(next.updates || {}) } };
  }
  if (kind === 'supplier-catalog-save') {
    return {
      ...previous,
      ...next,
      form: { ...(previous.form || {}), ...(next.form || {}) },
      priceTiers: next.priceTiers ?? previous.priceTiers,
      imageFile: next.imageFile || previous.imageFile || null,
      existingImageUrl: next.existingImageUrl ?? previous.existingImageUrl ?? null,
    };
  }
  return { ...previous, ...next };
};

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { dbPromise = null; reject(request.error); };
  });
  return dbPromise;
}

export async function enqueuePortalMutation(kind, userId, payload) {
  if (!kind || !userId) throw new Error('A signed-in account is required to save this change offline.');
  const db = await openDB();
  const id = makeId();
  const coalesceKey = coalesceKeyFor(kind, payload);
  const now = Date.now();
  const record = {
    id,
    idempotencyKey: id,
    kind,
    userId,
    payload,
    coalesceKey,
    createdAt: now,
    queuedAt: now,
    sequence: 0,
    attempts: 0,
    attemptCount: 0,
    status: 'pending',
    errorReason: null
  };
  let savedRecord = record;
  await new Promise((resolve, reject) => {
    const tx = db.transaction([STORE, META], 'readwrite');
    const meta = tx.objectStore(META);
    const sequenceRequest = meta.get('sequence');
    sequenceRequest.onsuccess = () => {
      const store = tx.objectStore(STORE);
      const allRequest = store.getAll();
      allRequest.onsuccess = () => {
        const existing = (allRequest.result || [])
          .filter((entry) => entry.status !== 'blocked' && entry.status !== 'synced')
          .find((entry) => entry.userId === userId
            && entry.kind === kind
            && coalesceKey
            && (entry.coalesceKey || coalesceKeyFor(entry.kind, entry.payload)) === coalesceKey);

        if (existing) {
          savedRecord = {
            ...existing,
            payload: mergeMutationPayload(kind, existing.payload, payload),
            coalesceKey,
            queuedAt: now,
            attempts: 0,
            attemptCount: 0,
            status: 'pending',
            errorReason: null,
            lastError: null,
          };
          store.put(savedRecord);
          return;
        }

        record.sequence = Number(sequenceRequest.result || 0) + 1;
        meta.put(record.sequence, 'sequence');
        store.add(record);
      };
      allRequest.onerror = () => tx.abort();
    };
    sequenceRequest.onerror = () => tx.abort();
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || sequenceRequest.error);
    tx.onabort = () => reject(tx.error || sequenceRequest.error);
  });
  return savedRecord;
}

export async function getPendingPortalMutations(userId = null) {
  const db = await openDB();
  const records = await new Promise((resolve, reject) => {
    const request = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
  return records
    .filter((record) => record.status !== 'blocked' && record.status !== 'synced')
    .filter((record) => !userId || record.userId === userId)
    .sort((a, b) => a.queuedAt - b.queuedAt || a.sequence - b.sequence);
}

export async function getBlockedPortalMutations(userId = null) {
  const db = await openDB();
  const records = await new Promise((resolve, reject) => {
    const request = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
  return records
    .filter((record) => record.status === 'blocked' && (!userId || record.userId === userId))
    .sort((a, b) => a.createdAt - b.createdAt || a.sequence - b.sequence);
}

async function updateMutation(record) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(record);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

async function removeMutation(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

async function uploadQueuedProductPhoto(file) {
  if (!file) return null;
  return uploadDeduplicatedProductPhoto({ file });
}

// `current_stock` and the other stock-control values belong to `inventory`,
// not `products`. Older offline records (and some flavor rows created before
// this queue was introduced) carried those display-only values on the product
// object. PostgREST rejects the whole upsert when even one such key is sent,
// which left the record retrying forever on both cloud and local-server tills.
const stripInventoryFieldsFromProduct = (product = {}) => {
  const databaseProduct = { ...product };
  [
    'current_stock',
    'available_stock',
    'reserved_stock',
    'minimum_stock',
    'reorder_point',
    'reorder_quantity',
    'quantity',
    'stock',
    'inventory',
  ].forEach((field) => delete databaseProduct[field]);
  return databaseProduct;
};

const isDuplicateKeyError = (error) => error?.code === '23505'
  || /duplicate key value|unique constraint|already exists/i.test(error?.message || '');

async function syncAdminProduct(record) {
  const { product, inventory, imageFile, batch } = record.payload;
  const productForDatabase = stripInventoryFieldsFromProduct(product);
  const { error: productError } = await supabase.from('products')
    .upsert(productForDatabase, { onConflict: 'id' });
  if (productError) throw productError;

  if (inventory) {
    const { data: existingInventory, error: lookupError } = await supabase.from('inventory')
      .select('id')
      .eq('product_id', product.id)
      .eq('supermarket_id', inventory.supermarket_id)
      .maybeSingle();
    if (lookupError) throw lookupError;

    const write = existingInventory?.id
      ? supabase.from('inventory').update(inventory).eq('id', existingInventory.id)
      : supabase.from('inventory').insert(inventory);
    const { error: inventoryError } = await write;
    if (inventoryError) throw inventoryError;
  }

  const imageUrl = await uploadQueuedProductPhoto(imageFile);
  if (imageUrl) {
    const { error } = await supabase.from('products').update({ images: [imageUrl] }).eq('id', productForDatabase.id);
    if (error) throw error;
  }

  if (batch?.batchNumber && batch.expiryDate) {
    const missingBatchSupport = (error) => error?.code === '42883' || error?.code === '42P01'
      || /add_product_batch|product_inventory_batches|does not exist|schema cache/i.test(error?.message || '');
    const { data: existing, error: lookupError } = await supabase.from('product_inventory_batches')
      .select('id').eq('product_id', productForDatabase.id).eq('batch_number', batch.batchNumber).eq('expiry_date', batch.expiryDate).limit(1);
    if (lookupError && !missingBatchSupport(lookupError)) throw lookupError;
    if (lookupError) return;
    if (!existing?.length) {
      const { error } = await supabase.rpc('add_product_batch', {
        p_product_id: productForDatabase.id,
        p_batch_number: batch.batchNumber,
        p_expiry_date: batch.expiryDate,
        p_quantity: batch.quantity,
        p_add_to_stock: false
      });
      if (error && !missingBatchSupport(error)) throw error;
    }
  }
}

async function syncAdminProductUpdate(record) {
  const { productId, supermarketId, updates, inventory, imageFile } = record.payload;
  const imageUrl = await uploadQueuedProductPhoto(imageFile);
  const databaseUpdates = stripInventoryFieldsFromProduct(updates);
  const productUpdates = imageUrl ? { ...databaseUpdates, images: [imageUrl] } : databaseUpdates;
  const { error: productError } = await supabase.from('products').update(productUpdates).eq('id', productId);
  if (productError) throw productError;
  if (inventory) {
    const { data: existingInventory, error: lookupError } = await supabase.from('inventory')
      .select('id').eq('product_id', productId).eq('supermarket_id', supermarketId).maybeSingle();
    if (lookupError) throw lookupError;
    const write = existingInventory?.id
      ? supabase.from('inventory').update(inventory).eq('id', existingInventory.id)
      : supabase.from('inventory').insert({ ...inventory, product_id: productId, supermarket_id: supermarketId });
    const { error: inventoryError } = await write;
    if (inventoryError) throw inventoryError;
  }
}

async function syncSupplierCatalogSave(record) {
  const { saveSupplierCatalogItem } = await import('../utils/supplierCatalog');
  const result = await saveSupplierCatalogItem({ ...record.payload, itemId: record.payload.itemId || record.payload.editingId });
  if (!result?.id) throw new Error('The supplier catalog did not return a saved item.');
}

async function syncMutation(record) {
  const { payload } = record;
  switch (record.kind) {
    case 'admin-product-create':
      return syncAdminProduct(record);
    case 'admin-product-update':
      return syncAdminProductUpdate(record);
    case 'supplier-catalog-save':
      return syncSupplierCatalogSave(record);
    case 'supplier-catalog-update': {
      const { error } = await supabase.from('supplier_catalog_items')
        .update(payload.updates).eq('id', payload.itemId).eq('supplier_user_id', payload.supplierUserId);
      if (error) throw error;
      return;
    }
    case 'supplier-catalog-delete': {
      const { error } = await supabase.from('supplier_catalog_items')
        .delete().eq('id', payload.itemId).eq('supplier_user_id', payload.supplierUserId);
      if (error) throw error;
      return;
    }
    case 'supplier-catalog-batch-save': {
      const { error } = await supabase.from('supplier_catalog_batches')
        .upsert(payload.batch, { onConflict: 'id' });
      if (error) throw error;
      return;
    }
    case 'supplier-catalog-batch-delete': {
      const { error } = await supabase.from('supplier_catalog_batches')
        .delete().eq('id', payload.batch.id).eq('catalog_item_id', payload.itemId);
      if (error) throw error;
      return;
    }
    case 'supplier-profile-update': {
      const { data, error } = await supabase.from('users').update(payload.updates)
        .or(`auth_id.eq.${payload.authUserId},id.eq.${payload.authUserId}`).select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('Supplier profile was not updated.');
      return;
    }
    case 'supplier-payment-confirm': {
      const { confirmPayment } = await import('./supplierOrdersService');
      const result = await confirmPayment(payload.txnId, payload.confirmationNotes || '');
      if (!result?.success) {
        const { data: transaction, error } = await supabase.from('payment_transactions')
          .select('confirmed_by_supplier').eq('id', payload.txnId).maybeSingle();
        if (error || transaction?.confirmed_by_supplier !== true) throw new Error(result?.error || error?.message || 'Could not confirm payment.');
      }
      return;
    }
    case 'supplier-order-dispatch': {
      const { default: deliveriesService } = await import('./supplierDeliveriesService');
      const result = await deliveriesService.setOrderDispatched(payload.orderId, payload.dispatched);
      if (!result?.success) throw new Error(result?.error || 'Could not update delivery status.');
      return;
    }
    case 'supplier-order-quote': {
      const { error } = await supabase.rpc('supplier_submit_purchase_order_quote_v1', {
        p_order_id: payload.orderId,
        p_items: payload.items,
        p_notes: payload.notes || '',
      });
      if (error) {
        const { data: order, error: lookupError } = await supabase.from('purchase_orders')
          .select('supplier_quote_status, supplier_quote_items, supplier_quote_notes')
          .eq('id', payload.orderId).maybeSingle();
        if (lookupError) throw error;
        const sameItems = JSON.stringify(order?.supplier_quote_items || []) === JSON.stringify(payload.items || []);
        const sameNotes = (order?.supplier_quote_notes || '') === (payload.notes || '');
        if (['submitted', 'accepted', 'changes_requested'].includes(order?.supplier_quote_status) && sameItems && sameNotes) return;
        throw error;
      }
      return;
    }
    case 'supplier-order-confirm': {
      const updates = {
        status: 'confirmed',
        preferred_vehicle_type: payload.isOwnDelivery ? null : payload.vehicleType,
        delivery_method: payload.isOwnDelivery ? 'supplier_own_delivery' : 'supplier_delivery',
        updated_at: new Date().toISOString()
      };
      const { error } = await supabase.from('purchase_orders').update(updates).eq('id', payload.orderId).select('id').single();
      if (error) {
        const { data: order, error: lookupError } = await supabase.from('purchase_orders')
          .select('status, delivery_method, preferred_vehicle_type').eq('id', payload.orderId).maybeSingle();
        if (lookupError) throw error;
        if (['confirmed', 'received', 'completed'].includes(order?.status) && order.delivery_method === updates.delivery_method && order.preferred_vehicle_type === updates.preferred_vehicle_type) return;
        throw error;
      }
      return;
    }
    case 'supplier-order-reject': {
      const updates = { status: 'cancelled', cancellation_reason: payload.reason, updated_at: new Date().toISOString() };
      const { error } = await supabase.from('purchase_orders').update(updates).eq('id', payload.orderId).select('id').single();
      if (error) {
        const { data: order, error: lookupError } = await supabase.from('purchase_orders')
          .select('status, cancellation_reason').eq('id', payload.orderId).maybeSingle();
        if (lookupError) throw error;
        if (order?.status === 'cancelled' && order.cancellation_reason === payload.reason) return;
        throw error;
      }
      return;
    }
    case 'supplier-delivery-confirm': {
      const { data, error } = await supabase.rpc('confirm_supplier_order_delivery', { p_order_id: payload.orderId });
      if (error) {
        // A request may have reached the server just before the connection
        // dropped. Treat an already-received order as the acknowledged retry.
        const { data: order } = await supabase.from('purchase_orders')
          .select('status, supplier_delivery_confirmed_at').eq('id', payload.orderId).maybeSingle();
        if (order?.supplier_delivery_confirmed_at || ['received', 'completed'].includes(order?.status)) return;
        throw error;
      }
      if (data?.success === false) throw new Error(data.error || 'Could not confirm delivery.');
      return;
    }
    default:
      throw new Error(`Unsupported offline change: ${record.kind}`);
  }
}

// Replays queued writes only as the same account that created them. This
// matters on shared till devices where an admin and a supplier may both sign in.
export async function syncPortalOfflineMutations() {
  if (syncing || !navigator.onLine) return { synced: 0, blockedAdminProducts: false };
  syncing = true;
  let synced = 0;
  let blockedAdminProducts = false;
  try {
    const pendingForDevice = await getPendingPortalMutations();
    blockedAdminProducts = pendingForDevice.some((record) =>
      record.kind === 'admin-product-create' || record.kind === 'admin-product-update'
    );
    const { authUser: user } = await auth.getCurrentIdentity();
    if (!user) return { synced, blockedAdminProducts };
    const records = pendingForDevice.filter((record) => record.userId === user.id);

    for (const record of records) {
      try {
        await syncMutation(record);
        await removeMutation(record.id);
        synced += 1;
        window.dispatchEvent(new CustomEvent('portal-offline-mutation-synced', {
          detail: { kind: record.kind, userId: record.userId, payload: record.payload }
        }));
      } catch (error) {
        const classification = classifySupabaseError(error);
        const duplicateCreate = record.kind === 'admin-product-create' && isDuplicateKeyError(error);
        const updated = {
          ...record,
          attempts: (record.attempts || 0) + 1,
          attemptCount: (record.attemptCount || record.attempts || 0) + 1,
          lastError: error?.message || 'Sync failed',
          errorReason: error?.message || 'Sync failed',
          // A product create that conflicts with the store barcode already
          // exists on the server. Retrying cannot make that insert succeed;
          // preserve it for inspection, but do not hold up the queue forever.
          status: duplicateCreate || classification === RESILIENCE_CLASSIFICATION.RESTRICTED_OR_DENIED
            ? 'blocked'
            : 'pending'
        };
        await updateMutation(updated);
        if (duplicateCreate) {
          console.warn('[Portal offline sync] product create blocked because its barcode already exists:', updated.lastError);
        } else {
          console.warn(`[Portal offline sync] ${record.kind} remains queued:`, updated.lastError);
        }
        if (record.kind === 'admin-product-create' || record.kind === 'admin-product-update') {
          blockedAdminProducts = updated.status === 'pending';
        }
        if (isNetworkFailure(error) || updated.status === 'pending') break;
      }
    }
    const stillPending = await getPendingPortalMutations();
    blockedAdminProducts = stillPending.some((record) =>
      record.kind === 'admin-product-create' || record.kind === 'admin-product-update'
    );
    if (synced) window.dispatchEvent(new Event('portal-offline-sync-complete'));
    return { synced, blockedAdminProducts };
  } finally {
    syncing = false;
  }
}

export function startPortalOfflineSync() {
  const run = () => syncPortalOfflineMutations().catch((error) => {
    console.warn('[Portal offline sync] Retry failed:', error);
  });
  window.addEventListener('online', run);
  const timer = setInterval(run, RETRY_INTERVAL_MS);
  run();
  return () => {
    window.removeEventListener('online', run);
    clearInterval(timer);
  };
}

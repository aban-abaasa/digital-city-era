import { supabase, supabaseConfig } from './supabase';

// Stock on a business LAN server. Products are the read-only catalog mirrored from the cloud store;
// changes are made through business_local_adjust_stock(), which updates the local number straight
// away and queues the difference for the cloud (see local-sync-storage.sql).

export const STOCK_REASONS = {
  add: [
    ['received', 'Stock received'],
    ['returned', 'Customer return'],
    ['correction', 'Correction'],
  ],
  remove: [
    ['damaged', 'Damaged'],
    ['expired', 'Expired'],
    ['lost', 'Lost or stolen'],
    ['correction', 'Correction'],
  ],
  set: [['count', 'Stock count']],
};

export const REASON_LABELS = {
  received: 'Stock received',
  returned: 'Customer return',
  damaged: 'Damaged',
  expired: 'Expired',
  lost: 'Lost or stolen',
  correction: 'Correction',
  count: 'Stock count',
};

const unwrap = (data, error, fallback) => {
  if (error) throw new Error(error.message || fallback);
  if (!data?.success) throw new Error(data?.error || fallback);
  return data;
};

const LOCAL_CATALOG_COLUMNS = 'product_id,name,sku,barcode,price,selling_price,tax_rate,tax_included,category_id,inventory_mode,is_active,current_stock,reserved_stock,minimum_stock,reorder_point,stock_updated_at';

// PostgREST can impose a maximum row count that is smaller than the range the
// client requested. Offset paging then silently skips rows (and the old
// `page.length < pageSize` check incorrectly treated a capped page as EOF).
// Cursor paging never skips: every next request starts after the last product
// ID actually returned by the previous request. It therefore works with the
// default PostgREST cap, a customised cap, and catalogs larger than that cap.
export async function listLocalCatalog({ businessId = supabaseConfig.businessId, includeInactive = false } = {}) {
  if (!businessId) return [];

  const rows = [];
  const pageSize = 500;
  const maxPages = 2000;
  let lastProductId = null;

  for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
    let query = supabase
      .from('business_local_catalog')
      .select(LOCAL_CATALOG_COLUMNS)
      .eq('business_id', businessId)
      .order('product_id', { ascending: true })
      .limit(pageSize);
    if (!includeInactive) query = query.or('is_active.eq.true,is_active.is.null');
    if (lastProductId) query = query.gt('product_id', lastProductId);

    const { data, error } = await query;
    if (error) throw new Error(error.message || 'Could not load the product list.');

    const page = data || [];
    if (page.length === 0) break;
    rows.push(...page);

    const nextLastProductId = page[page.length - 1]?.product_id;
    if (!nextLastProductId || nextLastProductId === lastProductId) {
      throw new Error('The local product list returned an invalid page cursor.');
    }
    lastProductId = nextLastProductId;
  }

  if (lastProductId && rows.length >= maxPages * pageSize) {
    throw new Error('The local product list is larger than the supported page limit.');
  }

  return rows.sort((left, right) => (
    String(left.name || '').localeCompare(String(right.name || ''), undefined, { sensitivity: 'base' })
    || String(left.product_id).localeCompare(String(right.product_id))
  ));
}

export async function listInventory() {
  return listLocalCatalog();
}

// { [productId]: { delta, changes } } for changes the cloud has not confirmed yet
export async function getPendingStock() {
  const { data, error } = await supabase.rpc('business_local_pending_stock');
  const result = unwrap(data, error, 'Could not check which changes are waiting to sync.');
  return Object.fromEntries((result.pending || []).map((row) => [row.product_id, { delta: Number(row.delta), changes: Number(row.changes) }]));
}

export async function getStockHistory(productId, limit = 10) {
  const { data, error } = await supabase.rpc('business_local_stock_history', { p_product_id: productId, p_limit: limit });
  return unwrap(data, error, 'Could not load the stock history.').history || [];
}

// New products are created on this server straight away and queued for the cloud store. Prices and
// quantities are plain numbers; SKU and barcode are optional (a barcode is generated when blank).
export async function addProduct({ name, sellingPrice, sku, barcode, taxRate, initialStock, minimumStock, reorderPoint }) {
  const { data, error } = await supabase.rpc('business_local_add_product', {
    p_name: name,
    p_selling_price: sellingPrice,
    p_sku: sku || null,
    p_barcode: barcode || null,
    p_tax_rate: taxRate,
    p_initial_stock: initialStock,
    p_minimum_stock: minimumStock,
    p_reorder_point: reorderPoint,
  });
  return unwrap(data, error, 'Could not add the product.');
}

export async function updateProduct({ productId, name, sellingPrice, sku, barcode, taxRate, minimumStock, reorderPoint }) {
  const { data, error } = await supabase.rpc('business_local_update_product', {
    p_product_id: productId,
    p_name: name,
    p_selling_price: sellingPrice,
    p_sku: sku || null,
    p_barcode: barcode || null,
    p_tax_rate: taxRate,
    p_minimum_stock: minimumStock,
    p_reorder_point: reorderPoint,
  });
  return unwrap(data, error, 'Could not update the product.');
}

export async function deleteProduct(productId) {
  const { data, error } = await supabase.rpc('business_local_deactivate_product', {
    p_product_id: productId,
  });
  if (error && /business_local_deactivate_product|schema cache/i.test(error.message || '')) {
    throw new Error('This local server needs the one-time update bridge. Download it from the online Admin page under Store Settings → Offline server ZIPs, run it on this server, then try again.');
  }
  return unwrap(data, error, 'Could not delete the product.');
}

export async function adjustStock({ productId, mode, quantity, reason, note }) {
  const { data, error } = await supabase.rpc('business_local_adjust_stock', {
    p_product_id: productId,
    p_mode: mode,
    p_quantity: quantity,
    p_reason: reason,
    p_note: note || null,
  });
  return unwrap(data, error, 'Could not change the stock.');
}

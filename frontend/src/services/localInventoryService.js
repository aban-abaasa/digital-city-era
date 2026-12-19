import { supabase } from './supabase';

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

export async function listInventory() {
  // PostgREST applies a server-side maximum row count even when the client
  // asks for a large limit. Loading one page here made the inventory search
  // appear to stop alphabetically (for example, products near Z were absent).
  // Fetch stable, small pages so the local admin can search the complete
  // catalog without depending on the cloud server's row-limit setting.
  const pageSize = 200;
  const rows = [];

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('business_local_catalog')
      .select('product_id,name,sku,barcode,selling_price,tax_rate,current_stock,minimum_stock,reorder_point,inventory_mode,stock_updated_at')
      .eq('is_active', true)
      .order('name', { ascending: true })
      .order('product_id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(error.message || 'Could not load the product list.');

    const page = data || [];
    rows.push(...page);
    if (page.length < pageSize) break;
  }

  return rows;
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

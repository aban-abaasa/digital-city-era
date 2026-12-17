import React, { useMemo, useState } from 'react';
import { FiPlus, FiTrash2, FiPackage } from 'react-icons/fi';
import { calculateSupplierOrderTotals } from '../utils/supplierOrderPricing';
import { supplierCatalogTaxForPrice } from '../utils/supplierCatalogTax';

const toLine = (item = {}, mode = 'supplier') => ({
  product_id: Object.prototype.hasOwnProperty.call(item, 'product_id') ? item.product_id : (item.id || null),
  store_product_id: item.store_product_id || null,
  product_name: item.product_name || item.productName || item.name || '',
  image_url: item.image_url || item.product_data?.image_url || (Array.isArray(item.images) ? item.images[0] : '') || '',
  barcode: item.barcode || item.product_data?.barcode || '',
  sku: item.sku || item.product_data?.sku || '',
  batch_number: item.batch_number || '',
  expiry_date: item.expiry_date || '',
  supplier_catalog_item_id: item.supplier_catalog_item_id || null,
  supplier_catalog_item_name: item.supplier_catalog_item_name || '',
  quantity: Number(item.quantity ?? item.qty ?? 1),
  unit_price: Number(mode === 'supplier' && item.supplier_listed_unit_price != null
    ? item.supplier_listed_unit_price
    : item.unit_price ?? item.unitPrice ?? item.price ?? 0),
  tax_rate: Number(item.tax_rate) || 18,
  tax_included: item.tax_included !== false && item.tax_included !== 'false',
  supplier_price_tax_included: item.supplier_price_tax_included !== undefined
    ? item.supplier_price_tax_included !== false && item.supplier_price_tax_included !== 'false'
    : item.tax_included !== false && item.tax_included !== 'false',
  price_source: 'supplier',
});

const PurchaseOrderQuoteEditor = ({
  initialItems = [],
  catalog = [],
  supplierInventory = [],
  mode = 'supplier',
  taxRate = 18,
  initialNotes = '',
  busy = false,
  onSubmit,
}) => {
  const [items, setItems] = useState(() => (initialItems || []).map((item) => toLine(item, mode)));
  const [notes, setNotes] = useState(initialNotes || '');
  const [error, setError] = useState('');
  const catalogItems = useMemo(() => (catalog || []).filter((item) => item?.id && (item.name || item.product_name)), [catalog]);
  const supplierCatalogItems = useMemo(
    () => catalogItems.filter((item) => item.supplier_catalog_item_id),
    [catalogItems]
  );
  const supplierInventoryItems = useMemo(
    () => supplierInventory.length ? supplierInventory.filter((item) => item?.supplier_catalog_item_id) : supplierCatalogItems,
    [supplierInventory, supplierCatalogItems]
  );
  const totals = calculateSupplierOrderTotals(items, taxRate);
  const { subtotal, tax, total } = totals;
  const isManager = mode === 'manager';

  const updateItem = (index, field, value) => {
    setItems((current) => current.map((item, itemIndex) => (
      itemIndex === index
        ? {
            ...item,
            [field]: value,
            ...(field === 'product_name' ? {
              product_id: null,
              store_product_id: null,
            } : {}),
          }
        : item
    )));
    setError('');
  };

  const addCatalogItem = (productId) => {
    const product = catalogItems.find((item) => String(item.id) === String(productId));
    if (!product) return;
    setItems((current) => [...current, toLine({
      id: product.id,
      product_id: isManager ? product.id : null,
      store_product_id: isManager ? product.id : null,
      supplier_catalog_item_id: isManager ? null : product.supplier_catalog_item_id || null,
      supplier_catalog_item_name: isManager ? '' : product.name || product.product_name || '',
      name: product.name || product.product_name,
      image_url: product.image_url || '',
      barcode: product.barcode || '',
      sku: product.sku || '',
      tax_rate: product.tax_rate,
      tax_included: product.tax_included,
      batch_number: product.batch_number || '',
      expiry_date: product.expiry_date || '',
      unit_price: product.cost_price ?? product.selling_price ?? product.price ?? 0,
      quantity: 1,
    }, mode)]);
  };

  const linkSupplierInventory = (index, catalogItemId) => {
    const product = supplierInventoryItems.find((item) => String(item.supplier_catalog_item_id) === String(catalogItemId));
    const line = items[index];
    const previous = supplierInventoryItems.find((item) => String(item.supplier_catalog_item_id) === String(line?.supplier_catalog_item_id));
    const firstBatch = product?.batches?.[0] || null;
    setItems((current) => current.map((item, itemIndex) => itemIndex === index ? {
      ...item,
      supplier_catalog_item_id: product?.supplier_catalog_item_id || null,
      supplier_catalog_item_name: product?.name || product?.product_name || '',
      image_url: product?.image_url || (item.image_url && item.image_url !== previous?.image_url ? item.image_url : ''),
      barcode: item.barcode && item.barcode !== previous?.barcode ? item.barcode : (product?.barcode || ''),
      sku: item.sku && item.sku !== previous?.sku ? item.sku : (product?.sku || ''),
      batch_number: item.batch_number && item.batch_number !== previous?.batch_number ? item.batch_number : (firstBatch?.batch_number || ''),
      expiry_date: item.expiry_date && item.expiry_date !== previous?.expiry_date ? item.expiry_date : (firstBatch?.expiry_date || ''),
    } : item));
    setError('');
  };

  const selectSupplierBatch = (index, batchId) => {
    const line = items[index];
    const linkedProduct = supplierInventoryItems.find((item) => String(item.supplier_catalog_item_id) === String(line?.supplier_catalog_item_id));
    const batch = linkedProduct?.batches?.find((row) => String(row.id) === String(batchId));
    setItems((current) => current.map((item, itemIndex) => itemIndex === index ? {
      ...item,
      batch_number: batch?.batch_number || '',
      expiry_date: batch?.expiry_date || '',
    } : item));
  };

  const addCustomLine = () => setItems((current) => [...current, toLine({ quantity: 1, unit_price: 0 })]);
  const removeItem = (index) => setItems((current) => current.filter((_, itemIndex) => itemIndex !== index));

  const submit = async (decision = 'submitted') => {
    if (decision === 'changes_requested' && isManager) {
      if (!notes.trim()) {
        setError('Add a short note so the supplier knows what to change.');
        return;
      }
      setError('');
      await onSubmit?.([], notes.trim(), decision);
      return;
    }
    const normalized = items.map((item) => {
      const listedPrice = Number(item.unit_price);
      const inputTaxIncluded = item.supplier_price_tax_included !== undefined
        ? item.supplier_price_tax_included === true || item.supplier_price_tax_included === 'true'
        : item.tax_included !== false && item.tax_included !== 'false';
      const buyerPrice = isManager
        ? listedPrice
        : supplierCatalogTaxForPrice(listedPrice, {
          tax_rate: Number(item.tax_rate) || Number(taxRate) || 18,
          tax_included: inputTaxIncluded,
        }).totalPrice;
      return {
        product_id: item.store_product_id || item.product_id || null,
        product_name: String(item.product_name || '').trim(),
        image_url: item.image_url || '',
        barcode: item.barcode || '',
        sku: item.sku || '',
        batch_number: item.batch_number || '',
        expiry_date: item.expiry_date || '',
        supplier_catalog_item_id: item.supplier_catalog_item_id || null,
        supplier_catalog_item_name: item.supplier_catalog_item_name || '',
        quantity: Number(item.quantity),
        unit_price: buyerPrice,
        supplier_listed_unit_price: isManager ? (item.supplier_listed_unit_price ?? null) : listedPrice,
        supplier_price_tax_included: inputTaxIncluded,
        tax_rate: Number(item.tax_rate) || Number(taxRate) || 18,
        tax_included: true,
        price_source: 'supplier',
      };
    });
    if (!normalized.length) {
      setError('Add at least one product to the proposal.');
      return;
    }
    if (normalized.some((item) => !item.product_name || !Number.isFinite(item.quantity) || item.quantity <= 0 || !Number.isFinite(item.unit_price) || item.unit_price <= 0)) {
      setError('Each product needs a name, quantity above zero, and a unit price above zero.');
      return;
    }
    setError('');
    await onSubmit?.(normalized, notes.trim(), decision);
  };

  return (
    <div className="co-quote-editor">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700"><FiPackage /></span>
        <div>
          <h3 className="font-bold text-gray-900">{isManager ? 'Review supplier proposal' : 'Prepare your supply proposal'}</h3>
          <p className="mt-1 text-sm text-gray-600">
            {isManager
              ? 'Adjust the products, quantities, and prices. The supplier tax mode is shown on each line and is included in the final order total.'
              : 'Review the requested products and quantities. Choose whether each price includes VAT or has VAT added for the buyer.'}
          </p>
        </div>
      </div>

      {items.length > 0 && <div className="space-y-3">
        {items.map((item, index) => (
          <div key={`${item.product_id || 'item'}-${index}`} className={`co-quote-line grid grid-cols-1 gap-2 sm:items-end ${isManager ? 'is-manager sm:grid-cols-[minmax(0,1fr)_minmax(170px,0.8fr)_100px_145px_110px_40px]' : 'sm:grid-cols-[minmax(0,1fr)_minmax(170px,0.8fr)_110px_150px_170px_40px]'}`}>
            <label className="text-xs font-semibold text-gray-600">
              Product
              <input value={item.product_name} readOnly={!isManager} onChange={(event) => updateItem(index, 'product_name', event.target.value)} placeholder="Product name" className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900 read-only:bg-gray-50" />
              {isManager && item.supplier_catalog_item_id && <span className="mt-1 block text-[11px] font-medium text-indigo-700">Supplier stock link: {item.supplier_catalog_item_name || 'supplier catalog item'}</span>}
            </label>
            {isManager && <label className="text-xs font-semibold text-gray-600">
              Store inventory match
              <select value={item.store_product_id || (catalogItems.some((product) => String(product.id) === String(item.product_id)) ? item.product_id : '')} onChange={(event) => {
                const product = catalogItems.find((candidate) => String(candidate.id) === String(event.target.value));
                setItems((current) => current.map((line, itemIndex) => itemIndex === index
                  ? { ...line, store_product_id: product?.id || null, product_id: product?.id || line.product_id, product_name: product?.name || product?.product_name || line.product_name, barcode: line.barcode || product?.barcode || '', sku: line.sku || product?.sku || '' }
                  : line));
              }} className="mt-1 w-full rounded-md border border-gray-300 bg-white px-2 py-2 text-sm text-gray-900">
                <option value="">Keep proposal product</option>
                {catalogItems.map((product) => <option key={product.id} value={product.id}>{product.name || product.product_name}</option>)}
              </select>
            </label>}
            {!isManager && supplierInventoryItems.length > 0 && <label className="text-xs font-semibold text-gray-600">
              Link to your inventory
              <select value={item.supplier_catalog_item_id || ''} onChange={(event) => linkSupplierInventory(index, event.target.value)} className="mt-1 w-full rounded-md border border-gray-300 bg-white px-2 py-2 text-sm text-gray-900">
                <option value="">No inventory link</option>
                {supplierInventoryItems.map((product) => <option key={product.supplier_catalog_item_id} value={product.supplier_catalog_item_id}>{product.name || product.product_name} · stock {Number(product.stock || 0).toLocaleString()}</option>)}
              </select>
            </label>}
            {!isManager && (() => {
              const linkedProduct = supplierInventoryItems.find((product) => String(product.supplier_catalog_item_id) === String(item.supplier_catalog_item_id));
              if (!linkedProduct?.batches?.length) return null;
              const selectedBatch = linkedProduct.batches.find((batch) => batch.batch_number === item.batch_number);
              return <label className="text-xs font-semibold text-gray-600 sm:col-span-2">
                Supplier stock batch {selectedBatch ? `· ${Number(selectedBatch.quantity || 0).toLocaleString()} available` : ''}
                <select value={selectedBatch?.id || ''} onChange={(event) => selectSupplierBatch(index, event.target.value)} className="mt-1 w-full rounded-md border border-gray-300 bg-white px-2 py-2 text-sm text-gray-900">
                  <option value="">Use available batches automatically</option>
                  {linkedProduct.batches.map((batch) => <option key={batch.id} value={batch.id}>{batch.batch_number} · {Number(batch.quantity || 0).toLocaleString()} available · expires {batch.expiry_date}</option>)}
                </select>
              </label>;
            })()}
            {(item.barcode || item.batch_number || item.expiry_date) && <p className="text-xs text-gray-500 sm:col-span-full">
              {item.barcode ? `Barcode ${item.barcode}` : ''}
              {item.batch_number ? `${item.barcode ? ' · ' : ''}Batch ${item.batch_number}` : ''}
              {item.expiry_date ? `${item.barcode || item.batch_number ? ' · ' : ''}Expires ${item.expiry_date}` : ''}
            </p>}
            <label className="text-xs font-semibold text-gray-600">
              Quantity
              <input type="number" min="0.01" step="any" value={item.quantity} onChange={(event) => updateItem(index, 'quantity', event.target.value)} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900" />
            </label>
            <label className="text-xs font-semibold text-gray-600">
              Unit price (UGX)
              <input type="number" min="0.01" step="any" value={item.unit_price} onChange={(event) => updateItem(index, 'unit_price', event.target.value)} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900" />
            </label>
            {isManager ? (
              <span className="self-end pb-2 text-[11px] font-medium text-gray-500">
                {item.supplier_price_tax_included === false ? 'Supplier entered exclusive · buyer price includes VAT' : 'Supplier price includes VAT'}
              </span>
            ) : (
              <label className="text-xs font-semibold text-gray-600">
                Price tax mode
                <select
                  value={item.supplier_price_tax_included === false ? 'false' : 'true'}
                  onChange={(event) => {
                    const included = event.target.value === 'true';
                    setItems((current) => current.map((line, itemIndex) => itemIndex === index
                      ? { ...line, tax_included: included, supplier_price_tax_included: included }
                      : line));
                    setError('');
                  }}
                  className="mt-1 w-full rounded-md border border-gray-300 bg-white px-2 py-2 text-sm text-gray-900"
                >
                  <option value="true">VAT included in price</option>
                  <option value="false">Add VAT to price</option>
                </select>
              </label>
            )}
            <button type="button" onClick={() => removeItem(index)} aria-label={`Remove ${item.product_name || 'product'}`} className="flex h-10 items-center justify-center rounded-md border border-red-200 text-red-600 hover:bg-red-50"><FiTrash2 /></button>
          </div>
        ))}
      </div>}

      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        {catalogItems.length > 0 && (
          <select defaultValue="" onChange={(event) => { addCatalogItem(event.target.value); event.target.value = ''; }} className="min-h-10 flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700">
            <option value="" disabled>Add a product from {isManager ? 'store inventory' : 'your catalog'}…</option>
            {catalogItems.map((product) => <option key={product.id} value={product.id}>{product.name || product.product_name}</option>)}
          </select>
        )}
        <button type="button" onClick={addCustomLine} className="inline-flex items-center justify-center gap-2 rounded-lg border border-indigo-200 px-4 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50"><FiPlus /> Add product manually</button>
      </div>
      {isManager && <p className="mt-2 text-xs text-gray-500">Match a line to a store product when you want delivered stock added to that product’s inventory.</p>}
      {!isManager && supplierInventoryItems.length > 0 && <p className="mt-2 text-xs text-gray-500">Link a manually added product to your supplier inventory to deduct delivered stock after you confirm delivery. Store inventory matching remains managed separately by the store.</p>}

      {items.length === 0 && <p className="mt-3 rounded-lg bg-gray-50 p-3 text-sm text-gray-600">No products yet. Add items to build the supply proposal.</p>}

      <label className="mt-4 block text-xs font-semibold text-gray-600">
        {isManager ? 'Note to supplier' : 'Delivery or supply note'}
        <textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} placeholder="Optional details" className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900" />
      </label>

      <div className="mt-4 rounded-lg bg-gray-50 p-3 text-sm">
        <div className="flex justify-between text-gray-600"><span>Subtotal</span><span>UGX {subtotal.toLocaleString()}</span></div>
        <div className="mt-1 flex justify-between text-gray-600"><span>VAT in buyer total ({Number(taxRate || 0)}%)</span><span>UGX {tax.toLocaleString()}</span></div>
        <div className="mt-2 flex justify-between border-t border-gray-200 pt-2 font-bold text-gray-900"><span>Proposed total</span><span>UGX {total.toLocaleString()}</span></div>
      </div>

      {error && <p role="alert" className="mt-3 text-sm font-medium text-red-700">{error}</p>}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-end">
        {isManager && <button type="button" disabled={busy} onClick={() => submit('changes_requested')} className="rounded-lg border border-amber-300 px-4 py-2.5 text-sm font-semibold text-amber-800 hover:bg-amber-50 disabled:opacity-50">Request changes</button>}
        <button type="button" disabled={busy} onClick={() => submit(isManager ? 'accepted' : 'submitted')} className="rounded-lg bg-indigo-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50">
          {busy ? 'Saving…' : isManager ? 'Approve final quote' : 'Send proposal to manager'}
        </button>
      </div>
    </div>
  );
};

export default PurchaseOrderQuoteEditor;

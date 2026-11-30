import React, { useEffect, useMemo, useState } from 'react';
import { FiBriefcase, FiCamera, FiClock, FiDollarSign, FiPlus, FiPrinter, FiRefreshCw, FiSearch, FiSmartphone, FiTrash2, FiX } from 'react-icons/fi';
import { toast } from 'react-toastify';
import { supabase } from '../services/supabase';
import ReceiptModal from './ReceiptModal';
import DualScannerInterface from './DualScannerInterface';
import { barcodesMatch, findProductByBarcode } from '../utils/barcodeHelper';

const currency = (amount) => `UGX ${Number(amount || 0).toLocaleString('en-UG', { maximumFractionDigits: 0 })}`;
const normalizeSearch = (value) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().trim();

const searchScore = (product, query) => {
  const name = normalizeSearch(product.name);
  const barcode = normalizeSearch(product.barcode);
  const sku = normalizeSearch(product.sku);
  const fields = [name, barcode, sku, normalizeSearch(product.brand), normalizeSearch(product.category), normalizeSearch(product.unit)].filter(Boolean);
  const tokens = query.split(/\s+/).filter(Boolean);
  if ([name, barcode, sku].includes(query) || (product.barcode && barcodesMatch(product.barcode, query)) || (product.sku && barcodesMatch(product.sku, query))) return 0;
  if ([name, barcode, sku].some((field) => field.startsWith(query))) return 1;
  if (tokens.every((token) => fields.some((field) => field.includes(token)))) return 2;
  if (fields.some((field) => field.includes(query))) return 3;
  if (tokens.some((token) => name.includes(token))) return 4;
  return -1;
};

const SupplierDirectSales = ({ supplierAuthId, supplierProfile, products = [], isOnline = true, onSaleSaved }) => {
  const [cart, setCart] = useState([]);
  const [buyerType, setBuyerType] = useState('individual');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [storeName, setStoreName] = useState('');
  const [storeContact, setStoreContact] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [amountPaid, setAmountPaid] = useState('');
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState([]);
  const [historyError, setHistoryError] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState('All');
  const [posPage, setPosPage] = useState('products');
  const [showScanner, setShowScanner] = useState(false);

  const sellableProducts = useMemo(() => (products || [])
    .filter((item) => item.supplier_catalog_item_id && item.is_available && Number(item.stock) > 0)
    .map((item) => ({ ...item, salePrice: Number(item.base_price ?? item.price) || 0 })), [products]);
  const categories = useMemo(() => ['All', ...new Set(sellableProducts.map((item) => item.category || 'Uncategorized'))], [sellableProducts]);
  const visibleProducts = useMemo(() => {
    const query = normalizeSearch(search);
    return sellableProducts
      .map((product) => ({ product, score: query ? searchScore(product, query) : 5 }))
      .filter(({ product, score }) => score >= 0 && (activeCategory === 'All' || (product.category || 'Uncategorized') === activeCategory))
      .sort((a, b) => a.score - b.score || a.product.name.localeCompare(b.product.name))
      .map(({ product }) => product);
  }, [sellableProducts, search, activeCategory]);
  const total = cart.reduce((sum, line) => sum + line.quantity * line.product.salePrice, 0);
  const companyInfo = {
    name: supplierProfile?.name || 'Supplier',
    address: supplierProfile?.address || '',
    phone: supplierProfile?.phone || '',
    email: supplierProfile?.email || '',
    website: '',
    logoUrl: supplierProfile?.profile_image_url || null,
  };

  const loadHistory = async () => {
    if (!supplierAuthId) return;
    setLoadingHistory(true);
    const { data, error } = await supabase.from('supplier_direct_sales')
      .select('*')
      .eq('supplier_user_id', supplierAuthId)
      .order('created_at', { ascending: false })
      .limit(25);
    if (error) {
      setHistoryError(/supplier_direct_sales|schema cache|does not exist/i.test(error.message || '')
        ? 'Supplier receipts are not enabled yet. Apply backend/database/migrations/ADD_SUPPLIER_DIRECT_SALES_RECEIPTS.sql.'
        : (error.message || 'Could not load direct sales'));
    } else {
      setHistoryError('');
      setHistory(data || []);
    }
    setLoadingHistory(false);
  };

  useEffect(() => { loadHistory(); }, [supplierAuthId]);

  const addProduct = (product) => {
    const found = cart.find((line) => line.product.supplier_catalog_item_id === product.supplier_catalog_item_id);
    if (found && found.quantity + 1 > Number(product.stock)) {
      toast.info(`All available stock of ${product.name} is already in this sale`);
      return;
    }
    setCart((current) => {
      const found = current.find((line) => line.product.supplier_catalog_item_id === product.supplier_catalog_item_id);
      if (found) {
        return current.map((line) => line === found ? { ...line, quantity: line.quantity + 1 } : line);
      }
      return [...current, { product, quantity: Math.min(1, Number(product.stock)) }];
    });
  };

  const handleBarcodeScanned = (barcode) => {
    const product = findProductByBarcode(sellableProducts, barcode);
    if (!product) {
      setSearch(String(barcode || '').trim());
      setActiveCategory('All');
      toast.error(`No available product matches ${barcode}. Search by name, barcode, or SKU.`);
      return;
    }
    const inCart = cart.find((line) => line.product.supplier_catalog_item_id === product.supplier_catalog_item_id);
    if (inCart && inCart.quantity >= Number(product.stock)) {
      toast.info(`All available stock of ${product.name} is already in this sale`);
      return;
    }
    addProduct(product);
  };

  const updateQuantity = (productId, value) => {
    if (value === '') return;
    const quantity = Number(value);
    if (!Number.isFinite(quantity)) return;
    setCart((current) => current.flatMap((line) => {
      if (line.product.supplier_catalog_item_id !== productId) return [line];
      if (quantity <= 0) return [];
      return [{ ...line, quantity: Math.min(Number(line.product.stock), quantity) }];
    }));
  };

  const makeReceiptData = (sale) => {
    const isStoreSale = sale.customer_type === 'store';
    const customer = String((isStoreSale ? sale.business_name : sale.customer_name) || sale.customer_name || customerName || '').trim();
    return {
      id: sale.id,
      saleNumber: sale.receipt_number,
      transactionId: sale.id,
      createdAt: sale.created_at,
      items: (sale.items || []).map((item) => ({
        name: item.name,
        quantity: Number(item.quantity) || 0,
        price: Number(item.price) || 0,
        line_total: Number(item.line_total) || 0,
      })),
      subtotal: Number(sale.subtotal) || 0,
      tax: 0,
      total: Number(sale.total_amount) || 0,
      paymentMethod: sale.payment_method || 'cash',
      paymentStatus: sale.payment_status || 'paid',
      amountPaid: Number(sale.amount_paid) || 0,
      balanceDue: Number(sale.balance_due) || 0,
      customer: customer ? {
        firstName: customer,
        lastName: '',
        label: isStoreSale ? 'Supply to' : 'Customer',
        contactPerson: sale.contact_person || '',
        address: sale.delivery_address || '',
      } : null,
      documentLabel: isStoreSale ? 'Store supply' : null,
      cashier: supplierProfile?.contactPerson || supplierProfile?.name || 'Supplier',
      includeQr: false,
      websiteUrl: supplierProfile?.supplier_business_profile_id
        ? `https://icanera.space/store/${encodeURIComponent(supplierProfile.supplier_business_profile_id)}`
        : 'https://icanera.space',
      companyInfo,
    };
  };

  const saveSale = async (event) => {
    event.preventDefault();
    if (posPage !== 'cart') return;
    if (!cart.length) { toast.error('Add products to this sale first'); return; }
    if (buyerType === 'store' && !storeName.trim()) { toast.error('Enter the store or business name'); return; }
    const paid = amountPaid === '' ? (paymentMethod === 'credit' ? 0 : total) : Number(amountPaid || 0);
    if (!Number.isFinite(paid) || paid < 0 || paid > total) {
      toast.error('Amount paid must be between zero and the sale total');
      return;
    }
    setSaving(true);
    const { data, error } = buyerType === 'store'
      ? await supabase.rpc('create_supplier_store_supply_sale_v1', {
        p_items: cart.map(({ product, quantity }) => ({ productId: product.supplier_catalog_item_id, quantity })),
        p_business_name: storeName.trim(),
        p_contact_person: storeContact.trim() || null,
        p_phone: customerPhone.trim() || null,
        p_delivery_address: deliveryAddress.trim() || null,
        p_amount_paid: paid,
        p_payment_method: paymentMethod,
      })
      : await supabase.rpc('create_supplier_direct_sale_v1', {
        p_items: cart.map(({ product, quantity }) => ({ productId: product.supplier_catalog_item_id, quantity })),
        p_customer_name: customerName.trim() || null,
        p_customer_phone: customerPhone.trim() || null,
        p_amount_paid: paid,
        p_payment_method: paymentMethod,
      });
    setSaving(false);
    if (error || !data?.success || !data?.sale) {
      const message = error?.message || data?.error || 'Could not save the sale';
      toast.error(/create_supplier_(direct_sale|store_supply_sale)_v1|schema cache|function .*not found/i.test(message)
        ? `Supplier sales are not enabled yet. Apply backend/database/migrations/${buyerType === 'store' ? 'ADD_SUPPLIER_STORE_SUPPLY_POS.sql' : 'ADD_SUPPLIER_DIRECT_SALES_RECEIPTS.sql'}.`
        : message);
      return;
    }
    toast.success(`${buyerType === 'store' ? 'Store supply' : 'Sale'} ${data.sale.receipt_number} saved`);
    setReceipt(makeReceiptData(data.sale));
    setCart([]);
    setPosPage('products');
    setCustomerName('');
    setCustomerPhone('');
    setStoreName('');
    setStoreContact('');
    setDeliveryAddress('');
    setBuyerType('individual');
    setPaymentMethod('cash');
    setAmountPaid('');
    loadHistory();
    if (onSaleSaved) await onSaleSaved();
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-3 py-4 sm:px-6">
      <header className="rounded-xl border-b-4 border-amber-400 bg-slate-900 px-4 py-4 text-white sm:rounded-2xl sm:p-6">
        <h2 className="text-xl font-bold sm:text-2xl">Supplier sales POS</h2>
        <p className="mt-1 hidden max-w-3xl text-sm text-slate-300 sm:block">Sell to walk-in customers or supply stores that are not on this system. The sale is recorded, a receipt or invoice is issued, and available stock is deducted.</p>
      </header>

      <form onSubmit={saveSale} className="space-y-4">
        <div className="sticky top-0 z-20 grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm" role="tablist" aria-label="Supplier sale">
          <button type="button" role="tab" aria-selected={posPage === 'products'} onClick={() => setPosPage('products')} className={`min-h-11 rounded-lg px-3 text-sm font-bold ${posPage === 'products' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
            Products <span className="ml-1 font-normal opacity-80">{sellableProducts.length}</span>
          </button>
          <button type="button" role="tab" aria-selected={posPage === 'cart'} onClick={() => setPosPage('cart')} className={`flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 text-sm font-bold ${posPage === 'cart' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
            Cart <span className={`rounded-full px-2 py-0.5 text-xs ${posPage === 'cart' ? 'bg-white/15 text-white' : 'bg-slate-100 text-slate-700'}`}>{cart.length}</span><span className="hidden min-[360px]:inline">· {currency(total)}</span>
          </button>
        </div>

        {posPage === 'products' ? (
          <section className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:rounded-2xl sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-bold text-slate-900">Find a product</h3>
              <span className="shrink-0 text-xs text-slate-500">{sellableProducts.length} in stock</span>
            </div>
            {!sellableProducts.length ? (
              <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">Add listed products and stock to your supplier catalog before recording a sale.</p>
            ) : (
              <>
                <div className="flex gap-2">
                  <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 focus-within:border-indigo-600 focus-within:ring-2 focus-within:ring-indigo-100">
                    <FiSearch className="shrink-0 text-slate-500" aria-hidden="true" />
                    <span className="sr-only">Search by product name, barcode, SKU, or category</span>
                    <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, barcode, or SKU" autoComplete="off" className="min-w-0 flex-1 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400" />
                    {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear product search" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"><FiX /></button>}
                  </label>
                  <button type="button" onClick={() => setShowScanner(true)} aria-label="Open barcode scanner" className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-indigo-700 px-3 text-sm font-bold text-white hover:bg-indigo-800 active:scale-[0.98]">
                    <FiCamera aria-hidden="true" /><span>Scan</span>
                  </button>
                </div>
                {categories.length > 2 && (
                  <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" aria-label="Filter products by category">
                    {categories.map((category) => (
                      <button key={category} type="button" onClick={() => setActiveCategory(category)} aria-pressed={activeCategory === category} className={`min-h-9 shrink-0 rounded-full border px-3 text-xs font-semibold transition-colors ${activeCategory === category ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>
                        {category}
                      </button>
                    ))}
                  </div>
                )}
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>{visibleProducts.length} {visibleProducts.length === 1 ? 'match' : 'matches'}</span>
                  <span>Tap to add</span>
                </div>
                {visibleProducts.length ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {visibleProducts.map((product) => (
                      <button type="button" key={product.supplier_catalog_item_id} onClick={() => addProduct(product)} className="flex min-h-[4.25rem] min-w-0 items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2.5 text-left active:bg-indigo-50 hover:border-indigo-300 hover:bg-indigo-50">
                        <span className="min-w-0"><b className="block truncate text-sm text-slate-900">{product.name}</b><small className="block truncate text-slate-500">{product.barcode ? 'Barcode ' + product.barcode : product.sku ? 'SKU ' + product.sku : product.category || 'Product'} · stock {product.stock} {product.unit || 'units'}</small></span>
                        <span className="shrink-0 text-right"><b className="block whitespace-nowrap text-sm text-slate-900">{currency(product.salePrice)}</b><FiPlus className="ml-auto mt-1 text-indigo-700" aria-hidden="true" /></span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-slate-300 px-4 py-7 text-center">
                    <p className="text-sm font-semibold text-slate-700">No matching products</p>
                    <p className="mt-1 text-xs text-slate-500">Try another name, barcode, SKU, or category.</p>
                    {(search || activeCategory !== 'All') && <button type="button" onClick={() => { setSearch(''); setActiveCategory('All'); }} className="mt-3 min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700">Show all products</button>}
                  </div>
                )}
              </>
            )}
            <button type="button" onClick={() => setPosPage('cart')} className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg bg-indigo-700 px-4 text-left font-bold text-white shadow-sm hover:bg-indigo-800">
              <span>View cart <span className="font-normal">({cart.length})</span></span><span className="whitespace-nowrap">{currency(total)} →</span>
            </button>
          </section>
        ) : (
          <section className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:rounded-2xl sm:p-5">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div><h3 className="font-bold text-slate-900">Cart and checkout</h3><p className="text-xs text-slate-500">{cart.length} product {cart.length === 1 ? 'line' : 'lines'}</p></div>
              <button type="button" onClick={() => setPosPage('products')} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">Add products</button>
            </div>
            {!cart.length ? (
              <div className="rounded-lg border border-dashed border-slate-300 px-4 py-9 text-center">
                <p className="font-semibold text-slate-800">Your cart is empty</p>
                <p className="mt-1 text-sm text-slate-500">Scan or search for products to start a sale.</p>
                <button type="button" onClick={() => setPosPage('products')} className="mt-4 min-h-11 rounded-lg bg-indigo-700 px-4 text-sm font-bold text-white">Browse products</button>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  {cart.map(({ product, quantity }) => (
                    <div key={product.supplier_catalog_item_id} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-sm">
                      <div className="flex min-w-0 items-start justify-between gap-2">
                        <span className="min-w-0 break-words font-semibold text-slate-800">{product.name}<small className="block font-normal text-slate-500">{currency(product.salePrice)} each</small></span>
                        <button type="button" aria-label={'Remove ' + product.name} onClick={() => setCart((current) => current.filter((line) => line.product.supplier_catalog_item_id !== product.supplier_catalog_item_id))} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-rose-600 hover:bg-rose-50"><FiTrash2 /></button>
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-3">
                        <label className="flex items-center gap-2 text-xs font-medium text-slate-600">Qty
                          <div className="flex items-center gap-1">
                            <button type="button" aria-label={'Decrease ' + product.name + ' quantity'} onClick={() => updateQuantity(product.supplier_catalog_item_id, Math.max(0, Number((quantity - 1).toFixed(3))))} className="min-h-10 min-w-10 rounded-md border border-slate-300 bg-white text-lg font-bold text-slate-700">−</button>
                            <input aria-label={product.name + ' quantity'} type="number" inputMode="decimal" min="0.001" max={product.stock} step="0.001" value={quantity} onChange={(event) => updateQuantity(product.supplier_catalog_item_id, event.target.value)} className="min-h-10 w-20 rounded-md border border-slate-300 bg-white px-2 text-right text-sm text-slate-900" />
                            <button type="button" aria-label={'Increase ' + product.name + ' quantity'} onClick={() => updateQuantity(product.supplier_catalog_item_id, Math.min(Number(product.stock), Number((quantity + 1).toFixed(3))))} className="min-h-10 min-w-10 rounded-md border border-slate-300 bg-white text-lg font-bold text-slate-700">+</button>
                          </div>
                        </label>
                        <b className="whitespace-nowrap text-slate-900">{currency(quantity * product.salePrice)}</b>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="space-y-3 border-t border-slate-200 pt-4">
                  <div><h4 className="font-bold text-slate-900">Buyer</h4><p className="mt-0.5 text-xs text-slate-500">Choose who this sale is for.</p></div>
                  <label className="block text-sm font-semibold text-slate-700">Sale type
                    <select value={buyerType} onChange={(event) => setBuyerType(event.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-normal">
                      <option value="individual">Walk-in / individual customer</option>
                      <option value="store">Supply to an unconnected store</option>
                    </select>
                  </label>
                  {buyerType === 'store' ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="text-sm font-semibold text-slate-700">Store or business name <span className="text-rose-600">required</span><input value={storeName} onChange={(event) => setStoreName(event.target.value)} maxLength={160} required placeholder="Store name" className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 font-normal" /></label>
                      <label className="text-sm font-semibold text-slate-700">Contact person <span className="font-normal text-slate-400">optional</span><input value={storeContact} onChange={(event) => setStoreContact(event.target.value)} maxLength={120} placeholder="Buyer or receiving contact" className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 font-normal" /></label>
                      <label className="text-sm font-semibold text-slate-700">Phone <span className="font-normal text-slate-400">optional</span><input value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} maxLength={40} type="tel" placeholder="Store phone" className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 font-normal" /></label>
                      <label className="text-sm font-semibold text-slate-700">Delivery address <span className="font-normal text-slate-400">optional</span><input value={deliveryAddress} onChange={(event) => setDeliveryAddress(event.target.value)} maxLength={240} placeholder="Town, area, or delivery point" className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 font-normal" /></label>
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="text-sm font-semibold text-slate-700">Customer name <span className="font-normal text-slate-400">optional</span><input value={customerName} onChange={(event) => setCustomerName(event.target.value)} maxLength={120} placeholder="Walk-in customer" className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 font-normal" /></label>
                      <label className="text-sm font-semibold text-slate-700">Phone <span className="font-normal text-slate-400">optional</span><input value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} maxLength={40} type="tel" placeholder="Customer phone" className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 font-normal" /></label>
                    </div>
                  )}
                </div>

                <div className="space-y-3 border-t border-slate-200 pt-4">
                  <div><h4 className="font-bold text-slate-900">Payment</h4><p className="mt-0.5 text-xs text-slate-500">Select how the buyer is paying.</p></div>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: 'cash', name: 'Cash', detail: 'Cash payment', Icon: FiDollarSign },
                      { id: 'mobile money', name: 'Mobile money', detail: 'Phone payment', Icon: FiSmartphone },
                      { id: 'bank transfer', name: 'Bank transfer', detail: 'Direct transfer', Icon: FiBriefcase },
                      { id: 'credit', name: 'Credit', detail: 'Pay later', Icon: FiClock },
                    ].map(({ id, name, detail, Icon }) => (
                      <button key={id} type="button" aria-pressed={paymentMethod === id} onClick={() => { setPaymentMethod(id); setAmountPaid(id === 'credit' ? '0' : ''); }} className={`flex min-h-[4.25rem] items-center gap-2 rounded-lg border p-2.5 text-left ${paymentMethod === id ? 'border-indigo-700 bg-indigo-50 text-indigo-900 ring-1 ring-indigo-700' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>
                        <Icon className="h-5 w-5 shrink-0" aria-hidden="true" /><span className="min-w-0"><b className="block text-sm">{name}</b><small className="block truncate text-xs opacity-75">{detail}</small></span>
                      </button>
                    ))}
                  </div>
                  <label className="block text-sm font-semibold text-slate-700">{paymentMethod === 'cash' ? 'Amount received' : 'Amount paid'}
                    <input type="number" min="0" max={total} step="1" value={amountPaid} onChange={(event) => setAmountPaid(event.target.value)} placeholder={currency(total)} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 font-normal" />
                  </label>
                  <p className="text-xs text-slate-500">Leave blank to record the full total as paid. Credit starts unpaid; enter any amount received now.</p>
                </div>

                <div className="flex items-center justify-between border-t border-slate-200 pt-3 text-lg font-bold text-slate-900"><span>Total</span><span>{currency(total)}</span></div>
                {amountPaid !== '' && Number(amountPaid) < total && <div className="flex items-center justify-between text-sm text-amber-800"><span>Balance due</span><b>{currency(total - Number(amountPaid))}</b></div>}
                {!isOnline && <p className="text-xs font-medium text-amber-800">Reconnect to save a sale and issue its receipt.</p>}
                <button type="submit" disabled={saving || !cart.length || !supplierAuthId || !isOnline} className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-indigo-700 px-4 font-bold text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-55">
                  <FiPrinter />{saving ? 'Saving sale…' : buyerType === 'store' ? 'Complete supply and issue invoice' : 'Complete sale and open receipt'}
                </button>
              </>
            )}
          </section>
        )}
      </form>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 p-4">
          <div><h3 className="font-bold text-slate-900">Recent POS sales</h3><p className="text-xs text-slate-500">Receipts and store supply invoices for buyers outside the connected order flow.</p></div>
          <button type="button" onClick={loadHistory} disabled={loadingHistory} className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50" aria-label="Refresh direct sales"><FiRefreshCw className={loadingHistory ? 'animate-spin' : ''} /></button>
        </div>
        {historyError ? <p className="p-5 text-sm text-rose-700">{historyError}</p> : history.length ? (
          <div className="divide-y divide-slate-100">
            {history.map((sale) => (
              <div key={sale.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div><b className="text-sm text-slate-900">{sale.receipt_number}</b><p className="text-xs text-slate-500">{sale.customer_type === 'store' ? sale.business_name || sale.customer_name : sale.customer_name} · {sale.customer_type === 'store' ? 'Store supply' : 'Direct sale'} · {new Date(sale.created_at).toLocaleString('en-UG')}</p></div>
                <div className="flex items-center gap-3"><span className="text-right text-sm"><b>{currency(sale.total_amount)}</b><small className="block capitalize text-slate-500">{sale.payment_status}{Number(sale.balance_due) > 0 ? ` · due ${currency(sale.balance_due)}` : ''}</small></span><button type="button" onClick={() => setReceipt(makeReceiptData(sale))} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-indigo-200 px-3 text-sm font-semibold text-indigo-800 hover:bg-indigo-50"><FiPrinter />Receipt</button></div>
              </div>
            ))}
          </div>
        ) : <p className="p-5 text-sm text-slate-500">No direct supplier sales recorded yet.</p>}
      </section>

      <ReceiptModal isOpen={Boolean(receipt)} saleData={receipt} initialTab="download" onClose={() => setReceipt(null)} />
      {showScanner && (
        <div className="fixed inset-0 z-[1000] bg-black/75 sm:p-4" role="dialog" aria-modal="true" aria-label="Supplier sales barcode scanner">
          <div className="mx-auto flex h-full w-full max-w-4xl flex-col overflow-hidden bg-white sm:rounded-2xl">
            <div className="flex min-h-12 shrink-0 items-center justify-between border-b border-slate-200 px-4">
              <span className="font-semibold text-slate-800">Scan products into this sale</span>
              <button type="button" onClick={() => setShowScanner(false)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700">Close</button>
            </div>
            <div className="min-h-0 flex-1">
              <DualScannerInterface embedded context="cashier" inventoryProducts={sellableProducts} onScanHandled onBarcodeScanned={handleBarcodeScanned} onClose={() => setShowScanner(false)} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SupplierDirectSales;

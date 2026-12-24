// =====================================================================
// ORDER INVENTORY POS CONTROL PAGE - ADMIN PORTAL
// =====================================================================
// Manage product pricing, stock levels, and order settings for POS
// Admin controls buying/selling prices, minimum stock, reorder points
// Real-time inventory sync with database - SUPERMARTKERA Uganda 🇺🇬
// =====================================================================

import React, { useState, useEffect, useRef } from 'react';
import BookingTypePicker from './booking/BookingTypePicker';
import {
  FiSearch, FiEdit, FiEdit2, FiSave, FiX, FiTrendingUp, FiTrendingDown,
  FiBox, FiAlertTriangle, FiCheckCircle, FiDownload, FiRefreshCw,
  FiPlus, FiTrash2, FiDollarSign, FiBarChart2, FiLock, FiAlertCircle, FiCamera, FiHash, FiUpload, FiImage, FiZap, FiChevronDown
} from 'react-icons/fi';

import { toast } from 'react-toastify';
import { supabase } from '../services/supabase';
import { barcodeVariants, barcodesMatch } from '../utils/barcodeHelper';
import { impliedDiscountPercent, withDiscountPercent, withSellingPrice, withWholesalePrice } from '../utils/wholesalePricing';
import { uploadDeduplicatedProductPhoto } from '../services/productPhotoCache';
import { attachExistingProductImage } from '../services/productImageLibrary';
import inventoryService, { explainProductSaveError, recordSupermarketStockLedgerEntry } from '../services/inventorySupabaseService';
import { servicePriceLabel } from '../utils/servicePrice';
import DualScannerInterface from './DualScannerInterface';
import AddProductModal from './AddProductModal';
import AddProductPage from './AddProductPage';
import ProductPhotoSource from './ProductPhotoSource';
import ProductFlavorsEditor from './ProductFlavorsEditor';
import ProductFlavorsModal from './ProductFlavorsModal';
import ProductFamiliesPanel from './ProductFamiliesPanel';
import BarcodeLabelsModal from './BarcodeLabelsModal';
import { generateStoreBarcode, isPlaceholderBarcode } from '../utils/storeBarcodes';
import { familyName } from '../utils/productFamilies';
import { activeFlavorRows, buildFlavorProducts, checkFlavorRows, flavorProductName, hasFlavorIssues, registerFlavorProducts } from '../utils/productFlavors';
import BookingsPanel from './booking/BookingsPanel';
import ServiceEditModal from './ServiceEditModal';
import { serviceCoverImage } from '../services/servicePhotoService';
import ExpiryClearancePanel from './ExpiryClearancePanel';
import ProductBatchManager from './ProductBatchManager';
import BatchOverviewModal from './BatchOverviewModal';
import StablePricePanel from './StablePricePanel';
import { refreshStablePricesQuietly, countUnseenChanges } from '../services/stablePricingService';
import { describeChanges } from '../utils/stablePricing';
import { groupBatchesByProduct } from '../utils/productBatches';
import { getExpiryStatus, formatExpiryDate, isOnClearance, clearanceDiscountPercent } from '../utils/productExpiry';
import {
  SUPPORTED_IMPORT_EXTENSIONS,
  parseProductFile,
  bulkImportProductRows,
  exportRowsToFile
} from '../utils/inventoryFileIO';
import { useBackLayer } from '../hooks/useBackLayer';
import { createOfflineUuid, getCachedIdentity, loadCatalog, loadPortalSnapshot, saveCatalog, savePortalSnapshot, isNetworkFailure } from '../services/posOfflineCache';
import { enqueuePortalMutation } from '../services/portalOfflineQueue';

// ---------------------------------------------------------------------
// Classic ledger look: midnight navy + antique gold on ivory, hairline
// double rules, serif headings (inherited), and calm, purposeful motion.
// All motion is switched off for people who prefer reduced motion.
// ---------------------------------------------------------------------
const OI_STYLES = `
.oi-root {
  --oi-ink: #14213d;
  --oi-ink-2: #1f3260;
  --oi-gold: #b8912f;
  --oi-gold-2: #d9b955;
  --oi-gold-soft: #f4ead0;
  --oi-ivory: #fbf8f1;
  --oi-line: #e7dfcc;
  --oi-wine: #7a1f2b;
  --oi-green: #1f6f4a;
  --oi-amber: #b45f06;
}
@keyframes oi-rise { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
@keyframes oi-draw { from { transform: scaleX(0); } to { transform: scaleX(1); } }
@keyframes oi-sheen { from { background-position: 160% 0; } to { background-position: -60% 0; } }
@keyframes oi-glint { 0%, 100% { transform: rotate(0) scale(1); opacity: .9; } 50% { transform: rotate(45deg) scale(1.25); opacity: 1; } }
@keyframes oi-beacon { 0%, 100% { box-shadow: 0 0 0 0 rgba(122, 31, 43, .38); } 60% { box-shadow: 0 0 0 6px rgba(122, 31, 43, 0); } }
@keyframes oi-pop { from { opacity: 0; transform: scale(.94); } to { opacity: 1; transform: none; } }

/* Title strip: a classic double rule that draws itself in */
.oi-head { position: relative; padding-bottom: 2px; animation: oi-rise .5s both; }
.oi-head::after {
  content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 5px;
  border-top: 1px solid var(--oi-ink); border-bottom: 2px solid var(--oi-gold);
  transform-origin: left; animation: oi-draw .9s .1s cubic-bezier(.2, .8, .2, 1) both;
}
.oi-orn { display: inline-block; color: var(--oi-gold); font-size: .7em; animation: oi-glint 4.5s ease-in-out infinite; }
.oi-title { color: var(--oi-ink); letter-spacing: -.01em; }
.oi-sub { color: var(--oi-gold); }
.oi-badge { color: #7a5c12; background: var(--oi-gold-soft); border: 1px solid #e3d2a0; }
.oi-badge-warn { color: var(--oi-wine); background: #f8e8ea; border: 1px solid #e8c3c8; }

/* Tabs: gold underline that slides in on hover and locks on the active tab */
.oi-tab { position: relative; color: #6b7280; transition: color .2s; }
.oi-tab::after {
  content: ''; position: absolute; left: 0; right: 0; bottom: -2px; height: 3px; z-index: 1; border-radius: 2px;
  background: linear-gradient(90deg, var(--oi-gold), var(--oi-gold-2)); transform: scaleX(0); transform-origin: left;
  transition: transform .35s cubic-bezier(.2, .8, .2, 1);
}
.oi-tab:hover { color: var(--oi-ink); }
.oi-tab:hover::after { transform: scaleX(.45); }
.oi-tab[aria-selected='true'] { color: var(--oi-ink); }
.oi-tab[aria-selected='true']::after { transform: scaleX(1); }

/* Panels */
.oi-panel {
  background: linear-gradient(180deg, #fff 0%, var(--oi-ivory) 100%);
  border: 1px solid var(--oi-line); border-top: 3px solid var(--oi-ink); border-radius: 4px;
  box-shadow: 0 10px 24px -18px rgba(20, 33, 61, .55); animation: oi-rise .5s .05s both;
}
.oi-list {
  background: #fff; border: 1px solid var(--oi-line); border-radius: 4px; overflow: hidden;
  box-shadow: 0 10px 24px -18px rgba(20, 33, 61, .45); animation: oi-rise .5s .15s both;
}
.oi-thead { background: linear-gradient(90deg, var(--oi-ink), var(--oi-ink-2)); color: #e9dfc0; border-bottom: 2px solid var(--oi-gold); }

/* Figures strip */
.oi-figs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; font-size: 12px; color: #6b7280; }
.oi-figs .oi-fig-wide { grid-column: 1 / -1; }
.oi-summary-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 32px; }
.oi-summary-toggle { display: inline-flex; align-items: center; gap: 5px; color: var(--oi-ink); font-size: 11px; font-weight: 700; border: 1px solid var(--oi-line); border-radius: 999px; padding: 5px 8px; background: #fff; }
.oi-summary-toggle:hover { background: var(--oi-gold-soft); border-color: var(--oi-gold); }
.oi-summary-toggle svg { transition: transform .2s ease; }
.oi-summary-toggle[aria-expanded='true'] svg { transform: rotate(180deg); }
.oi-summary-title { color: var(--oi-ink); font-size: 12px; font-weight: 800; letter-spacing: .02em; }
.oi-summary-subtitle { color: #6b7280; font-size: 11px; }
.oi-figs .oi-fig { flex-wrap: wrap; row-gap: 0; padding: 8px 10px; border: 1px solid var(--oi-line); border-radius: 6px; background: rgba(184, 145, 47, .06); }
@media (min-width: 640px) {
  .oi-figs { display: flex; flex-wrap: wrap; gap: 6px 22px; }
  .oi-figs .oi-fig { padding: 0; border: 0; background: none; }
  .oi-summary-head { min-height: 24px; }
  .oi-summary-title, .oi-summary-subtitle { display: none; }
  .oi-summary-toggle { border: 0; padding: 2px 0; background: transparent; }
}
.oi-fig { display: inline-flex; align-items: baseline; gap: 6px; animation: oi-pop .5s both; }
.oi-fig:nth-child(2) { animation-delay: .06s; } .oi-fig:nth-child(3) { animation-delay: .12s; }
.oi-fig:nth-child(4) { animation-delay: .18s; } .oi-fig:nth-child(5) { animation-delay: .24s; }
.oi-fig::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--dot, var(--oi-gold)); align-self: center; }
.oi-fig b { font-size: 15px; color: var(--oi-ink); font-variant-numeric: tabular-nums; }

/* Buttons */
.oi-btn { position: relative; overflow: hidden; transition: transform .15s, box-shadow .2s, background-color .2s, border-color .2s, color .2s; }
.oi-btn:not(:disabled):hover { transform: translateY(-1px); box-shadow: 0 6px 14px -8px rgba(20, 33, 61, .6); }
.oi-btn:not(:disabled):active { transform: translateY(0) scale(.97); box-shadow: none; }
.oi-btn-primary { background: var(--oi-ink); color: #fff; border-color: var(--oi-ink); }
.oi-btn-primary:not(:disabled):hover { background: var(--oi-ink-2); border-color: var(--oi-gold); }
.oi-btn-primary::before {
  content: ''; position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(110deg, transparent 35%, rgba(217, 185, 85, .55) 50%, transparent 65%); background-size: 250% 100%; background-position: 160% 0;
}
.oi-btn-primary:hover::before { animation: oi-sheen .9s ease-out; }
.oi-btn-ghost { background: #fff; color: var(--oi-ink); border-color: #d8cfb8; }
.oi-btn-ghost:not(:disabled):hover { background: var(--oi-gold-soft); border-color: var(--oi-gold); }
.oi-btn-on { background: var(--oi-gold-soft); border-color: var(--oi-gold); color: var(--oi-ink); }
.oi-btn-danger { background: #fff; color: var(--oi-wine); border-color: #e3bcc1; }
.oi-btn-danger:not(:disabled):hover { background: #f8e8ea; border-color: var(--oi-wine); }
.oi-input { background: #fff; border: 1px solid #d8cfb8; transition: border-color .2s, box-shadow .2s; }
.oi-input, .oi-input option { color: #0f172a; }
[data-theme='dark'] .sk-portal-themed .oi-input::placeholder { color: #94a3b8 !important; }
.oi-input:focus { outline: none; border-color: var(--oi-gold); box-shadow: 0 0 0 3px rgba(184, 145, 47, .2); }

/* Product rows: staggered entrance, gold rail on hover */
.oi-row { position: relative; animation: oi-rise .45s both; animation-delay: calc(var(--i, 0) * 40ms); transition: background-color .2s; }
.oi-row::before {
  content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 3px; background: linear-gradient(var(--oi-gold-2), var(--oi-gold));
  transform: scaleY(0); transform-origin: center; transition: transform .25s cubic-bezier(.2, .8, .2, 1);
}
.oi-row:hover { background: var(--oi-ivory); }
.oi-row:hover::before { transform: scaleY(1); }
.oi-row:active { background: var(--oi-gold-soft); }
.oi-avatar { box-shadow: 0 0 0 2px #fff, 0 0 0 3px var(--oi-line); transition: box-shadow .2s, transform .2s; }
.oi-row:hover .oi-avatar { box-shadow: 0 0 0 2px #fff, 0 0 0 3px var(--oi-gold); transform: scale(1.04); }
.oi-pill-ok { background: #e4f3ea; color: var(--oi-green); border: 1px solid #bfe0cd; }
.oi-pill-low { background: #fdf0d9; color: var(--oi-amber); border: 1px solid #f1d59e; }
.oi-pill-out { background: #f8e8ea; color: var(--oi-wine); border: 1px solid #e8c3c8; animation: oi-beacon 2.2s ease-out infinite; }
.oi-pill-crit { background: #fbe9e1; color: #9a3412; border: 1px solid #f1c4ae; }
.oi-pill-offer { background: var(--oi-gold-soft); color: #7a5c12; border: 1px solid #e3d2a0; }
.oi-expanded { background: var(--oi-ivory); border-top: 1px solid var(--oi-gold); border-bottom: 1px solid var(--oi-line); animation: oi-pop .3s both; }
.oi-card { background: #fff; border: 1px solid var(--oi-line); border-top: 2px solid var(--oi-gold); border-radius: 3px; transition: transform .2s, box-shadow .2s; }
.oi-card:hover { transform: translateY(-2px); box-shadow: 0 8px 16px -12px rgba(20, 33, 61, .6); }
.oi-empty { animation: oi-pop .4s both; }

/* Dark theme: surfaces go deep green like every other portal card; the title strip and tabs sit on the (always light) page, so they keep their ink colours. */
.oi-name { color: var(--oi-ink); }
[data-theme='dark'] .oi-root { --oi-line: rgba(196, 160, 82, .3); --oi-ivory: #0f2a20; --oi-gold-soft: rgba(184, 145, 47, .2); }
[data-theme='dark'] .oi-panel { background: linear-gradient(180deg, #0f2a20 0%, #0c231b 100%); border-color: var(--oi-line); border-top-color: var(--oi-gold); box-shadow: 0 10px 24px -16px rgba(0, 0, 0, .7); }
[data-theme='dark'] .oi-list { background: #0c231b; border-color: var(--oi-line); box-shadow: 0 10px 24px -16px rgba(0, 0, 0, .7); }
[data-theme='dark'] .oi-thead { background: linear-gradient(90deg, #0a1f18, #123024); color: #f1e6c4; }
[data-theme='dark'] .oi-figs { color: rgba(209, 250, 229, .65); }
[data-theme='dark'] .oi-summary-toggle { color: #f5ecd0; background: rgba(255, 255, 255, .05); border-color: var(--oi-line); }
[data-theme='dark'] .oi-summary-title { color: #f5ecd0; }
[data-theme='dark'] .oi-fig b, [data-theme='dark'] .oi-name { color: #f5ecd0; }
[data-theme='dark'] .oi-btn-primary { background: var(--oi-gold); color: #14213d; border-color: var(--oi-gold-2); }
[data-theme='dark'] .oi-btn-primary:not(:disabled):hover { background: var(--oi-gold-2); border-color: #f1d98a; }
[data-theme='dark'] .oi-btn-ghost { background: rgba(255, 255, 255, .05); color: #ecfdf5; border-color: rgba(196, 160, 82, .4); }
[data-theme='dark'] .oi-btn-ghost:not(:disabled):hover { background: rgba(184, 145, 47, .22); border-color: var(--oi-gold-2); }
[data-theme='dark'] .oi-btn-on { background: rgba(184, 145, 47, .28); color: #f5ecd0; border-color: var(--oi-gold-2); }
[data-theme='dark'] .oi-btn-danger { background: rgba(239, 68, 68, .1); color: #fca5a5; border-color: rgba(248, 113, 113, .4); }
[data-theme='dark'] .oi-btn-danger:not(:disabled):hover { background: rgba(239, 68, 68, .22); border-color: #f87171; }
[data-theme='dark'] .oi-row:hover { background: rgba(255, 255, 255, .04); }
[data-theme='dark'] .oi-row:active { background: rgba(184, 145, 47, .16); }
[data-theme='dark'] .oi-avatar { box-shadow: 0 0 0 2px #0c231b, 0 0 0 3px var(--oi-line); }
[data-theme='dark'] .oi-row:hover .oi-avatar { box-shadow: 0 0 0 2px #0c231b, 0 0 0 3px var(--oi-gold); }
[data-theme='dark'] .oi-pill-ok { background: rgba(34, 197, 94, .16); color: #86efac; border-color: rgba(34, 197, 94, .35); }
[data-theme='dark'] .oi-pill-low { background: rgba(245, 158, 11, .16); color: #fcd34d; border-color: rgba(245, 158, 11, .35); }
[data-theme='dark'] .oi-pill-out { background: rgba(239, 68, 68, .18); color: #fca5a5; border-color: rgba(248, 113, 113, .4); }
[data-theme='dark'] .oi-pill-crit { background: rgba(249, 115, 22, .18); color: #fdba74; border-color: rgba(249, 115, 22, .4); }
[data-theme='dark'] .oi-pill-offer { background: rgba(184, 145, 47, .24); color: #f1d98a; border-color: rgba(217, 185, 85, .45); }
[data-theme='dark'] .oi-expanded { background: #0f2a20; }
[data-theme='dark'] .oi-card { background: #0c231b; border-color: var(--oi-line); border-top-color: var(--oi-gold); }

/* Windows: the backdrop fades in and the panel rises into place */
@keyframes oi-backdrop-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes oi-modal-in { from { opacity: 0; transform: translateY(16px) scale(.97); } to { opacity: 1; transform: none; } }
@keyframes oi-chip-in { from { opacity: 0; transform: translateX(-8px); } to { opacity: 1; transform: none; } }
.oi-modal-backdrop { animation: oi-backdrop-in .2s ease-out both; }
.oi-modal-panel { animation: oi-modal-in .3s cubic-bezier(.2, .8, .2, 1) both; }
/* inside the portal a generic rule already makes modals rise; this one outranks it with the scale-in */
.oi-root .fixed.inset-0 > .oi-modal-panel.bg-white { animation: oi-modal-in .3s cubic-bezier(.2, .8, .2, 1) both; }
.oi-store-chip { animation: oi-chip-in .5s .15s cubic-bezier(.2, .8, .2, 1) both; }

/* The store's own name, at the top of the page whatever the screen */
@keyframes oi-store-in { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
@keyframes oi-store-line { from { transform: scaleX(0); } to { transform: scaleX(1); } }
.oi-store { display: flex; align-items: center; gap: .45rem; margin: 0 0 .15rem; max-width: 100%; font-family: "Playfair Display", Georgia, serif; font-size: 1.15rem; font-weight: 700; line-height: 1.2; color: var(--oi-ink); animation: oi-store-in .55s cubic-bezier(.2, .8, .2, 1) both; }
.oi-store-name { position: relative; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding-bottom: 2px; }
.oi-store-name::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: linear-gradient(90deg, var(--oi-gold-2), transparent); transform-origin: left; animation: oi-store-line .8s .25s cubic-bezier(.2, .8, .2, 1) both; }
@media (min-width: 640px) { .oi-store { font-size: 1.4rem; } }

/* Small touches: a new flavor slides in, a field that fails its check shakes once */
@keyframes oi-row-in { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
@keyframes oi-shake { 20%, 60% { transform: translateX(-4px); } 40%, 80% { transform: translateX(4px); } }
.oi-row-in { animation: oi-row-in .25s ease-out both; }
.oi-field-error { animation: oi-shake .4s ease-in-out both; }

@media (prefers-reduced-motion: reduce) {
  .oi-root *, .oi-root *::before, .oi-root *::after { animation: none !important; transition: none !important; }
}
`;

// Counts a figure up to its value (and re-counts from the old value when it changes).
const CountUp = ({ value, decimals = 0, format }) => {
  const target = Number(value) || 0;
  const [shown, setShown] = useState(0);
  const fromRef = useRef(0);
  useEffect(() => {
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { fromRef.current = target; setShown(target); return undefined; }
    const from = fromRef.current;
    const start = performance.now();
    let raf;
    const tick = (now) => {
      const t = Math.min(1, (now - start) / 800);
      const eased = 1 - Math.pow(1 - t, 3);
      const cur = from + (target - from) * eased;
      fromRef.current = cur;
      setShown(cur);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return format ? format(shown) : shown.toFixed(decimals);
};

// What the Add Products form starts from (and returns to after a save)
const EMPTY_NEW_PRODUCT = {
  name: '',
  sku: '',
  barcode: '',
  cost_price: 0,
  wholesale_price: 0,
  wholesale_discount_percent: 0,
  selling_price: 0,
  tax_rate: 18,
  tax_included: null,
  category_id: null,
  batch_number: '',
  expiry_date: ''
};

const isActiveInventoryProduct = (product) => (
  product?.is_active !== false && product?.is_active !== 'false' && product?.is_active !== 0
);

// Inventory pricing uses the store's established convention: profit as a
// percentage of cost (markup). Missing prices are not counted as 0%.
const marginPercent = (costPrice, sellingPrice) => {
  const cost = Number(costPrice);
  const selling = Number(sellingPrice);
  if (!Number.isFinite(cost) || !Number.isFinite(selling) || cost <= 0 || selling <= 0) return null;
  return ((selling - cost) / cost) * 100;
};

// openAddSignal: a number that goes up each time something outside (the dashboard's Add button, the phone
// bottom bar) asks for the full-page Add Products form; it opens once the admin check has finished.
const OrderInventoryPOSControl = ({ openAddSignal = 0, adminAuthorized = false, storeId: initialStoreId = null, adminProfile = null } = {}) => {
  // Admin Authorization Check
  const [, setUserRole] = useState(adminAuthorized ? 'admin' : null);
  const [isAdmin, setIsAdmin] = useState(adminAuthorized);
  const [authLoading, setAuthLoading] = useState(!adminAuthorized);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  // Products / Services / Bookings tabs — Products is the existing
  // stock/pricing table below, unchanged; Services and Bookings are new.
  const [activeTab, setActiveTab] = useState('products');
  const [supermarketId, setSupermarketId] = useState(initialStoreId);
  // What this business actually offers (set by the admin in their profile —
  // see UnifiedProfilePage's "What does this business offer?" toggle).
  // Defaults match the DB column defaults so nothing flashes/hides
  // incorrectly before the real values load.
  const [offersProducts, setOffersProducts] = useState(true);
  const [offersServices, setOffersServices] = useState(false);
  const [currentUserProfile, setCurrentUserProfile] = useState(adminProfile);
  const [services, setServices] = useState([]);
  const [loadingServices, setLoadingServices] = useState(false);
  const [showAddServiceModal, setShowAddServiceModal] = useState(false);
  // { id, openPhotoPicker } — the listed service being edited; the camera on its thumbnail opens straight to the photo chooser
  const [editingServiceTarget, setEditingServiceTarget] = useState(null);
  // Set by a service row's "Configure booking" button — jumps to the
  // Bookings tab with that exact service pre-selected in Availability.
  const [focusBookingServiceId, setFocusBookingServiceId] = useState(null);
  const [products, setProducts] = useState([]);
  const [filteredProducts, setFilteredProducts] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editValues, setEditValues] = useState({});
  const [deletingProductId, setDeletingProductId] = useState(null);
  const [sortField, setSortField] = useState('name');
  const [filterCategory, setFilterCategory] = useState('all');
  const [filterExpiry, setFilterExpiry] = useState('all'); // all | expired | week | month | offer
  // False until the expiry/clearance columns are known to exist (see ADD_PRODUCT_EXPIRY_CLEARANCE_PRICING.sql)
  const [expiryReady, setExpiryReady] = useState(true);
  // Per-product batches with their own expiry dates (ADD_PRODUCT_BATCH_EXPIRY_TRACKING.sql).
  // Empty until that migration is run; the page works the same without it.
  const [batchRows, setBatchRows] = useState([]);
  const [batchProductId, setBatchProductId] = useState(null);
  const [showBatchOverview, setShowBatchOverview] = useState(false);
  const [showBarcodes, setShowBarcodes] = useState(false);
  const [storeName, setStoreName] = useState('');
  const [categories, setCategories] = useState([]);
  const [businessType, setBusinessType] = useState('supermarket');
  const offersWholesale = ['wholesale', 'factory', 'hardware'].includes(businessType);
  const [stats, setStats] = useState({});
  const [statsCollapsed, setStatsCollapsed] = useState(() => {
    if (typeof window === 'undefined') return false;
    try {
      const saved = window.localStorage.getItem('admin-inventory-summary-collapsed');
      return saved === null ? window.innerWidth < 640 : saved === 'true';
    } catch {
      return window.innerWidth < 640;
    }
  });
  const [showBulkPricing, setShowBulkPricing] = useState(false);
  const [bulkPriceMultiplier, setBulkPriceMultiplier] = useState(1.1);
  // Stable-coin (ICEC-S) pricing: the "Stable price" tab, how many shilling-price changes the admin
  // hasn't acknowledged yet, and which products are priced in ICEC-S (id -> ICEC-S price). Kept off the
  // product objects on purpose so editing a product can never write these back by accident.
  const [showStablePricing, setShowStablePricing] = useState(false);
  const [unseenPriceChanges, setUnseenPriceChanges] = useState(0);
  const [stableMap, setStableMap] = useState({});
  const priceChangesAnnounced = useRef(false);
  const [inventoryMap, setInventoryMap] = useState({}); // Map product_id to inventory data
  const [showAddProductModal, setShowAddProductModal] = useState(false);
  // Phone Back closes the Add Products page the same way its Back button does
  useBackLayer(showAddProductModal, () => closeAddProductWindow());
  const handledAddSignal = useRef(0);
  const [showBarcodeScanner, setShowBarcodeScanner] = useState(false);
  const [newlyRegisteredProductId, setNewlyRegisteredProductId] = useState(null); // Track newly created product for update
  const [registeringBarcode, setRegisteringBarcode] = useState(false); // A scanned code is being checked/registered behind the open form
  const scanRequestRef = useRef(0); // Bumped per scan and on cancel, so a late answer for an abandoned scan is dropped
  const [flavorRows, setFlavorRows] = useState([]); // Flavors (own barcode each) to create along with the new product
  const [flavorSharedName, setFlavorSharedName] = useState(null); // null = follow the product's name until the admin edits it
  const [flavorsFor, setFlavorsFor] = useState(null); // Existing product the "Add flavors" window is open for
  const [editFlavorRows, setEditFlavorRows] = useState([]); // Flavors to create along with the product being edited
  const [addErrors, setAddErrors] = useState({}); // Inline problems in the Add Product window, by field
  const addNameRef = useRef(null);
  const [editFlavorSharedName, setEditFlavorSharedName] = useState(null);
  const [newProduct, setNewProduct] = useState(EMPTY_NEW_PRODUCT);
  const [newProductStock, setNewProductStock] = useState(''); // How many the shop has now (kept as typed)
  const [savingNew, setSavingNew] = useState(false); // A save is running: blocks a second tap/Enter
  const [addedThisVisit, setAddedThisVisit] = useState([]); // [{ key, name, price }] saved since the Add Products page opened
  const stockLedgerRecorded = useRef(new Set()); // Products whose starting stock is already in the ledger (a retry must not record it twice)
  const [expandedId, setExpandedId] = useState(null); // Track which product row is expanded
  const [uploadingProducts, setUploadingProducts] = useState(false);
  const fileInputRef = useRef(null);

  // Product photo — "Add Product" modal
  const [newProductImageFile, setNewProductImageFile] = useState(null);
  const [newProductImagePreview, setNewProductImagePreview] = useState(null);
  // A photo picked from the ones already uploaded (instead of a new file); whichever was chosen last wins.
  const [newProductImageUrl, setNewProductImageUrl] = useState(null);
  const newProductImageInputRef = useRef(null);

  // Product photo — inline row edit
  const [editImageFile, setEditImageFile] = useState(null);
  const [editImagePreview, setEditImagePreview] = useState(null);
  const [editImageUrl, setEditImageUrl] = useState(null);
  const [uploadingEditImage, setUploadingEditImage] = useState(false);
  const editImageInputRef = useRef(null);

  // Product photo — one-tap upload straight from the compact table row
  const [quickPhotoTargetId, setQuickPhotoTargetId] = useState(null);
  const [uploadingQuickPhotoId, setUploadingQuickPhotoId] = useState(null);
  const quickPhotoInputRef = useRef(null);

  const selectImageFile = (file, setFile, setPreview) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Please select an image file');
      return;
    }
    setFile(file);
    setPreview(URL.createObjectURL(file));
  };

  // Uploads to the shared product-photos bucket and points products.images at it
  const uploadProductPhoto = async (productId, file) => {
    const publicUrl = await uploadDeduplicatedProductPhoto({ file });

    const { error: updateError } = await supabase
      .from('products')
      .update({ images: publicUrl ? [publicUrl] : [] })
      .eq('id', productId);
    if (updateError) throw updateError;

    return publicUrl;
  };

  // Deterministic "clean animated" placeholder for products without a photo —
  // initials on a gradient tile instead of a blank/broken image box.
  const AVATAR_GRADIENTS = [
    'from-blue-400 to-indigo-500',
    'from-emerald-400 to-teal-500',
    'from-orange-400 to-amber-500',
    'from-fuchsia-400 to-purple-500',
    'from-rose-400 to-pink-500',
    'from-cyan-400 to-blue-500',
  ];
  const productAvatar = (name = '') => {
    let hash = 0;
    for (let i = 0; i < name.length; i += 1) hash = (hash << 5) - hash + name.charCodeAt(i);
    const gradient = AVATAR_GRADIENTS[Math.abs(hash) % AVATAR_GRADIENTS.length];
    const initials = name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
    return { gradient, initials };
  };

  // Which photo picker is open: { kind: 'quick' | 'edit' | 'new', productId?, query }. Photos have
  // no names of their own, so the picker finds them through the products that use them, starting
  // from this product's own name — the same product usually already exists in another store.
  const [imagePickerTarget, setImagePickerTarget] = useState(null);

  // One-tap photo change straight from the compact product row — no need to open the full edit
  // form. Tapping offers two choices: browse the photos already uploaded, or upload a new one.
  const openQuickPhotoPicker = (productId) => {
    setQuickPhotoTargetId(productId);
    setImagePickerTarget({ kind: 'quick', productId, query: products.find(p => p.id === productId)?.name || '' });
  };

  const handleExistingPhotoPicked = async (url) => {
    const target = imagePickerTarget;
    setImagePickerTarget(null);
    if (!target) return;

    if (target.kind === 'edit') {
      setEditImageUrl(url);
      setEditImageFile(null);
      setEditImagePreview(url);
      return;
    }
    if (target.kind === 'new') {
      setNewProductImageUrl(url);
      setNewProductImageFile(null);
      setNewProductImagePreview(url);
      return;
    }

    const productId = target.productId;
    setUploadingQuickPhotoId(productId);
    try {
      await attachExistingProductImage(productId, url);
      const applyImage = (p) => (p.id === productId ? { ...p, images: [url] } : p);
      setProducts(prev => prev.map(applyImage));
      setFilteredProducts(prev => prev.map(applyImage));
      toast.success('✅ Photo updated');
    } catch (error) {
      console.error('Error using an existing product photo:', error);
      toast.error('Failed to use that photo');
    } finally {
      setUploadingQuickPhotoId(null);
      setQuickPhotoTargetId(null);
    }
  };

  const handleUploadNewPhoto = () => {
    const kind = imagePickerTarget?.kind;
    setImagePickerTarget(null);
    const input = { edit: editImageInputRef, new: newProductImageInputRef, quick: quickPhotoInputRef }[kind];
    input?.current?.click();
  };

  const handleQuickPhotoChange = async (e) => {
    const file = e.target.files?.[0];
    const productId = quickPhotoTargetId;
    e.target.value = '';
    if (!file || !productId) return;

    if (!file.type.startsWith('image/')) {
      toast.error('Please select an image file');
      return;
    }

    setUploadingQuickPhotoId(productId);
    try {
      const url = await uploadProductPhoto(productId, file);
      const applyImage = (p) => (p.id === productId ? { ...p, images: [url] } : p);
      setProducts(prev => prev.map(applyImage));
      setFilteredProducts(prev => prev.map(applyImage));
      toast.success('✅ Photo updated');
    } catch (error) {
      console.error('Error uploading product photo:', error);
      toast.error('Failed to upload photo');
    } finally {
      setUploadingQuickPhotoId(null);
      setQuickPhotoTargetId(null);
    }
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const ext = file.name.toLowerCase().split('.').pop();
    if (!SUPPORTED_IMPORT_EXTENSIONS.includes(ext)) {
      toast.error('Please upload a .csv, .xlsx, .xls, or .pdf file');
      e.target.value = '';
      return;
    }

    setUploadingProducts(true);
    try {
      const rows = await parseProductFile(file);

      if (rows.length === 0) {
        toast.error('No product rows found in the file');
        return;
      }

      const importRows = offersWholesale ? rows : rows.map(row => ({
        ...row,
        wholesale_price: '',
        wholesale_discount_percent: ''
      }));
      const { created, failed } = await bulkImportProductRows(importRows);
      toast.success(`✅ Imported ${created} product${created === 1 ? '' : 's'}${failed ? `, ${failed} row${failed === 1 ? '' : 's'} failed` : ''}`);
      await loadData();
    } catch (error) {
      console.error('Bulk upload failed:', error);
      toast.error(`Failed to process the uploaded file: ${error.message || 'Unknown error'}`);
    } finally {
      setUploadingProducts(false);
      e.target.value = '';
    }
  };

  // Puts the Add Products form back the way a fresh one starts. `keepSettings` carries the
  // category and tax rate over, for "Save & add another" down a shelf of similar things.
  const resetAddProductForm = ({ keepSettings = false } = {}) => {
    setFlavorRows([]);
    setFlavorSharedName(null);
    setNewlyRegisteredProductId(null);
    setAddErrors({});
    setNewProduct(keepSettings
      ? { ...EMPTY_NEW_PRODUCT, category_id: newProduct.category_id, tax_rate: newProduct.tax_rate }
      : EMPTY_NEW_PRODUCT);
    setNewProductStock('');
    setNewProductImageFile(null);
    setNewProductImageUrl(null);
    setNewProductImagePreview(null);
  };

  // Shuts the Add Products page and puts everything in it back the way a fresh one starts
  const closeAddProductWindow = () => {
    scanRequestRef.current++;
    setRegisteringBarcode(false);
    setShowAddProductModal(false);
    setSavingNew(false);
    setAddedThisVisit([]);
    resetAddProductForm();
  };

  // An outside "Add products" request: open the page once we know whether this is an admin
  useEffect(() => {
    if (openAddSignal <= handledAddSignal.current || authLoading) return;
    handledAddSignal.current = openAddSignal;
    if (isAdmin) setShowAddProductModal(true);
    else toast.error('❌ Admin access required to add products');
  }, [openAddSignal, authLoading, isAdmin]);

  // Drops one field's error message as soon as the admin starts fixing it
  const clearAddError = (field) => setAddErrors((previous) => {
    if (!previous[field]) return previous;
    const { [field]: _cleared, ...rest } = previous;
    return rest;
  });

  const useExistingStoreProduct = (sourceProduct) => {
    const imageUrl = (Array.isArray(sourceProduct.images) ? sourceProduct.images : [])
      .find((url) => typeof url === 'string' && url.trim())?.trim() || null;
    const categoryExists = categories.some((category) => (
      String(category.id) === String(sourceProduct.category_id)
      && (!category.kind || category.kind === 'product')
    ));

    setNewProduct((previous) => ({
      ...previous,
      name: sourceProduct.name || '',
      barcode: sourceProduct.barcode || '',
      ...(categoryExists ? { category_id: sourceProduct.category_id } : {})
    }));
    setNewProductImageFile(null);
    setNewProductImageUrl(imageUrl);
    setNewProductImagePreview(imageUrl);
    clearAddError('name');
  };

  // A new store barcode: scannable, unique, and clear of every code already on the page
  const generateBarcodeFor = (alsoTaken = []) =>
    generateStoreBarcode({ supermarketId, taken: [...products.map(p => p.barcode), ...alsoTaken] });

  // Generated barcodes saved by the Barcodes window go into the list as they are
  const applyAssignedBarcodes = (assigned) => {
    const apply = (p) => (assigned[p.id] ? { ...p, barcode: assigned[p.id] } : p);
    setProducts(previous => previous.map(apply));
    setFilteredProducts(previous => previous.map(apply));
  };

  // Handle barcode scanned from scanner
  const handleBarcodeScanned = async (barcode) => {
    // ✅ IMMEDIATELY close scanner (no waiting)
    setShowBarcodeScanner(false);

    // Validate barcode
    const trimmedBarcode = (barcode || '').trim();
    if (trimmedBarcode.length < 3) {
      toast.warning('⚠️ Invalid barcode - too short');
      return;
    }

    // Already in the loaded catalog (any UPC-A / EAN-13 form)? Answer from memory, no round trip.
    const variants = barcodeVariants(trimmedBarcode);
    const loadedProduct = products.find((p) => variants.includes(String(p.barcode ?? '').trim()));
    if (loadedProduct) {
      toast.success(`✅ Found: ${loadedProduct.name}`, {
        autoClose: 1500
      });
      return;
    }

    // New code: show it in the form at once and check/register it behind the form.
    // Save stays disabled until the registration lands, so nothing waits on the network.
    const requestId = ++scanRequestRef.current;
    const isCurrent = () => scanRequestRef.current === requestId;
    const formWasOpen = showAddProductModal;
    const productBeforeScan = newProduct;
    // Full barcode, not a prefix: SKU is unique and barcodes from one maker share their first digits
    const generatedSKU = `SKU-${trimmedBarcode}`;

    if (!navigator.onLine) {
      setNewlyRegisteredProductId(null);
      setNewProduct({ ...newProduct, sku: generatedSKU, barcode: trimmedBarcode });
      setRegisteringBarcode(false);
      setShowAddProductModal(true);
      toast.info('Barcode added to the form. It will be checked when you reconnect.');
      return;
    }

    setNewlyRegisteredProductId(null);
    setNewProduct({ ...newProduct, sku: generatedSKU, barcode: trimmedBarcode });
    setRegisteringBarcode(true);
    setShowAddProductModal(true);

    // Nothing to register after all: put the form back the way it was before the scan.
    const abandonScan = () => {
      if (!isCurrent()) return;
      setRegisteringBarcode(false);
      setNewProduct(productBeforeScan);
      setShowAddProductModal(formWasOpen);
    };

    try {
      console.log('⚡ Fast barcode processing:', trimmedBarcode);

      const supermarketId = await inventoryService.getCurrentSupermarketId();
      if (!isCurrent()) return;
      if (!supermarketId) {
        abandonScan();
        setProducts([]);
        setFilteredProducts([]);
        toast.error('No supermarket is assigned to this admin account.');
        return;
      }

      // Check if this store already has a product with this barcode (any UPC-A / EAN-13 form)
      const { data: existingRows, error: searchError } = await supabase
        .from('products')
        .select('id, name, barcode, sku, selling_price')
        .in('barcode', variants)
        .eq('supermarket_id', supermarketId)
        .limit(1);
      if (!isCurrent()) return;
      const existingProduct = existingRows?.[0] || null;

      if (searchError && searchError.code !== 'PGRST116') {
        console.error('❌ Error searching for product:', searchError);
        abandonScan();
        toast.error('❌ Error checking inventory');
        return;
      }

      if (existingProduct) {
        // Product already exists - show notification only
        abandonScan();
        toast.success(`✅ Found: ${existingProduct.name}`, {
          autoClose: 1500
        });
        console.log('✅ Product exists:', existingProduct.id);
        return;
      }

      // Only the form's wholesale fields depend on this, so it must not hold up the insert
      supabase
        .from('supermarkets')
        .select('business_type')
        .eq('id', supermarketId)
        .maybeSingle()
        .then(({ data: storeProfile }) => {
          setBusinessType(storeProfile?.business_type || 'supermarket');
        })
        .catch(err => {
          console.warn('⚠️ Could not load business type:', err);
        });

      // Product doesn't exist - AUTO REGISTER IT FAST
      console.log('⚡ Auto-registering new product...');

      const { data: registeredProduct, error: createError } = await supabase
        .from('products')
        .insert([{
          name: `Product - ${trimmedBarcode}`,
          barcode: trimmedBarcode,
          sku: generatedSKU,
          cost_price: 0,
          price: 0,
          selling_price: 0,
          tax_rate: 18,
          is_active: true,
          supermarket_id: supermarketId
        }])
        .select()
        .single();

      if (createError) {
        console.error('❌ Error creating product:', createError);
        abandonScan();
        // products.barcode is unique across every store, so a code another store registered can't be reused
        toast.error(createError.code === '23505'
          ? '❌ This barcode is already registered to another store'
          : `❌ Failed to register barcode${createError.message ? `: ${createError.message}` : ''}`);
        return;
      }

      console.log('⚡ Product created. Creating inventory in parallel...');

      // ✅ CREATE INVENTORY RECORD IN PARALLEL (not waiting for this to finish)
      // Runs even if the form was cancelled meanwhile, so the new row still shows up in the list.
      supabase
        .from('inventory')
        .insert({
          product_id: registeredProduct.id,
          supermarket_id: supermarketId || undefined,
          current_stock: 0,
          reserved_stock: 0,
          minimum_stock: 10,
          reorder_point: 20,
          reorder_quantity: 100
        })
        .then(() => {
          console.log('✅ Inventory record created asynchronously');
        })
        .catch(err => {
          console.warn('⚠️ Inventory creation failed:', err);
        });

      if (!isCurrent()) return;

      // Lock the barcode to the registered row and let Save update it.
      // No list reload here: saving puts the finished product into the list.
      setNewlyRegisteredProductId(registeredProduct.id);
      setRegisteringBarcode(false);
    } catch (error) {
      console.error('❌ Error handling barcode:', error);
      abandonScan();
      toast.error('❌ Error: ' + (error.message || 'Unknown error'));
    }
  };

  // Load products and categories
  useEffect(() => {
    let active = true;
    if (adminAuthorized) {
      setAuthLoading(false);
      setIsAdmin(true);
      setUserRole('admin');
      setCurrentUserProfile(adminProfile);
      const hydrateAndRefresh = async () => {
        try {
          const identity = getCachedIdentity();
          const ownerId = adminProfile?.auth_id || identity?.userId;
          if (ownerId) {
            const cached = await loadPortalSnapshot('admin', ownerId, 'inventory');
            const snapshot = cached?.value;
            if (active && snapshot && (!initialStoreId || !snapshot.supermarketId || snapshot.supermarketId === initialStoreId)) {
              restoreInventorySnapshot(snapshot);
            }
          }
        } catch (error) {
          console.warn('Could not restore cached inventory before refresh:', error);
        }
        if (active) loadData(initialStoreId);
      };
      void hydrateAndRefresh();
    } else {
      checkAdminAccess();
      loadData();
    }
    const handleOnline = () => {
      setIsOnline(true);
      loadData(initialStoreId);
    };
    const handleOffline = () => setIsOnline(false);
    const handleQueuedProductSync = (event) => {
      if (['admin-product-create', 'admin-product-update'].includes(event.detail?.kind)
          && event.detail?.userId === (adminProfile?.auth_id || getCachedIdentity()?.userId)) {
        loadData(initialStoreId);
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('portal-offline-mutation-synced', handleQueuedProductSync);
    return () => {
      active = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('portal-offline-mutation-synced', handleQueuedProductSync);
    };
  }, []);

  // Check if user is admin
  const checkAdminAccess = async () => {
    try {
      setAuthLoading(true);
      const { data: { user } } = await supabase.auth.getUser();
      
      if (!user) {
        setIsAdmin(false);
        toast.error('❌ Authentication required. Please log in.');
        return;
      }

      console.log('🔍 Checking admin access for user:', user.id);

      // Check user role in database using auth_id (not id)
      const { data: userData, error: userError } = await supabase
        .from('users')
        .select('id, role, email, full_name, supermarket_id')
        .eq('auth_id', user.id)
        .maybeSingle();

      if (userData) setCurrentUserProfile(userData);

      if (userError) {
        console.warn('⚠️ User role check error:', userError);
        setIsAdmin(false);
        return;
      }

      if (!userData) {
        console.warn('⚠️ User not found in database for auth_id:', user.id);
        setIsAdmin(false);
        setUserRole(null);
        return;
      }

      console.log('✅ User found:', userData.email, 'Role:', userData.role);

      const userIsAdmin = userData?.role === 'admin';
      setUserRole(userData?.role);
      setIsAdmin(userIsAdmin);

      if (!userIsAdmin) {
        console.warn('⚠️ User role is not admin:', userData.role);
        toast.warning('⚠️ This page is for Admins only. Read-only mode.');
      } else {
        console.log('✅ Admin access granted');
      }
    } catch (error) {
      console.error('❌ Authorization error:', error);
      setIsAdmin(false);
    } finally {
      setAuthLoading(false);
    }
  };

  const loadBatches = async (storeId = supermarketId) => {
    if (!storeId) return;
    const { data, error } = await supabase.rpc('product_batch_overview', { p_supermarket_id: storeId });
    setBatchRows(error ? [] : (data || []));
  };

  const restoreInventorySnapshot = (snapshot) => {
    if (!snapshot?.products) return false;
    setProducts(snapshot.products);
    setFilteredProducts(snapshot.products);
    setInventoryMap(snapshot.inventoryMap || {});
    setCategories(snapshot.categories || []);
    setBatchRows(snapshot.batchRows || []);
    setStoreName(snapshot.storeName || '');
    setOffersProducts(snapshot.offersProducts !== false);
    setOffersServices(snapshot.offersServices === true);
    setBusinessType(snapshot.businessType || 'supermarket');
    setSupermarketId(snapshot.supermarketId || null);
    calculateStats(snapshot.products, snapshot.inventoryMap || {});
    return true;
  };

  const cacheInventorySnapshot = async (storeId, productRows, invMap, categoriesRows, batches = batchRows) => {
    const identity = getCachedIdentity();
    const ownerId = adminProfile?.auth_id || identity?.userId;
    if (ownerId) {
      await savePortalSnapshot('admin', ownerId, 'inventory', {
        supermarketId: storeId,
        products: productRows,
        inventoryMap: invMap,
        categories: categoriesRows || [],
        batchRows: batches || [],
        storeName,
        offersProducts,
        offersServices,
        businessType
      });
    }
    if (storeId) {
      const categoryNames = Object.fromEntries((categoriesRows || []).map((category) => [category.id, category.name]));
      const priorCatalog = await loadCatalog(storeId);
      const priorById = Object.fromEntries((priorCatalog?.products || []).map((product) => [product.id, product]));
      await saveCatalog(storeId, productRows.map((product) => ({
        ...priorById[product.id],
        ...product,
        price: Number(product.selling_price) || 0,
        category: categoryNames[product.category_id] || 'General',
        categoryName: categoryNames[product.category_id] || 'General',
        stock: Number(invMap[product.id]?.current_stock ?? product.current_stock) || 0,
        current_stock: Number(invMap[product.id]?.current_stock ?? product.current_stock) || 0,
        supermarket_id: storeId
      })));
    }
  };

  const loadData = async (preferredStoreId = initialStoreId || supermarketId) => {
    try {
      // Keep the catalog visible while loading or refreshing data.
      setRefreshing(true);

      const identity = getCachedIdentity();
      const ownerId = adminProfile?.auth_id || identity?.userId;
      if (!navigator.onLine) {
        const cached = ownerId ? await loadPortalSnapshot('admin', ownerId, 'inventory') : null;
        if (cached?.value) restoreInventorySnapshot(cached.value);
        else toast.info('No saved inventory is available on this device yet.');
        return;
      }

      // Each supermarket's catalog is private — only show products that
      // belong to the signed-in admin's supermarket. Rows created before
      // this isolation existed have supermarket_id NULL, so those are
      // included too rather than disappearing from view.
      const supermarketId = preferredStoreId || identity?.supermarketId || await inventoryService.getCurrentSupermarketId();
      setSupermarketId(supermarketId || null);

      if (supermarketId) {
        const { data: offersRow } = await supabase
          .from('supermarkets')
          .select('name, business_type, offers_products, offers_services')
          .eq('id', supermarketId)
          .maybeSingle();
        if (offersRow) {
          setStoreName(offersRow.name || '');
          setBusinessType(offersRow.business_type || 'supermarket');
          setOffersProducts(offersRow.offers_products !== false);
          setOffersServices(offersRow.offers_services === true);
        }
      }

      // A batch can pass its date overnight; let the database move each
      // product onto its next batch before the list is read. Best effort — the
      // database only acts for this store's admin and ignores anyone else.
      if (supermarketId) {
        await supabase.rpc('sync_store_batch_expiry', { p_supermarket_id: supermarketId });
      }

      // Products priced in ICEC-S (the stable coin) get today's shilling price before the list is read,
      // and the admin is told what moved. Throttled and silent for a store that doesn't use it.
      if (supermarketId) {
        const repriced = await refreshStablePricesQuietly('product', supermarketId);
        if (repriced?.changes?.length) {
          priceChangesAnnounced.current = true;
          toast.info(`${describeChanges(repriced.changes, repriced.rate)} Open Stable price to review.`, {
            autoClose: 12000,
            onClick: () => setShowStablePricing(true),
          });
        }
      }

      // Load products with inventory data - SAME AS CASHIER & MANAGER PORTALS
      const baseColumns = 'id, name, sku, barcode, category_id, cost_price, wholesale_price, accepted_supplier_price, purchasing_price_source, selling_price, tax_rate, tax_included, is_active, images';
      const fetchProducts = async (columns) => {
        const pageSize = 200;
        const allRows = [];
        let from = 0;
        while (true) {
          const { data, error } = await supabase
            .from('products')
            .select(columns)
            .eq('supermarket_id', supermarketId)
            .order('id')
            .range(from, from + pageSize - 1);
          if (error) return { data: null, error };
          if (!data?.length) return { data: allRows, error: null };
          allRows.push(...data);
          from += data.length;
        }
      };

      // Expiry date + reduced-price columns. A database that has not had
      // ADD_PRODUCT_EXPIRY_CLEARANCE_PRICING.sql applied yet answers 42703
      // (undefined column); the page must keep working without them.
      let { data: productsData, error: productsError } = await fetchProducts(`${baseColumns}, expiry_date, clearance_original_price`);
      if (productsError?.code === '42703') {
        console.warn('⚠️ Expiry/clearance columns missing — run ADD_PRODUCT_EXPIRY_CLEARANCE_PRICING.sql');
        setExpiryReady(false);
        ({ data: productsData, error: productsError } = await fetchProducts(baseColumns));
      } else if (!productsError) {
        setExpiryReady(true);
      }

      if (productsError) throw productsError;

      // Load inventory separately
      const inventoryData = [];
      let inventoryError = null;
      const inventoryPageSize = 200;
      let inventoryFrom = 0;
      while (true) {
        let inventoryResponse = await supabase
          .from('inventory')
          .select('product_id, current_stock, minimum_stock, reorder_point, reserved_stock')
          .eq('supermarket_id', supermarketId)
          .order('product_id')
          .range(inventoryFrom, inventoryFrom + inventoryPageSize - 1);
        if (inventoryResponse.error) {
          // Older stores may not have all inventory control columns. Keep the
          // stock list usable, but do not silently lose the whole inventory.
          console.warn('⚠️ Inventory control columns unavailable; using stock-only data:', inventoryResponse.error);
          inventoryResponse = await supabase
            .from('inventory')
            .select('product_id, current_stock')
            .eq('supermarket_id', supermarketId)
            .order('product_id')
            .range(inventoryFrom, inventoryFrom + inventoryPageSize - 1);
        }
        if (inventoryResponse.error) {
          inventoryError = inventoryResponse.error;
          break;
        }
        if (!inventoryResponse.data?.length) break;
        inventoryData.push(...inventoryResponse.data);
        inventoryFrom += inventoryResponse.data.length;
      }

      if (inventoryError) {
        console.warn('⚠️ Could not load inventory data:', inventoryError);
      }

      // Create inventory map
      const invMap = {};
      (inventoryData || []).forEach(inv => {
        const currentStock = Number(inv.current_stock);
        const minimumStock = Number(inv.minimum_stock);
        const reorderPoint = Number(inv.reorder_point);
        const reservedStock = Number(inv.reserved_stock);
        const previous = invMap[inv.product_id];
        invMap[inv.product_id] = {
          product_id: inv.product_id,
          quantity: (previous?.quantity || 0) + (Number.isFinite(currentStock) ? currentStock : 0),
          current_stock: (previous?.current_stock || 0) + (Number.isFinite(currentStock) ? currentStock : 0),
          minimum_stock: Number.isFinite(minimumStock) ? Math.max(previous?.minimum_stock || 0, minimumStock) : (previous?.minimum_stock ?? 10),
          reorder_point: Number.isFinite(reorderPoint) ? Math.max(previous?.reorder_point || 0, reorderPoint) : (previous?.reorder_point ?? 20),
          reserved_stock: (previous?.reserved_stock || 0) + (Number.isFinite(reservedStock) ? reservedStock : 0)
        };
      });

      // Load categories
      let { data: categoriesData, error: categoriesError } = await supabase
        .from('categories')
        .select('id, name, kind, vat_treatment')
        .order('name');

      // Older deployments may not have ADD_CATEGORY_KINDS.sql yet. Keep the
      // existing category list usable there; newer databases can separate
      // product categories from service categories in Add Products.
      if (categoriesError) {
        const legacyCategories = await supabase
          .from('categories')
          .select('id, name')
          .order('name');
        if (!legacyCategories.error) {
          categoriesData = legacyCategories.data;
          categoriesError = null;
        } else {
          categoriesError = legacyCategories.error;
        }
      }

      if (categoriesError) {
        console.error('❌ Error loading categories:', categoriesError);
        toast.warning('Could not load categories - they may not be available yet');
      }

      console.log('✅ Categories loaded:', categoriesData);

      // Transform products with inventory data
      const productsWithInventory = (productsData || []).map(p => ({
          id: p.id,
          name: p.name,
          sku: p.sku,
          barcode: p.barcode,
          category_id: p.category_id,
          cost_price: p.cost_price,
          wholesale_price: p.wholesale_price || 0,
          accepted_supplier_price: p.accepted_supplier_price || 0,
          purchasing_price_source: p.purchasing_price_source || 'admin',
          selling_price: p.selling_price,
          tax_rate: p.tax_rate,
          tax_included: p.tax_included,
          is_active: p.is_active,
          images: Array.isArray(p.images) ? p.images : [],
          expiry_date: p.expiry_date || null,
          clearance_original_price: p.clearance_original_price ?? null,
          current_stock: invMap[p.id]?.current_stock ?? 0
        }));

      await loadBatches(supermarketId);

      setInventoryMap(invMap);
      setProducts(productsWithInventory);
      setFilteredProducts(productsWithInventory);
      setCategories(categoriesData || []);

      // Which products are priced in ICEC-S, and how many price changes the admin hasn't seen yet.
      // A separate read so a database without the stable-pricing columns can't break the list above.
      const { data: stableRows, error: stableError } = await supabase
        .from('products')
        .select('id, stable_price')
        .eq('supermarket_id', supermarketId)
        .eq('price_unit', 'ICEC_S');
      setStableMap(stableError ? {} : Object.fromEntries((stableRows || []).map((r) => [r.id, Number(r.stable_price)])));
      const unseen = await countUnseenChanges('product', supermarketId);
      setUnseenPriceChanges(unseen);
      if (unseen > 0 && !priceChangesAnnounced.current) {
        // Changes made while nobody was here (the scheduled repricer) are announced once per visit.
        priceChangesAnnounced.current = true;
        toast.info(`${unseen} shilling price change${unseen === 1 ? '' : 's'} from ICEC-S since you last looked. Open Stable price to review.`, {
          autoClose: 12000,
          onClick: () => setShowStablePricing(true),
        });
      }

      console.log(`✅ Loaded ${productsWithInventory.length} products with inventory`);
      
      // Calculate stats with real inventory data
      calculateStats(productsWithInventory, invMap);
      await cacheInventorySnapshot(supermarketId, productsWithInventory, invMap, categoriesData || []);
    } catch (error) {
      console.error('❌ Error loading data:', error);
      if (isNetworkFailure(error)) {
        const identity = getCachedIdentity();
        const ownerId = adminProfile?.auth_id || identity?.userId;
        const cached = ownerId ? await loadPortalSnapshot('admin', ownerId, 'inventory') : null;
        if (!restoreInventorySnapshot(cached?.value)) toast.error('No saved inventory is available on this device yet.');
      } else toast.error('Failed to load inventory data');
    } finally {
      setRefreshing(false);
    }
  };

  const calculateStats = (productList, inventory = {}) => {
    let totalValue = 0;
    let lowStock = 0;

    // A product can appear more than once in legacy/imported catalogs. The
    // overview is a catalog summary, so count each product id once.
    const uniqueProducts = Array.from(new Map(
      (productList || []).map((product, index) => [product?.id ?? `row-${index}`, product])
    ).values());
    let marginTotal = 0;
    let pricedProducts = 0;

    uniqueProducts.forEach(product => {
      const invData = inventory[product.id];
      const quantity = Number(invData?.quantity ?? product.current_stock) || 0;
      const costPrice = Number(product.cost_price) || 0;

      // Calculate total inventory value
      totalValue += quantity * costPrice;

      // Count low stock items
      if (invData) {
        const minimumStock = Number.isFinite(Number(invData.minimum_stock)) ? Number(invData.minimum_stock) : 10;
        if (isActiveInventoryProduct(product) && quantity > 0 && quantity <= minimumStock) {
          lowStock++;
        }
      }

      const margin = marginPercent(product.cost_price, product.selling_price);
      if (margin !== null) {
        marginTotal += margin;
        pricedProducts++;
      }
    });

    const stats = {
      total: uniqueProducts.length,
      active: uniqueProducts.filter(isActiveInventoryProduct).length,
      inactive: uniqueProducts.filter(p => !isActiveInventoryProduct(p)).length,
      lowStock: lowStock,
      totalValue: totalValue,
      avgMargin: pricedProducts > 0 ? marginTotal / pricedProducts : null,
      pricedProducts
    };
    setStats(stats);
  };

  // Services tab — bookable/walk-in service_item products for this store.
  // Deliberately a separate, simpler query from loadData()'s products query:
  // service items never get an `inventory` row (see
  // ADD_PHARMACY_FLEXIBLE_INVENTORY.sql), so the Products tab's
  // "only show products that have inventory records" filter always excludes
  // them — this loads them directly instead of trying to force them through
  // that stock-shaped table.
  const loadServices = async () => {
    try {
      setLoadingServices(true);
      const smId = supermarketId || await inventoryService.getCurrentSupermarketId();
      const { data, error } = await supabase
        .from('products')
        .select('id, name, description, selling_price, price, price_max, is_active, is_bookable, booking_type, images')
        .eq('supermarket_id', smId)
        .eq('inventory_mode', 'service_item')
        .order('name');
      if (error) throw error;
      setServices(data || []);
    } catch (error) {
      console.error('❌ Error loading services:', error);
      toast.error('Failed to load services');
    } finally {
      setLoadingServices(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'services' && supermarketId) loadServices();
  }, [activeTab, supermarketId]);

  // Keep activeTab pointed at something that's actually on offer — Products
  // only shows if offers_products is on, Services/Bookings only if
  // offers_services is on (set by the admin in their business profile).
  // Whichever tab the admin lands on first bounces to whatever IS visible
  // instead of showing a tab for something this store doesn't sell.
  useEffect(() => {
    const visible = [
      offersProducts && 'products',
      offersServices && 'services',
      offersServices && 'bookings',
    ].filter(Boolean);
    if (visible.length && !visible.includes(activeTab)) setActiveTab(visible[0]);
  }, [offersProducts, offersServices, activeTab]);

  // Sets the lowest price (the only price, when there is no "To"). A range top at or below it is refused.
  const updateServicePrice = async (serviceId, newPrice, inputEl) => {
    const price = parseFloat(newPrice);
    if (isNaN(price) || price < 0) return;
    const current = services.find(s => s.id === serviceId);
    if (Number(current?.price_max) > 0 && price >= Number(current.price_max)) {
      toast.error('❌ "From" must be lower than "To". Clear "To" first for a single price.');
      if (inputEl) inputEl.value = current.selling_price || current.price || 0;
      return;
    }
    try {
      const { error } = await supabase.from('products').update({ selling_price: price, price }).eq('id', serviceId);
      if (error) throw error;
      setServices(prev => prev.map(s => (s.id === serviceId ? { ...s, selling_price: price, price } : s)));
      toast.success('✅ Price updated');
    } catch (error) {
      console.error('❌ Error updating service price:', error);
      toast.error('Failed to update price');
    }
  };

  // Sets or clears the top of the price range. Blank means a single price again.
  const updateServicePriceMax = async (serviceId, rawValue, inputEl) => {
    const current = services.find(s => s.id === serviceId);
    const trimmed = String(rawValue ?? '').trim();
    const max = trimmed === '' ? null : parseFloat(trimmed);
    if (max !== null && (isNaN(max) || max < 0)) return;
    const from = Number(current?.selling_price || current?.price || 0);
    if (max !== null && max <= from) {
      toast.error('❌ "To" must be higher than "From".');
      if (inputEl) inputEl.value = current?.price_max ?? '';
      return;
    }
    if (max === (current?.price_max != null ? Number(current.price_max) : null)) return;
    try {
      const { error } = await supabase.from('products').update({ price_max: max }).eq('id', serviceId);
      if (error) throw error;
      setServices(prev => prev.map(s => (s.id === serviceId ? { ...s, price_max: max } : s)));
      toast.success(max === null ? '✅ Single price set' : '✅ Price range updated');
    } catch (error) {
      console.error('❌ Error updating service price range:', error);
      toast.error('Failed to update price range');
    }
  };

  const toggleServiceField = async (serviceId, field, currentValue) => {
    try {
      const { error } = await supabase.from('products').update({ [field]: !currentValue }).eq('id', serviceId);
      if (error) throw error;
      setServices(prev => prev.map(s => (s.id === serviceId ? { ...s, [field]: !currentValue } : s)));
    } catch (error) {
      console.error(`❌ Error toggling ${field}:`, error);
      toast.error('Failed to update service');
    }
  };

  const updateServiceBookingType = async (serviceId, bookingType) => {
    try {
      const { error } = await supabase.from('products').update({ booking_type: bookingType }).eq('id', serviceId);
      if (error) throw error;
      setServices(prev => prev.map(s => (s.id === serviceId ? { ...s, booking_type: bookingType } : s)));
    } catch (error) {
      console.error('❌ Error updating booking type:', error);
      toast.error('Failed to update booking type');
    }
  };

  // Apply filters
  useEffect(() => {
    let filtered = products;

    // Search filter
    if (searchQuery) {
      const query = String(searchQuery || '').trim().toLowerCase();
      filtered = filtered.filter(p =>
        [p?.name, p?.sku, p?.barcode, p?.category]
          .some(value => String(value || '').toLowerCase().includes(query))
      );
    }

    // Category filter
    if (filterCategory && filterCategory !== 'all') {
      filtered = filtered.filter(p => {
        // Handle both string and UUID comparisons
        return String(p.category_id) === String(filterCategory);
      });
    }

    // Expiry filter
    if (filterExpiry !== 'all') {
      filtered = filtered.filter(p => {
        if (filterExpiry === 'offer') return isOnClearance(p);
        const { key } = getExpiryStatus(p.expiry_date);
        if (filterExpiry === 'expired') return key === 'expired';
        if (filterExpiry === 'week') return key === 'expired' || key === 'critical';
        if (filterExpiry === 'month') return key === 'expired' || key === 'critical' || key === 'soon';
        return true;
      });
    }

    // Sort
    filtered = [...filtered].sort((a, b) => {
      switch (sortField) {
        case 'expiry': {
          // Soonest first; products without an expiry date go last.
          const daysA = getExpiryStatus(a.expiry_date).days;
          const daysB = getExpiryStatus(b.expiry_date).days;
          if (daysA === null && daysB === null) return a.name.localeCompare(b.name);
          if (daysA === null) return 1;
          if (daysB === null) return -1;
          return daysA - daysB;
        }
        case 'name':
          return a.name.localeCompare(b.name);
        case 'margin': {
          const marginA = marginPercent(a.cost_price, a.selling_price) ?? -Infinity;
          const marginB = marginPercent(b.cost_price, b.selling_price) ?? -Infinity;
          return marginB - marginA;
        }
        case 'stock': {
          const qtyA = inventoryMap[a.id]?.quantity || 0;
          const qtyB = inventoryMap[b.id]?.quantity || 0;
          return qtyB - qtyA;
        }
        case 'price':
          return (b.selling_price || 0) - (a.selling_price || 0);
        default:
          return 0;
      }
    });

    setFilteredProducts(filtered);
  }, [searchQuery, filterCategory, filterExpiry, sortField, products]);

  const startEdit = (product) => {
    // Admin-only check
    if (!isAdmin) {
      toast.error('❌ Only Admins can edit product pricing');
      return;
    }

    setEditingId(product.id);
    setEditValues({
      name: product.name,
      sku: product.sku,
      barcode: product.barcode || '',
      cost_price: product.cost_price,
      wholesale_price: product.wholesale_price || 0,
      wholesale_discount_percent: impliedDiscountPercent(product), // always filled in from the two prices
      accepted_supplier_price: product.accepted_supplier_price || 0,
      purchasing_price_source: product.purchasing_price_source || 'admin',
      selling_price: product.selling_price,
      tax_rate: product.tax_rate || 18,
      tax_included: product.tax_included ?? null,
      current_stock: product.current_stock ?? 0,
      expiry_date: product.expiry_date || ''
    });
    setEditImageFile(null);
    setEditImageUrl(null);
    setEditImagePreview(product.images?.[0] || null);
    setEditFlavorRows([]);
    setEditFlavorSharedName(null);
  };

  // Re-reads one product's price, expiry and offer state. The database can
  // change these on its own (a reduced price ends when the expiry date or the
  // price is edited), so the page asks rather than guessing.
  const refreshProductPricing = async (productId) => {
    const { data, error } = await supabase
      .from('products')
      .select('selling_price, expiry_date, clearance_original_price')
      .eq('id', productId)
      .maybeSingle();
    if (error || !data) {
      loadData();
      return;
    }
    const patch = { selling_price: data.selling_price, expiry_date: data.expiry_date || null, clearance_original_price: data.clearance_original_price ?? null };
    setProducts(previous => previous.map(p => (p.id === productId ? { ...p, ...patch } : p)));
    loadBatches();
  };

  // A batch change can move the product's expiry (and end its offer), and
  // adding stock changes the shelf count, so re-read both.
  const refreshAfterBatchChange = async (productId) => {
    await refreshProductPricing(productId);
    const { data } = await supabase
      .from('inventory')
      .select('current_stock')
      .eq('product_id', productId)
      .eq('supermarket_id', supermarketId)
      .maybeSingle();
    if (data) {
      setProducts(previous => previous.map(p => (p.id === productId ? { ...p, current_stock: data.current_stock } : p)));
      setInventoryMap(previous => ({ ...previous, [productId]: { ...(previous[productId] || { product_id: productId }), quantity: data.current_stock, current_stock: data.current_stock } }));
    }
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditValues({});
    setEditImageFile(null);
    setEditImageUrl(null);
    setEditImagePreview(null);
    setEditFlavorRows([]);
    setEditFlavorSharedName(null);
  };

  const saveEdit = async (productId) => {
    // Admin-only check
    if (!isAdmin) {
      toast.error('❌ Only Admins can save product changes');
      return;
    }

    try {
      const { current_stock, expiry_date, ...productUpdates } = editValues;
      // Only a way to fill the two prices in; it is not a products column
      delete productUpdates.wholesale_discount_percent;
      if (expiryReady) productUpdates.expiry_date = expiry_date || null;
      // A stable-coin product's shilling price belongs to ICEC-S. The value captured when this edit
      // opened may be stale by now, so never write it back over the current one.
      if (stableMap[productId] !== undefined) delete productUpdates.selling_price;
      const parsedStock = Number(current_stock);
      if (!Number.isInteger(parsedStock) || parsedStock < 0) {
        toast.error('Quantity must be a whole number of zero or more.');
        return;
      }

      // The barcode is only written when it was changed, and not onto another product's code
      const editedProduct = products.find(p => p.id === productId);
      const newBarcode = String(productUpdates.barcode ?? '').trim();
      if (!newBarcode || newBarcode === String(editedProduct?.barcode ?? '').trim()) {
        delete productUpdates.barcode;
      } else {
        if (newBarcode.length < 3) {
          toast.error('❌ That barcode is too short');
          return;
        }
        const barcodeOwner = products.find(p => p.id !== productId && barcodesMatch(p.barcode, newBarcode));
        if (barcodeOwner) {
          toast.error(`❌ That barcode is already used by ${barcodeOwner.name}`);
          return;
        }
        productUpdates.barcode = newBarcode;
      }

      // Flavors listed in the form are checked before anything is saved
      const flavorsToAdd = activeFlavorRows(editFlavorRows);
      if (flavorsToAdd.length > 0 && hasFlavorIssues(checkFlavorRows(editFlavorRows, { mainBarcode: productUpdates.barcode ?? editedProduct?.barcode, products }))) {
        toast.error('❌ Fix the flavors marked in red first');
        return;
      }

      if (!navigator.onLine) {
        const identity = getCachedIdentity();
        const ownerId = adminProfile?.auth_id || identity?.userId;
        const storeId = initialStoreId || supermarketId || identity?.supermarketId;
        if (!ownerId || identity?.role !== 'admin') throw new Error('Sign in as an admin while online before editing inventory offline.');
        if (!storeId) throw new Error('This admin account has no saved store assignment on this device.');
        const queuedUpdates = {
          ...productUpdates,
          ...(!editImageFile && editImageUrl ? { images: [editImageUrl] } : {})
        };
        await enqueuePortalMutation('admin-product-update', ownerId, {
          productId,
          supermarketId: storeId,
          updates: queuedUpdates,
          inventory: { current_stock: parsedStock },
          imageFile: editImageFile || null
        });

        const applyUpdate = (product) => product.id === productId
          ? { ...product, ...queuedUpdates, current_stock: parsedStock }
          : product;
        const flavorPayloads = flavorsToAdd.length > 0
          ? buildFlavorProducts({ supermarketId: storeId, base: { ...editedProduct, ...queuedUpdates }, rows: flavorsToAdd })
          : [];
        const localFlavors = [];
        for (const flavor of flavorPayloads) {
          const row = flavorsToAdd.find((entry) => barcodesMatch(entry.barcode, flavor.barcode));
          const stock = Math.max(0, Math.floor(Number(row?.stock) || 0));
          const flavorId = createOfflineUuid();
          if (!flavorId) throw new Error('This browser cannot safely create an offline product ID.');
          // Stock is an inventory value, not a products-table column. Keep it
          // on the local display row, but never put it in the queued product
          // payload sent to PostgREST.
          const flavorProduct = { id: flavorId, ...flavor, images: [] };
          const localFlavorProduct = { ...flavorProduct, current_stock: stock };
          localFlavors.push(localFlavorProduct);
          await enqueuePortalMutation('admin-product-create', ownerId, {
            product: flavorProduct,
            inventory: { product_id: flavorProduct.id, supermarket_id: storeId, current_stock: stock, reserved_stock: 0, minimum_stock: 10, reorder_point: 20, reorder_quantity: 100 },
            imageFile: row?.photo || null,
            batch: row?.batch_number?.trim() && row.expiry_date
              ? { batchNumber: row.batch_number.trim(), expiryDate: row.expiry_date, quantity: stock }
              : null
          });
        }
        const nextProducts = [...products.map(applyUpdate), ...localFlavors];
        const nextInventoryMap = {
          ...inventoryMap,
          [productId]: { product_id: productId, quantity: parsedStock, current_stock: parsedStock }
        };
        for (const flavor of localFlavors) nextInventoryMap[flavor.id] = { product_id: flavor.id, quantity: flavor.current_stock, current_stock: flavor.current_stock };
        setProducts(nextProducts);
        setFilteredProducts((previous) => [...previous.map(applyUpdate), ...localFlavors]);
        setInventoryMap(nextInventoryMap);
        await cacheInventorySnapshot(storeId, nextProducts, nextInventoryMap, categories);
        setEditingId(null);
        setEditValues({});
        setEditImageFile(null);
        setEditImageUrl(null);
        setEditImagePreview(null);
        setEditFlavorRows([]);
        setEditFlavorSharedName(null);
        calculateStats(nextProducts, nextInventoryMap);
        toast.success('Inventory changes saved on this device. They will sync when connected.');
        return;
      }

      const { error } = await supabase
        .from('products')
        .update(productUpdates)
        .eq('id', productId);

      if (error) throw error;

      // This is a one-time admin override. Automatic stock updates from POS
      // sales and approved supplier orders continue to use this same field.
      const supermarketId = await inventoryService.getCurrentSupermarketId();
      if (!supermarketId) throw new Error('No supermarket is assigned to this admin account.');
      const { data: updatedInventory, error: inventoryError } = await supabase
        .from('inventory')
        .update({ current_stock: parsedStock })
        .eq('product_id', productId)
        .eq('supermarket_id', supermarketId)
        .select('id');
      if (inventoryError) throw inventoryError;
      if (!updatedInventory?.length) throw new Error('Inventory record was not found.');

      let imageUrl = null;
      if (editImageFile) {
        setUploadingEditImage(true);
        try {
          imageUrl = await uploadProductPhoto(productId, editImageFile);
        } finally {
          setUploadingEditImage(false);
        }
      } else if (editImageUrl) {
        imageUrl = await attachExistingProductImage(productId, editImageUrl);
      }

      // Update local state
      const applyUpdate = (p) => (
        p.id === productId
          ? { ...p, ...productUpdates, current_stock: parsedStock, ...(imageUrl ? { images: [imageUrl] } : {}) }
          : p
      );
      setProducts(products.map(applyUpdate));
      setFilteredProducts(filteredProducts.map(applyUpdate));
      setInventoryMap((previous) => ({
        ...previous,
        [productId]: {
          ...(previous[productId] || {}),
          product_id: productId,
          quantity: parsedStock,
          current_stock: parsedStock
        }
      }));

      // Flavors: each becomes its own product with its own barcode. The product above is saved by
      // now, so if the flavors fail the form stays open; saving again retries them.
      let flavorProducts = [];
      if (flavorsToAdd.length > 0) {
        try {
          const onOffer = isOnClearance(editedProduct) && Number(editValues.selling_price) === Number(editedProduct.selling_price);
          const { products: madeFlavors, stockError, photoFailures } = await registerFlavorProducts({
            supabase,
            supermarketId,
            uploadPhoto: uploadProductPhoto,
            base: {
              name: (editFlavorSharedName ?? familyName(editValues.name)).trim(),
              cost_price: editValues.cost_price,
              wholesale_price: editValues.wholesale_price,
              wholesale_discount_percent: editValues.wholesale_discount_percent,
              // A product on a reduced-price offer passes on its normal price, not the offer
              selling_price: onOffer ? editedProduct.clearance_original_price : editValues.selling_price,
              tax_rate: editValues.tax_rate,
              tax_included: editValues.tax_included,
              category_id: editedProduct?.category_id
            },
            rows: editFlavorRows
          });
          flavorProducts = madeFlavors.map(flavor => ({ ...flavor, current_stock: 0, images: Array.isArray(flavor.images) ? flavor.images : [] }));
          if (photoFailures > 0) toast.warning(`${photoFailures} flavor photo${photoFailures === 1 ? '' : 's'} could not be uploaded. Add them from Flavor families.`);
          if (stockError) {
            console.warn('⚠️ Could not create inventory records for the flavors:', stockError);
            toast.warning('Flavors were added, but their stock records could not be created. Press Refresh to retry.');
          }
        } catch (flavorError) {
          console.error('❌ Error saving flavors:', flavorError);
          setEditImageFile(null);
          setEditImageUrl(null);
          toast.error(`❌ ${flavorError.message || 'Could not save the flavors'}. The product itself was saved: fix the flavors and press Save again.`);
          return;
        }
        setProducts(previous => [...previous, ...flavorProducts]);
        setFilteredProducts(previous => [...previous, ...flavorProducts]);
      }

      setEditingId(null);
      setEditValues({});
      setEditImageFile(null);
      setEditImageUrl(null);
      setEditImagePreview(null);
      setEditFlavorRows([]);
      setEditFlavorSharedName(null);
      toast.success('✅ Product updated successfully' + (flavorProducts.length > 0 ? ` + ${flavorProducts.length} flavor${flavorProducts.length === 1 ? '' : 's'}` : ''));
      calculateStats([...products.map(applyUpdate), ...flavorProducts]);
      if (expiryReady) refreshProductPricing(productId);
    } catch (error) {
      console.error('❌ Error saving product:', error);
      toast.error(error?.code === '23505' ? '❌ That barcode is already registered' : 'Failed to update product');
    }
  };

  const toggleProductStatus = async (product) => {
    // Admin-only check
    if (!isAdmin) {
      toast.error('❌ Only Admins can change product status');
      return;
    }

    try {
      const { error } = await supabase
        .from('products')
        .update({ is_active: !product.is_active })
        .eq('id', product.id);

      if (error) throw error;

      setProducts(products.map(p =>
        p.id === product.id
          ? { ...p, is_active: !p.is_active }
          : p
      ));

      toast.success(product.is_active ? '❌ Product deactivated' : '✅ Product activated');
    } catch (error) {
      console.error('❌ Error toggling product status:', error);
      toast.error('Failed to update product status');
    }
  };

  const servicesOnlyStore = offersServices && !offersProducts;

  // `addAnother` keeps the Add Products page open on a fresh form (category and tax carried over)
  // instead of going back to the list.
  const saveNewProduct = async (addAnother = false) => {
    if (!isAdmin) {
      toast.error('Only verified admins can add products.');
      return;
    }

    // The scanned barcode is still being registered; Save is disabled for that moment
    if (registeringBarcode) return;
    // A save is already running (double tap, or Enter held down)
    if (savingNew) return;

    // A variant list creates only variant products. Use the first row for the
    // primary insert, then create the remaining rows with the same shared prefix.
    const listedVariants = activeFlavorRows(flavorRows);
    const standaloneVariant = !newlyRegisteredProductId && listedVariants.length > 0
      ? listedVariants[0]
      : null;
    const sharedName = (flavorSharedName ?? newProduct.name).trim();
    const effectiveName = standaloneVariant
      ? flavorProductName(sharedName, standaloneVariant.flavor)
      : newProduct.name.trim() || flavorSharedName?.trim() || '';
    const effectivePrice = standaloneVariant?.selling_price !== '' && standaloneVariant?.selling_price != null
      ? Number(standaloneVariant.selling_price)
      : Number(newProduct.selling_price);
    const effectiveProduct = {
      ...newProduct,
      name: effectiveName,
      selling_price: effectivePrice,
      barcode: standaloneVariant?.barcode || newProduct.barcode
    };
    const effectiveStock = Math.max(0, Math.floor(Number(standaloneVariant?.stock === '' || standaloneVariant?.stock == null ? newProductStock : standaloneVariant.stock) || 0));
    const batchRowsToAdd = listedVariants.length > 0
      ? listedVariants
      : [{ batch_number: effectiveProduct.batch_number, expiry_date: effectiveProduct.expiry_date, stock: newProductStock, id: 'main' }];
    const primaryBatch = standaloneVariant || (listedVariants.length === 0 ? batchRowsToAdd[0] : null);
    const incompleteBatch = batchRowsToAdd.find((row) => Boolean(row.batch_number?.trim()) && !row.expiry_date);
    if (incompleteBatch) {
      toast.error('For batch tracking, enter both the batch number and expiry date.');
      return;
    }

    // Validation
    if (!effectiveName) {
      setAddErrors({ name: 'Product name is required' });
      addNameRef.current?.focus();
      toast.error('Add a product name or enter at least one flavor, type, or size');
      return;
    }

    if (newProduct.cost_price < 0 || effectivePrice < 0) {
      toast.error('❌ Prices cannot be negative');
      return;
    }

    // Each variant needs either its own price or the shared product price.
    const variantsWithoutPrice = listedVariants.filter((row) =>
      !(Number(row.selling_price || newProduct.selling_price) > 0)
    );
    if (!(effectivePrice > 0) || variantsWithoutPrice.length > 0) {
      setAddErrors({ selling_price: 'Enter the selling price' });
      document.getElementById('ap-price')?.focus();
      toast.error('Enter one shared selling price or a price for every variant');
      return;
    }

    const startingStock = effectiveStock;
    const addedPrice = effectivePrice;
    const addedName = effectiveName;

    // Flavors listed in the form are checked before anything is saved
    const flavorsToAdd = standaloneVariant
      ? listedVariants.filter((row) => row.id !== standaloneVariant.id)
      : listedVariants;
    if (listedVariants.length > 0 && hasFlavorIssues(checkFlavorRows(flavorRows, { mainBarcode: newProduct.barcode, products }))) {
      toast.error('❌ Fix the flavors marked in red first');
      return;
    }

    setSavingNew(true);
    if (!navigator.onLine) {
      try {
        const identity = getCachedIdentity();
        const ownerId = adminProfile?.auth_id || identity?.userId;
        const storeId = initialStoreId || supermarketId || identity?.supermarketId;
        if (!ownerId || identity?.role !== 'admin') throw new Error('Reconnect and sign in as an admin before saving offline.');
        if (!storeId) throw new Error('This admin account has no saved store assignment on this device.');

        const barcodeForProduct = effectiveProduct.barcode || generateBarcodeFor();
        const localBarcodeOwner = barcodeForProduct && products.find((product) => barcodesMatch(product.barcode, barcodeForProduct));
        if (localBarcodeOwner) throw new Error(`Barcode is already used by ${localBarcodeOwner.name}.`);
        const makeId = () => {
          const id = createOfflineUuid();
          if (!id) throw new Error('This browser cannot create a safe offline product ID.');
          return id;
        };
        const productPayload = {
          id: makeId(),
          name: effectiveProduct.name,
          sku: newProduct.sku.trim() || null,
          barcode: barcodeForProduct,
          cost_price: Number(newProduct.cost_price) || 0,
          wholesale_price: Number(newProduct.wholesale_price) || 0,
          selling_price: effectivePrice,
          tax_rate: Number(newProduct.tax_rate) || 0,
          tax_included: newProduct.tax_included,
          category_id: newProduct.category_id || null,
          images: newProductImageUrl ? [newProductImageUrl] : [],
          is_active: true,
          supermarket_id: storeId,
          ...(expiryReady && effectiveProduct.expiry_date ? { expiry_date: effectiveProduct.expiry_date } : {}),
          ...(servicesOnlyStore ? { inventory_mode: 'service_item', track_inventory: false, is_service: true } : {})
        };
        const primaryInventory = servicesOnlyStore ? null : {
          product_id: productPayload.id,
          supermarket_id: storeId,
          current_stock: startingStock,
          reserved_stock: 0,
          minimum_stock: 10,
          reorder_point: 20,
          reorder_quantity: 100
        };
        const primaryImage = standaloneVariant?.photo || newProductImageFile || null;
        const savedRows = [{ product: productPayload, inventory: primaryInventory, imageFile: primaryImage, stock: startingStock }];

        const flavorPayloads = flavorsToAdd.length > 0
          ? buildFlavorProducts({
              supermarketId: storeId,
              base: { ...effectiveProduct, name: sharedName, selling_price: Number(newProduct.selling_price) || 0, initial_stock: newProductStock },
              rows: flavorsToAdd
            })
          : [];
        for (const flavor of flavorPayloads) {
          const sourceRow = flavorsToAdd.find((row) => barcodesMatch(row.barcode, flavor.barcode));
          const flavorStock = Math.max(0, Math.floor(Number(sourceRow?.stock === '' || sourceRow?.stock == null ? newProductStock : sourceRow.stock) || 0));
          const flavorProduct = { id: makeId(), ...flavor };
          const flavorInventory = servicesOnlyStore ? null : {
            product_id: flavorProduct.id,
            supermarket_id: storeId,
            current_stock: flavorStock,
            reserved_stock: 0,
            minimum_stock: 10,
            reorder_point: 20,
            reorder_quantity: 100
          };
          savedRows.push({ product: flavorProduct, inventory: flavorInventory, imageFile: sourceRow?.photo || null, stock: flavorStock, batch: sourceRow });
        }

        if (primaryBatch?.batch_number?.trim() && primaryBatch.expiry_date) {
          savedRows[0].batch = primaryBatch;
        }

        for (const row of savedRows) {
          await enqueuePortalMutation('admin-product-create', ownerId, {
            product: row.product,
            inventory: row.inventory,
            imageFile: row.imageFile,
            batch: row.batch?.batch_number?.trim() && row.batch.expiry_date ? {
              batchNumber: row.batch.batch_number.trim(),
              expiryDate: row.batch.expiry_date,
              quantity: row.stock
            } : null
          });
        }

        const localRows = savedRows.map(({ product, stock }) => ({
          ...product,
          current_stock: stock,
          images: Array.isArray(product.images) ? product.images : []
        }));
        const updatedProducts = [...products, ...localRows];
        const nextInventoryMap = { ...inventoryMap };
        for (const row of savedRows) {
          if (row.inventory) nextInventoryMap[row.product.id] = { ...row.inventory, quantity: row.stock };
        }
        setProducts(updatedProducts);
        setFilteredProducts((previous) => [...previous, ...localRows]);
        setInventoryMap(nextInventoryMap);
        calculateStats(updatedProducts, nextInventoryMap);
        await cacheInventorySnapshot(storeId, updatedProducts, nextInventoryMap, categories);
        setAddedThisVisit((previous) => [...previous, ...localRows.map((row) => ({ key: row.id, name: row.name, price: row.selling_price }))]);
        toast.success(`${localRows.length} product${localRows.length === 1 ? '' : 's'} saved on this device. They will sync when connected.`);
        if (addAnother) {
          resetAddProductForm({ keepSettings: true });
          setTimeout(() => addNameRef.current?.focus(), 0);
        } else closeAddProductWindow();
      } catch (error) {
        console.error('Could not save product offline:', error);
        toast.error(error.message || 'Could not save product offline.');
      } finally {
        setSavingNew(false);
      }
      return;
    }
    try {
      let data, error;
      let generatedBarcode = null;
      
      // If product was auto-registered from barcode scan, UPDATE it
      if (newlyRegisteredProductId) {
        console.log('📝 Updating auto-registered product:', newlyRegisteredProductId);
        
        const { data: updated, error: updateError } = await supabase
          .from('products')
          .update({
            name: effectiveProduct.name,
            sku: newProduct.sku.trim() || null,
            cost_price: newProduct.cost_price,
            wholesale_price: newProduct.wholesale_price,
            selling_price: effectiveProduct.selling_price,
            tax_rate: newProduct.tax_rate,
            tax_included: newProduct.tax_included,
            category_id: newProduct.category_id
          })
          .eq('id', newlyRegisteredProductId)
          .select('*')
          .single();
        
        data = updated;
        error = updateError;
        
      } else {
        // Otherwise, CREATE new product (traditional add product flow)
        console.log('➕ Creating new product from form');

        const supermarketId = await inventoryService.getCurrentSupermarketId();
        // No barcode typed or scanned: make a real one the scanner can read, to print from Barcodes
        if (!effectiveProduct.barcode) generatedBarcode = generateBarcodeFor();

        const { data: created, error: createError } = await supabase
          .from('products')
          .insert({
            name: effectiveProduct.name,
            sku: newProduct.sku.trim() || null,
            cost_price: newProduct.cost_price,
            wholesale_price: newProduct.wholesale_price,
            selling_price: effectiveProduct.selling_price,
            tax_rate: newProduct.tax_rate,
            tax_included: newProduct.tax_included,
            category_id: newProduct.category_id,
            is_active: true,
            barcode: effectiveProduct.barcode || generatedBarcode, // Use the selected variant barcode when present
            supermarket_id: supermarketId || undefined,
            // A store that offers only services has nothing to stock: what it adds here is a service
            ...(servicesOnlyStore ? { inventory_mode: 'service_item', track_inventory: false, is_service: true } : {})
          })
          .select('*')
          .single();

        data = created;
        error = createError;
      }

      if (error) throw error;
      if (generatedBarcode) toast.info(`Barcode ${generatedBarcode} generated. Print it from 🏷️ Barcodes.`);

      const primaryExpiry = standaloneVariant?.expiry_date || (!standaloneVariant ? newProduct.expiry_date : '');
      if (primaryExpiry && !primaryBatch?.batch_number?.trim()) {
        const { error: expiryError } = await supabase.from('products').update({ expiry_date: primaryExpiry }).eq('id', data.id);
        if (expiryError) {
          console.warn('Could not save product expiry date:', expiryError);
          toast.warning(`Product saved, but its expiry date could not be recorded: ${expiryError.message || 'check expiry tracking setup'}`);
        }
        else data = { ...data, expiry_date: primaryExpiry };
      }

      if (standaloneVariant?.photo && data?.id) {
        try {
          const url = await uploadProductPhoto(data.id, standaloneVariant.photo);
          data = { ...data, images: [url] };
        } catch (photoError) {
          console.warn('⚠️ Product saved but variant photo upload failed:', photoError);
          toast.warning('Product saved, but the first variant photo failed to upload');
        }
      } else if (newProductImageFile && data?.id) {
        try {
          const url = await uploadProductPhoto(data.id, newProductImageFile);
          data = { ...data, images: [url] };
        } catch (photoError) {
          console.warn('⚠️ Product saved but photo upload failed:', photoError);
          toast.warning('Product saved, but the photo failed to upload');
        }
      } else if (newProductImageUrl && data?.id) {
        try {
          const url = await attachExistingProductImage(data.id, newProductImageUrl);
          data = { ...data, images: [url] };
        } catch (photoError) {
          console.warn('⚠️ Product saved but the chosen photo could not be attached:', photoError);
          toast.warning('Product saved, but the photo could not be attached');
        }
      }

      // ✅ CREATE INVENTORY RECORD FOR NEW PRODUCT (only if newly created)
      if (data && data.id && !newlyRegisteredProductId && !servicesOnlyStore) {
        const supermarketId = await inventoryService.getCurrentSupermarketId();
        const { error: inventoryError } = await supabase
          .from('inventory')
          .insert({
            product_id: data.id,
            supermarket_id: supermarketId || undefined,
            current_stock: startingStock,
            reserved_stock: 0,
            minimum_stock: 10,
            reorder_point: 20,
            reorder_quantity: 100
          });
        
        if (inventoryError) {
          console.warn('⚠️ Could not create inventory record:', inventoryError);
          if (startingStock > 0) toast.warning('Product saved, but its stock count could not be set. Set it from the product list.');
        } else {
          console.log('✅ Inventory record created for product:', data.id);
        }
      } else if (data?.id && newlyRegisteredProductId && startingStock > 0) {
        // A scanned product already has its stock row (made when the code was registered)
        const { error: stockError } = await supabase
          .from('inventory')
          .update({ current_stock: startingStock })
          .eq('product_id', data.id);
        if (stockError) {
          console.warn('⚠️ Could not set the starting stock:', stockError);
          toast.warning('Product saved, but its stock count could not be set. Set it from the product list.');
        }
      }

      if (data?.id && primaryBatch?.batch_number?.trim() && primaryBatch.expiry_date) {
        const { error: batchError } = await supabase.rpc('add_product_batch', {
          p_product_id: data.id,
          p_batch_number: primaryBatch.batch_number.trim(),
          p_expiry_date: primaryBatch.expiry_date,
          p_quantity: startingStock,
          p_add_to_stock: false
        });
        if (batchError) toast.warning(`Product saved, but its batch could not be recorded: ${batchError.message || 'check batch tracking setup'}`);
      }

      // The stock the shop already holds is money spent: record it once for the Financial Summary,
      // the same way a product created with stock elsewhere is.
      if (data?.id && startingStock > 0 && Number(newProduct.cost_price) > 0 && !stockLedgerRecorded.current.has(data.id)) {
        stockLedgerRecorded.current.add(data.id);
        recordSupermarketStockLedgerEntry(supermarketId, {
          productName: addedName,
          amount: Number(newProduct.cost_price) * startingStock
        });
      }

      if (data) data = { ...data, current_stock: startingStock };

      // Update products list. A product registered by a scan isn't in the list yet
      // (the scan doesn't reload it), so it is added the first time it is saved.
      const putInList = (list) => list.some(p => p.id === data.id)
        ? list.map(p => p.id === data.id ? data : p)
        : [...list, data];
      let updatedProducts = putInList(products);
      let updatedFiltered = putInList(filteredProducts);

      // Flavors: each becomes its own product with its own barcode. The product above is saved by
      // now, so if the flavors fail the form stays open on the saved row; saving again then updates
      // it (rather than adding it twice) and retries the flavors.
      let flavorCount = 0;
      if (flavorsToAdd.length > 0) {
        try {
          const flavorStoreId = await inventoryService.getCurrentSupermarketId();
          if (!flavorStoreId) throw new Error('No supermarket is assigned to this admin account.');
          const { products: madeFlavors, stockError, photoFailures } = await registerFlavorProducts({
            supabase,
            supermarketId: flavorStoreId,
            base: { ...effectiveProduct, name: sharedName, selling_price: Number(newProduct.selling_price) || 0, initial_stock: newProductStock },
            rows: flavorsToAdd,
            uploadPhoto: uploadProductPhoto
          });
          if (photoFailures > 0) toast.warning(`${photoFailures} flavor photo${photoFailures === 1 ? '' : 's'} could not be uploaded. Add them from Flavor families.`);
          const shapedFlavors = madeFlavors.map(flavor => {
            const sourceRow = flavorsToAdd.find((row) => barcodesMatch(row.barcode, flavor.barcode));
            const current_stock = Math.max(0, Math.floor(Number(sourceRow?.stock === '' || sourceRow?.stock == null ? newProductStock : sourceRow.stock) || 0));
            return { ...flavor, current_stock, images: Array.isArray(flavor.images) ? flavor.images : [] };
          });
          updatedProducts = [...updatedProducts, ...shapedFlavors];
          updatedFiltered = [...updatedFiltered, ...shapedFlavors];
          flavorCount = shapedFlavors.length;
          for (const row of flavorsToAdd) {
            if (!row.batch_number?.trim() || !row.expiry_date) continue;
            const variantProduct = madeFlavors.find((item) => barcodesMatch(item.barcode, row.barcode));
            if (!variantProduct) continue;
            const { error: batchError } = await supabase.rpc('add_product_batch', {
              p_product_id: variantProduct.id,
              p_batch_number: row.batch_number.trim(),
              p_expiry_date: row.expiry_date,
              p_quantity: Math.max(0, Math.floor(Number(row.stock === '' || row.stock == null ? newProductStock : row.stock) || 0)),
              p_add_to_stock: false
            });
            if (batchError) toast.warning(`Saved ${variantProduct.name}, but its batch could not be recorded.`);
          }
          if (stockError) {
            console.warn('⚠️ Could not create inventory records for the flavors:', stockError);
            toast.warning('Flavors were added, but their stock records could not be created. Press Refresh to retry.');
          }
        } catch (flavorError) {
          console.error('❌ Error saving flavors:', flavorError);
          setProducts(updatedProducts);
          setFilteredProducts(updatedFiltered);
          setNewlyRegisteredProductId(data.id);
          setNewProduct(prev => ({ ...prev, barcode: data.barcode || prev.barcode }));
          toast.error(`❌ ${flavorError.message || 'Could not save the flavors'}. The product itself was saved: fix the flavors and press Save again.`);
          return;
        }
      }

      setProducts(updatedProducts);
      setFilteredProducts(updatedFiltered);
      const storeIdForCache = initialStoreId || supermarketId;
      if (storeIdForCache) {
        const nextInventoryMap = { ...inventoryMap };
        nextInventoryMap[data.id] = { product_id: data.id, quantity: startingStock, current_stock: startingStock };
        for (const row of updatedProducts) {
          if (!row.current_stock && row.current_stock !== 0) continue;
          if (!nextInventoryMap[row.id]) nextInventoryMap[row.id] = { product_id: row.id, quantity: row.current_stock, current_stock: row.current_stock };
        }
        setInventoryMap(nextInventoryMap);
        await cacheInventorySnapshot(storeIdForCache, updatedProducts, nextInventoryMap, categories);
      }

      const successMsg = (newlyRegisteredProductId 
        ? '✅ Product updated successfully!' 
        : '✅ Product added successfully!') + (flavorCount > 0 ? ` + ${flavorCount} flavor${flavorCount === 1 ? '' : 's'}` : '');
      toast.success(successMsg);

      if (addAnother) {
        // Stay on the page for the next product; category and tax carry over
        setAddedThisVisit(previous => [...previous, { key: data.id, name: addedName, price: addedPrice }]);
        resetAddProductForm({ keepSettings: true });
        setTimeout(() => addNameRef.current?.focus(), 0);
      } else {
        closeAddProductWindow();
      }
      
      // Recalculate stats
      calculateStats(updatedProducts);
    } catch (error) {
      console.error('❌ Error saving product:', error);
      toast.error('❌ Failed to save product: ' + explainProductSaveError(error));
    } finally {
      setSavingNew(false);
    }
  };

  // Quick list: many products from the Add Products page, each with a name, a price and a stock count.
  // Returns which rows were saved and which were not, so the page keeps only the ones that need another go.
  const saveQuickProducts = async (rowsToSave, categoryId) => {
    const savedIds = [];
    const failedIds = [];
    const created = [];
    let photoFailures = 0;
    for (const row of rowsToSave) {
      try {
        const product = await inventoryService.createProduct({
          name: row.name,
          selling_price: row.selling_price,
          cost_price: row.cost_price,
          initial_stock: row.initial_stock,
          category_id: categoryId || undefined
        }, { quiet: true });
        savedIds.push(row.id);
        let images = [];
        if (row.photo_file) {
          try {
            images = [await uploadProductPhoto(product.id, row.photo_file)];
          } catch (photoError) {
            console.warn('⚠️ Quick list photo failed:', row.name, photoError);
            photoFailures += 1;
          }
        }
        created.push({
          id: product.id,
          name: product.name,
          sku: product.sku,
          barcode: product.barcode,
          category_id: product.category_id ?? null,
          cost_price: product.cost_price ?? row.cost_price ?? 0,
          wholesale_price: product.wholesale_price || 0,
          selling_price: product.selling_price,
          tax_rate: product.tax_rate,
          is_active: product.is_active !== false,
          images,
          current_stock: row.initial_stock
        });
      } catch (error) {
        console.error('❌ Quick list row failed:', row.name, error);
        failedIds.push(row.id);
      }
    }

    if (created.length > 0) {
      const nextProducts = [...products, ...created];
      setProducts(nextProducts);
      setFilteredProducts(previous => [...previous, ...created]);
      calculateStats(nextProducts);
      setAddedThisVisit(previous => [
        ...previous,
        ...created.map(item => ({ key: item.id, name: item.name, price: item.selling_price }))
      ]);
      toast.success(`✅ ${created.length} product${created.length === 1 ? '' : 's'} added${failedIds.length ? `, ${failedIds.length} could not be saved` : ''}`);
      if (photoFailures > 0) toast.warning(`${photoFailures} photo${photoFailures === 1 ? '' : 's'} could not be uploaded. Add ${photoFailures === 1 ? 'it' : 'them'} from the product list.`);
    } else if (failedIds.length > 0) {
      toast.error('❌ Could not save those products. Check the connection and try again.');
    }
    return { savedIds, failedIds };
  };

  const applyBulkPricing = async () => {
    // Admin-only check
    if (!isAdmin) {
      toast.error('❌ Only Admins can update pricing');
      return;
    }

    // A product priced in ICEC-S has its shilling price set by the stable coin; a cost-multiplier here
    // would be undone at the next repricing, so those are left out (change them in Stable price).
    const bulkTargets = filteredProducts.filter(p => stableMap[p.id] === undefined);
    const onStableCoin = filteredProducts.length - bulkTargets.length;

    if (bulkTargets.length === 0) {
      toast.warning(onStableCoin > 0 ? 'Every product here is priced on the stable coin — use Stable price to change them' : 'No products to update');
      return;
    }

    try {
      const updates = bulkTargets.map(p => ({
        id: p.id,
        selling_price: Math.round((p.cost_price || 0) * bulkPriceMultiplier)
      }));

      for (const update of updates) {
        await supabase
          .from('products')
          .update({ selling_price: update.selling_price })
          .eq('id', update.id);
      }

      // Reload data
      await loadData();
      setShowBulkPricing(false);
      toast.success(`✅ Updated ${updates.length} products with new pricing${onStableCoin > 0 ? ` (${onStableCoin} on the stable coin left as they are)` : ''}`);
    } catch (error) {
      console.error('❌ Error applying bulk pricing:', error);
      toast.error('Failed to apply bulk pricing');
    }
  };

  const deleteAllProducts = async () => {
    if (!isAdmin) {
      toast.error('❌ Only Admins can delete inventory');
      return;
    }

    const supermarketId = await inventoryService.getCurrentSupermarketId();
    if (!supermarketId) {
      toast.error('No supermarket is assigned to this admin account.');
      return;
    }

    if (!window.confirm(`Permanently delete all ${products.length} products for this supermarket?`)) {
      return;
    }

    if (window.prompt('Type CLEAR INVENTORY to confirm:') !== 'CLEAR INVENTORY') {
      toast.info('Inventory deletion cancelled.');
      return;
    }

    setRefreshing(true);
    try {
      const { error: productError } = await supabase
        .from('products')
        .delete()
        .eq('supermarket_id', supermarketId);
      if (productError) throw productError;

      await supabase
        .from('inventory')
        .delete()
        .eq('supermarket_id', supermarketId);

      setProducts([]);
      setFilteredProducts([]);
      toast.success('All products for this supermarket were deleted.');
      await loadData();
    } catch (error) {
      console.error('Failed to delete all products:', error);
      toast.error(`Could not delete inventory: ${error.message || 'Unknown error'}`);
      await loadData();
    } finally {
      setRefreshing(false);
    }
  };

  const deleteProduct = async (product) => {
    if (!isAdmin) {
      toast.error('❌ Only Admins can delete products');
      return;
    }
    if (!product?.id) return;

    const productName = product.name || 'this product';
    if (!window.confirm(`Permanently delete "${productName}"? Its inventory and batches will also be removed. This cannot be undone.`)) {
      return;
    }

    const storeId = supermarketId || await inventoryService.getCurrentSupermarketId();
    if (!storeId) {
      toast.error('No supermarket is assigned to this admin account.');
      return;
    }

    setDeletingProductId(product.id);
    try {
      const { data: deletedRows, error } = await supabase
        .from('products')
        .delete()
        .eq('id', product.id)
        .eq('supermarket_id', storeId)
        .select('id');
      if (error) throw error;
      if (!deletedRows?.length) {
        throw new Error('Product was not found or you do not have permission to delete it.');
      }

      const nextProducts = products.filter((item) => item.id !== product.id);
      const nextInventory = { ...inventoryMap };
      delete nextInventory[product.id];
      setProducts(nextProducts);
      setFilteredProducts((previous) => previous.filter((item) => item.id !== product.id));
      setInventoryMap(nextInventory);
      setStableMap((previous) => {
        const next = { ...previous };
        delete next[product.id];
        return next;
      });
      setBatchRows((previous) => previous.filter((batch) => batch.product_id !== product.id));
      if (editingId === product.id) cancelEdit();
      if (expandedId === product.id) setExpandedId(null);
      if (batchProductId === product.id) setBatchProductId(null);
      calculateStats(nextProducts, nextInventory);
      toast.success(`✅ ${productName} was deleted.`);
    } catch (error) {
      console.error('❌ Failed to delete product:', error);
      toast.error(`Could not delete ${productName}: ${error.message || 'the server rejected the request'}`);
    } finally {
      setDeletingProductId(null);
    }
  };

  const exportInventory = (format = 'csv') => {
    if (filteredProducts.length === 0) {
      toast.info('No products to export yet');
      return;
    }

    const rows = filteredProducts.map(p => {
      const margin = marginPercent(p.cost_price, p.selling_price);
      return {
        name: p.name,
        sku: p.sku,
        category: categories.find(c => c.id === p.category_id)?.name || 'N/A',
        cost_price: p.cost_price || 0,
        selling_price: p.selling_price || 0,
        margin_percent: margin === null ? '' : margin.toFixed(1),
        current_stock: p.current_stock || 0,
        status: p.is_active ? 'Active' : 'Inactive'
      };
    });

    exportRowsToFile(rows, format, `inventory-control-${new Date().toISOString().split('T')[0]}`);
  };

  const formatCurrency = (amount) => {
    return new Intl.NumberFormat('en-UG', {
      style: 'currency',
      currency: 'UGX',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    }).format(amount || 0);
  };

  const calculateMargin = (costPrice, sellingPrice) => {
    const margin = marginPercent(costPrice, sellingPrice);
    return margin === null ? '—' : margin.toFixed(1);
  };

  if (authLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50">
        <div className="text-center">
          <style>{`@keyframes admin-take-control{0%,100%{opacity:.72;transform:translateY(2px) scale(.98);text-shadow:0 0 0 transparent}50%{opacity:1;transform:translateY(-2px) scale(1.03);text-shadow:0 0 18px rgba(196,160,82,.5)}}.admin-take-control{animation:admin-take-control 1.35s ease-in-out infinite}@media(prefers-reduced-motion:reduce){.admin-take-control{animation:none}}`}</style>
          <FiZap className="mx-auto mb-3 h-10 w-10 animate-pulse text-[#c4a052]" aria-hidden="true" />
          <p className="admin-take-control text-xl font-black tracking-[0.18em] text-[#9a7622]">TAKE CONTROL</p>
        </div>
      </div>
    );
  }

  // Classic, flat look: hairline borders, small radii, one accent. Shared button styles keep the toolbar uniform.
  const toolBtn = 'shrink-0 px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm rounded border oi-btn flex items-center justify-center gap-1 font-medium whitespace-nowrap';
  const toolBtnOn = 'oi-btn-ghost';
  const toolBtnOff = 'bg-gray-50 text-gray-400 border-gray-200 cursor-not-allowed';

  const expiryFigures = products.reduce((tally, p) => {
    if (isOnClearance(p)) tally.offers += 1;
    if (!isActiveInventoryProduct(p) || !p.expiry_date || !(Number(p.current_stock) > 0)) return tally;
    const { key } = getExpiryStatus(p.expiry_date);
    if (key === 'expired' || key === 'critical' || key === 'soon') tally.expiring += 1;
    return tally;
  }, { expiring: 0, offers: 0 });

  const toggleStatsCollapsed = () => {
    setStatsCollapsed((current) => {
      const next = !current;
      try {
        window.localStorage.setItem('admin-inventory-summary-collapsed', String(next));
      } catch {
        // Local storage is optional; the control still works for this visit.
      }
      return next;
    });
  };

  // Add Products is a tab in the strip but not a screen of its own: it opens the full-page form over
  // the dashboard, and closing that lands back on whichever tab was showing.
  const openTab = (id) => {
    if (id !== 'add-products') { setActiveTab(id); return; }
    if (!isAdmin) {
      toast.error('❌ Admin access required to add products');
      return;
    }
    setShowAddProductModal(true);
  };

  const visibleTabs = [
    offersProducts && { id: 'products', label: '📦 Products' },
    // Opens the full-screen Add Products page rather than a list of its own (see openTab)
    offersProducts && { id: 'add-products', label: '➕ Add Products' },
    offersServices && { id: 'services', label: '🧾 Services' },
    offersServices && { id: 'bookings', label: '📅 Bookings' },
  ].filter(Boolean);

  return (
    <div className="oi-root space-y-3">
      <style>{OI_STYLES}</style>
      {!isOnline && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-950">
          Offline · showing saved store inventory. New products and starting stock are saved here and will sync when connected.
        </div>
      )}
      {/* Title row + section tabs in one strip. Products / Services / Bookings only show for
          what this business offers (business profile); the strip needs 2+ tabs to render. */}
      <div className="oi-head">
        {storeName && (
          <p className="oi-store" title={storeName}>
            <span aria-hidden="true">🏪</span>
            <span className="oi-store-name">{storeName}</span>
          </p>
        )}
        <div className="flex items-end justify-between gap-3 flex-wrap">
          <h2 className="flex items-center gap-2 oi-title text-lg sm:text-xl font-bold pb-2">
            <span className="oi-orn">◆</span>
            <span className="whitespace-nowrap">Order Inventory</span>
            <span className="oi-sub hidden sm:inline text-sm font-normal whitespace-nowrap">· POS Control</span>
            {isAdmin ? (
              <span className="inline-flex items-center gap-1 oi-badge text-[11px] font-semibold px-1.5 py-0.5 rounded" title="Full control: edit pricing, manage stock, bulk updates">
                <FiCheckCircle className="h-3 w-3" /> Admin
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 oi-badge-warn text-[11px] font-semibold px-1.5 py-0.5 rounded" title="Only admins can edit pricing, manage stock, and bulk update prices">
                <FiLock className="h-3 w-3" /> Read-only
              </span>
            )}
          </h2>
          {visibleTabs.length > 1 && (
            <div className="flex gap-3 sm:gap-5 w-full sm:w-auto overflow-x-auto">
              {visibleTabs.map(tab => (
                <button
                  key={tab.id}
                  onClick={() => openTab(tab.id)}
                  role="tab"
                  aria-selected={tab.id === 'add-products' ? showAddProductModal : activeTab === tab.id}
                  className="oi-tab px-0.5 pb-2 pt-1 text-[13px] sm:text-sm font-semibold whitespace-nowrap"
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {activeTab === 'products' && offersProducts && (
      <>
      {/* One flat toolbar: figures, actions, then search — instead of three separate boxes */}
      <div className="oi-panel min-w-0 p-2.5 sm:p-3 space-y-2.5">
        <div className="oi-summary-head">
          <div className="min-w-0">
            <span className="oi-summary-title">Inventory overview</span>
            <span className="oi-summary-subtitle ml-2 truncate">
              {stats.total ?? 0} products · {formatCurrency(Math.round(stats.totalValue || 0))} at cost
            </span>
          </div>
          <button
            type="button"
            className="oi-summary-toggle"
            onClick={toggleStatsCollapsed}
            aria-expanded={!statsCollapsed}
            aria-controls="admin-inventory-figures"
          >
            <span>{statsCollapsed ? 'Show overview' : 'Hide overview'}</span>
            <FiChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {!statsCollapsed && (
          <div id="admin-inventory-figures" className="oi-figs" aria-label="Inventory overview">
            <span className="oi-fig" style={{ '--dot': '#1f3260' }}>Products <b><CountUp value={stats.total} /></b> <span className="text-gray-400">(<CountUp value={stats.active} /> active)</span></span>
            <span className="oi-fig oi-fig-wide" style={{ '--dot': '#1f6f4a' }}>Stock value <b><CountUp value={stats.totalValue} format={(n) => formatCurrency(Math.round(n))} /></b> <span className="text-gray-400">at cost</span></span>
            <span className="oi-fig" style={{ '--dot': '#b8912f' }} title="Average profit as a percentage of cost">Avg margin <b>{stats.avgMargin === null || stats.avgMargin === undefined ? '—' : <><CountUp value={stats.avgMargin} decimals={1} />%</>}</b></span>
            <span className="oi-fig" style={{ '--dot': stats.lowStock > 0 ? '#b45f06' : '#9ca3af' }}>Low stock <b style={stats.lowStock > 0 ? { color: '#b45f06' } : undefined}><CountUp value={stats.lowStock} /></b></span>
            <span className="oi-fig" style={{ '--dot': stats.inactive > 0 ? '#7a1f2b' : '#9ca3af' }}>Inactive <b style={stats.inactive > 0 ? { color: '#7a1f2b' } : undefined}><CountUp value={stats.inactive} /></b></span>
            {expiryReady && (
              <>
                <span className="oi-fig" style={{ '--dot': expiryFigures.expiring > 0 ? '#9a3412' : '#9ca3af' }}>Expiring ≤30d <b style={expiryFigures.expiring > 0 ? { color: '#9a3412' } : undefined}><CountUp value={expiryFigures.expiring} /></b></span>
                <span className="oi-fig" style={{ '--dot': expiryFigures.offers > 0 ? '#b8912f' : '#9ca3af' }}>On offer <b><CountUp value={expiryFigures.offers} /></b></span>
              </>
            )}
          </div>
        )}

        <div className="grid min-w-0 grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <button
            onClick={() => {
              if (!isAdmin) {
                toast.error('❌ Admin access required to add products');
                return;
              }
              setShowAddProductModal(true);
            }}
            className={`${toolBtn} ${isAdmin ? 'oi-btn-primary' : toolBtnOff}`}
            title={!isAdmin ? 'Admin access required' : 'Add products: one at a time or a whole list at once'}
          >
            <FiPlus className="h-4 w-4 flex-shrink-0" />
            <span>Add products</span>
          </button>
          <input
            type="file"
            accept=".csv,.xlsx,.xls,.xlsm,.pdf"
            ref={fileInputRef}
            onChange={handleFileUpload}
            className="hidden"
          />
          <input
            type="file"
            accept="image/*"
            ref={quickPhotoInputRef}
            onChange={handleQuickPhotoChange}
            className="hidden"
          />
          <input
            type="file"
            accept="image/*"
            ref={newProductImageInputRef}
            onChange={(e) => {
              selectImageFile(e.target.files?.[0], (file) => { setNewProductImageFile(file); setNewProductImageUrl(null); }, setNewProductImagePreview);
              e.target.value = '';
            }}
            className="hidden"
          />
          <button
            onClick={() => {
              if (!isAdmin) {
                toast.error('❌ Admin access required to import products');
                return;
              }
              fileInputRef.current?.click();
            }}
            disabled={uploadingProducts}
            className={`${toolBtn} disabled:opacity-50 disabled:cursor-not-allowed ${isAdmin ? toolBtnOn : toolBtnOff}`}
            title={!isAdmin ? 'Admin access required' : 'Import products from a CSV, Excel, or PDF file'}
          >
            {uploadingProducts ? (
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-gray-600" />
            ) : (
              <FiUpload className="h-4 w-4 flex-shrink-0" />
            )}
            <span>{uploadingProducts ? 'Importing...' : 'Import'}</span>
          </button>
          <button
            onClick={() => setShowBarcodes(true)}
            title="Make barcodes for items that have none, and print them as a sheet"
            className={`${toolBtn} ${toolBtnOn}`}
          >
            <span aria-hidden="true">🏷️</span>
            <span>Barcodes</span>
          </button>
          {expiryReady && (
            <button
              onClick={() => setShowBatchOverview(true)}
              title="Batches, qualities & expiry dates"
              className={`${toolBtn} ${toolBtnOn}`}
            >
              <span aria-hidden="true">📦</span>
              <span>Batches{batchRows.length > 0 ? ` (${batchRows.length})` : ''}</span>
            </button>
          )}
          <select
            value=""
            onChange={(e) => { if (e.target.value) exportInventory(e.target.value); e.target.value = ''; }}
            title="Export current inventory"
            className={`${toolBtn} ${toolBtnOn}`}
          >
            <option value="">📤 Export</option>
            <option value="csv">Export as CSV</option>
            <option value="xlsx">Export as Excel</option>
            <option value="pdf">Export as PDF</option>
          </select>
          <button
            onClick={() => {
              if (!isAdmin) {
                toast.error('❌ Only Admins can update pricing');
                return;
              }
              setShowBulkPricing(!showBulkPricing);
            }}
            disabled={!isAdmin}
            className={`${toolBtn} ${isAdmin ? (showBulkPricing ? 'oi-btn-on' : toolBtnOn) : toolBtnOff}`}
          >
            <FiDollarSign className="h-4 w-4 flex-shrink-0" />
            <span>Bulk price</span>
          </button>
          <button
            onClick={() => {
              if (!isAdmin) {
                toast.error('❌ Only Admins can set stable prices');
                return;
              }
              setShowStablePricing(!showStablePricing);
            }}
            disabled={!isAdmin}
            title="Keep prices on the stable coin (ICEC-S) so inflation can't eat them"
            className={`${toolBtn} ${isAdmin ? (showStablePricing ? 'oi-btn-on' : toolBtnOn) : toolBtnOff}`}
          >
            <span aria-hidden="true">🪙</span>
            <span>Stable price</span>
            {unseenPriceChanges > 0 && (
              <span
                className="ml-0.5 rounded-full bg-red-600 px-1.5 text-[10px] font-bold leading-4 text-white"
                aria-label={`${unseenPriceChanges} new price changes`}
              >
                {unseenPriceChanges > 99 ? '99+' : unseenPriceChanges}
              </span>
            )}
          </button>
          <button
            onClick={() => {
              loadData().then(() => {
                toast.success('✅ Inventory synced from Admin Portal!');
              });
            }}
            disabled={refreshing}
            title="Refresh from the live POS data"
            className={`${toolBtn} ${toolBtnOn} col-span-2 sm:col-span-1 disabled:opacity-60`}
          >
            <FiRefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Syncing...' : 'Refresh'}</span>
          </button>
          <button
            onClick={deleteAllProducts}
            disabled={!isAdmin || refreshing || products.length === 0}
            title="Permanently delete all products for this supermarket"
            className={`${toolBtn} col-span-2 sm:col-span-1 ${isAdmin ? 'oi-btn-danger disabled:opacity-50' : toolBtnOff}`}
          >
            <FiTrash2 className="h-4 w-4" />
            <span>Delete all</span>
          </button>
        </div>

        {/* Bulk Pricing Section */}
        {showBulkPricing && isAdmin && (
          <div className="oi-expanded rounded p-4">
            <h3 className="font-bold oi-name mb-3">💰 Bulk Price Update (Admin Only)</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  Price Multiplier (e.g., 1.1 = +10%)
                </label>
                <input
                  type="number"
                  value={bulkPriceMultiplier}
                  onChange={(e) => setBulkPriceMultiplier(Math.max(0.1, parseFloat(e.target.value) || 1))}
                  min="0.1"
                  step="0.05"
                  className="w-full px-3 py-2 border-2 border-purple-300 rounded-lg focus:outline-none"
                />
              </div>
              <div className="flex flex-col justify-end gap-1">
                <button
                  onClick={applyBulkPricing}
                  className="flex-1 bg-green-500 text-white px-4 py-2 rounded-lg hover:bg-green-600 transition-colors font-semibold"
                >
                  ✅ Apply to {filteredProducts.filter(p => stableMap[p.id] === undefined).length} products
                </button>
                {filteredProducts.some(p => stableMap[p.id] !== undefined) && (
                  <p className="mt-1 text-xs text-gray-600">
                    {filteredProducts.filter(p => stableMap[p.id] !== undefined).length} on the stable coin are skipped — their price follows ICEC-S.
                  </p>
                )}
              </div>
              <div className="flex items-end">
                <button
                  onClick={() => setShowBulkPricing(false)}
                  className="w-full bg-gray-400 text-white px-4 py-2 rounded-lg hover:bg-gray-500 transition-colors font-semibold"
                >
                  ✕ Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Stable price: keep products on the stable coin, and see every shilling change it causes */}
        {showStablePricing && isAdmin && (
          <StablePricePanel
            kind="product"
            scopeId={supermarketId}
            onChanged={loadData}
            onUnseenChange={setUnseenPriceChanges}
            onClose={() => setShowStablePricing(false)}
          />
        )}

        {/* Search and filters */}
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-row">
          <div className="relative col-span-2 flex-1">
            <FiSearch className="absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search products..."
              className="w-full pl-8 pr-3 py-2 text-sm oi-input rounded"
            />
          </div>

          <select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value)}
            className="col-span-2 w-full sm:w-auto px-2 sm:px-3 py-2 text-sm oi-input rounded"
          >
            <option value="all">All Categories</option>
            {categories && categories.length > 0 ? (
              categories.map(cat => (
                <option key={cat.id} value={cat.id}>{cat.name}</option>
              ))
            ) : (
              <option disabled>No categories available</option>
            )}
          </select>

          {expiryReady && (
            <select
              value={filterExpiry}
              onChange={(e) => setFilterExpiry(e.target.value)}
              aria-label="Filter by expiry"
              className="w-full sm:w-auto min-w-0 px-2 sm:px-3 py-2 text-sm oi-input rounded"
            >
              <option value="all">Any expiry</option>
              <option value="expired">Expired</option>
              <option value="week">Expires within 7 days</option>
              <option value="month">Expires within 30 days</option>
              <option value="offer">On reduced price</option>
            </select>
          )}

          <select
            value={sortField}
            onChange={(e) => setSortField(e.target.value)}
            className="w-full sm:w-auto min-w-0 px-2 sm:px-3 py-2 text-sm oi-input rounded"
          >
            <option value="name">Sort by Name</option>
            {expiryReady && <option value="expiry">Sort by Expiry</option>}
            <option value="margin">Sort by Margin</option>
            <option value="stock">Sort by Stock</option>
            <option value="price">Sort by Price</option>
          </select>
        </div>

        <p className="border-t border-gray-200/60 pt-2 text-xs text-gray-500">
          Showing <span className="font-semibold text-gray-800">{filteredProducts.length}</span> of <span className="font-semibold text-gray-800">{products.length}</span> products
        </p>
      </div>

      <ExpiryClearancePanel
        products={products}
        isAdmin={isAdmin}
        ready={expiryReady}
        formatCurrency={formatCurrency}
        onChanged={refreshProductPricing}
        batchesByProduct={groupBatchesByProduct(batchRows)}
        onOpenBatches={(product) => setBatchProductId(product.id)}
      />

      {/* Products with the same name and different barcodes, listed automatically, each with its own photo */}
      <ProductFamiliesPanel
        products={products}
        isAdmin={isAdmin}
        formatCurrency={formatCurrency}
        onPickPhoto={openQuickPhotoPicker}
        uploadingPhotoId={uploadingQuickPhotoId}
        onAddFlavors={setFlavorsFor}
      />

      {showBatchOverview && (
        <BatchOverviewModal
          products={products}
          batchesByProduct={groupBatchesByProduct(batchRows)}
          onOpenProduct={(product) => setBatchProductId(product.id)}
          onClose={() => setShowBatchOverview(false)}
        />
      )}

      {batchProductId && (() => {
        const batchProduct = products.find(p => p.id === batchProductId);
        return batchProduct ? (
          <ProductBatchManager
            product={batchProduct}
            batches={groupBatchesByProduct(batchRows)[batchProductId] || []}
            isAdmin={isAdmin}
            onClose={() => setBatchProductId(null)}
            onChanged={refreshAfterBatchChange}
          />
        ) : null;
      })()}

      {/* Products List — a div-based (not <table>) layout so rows genuinely
          restack into cards on small phones instead of squeezing table
          columns or relying on horizontal scroll. */}
      <div className="oi-list">
        {/* Column header — only makes sense once there's room for a row */}
        <div className="oi-thead hidden sm:flex items-center gap-3 px-4 py-2">
          <div className="flex-1 font-semibold uppercase tracking-wider text-[11px]">Product</div>
          <div className="w-24 text-center font-semibold uppercase tracking-wider text-[11px]">Stock</div>
          <div className="w-36 text-center font-semibold uppercase tracking-wider text-[11px]">Actions</div>
        </div>

        <div className="divide-y divide-[#e7dfcc]">
          {filteredProducts.map((product, rowIndex) => {
            if (editingId === product.id) {
              // EDIT MODE
              return (
                <div key={product.id} className="bg-blue-50 p-3 md:p-4 space-y-3 md:space-y-4">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setImagePickerTarget({ kind: 'edit', query: editValues.name || '' })}
                      className="w-14 h-14 md:w-16 md:h-16 rounded-lg bg-white border-2 border-dashed border-blue-300 flex items-center justify-center overflow-hidden flex-shrink-0"
                    >
                      {editImagePreview ? (
                        <img src={editImagePreview} alt="Preview" className="w-full h-full object-cover" />
                      ) : (
                        <FiImage className="h-5 w-5 text-blue-400" />
                      )}
                    </button>
                    <input
                      ref={editImageInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => selectImageFile(e.target.files?.[0], (file) => { setEditImageFile(file); setEditImageUrl(null); }, setEditImagePreview)}
                    />
                    <div>
                      <button
                        type="button"
                        onClick={() => setImagePickerTarget({ kind: 'edit', query: editValues.name || '' })}
                        disabled={uploadingEditImage}
                        className="text-xs md:text-sm font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50"
                      >
                        {uploadingEditImage ? 'Uploading…' : editImagePreview ? 'Change photo' : 'Add photo'}
                      </button>
                      <p className="text-[11px] text-gray-500">Optional — shown to customers</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-6 gap-2 md:gap-4">
                    <div className="col-span-2 lg:col-span-2">
                      <label className="block text-xs md:text-sm font-semibold text-gray-700 mb-1">Product Name</label>
                      <input type="text" value={editValues.name} onChange={(e) => setEditValues({ ...editValues, name: e.target.value })} className="w-full px-2 md:px-3 py-2 border-2 border-blue-300 rounded-lg focus:outline-none focus:border-blue-500 text-sm" placeholder="Product name" />
                    </div>
                    <div className="col-span-2 sm:col-span-1">
                      <label className="block text-xs md:text-sm font-semibold text-gray-700 mb-1">SKU</label>
                      <input type="text" value={editValues.sku} onChange={(e) => setEditValues({ ...editValues, sku: e.target.value })} className="w-full px-2 md:px-3 py-2 border-2 border-blue-300 rounded-lg focus:outline-none focus:border-blue-500 text-sm" placeholder="SKU" />
                    </div>
                    <div className="col-span-2 sm:col-span-1">
                      <label className="block text-xs md:text-sm font-semibold text-gray-700 mb-1">Barcode</label>
                      <div className="flex gap-1">
                        <input type="text" inputMode="numeric" value={editValues.barcode} onChange={(e) => setEditValues({ ...editValues, barcode: e.target.value })} className="w-full min-w-0 px-2 md:px-3 py-2 border-2 border-blue-300 rounded-lg focus:outline-none focus:border-blue-500 text-sm font-mono" placeholder="Barcode" />
                        {isPlaceholderBarcode(editValues.barcode) && (
                          <button type="button" onClick={() => setEditValues({ ...editValues, barcode: generateBarcodeFor() })} title="No readable barcode: make one, then print it from Barcodes" className="px-2.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700">
                            <FiZap className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs md:text-sm font-semibold text-gray-700 mb-1">Cost Price</label>
                      <input type="number" value={editValues.cost_price} onChange={(e) => setEditValues({ ...editValues, cost_price: parseFloat(e.target.value) || 0 })} className="w-full px-2 md:px-3 py-2 border-2 border-orange-300 rounded-lg focus:outline-none focus:border-orange-500 text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs md:text-sm font-semibold text-gray-700 mb-1">Wholesale Price</label>
                      <input type="number" value={editValues.wholesale_price} onChange={(e) => setEditValues({ ...editValues, ...withWholesalePrice(editValues, e.target.value) })} className="w-full px-2 md:px-3 py-2 border-2 border-purple-300 rounded-lg focus:outline-none focus:border-purple-500 text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs md:text-sm font-semibold text-gray-700 mb-1">Wholesale Discount %</label>
                      <input type="number" min="0" max="100" step="0.01" value={editValues.wholesale_discount_percent} onChange={(e) => setEditValues({ ...editValues, ...withDiscountPercent(editValues, e.target.value) })} className="w-full px-2 md:px-3 py-2 border-2 border-purple-300 rounded-lg focus:outline-none focus:border-purple-500 text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs md:text-sm font-semibold text-gray-700 mb-1">POS Selling Price</label>
                      <input type="number" value={editValues.selling_price} disabled={stableMap[product.id] !== undefined} title={stableMap[product.id] !== undefined ? 'Priced on the stable coin — change it in Stable price' : undefined} onChange={(e) => setEditValues({ ...editValues, ...withSellingPrice(editValues, e.target.value) })} className="w-full px-2 md:px-3 py-2 border-2 border-green-300 rounded-lg focus:outline-none focus:border-green-500 text-sm disabled:opacity-60 disabled:cursor-not-allowed" />
                      {stableMap[product.id] !== undefined && (
                        <p className="mt-1 text-[11px] text-gray-600">On the stable coin ({stableMap[product.id]} ICEC-S) — follows ICEC-S. Change it in Stable price.</p>
                      )}
                      {isOnClearance(product) && (
                        <p className="mt-1 text-[10px] text-amber-700">Reduced from {formatCurrency(product.clearance_original_price)}. Changing it ends the offer.</p>
                      )}
                    </div>
                    <div>
                      <label className="block text-xs md:text-sm font-semibold text-gray-700 mb-1">Quantity</label>
                      <input type="number" min="0" step="1" value={editValues.current_stock} onChange={(e) => setEditValues({ ...editValues, current_stock: e.target.value })} className="w-full px-2 md:px-3 py-2 border-2 border-blue-300 rounded-lg focus:outline-none focus:border-blue-500 text-sm" />
                      <p className="mt-1 text-[10px] text-gray-500">Admin override; automatic updates continue.</p>
                    </div>
                    {expiryReady && (
                      <div>
                        <label className="block text-xs md:text-sm font-semibold text-gray-700 mb-1">Expiry Date</label>
                        <input type="date" value={editValues.expiry_date || ''} onChange={(e) => setEditValues({ ...editValues, expiry_date: e.target.value })} className="w-full px-2 md:px-3 py-2 border-2 border-red-300 rounded-lg focus:outline-none focus:border-red-500 text-sm" />
                        {isOnClearance(product) ? (
                          <p className="mt-1 text-[10px] text-amber-700">On a reduced price. A new expiry date means new stock and ends the offer.</p>
                        ) : (
                          <p className="mt-1 text-[10px] text-gray-500">Optional. Expired stock cannot be sold.</p>
                        )}
                      </div>
                    )}
                    <div>
                      <label className="block text-xs md:text-sm font-semibold text-gray-700 mb-1">Accepted Supplier Price</label>
                      <input type="number" value={editValues.accepted_supplier_price} onChange={(e) => setEditValues({ ...editValues, accepted_supplier_price: parseFloat(e.target.value) || 0 })} className="w-full px-2 md:px-3 py-2 border-2 border-cyan-300 rounded-lg focus:outline-none focus:border-cyan-500 text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs md:text-sm font-semibold text-gray-700 mb-1">Order Price Source</label>
                      <select value={editValues.purchasing_price_source} onChange={(e) => setEditValues({ ...editValues, purchasing_price_source: e.target.value })} className="w-full px-2 md:px-3 py-2 border-2 border-cyan-300 rounded-lg text-sm">
                        <option value="admin">Admin wholesale price</option>
                        <option value="supplier">Accepted supplier price</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs md:text-sm font-semibold text-gray-700 mb-1">Tax Rate %</label>
                      <input type="number" value={editValues.tax_rate} onChange={(e) => setEditValues({ ...editValues, tax_rate: parseFloat(e.target.value) || 0 })} className="w-full px-2 md:px-3 py-2 border-2 border-yellow-300 rounded-lg focus:outline-none focus:border-yellow-500 text-sm" />
                      <label className="block text-xs font-semibold text-yellow-800 mt-2">Selling price tax mode</label>
                      <select value={editValues.tax_included == null ? '' : String(editValues.tax_included)} onChange={(e) => setEditValues({ ...editValues, tax_included: e.target.value === '' ? null : e.target.value === 'true' })} className="w-full px-2 md:px-3 py-2 border-2 border-yellow-300 rounded-lg focus:outline-none focus:border-yellow-500 text-sm">
                        <option value="">Use store default</option>
                        <option value="true">Tax included in price</option>
                        <option value="false">Add tax at checkout</option>
                      </select>
                    </div>
                  </div>
                  <div className="mt-3">
                    <ProductFlavorsEditor
                      rows={editFlavorRows}
                      onRowsChange={setEditFlavorRows}
                      sharedName={editFlavorSharedName ?? familyName(editValues.name)}
                      onSharedNameChange={setEditFlavorSharedName}
                      mainBarcode={editValues.barcode}
                      products={products}
                      basePrice={editValues.selling_price}
                      generateBarcode={generateBarcodeFor}
                    />
                  </div>
                  <div className="flex gap-2 mt-3">
                    <button onClick={() => saveEdit(product.id)} className="flex-1 bg-green-500 text-white px-3 md:px-4 py-2.5 rounded-lg hover:bg-green-600 transition-colors font-semibold flex items-center justify-center gap-2 text-sm md:text-base">
                      <FiSave className="h-4 w-4" />
                      <span>Save</span>
                    </button>
                    <button onClick={cancelEdit} className="flex-1 bg-gray-400 text-white px-3 md:px-4 py-2.5 rounded-lg hover:bg-gray-500 transition-colors font-semibold flex items-center justify-center gap-2 text-sm md:text-base">
                      <FiX className="h-4 w-4" />
                      Cancel
                    </button>
                  </div>
                </div>
              );
            }

            if (expandedId === product.id) {
              // EXPANDED VIEW
              return (
                <div key={product.id} className="oi-expanded p-3 md:p-4 space-y-3">
                  <div className="flex items-center justify-between mb-1">
                    <h3 className="font-bold text-sm md:text-base text-gray-800">{product.name}</h3>
                    <button onClick={() => setExpandedId(null)} className="text-blue-600 hover:text-blue-800 font-bold text-lg px-2 -mr-2" title="Collapse">▼</button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 md:gap-3">
                    <div className="oi-card p-2">
                      <p className="text-xs font-semibold text-gray-600">COST</p>
                      <p className="text-sm md:text-base font-bold text-orange-600">{formatCurrency(product.cost_price)}</p>
                    </div>
                    <div className="oi-card p-2">
                      <p className="text-xs font-semibold text-gray-600">WHOLESALE</p>
                      <p className="text-sm md:text-base font-bold text-purple-600">{formatCurrency(product.wholesale_price)}</p>
                    </div>
                    <div className="oi-card p-2">
                      <p className="text-xs font-semibold text-gray-600">POS SELLING</p>
                      <p className="text-sm md:text-base font-bold text-green-600">{formatCurrency(product.selling_price)}</p>
                      {stableMap[product.id] !== undefined && (
                        <span
                          className="oi-pill-ok mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                          title="Priced on the stable coin (ICEC-S); the UGX price follows it"
                        >
                          {stableMap[product.id]} ICEC-S
                        </span>
                      )}
                    </div>
                    {expiryReady && (
                      <div className="oi-card p-2">
                        <p className="text-xs font-semibold text-gray-600">EXPIRY</p>
                        {product.expiry_date ? (
                          <>
                            <p className="text-sm md:text-base font-bold text-red-700">{formatExpiryDate(product.expiry_date)}</p>
                            <p className="text-[11px] text-gray-500">{getExpiryStatus(product.expiry_date).label}</p>
                          </>
                        ) : (
                          <p className="text-sm text-gray-400">Not set</p>
                        )}
                      </div>
                    )}
                    {isOnClearance(product) && (
                      <div className="oi-card p-2">
                        <p className="text-xs font-semibold text-gray-600">WAS (−{clearanceDiscountPercent(product)}%)</p>
                        <p className="text-sm md:text-base font-bold text-gray-500 line-through">{formatCurrency(product.clearance_original_price)}</p>
                      </div>
                    )}
                    <div className="oi-card p-2">
                      <p className="text-xs font-semibold text-gray-600">MARGIN</p>
                      <p className="text-sm md:text-base font-bold text-purple-600">{calculateMargin(product.cost_price, product.selling_price)}%</p>
                    </div>
                    <div className="oi-card p-2">
                      <p className="text-xs font-semibold text-gray-600">TAX</p>
                      <p className="text-sm md:text-base font-bold text-yellow-600">{product.tax_rate || 18}%</p>
                    </div>
                    <div className="oi-card p-2">
                      <p className="text-xs font-semibold text-gray-600">MIN/RO</p>
                      <p className="text-sm md:text-base font-bold text-gray-700">{inventoryMap[product.id]?.minimum_stock || 10}/{inventoryMap[product.id]?.reorder_point || 20}</p>
                    </div>
                    <div className="oi-card p-2">
                      <p className="text-xs font-semibold text-gray-600">SKU</p>
                      <p className="text-xs md:text-sm font-mono text-gray-700 truncate">{product.sku || 'N/A'}</p>
                    </div>
                  </div>
                  <div className="flex gap-2 pt-1">
                    <button onClick={() => startEdit(product)} disabled={!isAdmin} className={`flex-1 px-3 py-2 rounded-lg text-sm font-semibold flex items-center justify-center gap-1.5 ${ isAdmin ? 'oi-btn oi-btn-ghost border' : 'bg-gray-100 text-gray-400 cursor-not-allowed' }`}>
                      <FiEdit className="h-3.5 w-3.5" /> Edit
                    </button>
                    <button onClick={() => setFlavorsFor(product)} disabled={!isAdmin} title="Add flavors, each with its own barcode" className={`flex-1 px-3 py-2 rounded-lg text-sm font-semibold ${ isAdmin ? 'oi-btn oi-btn-ghost border' : 'bg-gray-100 text-gray-400 cursor-not-allowed' }`}>
                      🍹 Flavors
                    </button>
                    <button onClick={() => toggleProductStatus(product)} disabled={!isAdmin} className={`flex-1 px-3 py-2 rounded-lg text-sm font-semibold ${ product.is_active ? isAdmin ? 'bg-green-100 text-green-700 hover:bg-green-200' : 'bg-green-100 text-green-700 opacity-60' : isAdmin ? 'bg-red-100 text-red-700 hover:bg-red-200' : 'bg-red-100 text-red-700 opacity-60' }`}>
                      {product.is_active ? '✅ Active' : '❌ Inactive'}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteProduct(product)}
                      disabled={!isAdmin || deletingProductId === product.id}
                      title="Permanently delete this product"
                      className="flex-1 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <FiTrash2 className="mr-1 inline h-3.5 w-3.5" />
                      {deletingProductId === product.id ? 'Deleting…' : 'Delete'}
                    </button>
                  </div>
                </div>
              );
            }

            // COMPACT VIEW — stacks into a card on mobile, single row from sm: up
            const invData = inventoryMap[product.id];
            const qty = invData ? (invData.quantity || 0) : 0;
            const minStock = invData ? (invData.minimum_stock || 10) : 10;
            const isLow = qty < minStock && qty > 0;
            const isOutOfStock = qty === 0;
            const expiry = getExpiryStatus(product.expiry_date);

            return (
              <div
                key={product.id}
                onClick={() => setExpandedId(product.id)}
                style={{ '--i': Math.min(rowIndex, 12) }}
                className="oi-row flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 px-3 sm:px-4 py-3 cursor-pointer"
              >
                {/* Photo + name/SKU — always a single row, even on mobile */}
                <div className="flex items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); if (isAdmin) openQuickPhotoPicker(product.id); }}
                    title={isAdmin ? 'Tap to add/change photo' : 'Product photo'}
                    className="relative flex-shrink-0 w-11 h-11 sm:w-10 sm:h-10 rounded-lg overflow-hidden group oi-avatar"
                  >
                    {product.images?.[0] ? (
                      <img src={product.images[0]} alt={product.name} className="w-full h-full object-cover" />
                    ) : (
                      (() => {
                        const { gradient, initials } = productAvatar(product.name);
                        return (
                          <span className={`w-full h-full flex items-center justify-center bg-gradient-to-br ${gradient} text-white text-xs font-bold`}>
                            {initials}
                          </span>
                        );
                      })()
                    )}
                    {isAdmin && (
                      <span className="absolute inset-0 bg-black/0 group-hover:bg-black/40 flex items-center justify-center transition-colors">
                        <FiCamera className="h-3.5 w-3.5 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                      </span>
                    )}
                    {uploadingQuickPhotoId === product.id && (
                      <span className="absolute inset-0 bg-black/50 flex items-center justify-center">
                        <span className="h-3.5 w-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      </span>
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="font-bold oi-name text-sm sm:text-base truncate">{product.name}</p>
                    <p className="text-xs text-gray-600 truncate">SKU: {product.sku || 'N/A'}</p>
                    {expiryReady && (expiry.key !== 'none' || isOnClearance(product)) && (
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {expiry.key !== 'none' && (
                          <span
                            title={`Expires ${formatExpiryDate(product.expiry_date)}`}
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap ${
                              { expired: 'oi-pill-out', critical: 'oi-pill-crit', soon: 'oi-pill-low', ok: 'oi-pill-ok' }[expiry.key]
                            }`}
                          >
                            ⏳ {expiry.key === 'ok' ? formatExpiryDate(product.expiry_date) : expiry.label}
                          </span>
                        )}
                        {isOnClearance(product) && (
                          <span className="oi-pill-offer px-1.5 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap">
                            🏷️ −{clearanceDiscountPercent(product)}% · {formatCurrency(product.selling_price)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <span className="text-gray-300 flex-shrink-0 sm:hidden">▶</span>
                </div>

                {/* Stock + actions — full-width row on mobile, fixed-width columns from sm: up */}
                <div className="flex items-center justify-between sm:justify-center sm:w-24 flex-shrink-0">
                  <span className="text-[11px] text-gray-400 sm:hidden">Stock</span>
                  <span className={`inline-block px-2.5 sm:px-3 py-1 rounded-full font-bold text-xs sm:text-sm whitespace-nowrap ${
                    isOutOfStock ? 'oi-pill-out' : isLow ? 'oi-pill-low' : 'oi-pill-ok'
                  }`}>
                    {qty} {isOutOfStock && '❌'} {isLow && '⚠️'}
                  </span>
                </div>

                <div className="grid min-w-0 grid-cols-2 gap-2 sm:flex sm:w-[22rem] sm:flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                  <button onClick={() => startEdit(product)} disabled={!isAdmin} className={`min-w-0 flex-1 px-2 py-2 sm:py-1.5 rounded text-xs sm:text-sm font-semibold ${ isAdmin ? 'oi-btn oi-btn-ghost border' : 'bg-gray-100 text-gray-400 cursor-not-allowed' }`}>
                    <FiEdit className="h-3 w-3 inline mr-1" />
                    Edit
                  </button>
                  {expiryReady && (
                    <button onClick={() => setBatchProductId(product.id)} title="Batches, qualities & expiry dates" className="min-w-0 flex-1 px-2 py-2 sm:py-1.5 rounded text-xs sm:text-sm font-semibold oi-btn oi-btn-ghost border whitespace-nowrap">
                      📦 Batches
                    </button>
                  )}
                  <button onClick={() => toggleProductStatus(product)} disabled={!isAdmin} className={`min-w-0 flex-1 px-2 py-2 sm:py-1.5 rounded text-xs sm:text-sm font-semibold ${ product.is_active ? isAdmin ? 'bg-green-100 text-green-700 hover:bg-green-200' : 'bg-green-100 text-green-700 opacity-60' : isAdmin ? 'bg-red-100 text-red-700 hover:bg-red-200' : 'bg-red-100 text-red-700 opacity-60' }`}>
                    {product.is_active ? '✅' : '❌'}
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteProduct(product)}
                    disabled={!isAdmin || deletingProductId === product.id}
                    title="Permanently delete this product"
                    className="min-w-0 flex-1 rounded bg-red-50 px-2 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50 sm:py-1.5 sm:text-sm"
                  >
                    <FiTrash2 className="mr-1 inline h-3 w-3" />
                    {deletingProductId === product.id ? 'Deleting…' : 'Delete'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {filteredProducts.length === 0 && (
        <div className="oi-list oi-empty p-8 text-center">
          <FiBox className="h-10 w-10 text-[#b8912f] mx-auto mb-3" />
          {products.length === 0 ? (
            <>
              <p className="text-gray-800 font-semibold">Your shop has no products yet</p>
              <p className="text-sm text-gray-500 mt-1">No scanner needed: type a name and a price and you are selling.</p>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setShowAddProductModal(true)}
                  className={`${toolBtn} oi-btn-primary mt-4 mx-auto`}
                >
                  <FiPlus className="h-4 w-4 flex-shrink-0" />
                  <span>Add your first products</span>
                </button>
              )}
            </>
          ) : (
            <>
              <p className="text-gray-800 font-semibold">No products found</p>
              <p className="text-sm text-gray-500 mt-1">Try adjusting your search filters</p>
            </>
          )}
        </div>
      )}
      </>
      )}

      {activeTab === 'services' && offersServices && (
        <div className="oi-list p-3 sm:p-4 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className="text-base font-bold text-gray-800">🧾 Services</h3>
              <p className="text-sm text-gray-500">
                service_item products — no stock to track. Mark one "bookable" to let customers reserve a time slot from the Bookings tab.
              </p>
            </div>
            <button
              onClick={() => setShowAddServiceModal(true)}
              disabled={!isAdmin}
              className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 ${
                isAdmin ? 'bg-blue-600 text-white hover:bg-blue-700' : 'bg-gray-300 text-gray-600 cursor-not-allowed'
              }`}
            >
              <FiPlus className="h-4 w-4" /> Add Service
            </button>
          </div>

          {loadingServices && <p className="text-sm text-gray-400">Loading services…</p>}
          {!loadingServices && services.length === 0 && (
            <div className="bg-blue-50 border-2 border-blue-200 rounded-lg p-8 text-center">
              <p className="text-blue-800 font-semibold">No services yet</p>
              <p className="text-sm text-blue-600 mt-1">Add one, or switch a product's POS inventory mode to "Service item".</p>
            </div>
          )}

          <div className="space-y-2">
            {services.map(svc => (
              <div key={svc.id} className="flex flex-wrap items-center justify-between gap-3 border border-gray-100 rounded-lg p-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => isAdmin && setEditingServiceTarget({ id: svc.id, openPhotoPicker: true })}
                    disabled={!isAdmin}
                    title={isAdmin ? 'Tap to add/change photo' : 'Service photo'}
                    aria-label={isAdmin ? `Add or change photo for ${svc.name}` : `${svc.name} photo`}
                    className="relative flex-shrink-0 w-12 h-12 rounded-lg overflow-hidden group"
                  >
                    {serviceCoverImage(svc) ? (
                      <img src={serviceCoverImage(svc)} alt={svc.name} className="w-full h-full object-cover" />
                    ) : (
                      (() => {
                        const { gradient, initials } = productAvatar(svc.name);
                        return (
                          <span className={`w-full h-full flex items-center justify-center bg-gradient-to-br ${gradient} text-white text-xs font-bold`}>
                            {initials}
                          </span>
                        );
                      })()
                    )}
                    {isAdmin && (
                      <span className={`absolute inset-0 flex items-center justify-center transition-colors ${serviceCoverImage(svc) ? 'bg-black/0 group-hover:bg-black/40' : 'bg-black/30'}`}>
                        <FiCamera className={`h-4 w-4 text-white transition-opacity ${serviceCoverImage(svc) ? 'opacity-0 group-hover:opacity-100' : 'opacity-100'}`} />
                      </span>
                    )}
                    {svc.images?.length > 1 && (
                      <span className="absolute bottom-0 right-0 rounded-tl bg-black/60 px-1 text-[9px] font-semibold text-white">
                        {svc.images.length}
                      </span>
                    )}
                  </button>
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-800 truncate">{svc.name}</p>
                    {svc.description && <p className="text-xs text-gray-400 truncate">{svc.description}</p>}
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setEditingServiceTarget({ id: svc.id, openPhotoPicker: false })}
                        className="mt-0.5 inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
                      >
                        <FiEdit2 className="h-3 w-3" /> Edit details &amp; photos
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-gray-400">UGX</span>
                      <input
                        key={`from-${svc.id}-${svc.selling_price}`}
                        type="number"
                        min="0"
                        aria-label={`${svc.name} price (from)`}
                        title="Lowest price. Set 0 to show 'Ask for a quote'."
                        defaultValue={svc.selling_price || svc.price || 0}
                        disabled={!isAdmin}
                        onBlur={(e) => updateServicePrice(svc.id, e.target.value, e.target)}
                        className="w-24 text-sm border border-gray-300 rounded-lg px-2 py-1 disabled:bg-gray-100"
                      />
                      <span className="text-xs text-gray-400">to</span>
                      <input
                        key={`to-${svc.id}-${svc.price_max ?? ''}`}
                        type="number"
                        min="0"
                        placeholder="optional"
                        aria-label={`${svc.name} highest price (optional)`}
                        title="Highest price, for a price range. Leave empty for a single price."
                        defaultValue={svc.price_max ?? ''}
                        disabled={!isAdmin}
                        onBlur={(e) => updateServicePriceMax(svc.id, e.target.value, e.target)}
                        className="w-24 text-sm border border-gray-300 rounded-lg px-2 py-1 disabled:bg-gray-100"
                      />
                    </div>
                    <span className="text-[11px] text-gray-400">Customers see: {servicePriceLabel(svc)}</span>
                  </div>
                  <label className="flex items-center gap-1 text-xs text-gray-600">
                    <input
                      type="checkbox"
                      checked={!!svc.is_bookable}
                      disabled={!isAdmin}
                      onChange={() => toggleServiceField(svc.id, 'is_bookable', svc.is_bookable)}
                    />
                    📅 Bookable
                  </label>
                  <BookingTypePicker
                    variant="chips"
                    value={svc.booking_type || 'slot'}
                    disabled={!isAdmin || !svc.is_bookable}
                    onChange={(id) => updateServiceBookingType(svc.id, id)}
                  />
                  {svc.is_bookable && (
                    <button
                      onClick={() => {
                        setFocusBookingServiceId(svc.id);
                        setActiveTab('bookings');
                      }}
                      className="px-2 py-1 rounded text-xs font-semibold bg-blue-50 text-blue-700 hover:bg-blue-100"
                      title="Set hours/tickets/rooms available for this service"
                    >
                      ⚙️ Configure booking →
                    </button>
                  )}
                  <button
                    onClick={() => toggleServiceField(svc.id, 'is_active', svc.is_active)}
                    disabled={!isAdmin}
                    className={`px-2 py-1 rounded text-xs font-semibold ${
                      svc.is_active ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                    } ${!isAdmin ? 'opacity-60 cursor-not-allowed' : ''}`}
                  >
                    {svc.is_active ? '✅ Active' : '❌ Inactive'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'bookings' && offersServices && (
        <BookingsPanel
          supermarketId={supermarketId}
          staffIdentity={{ userId: currentUserProfile?.id, name: currentUserProfile?.full_name || 'Admin' }}
          focusServiceId={focusBookingServiceId}
        />
      )}

      {showAddServiceModal && (
        <AddProductModal
          isOpen={showAddServiceModal}
          onClose={() => setShowAddServiceModal(false)}
          onProductAdded={() => {
            setShowAddServiceModal(false);
            loadServices();
          }}
          prefilledData={{ inventory_mode: 'service_item' }}
        />
      )}

      {editingServiceTarget && services.some(s => s.id === editingServiceTarget.id) && (
        <ServiceEditModal
          key={editingServiceTarget.id}
          service={services.find(s => s.id === editingServiceTarget.id)}
          openPhotoPicker={editingServiceTarget.openPhotoPicker}
          onClose={() => setEditingServiceTarget(null)}
          onChange={(patch) => setServices(prev => prev.map(s => (s.id === editingServiceTarget.id ? { ...s, ...patch } : s)))}
        />
      )}

      {imagePickerTarget && (
        <ProductPhotoSource
          initialQuery={imagePickerTarget.query}
          onClose={() => setImagePickerTarget(null)}
          onSelect={handleExistingPhotoPicked}
          onUploadNew={handleUploadNewPhoto}
        />
      )}

      {/* Add Products: a full-screen page over the whole dashboard (inline, so the scanner and photo picker open above it) */}
      {showAddProductModal && (
        <AddProductPage
          storeName={storeName}
          supermarketId={supermarketId}
          businessType={businessType}
          product={newProduct}
          setProduct={setNewProduct}
          errors={addErrors}
          clearError={clearAddError}
          nameRef={addNameRef}
          stock={newProductStock}
          setStock={setNewProductStock}
          categories={categories}
          products={products}
          photoPreview={newProductImagePreview}
          onPickPhoto={() => setImagePickerTarget({ kind: 'new', query: newProduct.name || '' })}
          barcodeLocked={Boolean(newlyRegisteredProductId)}
          registering={registeringBarcode}
          onScan={() => setShowBarcodeScanner(true)}
          onGenerateBarcode={() => setNewProduct(previous => ({ ...previous, barcode: generateBarcodeFor() }))}
          flavorRows={flavorRows}
          setFlavorRows={setFlavorRows}
          flavorSharedName={flavorSharedName}
          setFlavorSharedName={setFlavorSharedName}
          generateBarcode={generateBarcodeFor}
          offersWholesale={offersWholesale}
          addedThisVisit={addedThisVisit}
          saving={savingNew}
          onSave={saveNewProduct}
          onQuickSave={saveQuickProducts}
          onUseExistingProduct={useExistingStoreProduct}
          onClose={closeAddProductWindow}
        />
      )}

      {/* Barcodes: generate for items that have none, and print the sheet */}
      {showBarcodes && (
        <BarcodeLabelsModal
          products={products}
          categories={categories}
          supermarketId={supermarketId}
          storeName={storeName}
          isAdmin={isAdmin}
          formatCurrency={formatCurrency}
          onClose={() => setShowBarcodes(false)}
          onBarcodesAssigned={applyAssignedBarcodes}
        />
      )}

      {/* Add flavors to an existing product */}
      {flavorsFor && (
        <ProductFlavorsModal
          product={flavorsFor}
          products={products}
          storeName={storeName}
          uploadPhoto={uploadProductPhoto}
          generateBarcode={generateBarcodeFor}
          onClose={() => setFlavorsFor(null)}
          onCreated={(created) => {
            setProducts(previous => [...previous, ...created]);
            setFilteredProducts(previous => [...previous, ...created]);
          }}
        />
      )}

      {/* Barcode Scanner Modal */}
      {showBarcodeScanner && (
        <DualScannerInterface
          onBarcodeScanned={handleBarcodeScanned}
          onClose={() => setShowBarcodeScanner(false)}
          context="admin"
          autoCloseDelay={1500}
        />
      )}
    </div>
  );
};

export default OrderInventoryPOSControl;

import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  FiUser, FiShoppingBag, FiPackage, FiTruck, FiTrendingUp, 
  FiZap, FiAward, FiBell, FiSettings, FiLogOut, FiSearch,
  FiCreditCard, FiShield, FiMessageCircle, FiCalendar, 
  FiMapPin, FiClock, FiUsers, FiShare2, FiEye, FiThumbsUp,
  FiGrid, FiList, FiChevronRight, FiPlus, FiMinus, FiRefreshCw, FiMaximize2, FiMinimize2,
  FiDollarSign, FiTarget, FiAlertCircle, FiAlertTriangle, FiCheckCircle, FiEdit,
  FiDownload, FiUpload, FiPrinter, FiMail, FiStar, FiHeart,
  FiShoppingCart, FiTag, FiHash, FiImage, FiInfo, FiHelpCircle,
  FiBarChart, FiPieChart, FiActivity, FiGift, FiNavigation, 
  FiX, FiXCircle, FiCheck, FiPercent, FiPhone, FiWifi, FiGlobe, FiCamera,
  FiMenu, FiSun, FiMoon
} from 'react-icons/fi';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  BarChart, Bar, PieChart, Pie, Cell, AreaChart, Area, Legend
} from 'recharts';
import { toast } from 'react-toastify';
import DualScannerInterface from '../components/DualScannerInterface';
import ProductInventoryInterface from '../components/ProductInventoryInterface';
import AddProductModal from '../components/AddProductModal';
import Receipt from '../components/Receipt'; 
import TransactionHistory from '../components/TransactionHistory';
import ClassicNotificationList from '../components/ClassicNotificationList';
import TillSuppliesSection from '../components/TillSuppliesSection';
import OrderSuppliesModal from '../components/OrderSuppliesModal';
import inventoryService from '../services/inventorySupabaseService';
import BatchPickerModal from '../components/BatchPickerModal';
import { groupBatchesByProduct, sellableBatches, batchLabel } from '../utils/productBatches';
import transactionService from '../services/transactionService';
import cashierOrdersService from '../services/cashierOrdersService';
import { queueSale, initPosOfflineSync, onSyncStateChange, getPendingSalesCount, generateTransactionId } from '../services/posOfflineQueue';
import {
  saveCatalog, loadCatalog, saveCachedProfile, loadCachedProfile,
  getCachedIdentity, loadPortalSnapshot, saveCachedIdentity, isNetworkFailure,
  precacheAppForOffline, requestPersistentStorage
} from '../services/posOfflineCache';
import { receiptService } from '../services/receiptService';
import { supabase } from '../services/supabase';
import { calculateTaxTotals, getTaxTreatmentLabel } from '../utils/taxPricing';
import ICANWalletPage from './ICANWalletPage';
import useSupermarketBranding from '../hooks/useSupermarketBranding';
import PortalHeader from '../components/PortalHeader';
import PortalTabNavigator from '../components/PortalTabNavigator';
import ProfileModal from '../components/ProfileModal';
import CashierReceiveIcanModal from '../components/CashierReceiveIcanModal';
import CashierIcanMobileCardModal from '../components/CashierIcanMobileCardModal';
import CashierDigitalCardModal from '../components/CashierDigitalCardModal';
import PendingSalesPanel from '../components/PendingSalesPanel';
import usePendingMobileCardSales from '../hooks/usePendingMobileCardSales';
import { useBackLayer } from '../hooks/useBackLayer';
import { pendingSaleLabel } from '../utils/pendingSales';
import { MOBILE_CARD_METHOD_ID, MOBILE_CARD_METHOD_NAME, mobileCardAmountProblem, mobileCardChannelLabel } from '../utils/mobileCardPayment';
import { DIGITAL_CARD_CHOOSER_ID, DIGITAL_CARD_CHOOSER_NAME, digitalCardAmountProblem } from '../utils/digitalCardPayment';
import '../styles/supermartkera-portals.css';

// How a confirmed IcanEra payment is booked (id is stored on the sale, name is what receipts and history show).
const WALLET_PAYMENT_METHOD = { id: 'icanera_wallet', name: 'IcanEra Wallet' };
const MOBILE_CARD_PAYMENT_METHOD = { id: MOBILE_CARD_METHOD_ID, name: MOBILE_CARD_METHOD_NAME };

const CashierPortal = () => {
  const navigate = useNavigate();
  const [showProfileModal, setShowProfileModal] = useState(false);

  // Avatar dropdown - consolidates profile, notifications shortcut & logout
  // into one menu instead of separate header icons
  const [showAvatarMenu, setShowAvatarMenu] = useState(false);
  const [avatarMenuPos, setAvatarMenuPos] = useState({ top: 0, right: 0 });
  const avatarButtonRef = useRef(null);
  const avatarMenuRef = useRef(null);

  // Each supermarket's own name/background — auto-populated, no manual retyping
  const branding = useSupermarketBranding();
  const [activeTab, setActiveTab] = useState('pos');
  const [currentTime, setCurrentTime] = useState(new Date());
  
  // Mobile detection
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  
  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  const [currentTransaction, setCurrentTransaction] = useState({
    items: [],
    subtotal: 0,
    tax: 0,
    total: 0,
    paymentMethod: null,
    customer: null
  });
  const [paymentModal, setPaymentModal] = useState(false);
  const [showMobileCartPage, setShowMobileCartPage] = useState(false);
  useBackLayer(showMobileCartPage, () => setShowMobileCartPage(false));
  useEffect(() => {
    const closeCartOnWideScreen = () => {
      if (window.innerWidth > 640) setShowMobileCartPage(false);
    };
    window.addEventListener('resize', closeCartOnWideScreen);
    return () => window.removeEventListener('resize', closeCartOnWideScreen);
  }, []);
  const [showIcanReceiveModal, setShowIcanReceiveModal] = useState(false);
  const [showMobileCardModal, setShowMobileCardModal] = useState(false);
  const [showDigitalCardModal, setShowDigitalCardModal] = useState(false);
  // POS catalogue view: browse the product grid (default) or "scan mode" — products hidden and the
  // scanner takes the large catalogue area beside the basket. Remembered per device.
  const [showProducts, setShowProducts] = useState(() => {
    try { return localStorage.getItem('cashier_pos_show_products') !== 'false'; } catch { return true; }
  });
  useEffect(() => {
    try { localStorage.setItem('cashier_pos_show_products', String(showProducts)); } catch { /* private mode: just not remembered */ }
  }, [showProducts]);
  // Keep the normal split view as the default, but let a cashier give the
  // catalogue/scanner or basket the full working width when a busy till needs
  // fewer distractions. The choice is remembered only on this device.
  const [posPanelFocus, setPosPanelFocus] = useState(() => {
    try {
      const saved = localStorage.getItem('cashier_pos_panel_focus');
      return saved === 'catalog' || saved === 'basket' ? saved : 'split';
    } catch { return 'split'; }
  });
  useEffect(() => {
    try { localStorage.setItem('cashier_pos_panel_focus', posPanelFocus); } catch { /* best effort */ }
  }, [posPanelFocus]);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState(null);
  const [paymentProcessing, setPaymentProcessing] = useState(false);
  const [paymentResult, setPaymentResult] = useState(null);
  const [icanInventoryPrepared, setIcanInventoryPrepared] = useState(false);
  
  // 💰 CASH HANDLING - Track cash received and change
  const [cashReceived, setCashReceived] = useState('');
  const [quickCashAmounts, setQuickCashAmounts] = useState([]);
  const [showBarcodeScanner, setShowBarcodeScanner] = useState(false);
  const [showAddProductModal, setShowAddProductModal] = useState(false);
  const [lastScannedBarcode, setLastScannedBarcode] = useState(null); // Track missing barcode for adding

  // 🧺 SERVICE SALES (e.g. laundry) - job-status ticket + bill-later/invoice
  // support. Reset with the cart via clearTransaction/removeItemFromTransaction.
  const [jobStatus, setJobStatus] = useState('pending');
  const [billLater, setBillLater] = useState(false);
  // Cash sales recorded while offline, queued in posOfflineQueue's IndexedDB
  // and not yet synced — see processPayment's offline branch.
  const [pendingSalesCount, setPendingSalesCount] = useState(0);
  // Browser's own connectivity flag — drives the offline banner. Whether the
  // *backend* is reachable is decided per request (see isNetworkFailure).
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  // Effects set up once on mount would keep calling the first render's
  // loaders; pointed at the latest ones after they're defined.
  const loadersRef = useRef({});
  const [catalogSavedAt, setCatalogSavedAt] = useState(null); // set while showing the on-device product copy
  const JOB_STATUS_STAGES = [
    { value: 'pending', label: 'Pending', icon: '🕓' },
    { value: 'in_progress', label: 'In Progress', icon: '🧺' },
    { value: 'ready_for_collection', label: 'Ready', icon: '📦' },
    { value: 'collected', label: 'Collected', icon: '✅' },
  ];

  // 👗 Boutique variant picker - shown before adding a product with
  // size/color variants to the cart
  const [variantPickerProduct, setVariantPickerProduct] = useState(null);
  // Batch (quality) picker - shown when a product has more than one sellable batch
  const [batchPickerProduct, setBatchPickerProduct] = useState(null);
  
  // 🧾 RECEIPT & TRANSACTION HISTORY
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [receiptData, setReceiptData] = useState(null);
  const [receiptDisplayMode, setReceiptDisplayMode] = useState('preview');
  const receiptPromptTimerRef = useRef(null);
  const [savedReceipts, setSavedReceipts] = useState([]);
  const [selectedReceipt, setSelectedReceipt] = useState(null);

  useEffect(() => () => {
    if (receiptPromptTimerRef.current) window.clearTimeout(receiptPromptTimerRef.current);
  }, []);
  
  // Load saved receipts from localStorage on mount
  useEffect(() => {
    try {
      const receipts = JSON.parse(localStorage.getItem('receipts') || '[]');
      setSavedReceipts(receipts);
      console.log(`✅ Loaded ${receipts.length} saved receipts from localStorage`);
    } catch (error) {
      console.warn('⚠️ Could not load saved receipts:', error);
    }
  }, []);
  
  // � CASHIER ORDERS & TILL SUPPLIES
  const [showOrderModal, setShowOrderModal] = useState(false);
  const [tillSupplies, setTillSupplies] = useState([]);
  const [orderStats, setOrderStats] = useState({
    myOrders: 0,
    approved: 0,
    totalPaid: 0,
    pending: 0
  });
  const [submittingOrder, setSubmittingOrder] = useState(false);
  
  // �🔥 SUPABASE REAL-TIME PRODUCTS - Loaded from Database
  const [products, setProducts] = useState([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [refreshingProducts, setRefreshingProducts] = useState(false);
  const [failedProductImages, setFailedProductImages] = useState({});
  const [searchTerm, setSearchTerm] = useState('');
  
  // Sample products as fallback (if Supabase fails)
  // Sample products removed - using real products from Supabase
  const [sampleProducts] = useState([]);

  // Payment methods - IcanEra Wallet primary with receive functionality
  const paymentMethods = [
    {
      id: 'icanera_wallet',
      name: 'IcanEra Wallet',
      icon: '💎',
      color: 'bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700',
      description: 'Customer scans a QR code - no fee',
      fee: 0,
      limit: Infinity,
      features: ['receive'],
      primary: true
    },
    {
      // A customer who comes with the digital card from their IcanEra wallet: the cashier scans the card's QR and the
      // customer types their wallet PIN on the till. Paid from their wallet, so it is booked as an IcanEra Wallet sale.
      id: DIGITAL_CARD_CHOOSER_ID,
      name: DIGITAL_CARD_CHOOSER_NAME,
      icon: '💳',
      color: 'bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700',
      description: 'Scan their card - PIN, no fee',
      fee: 0,
      limit: Infinity,
      features: ['receive'],
      primary: false
    },
    {
      // For customers WITHOUT an IcanEra account (or who prefer not to use it): Mobile Money or card
      // through Flutterwave, credited straight into the store's IcanEra wallet. The customer carries
      // the small processing fee; the store receives the full sale.
      id: MOBILE_CARD_METHOD_ID,
      name: MOBILE_CARD_METHOD_NAME,
      icon: '📲',
      color: 'bg-gradient-to-r from-orange-500 to-rose-500 hover:from-orange-600 hover:to-rose-600',
      description: 'Mobile Money or card',
      fee: 0,
      limit: Infinity,
      features: ['receive'],
      primary: false
    },
    {
      id: 'cash_ugx',
      name: 'Cash (UGX)',
      icon: '💵',
      color: 'bg-green-600 hover:bg-green-700',
      description: 'Physical cash',
      fee: 0,
      limit: Infinity,
      features: ['receive'],
      primary: false
    }
  ];

  // Cashier Profile - Load from Supabase (no mock data)
  const [cashierProfile, setCashierProfile] = useState({
    id: null,
    supermarket_id: null,
    vat_enabled: false,
    vat_rate: 18,
    businessType: null,
    name: 'Cashier',
    phone: '+256 XXX XXX XXX',
    email: 'your.email@example.com',
    role: 'Cashier',
    department: 'Front End Operations',
    employeeId: 'CASH-001',
    joinDate: new Date().toISOString().split('T')[0],
    avatar: '🛒',
    avatar_url: null,
    shift: 'Morning Shift',
    register: 'Till #1',
    manager: 'Manager',
    location: 'Kampala Branch',
    languages: ['English', 'Luganda'],
    permissions: {
      pos: true,
      returns: true,
      voidTransactions: false,
      mobileMoneyTransactions: true,
      foreignCurrency: true,
      loyaltyProgram: true
    }
  });

  // Sales waiting for a Mobile Money / card payment while the cashier serves the next customer. Each is a saved
  // basket plus its server charge; they live on this device, are watched in the background, and record themselves
  // (receipt, stock) the moment they are paid. mobileCardResume is the one reopened on the payment screen.
  const [mobileCardResume, setMobileCardResume] = useState(null);
  const pending = usePendingMobileCardSales({
    ownerKey: cashierProfile?.user_id || cashierProfile?.id || null,
    supermarketId: cashierProfile?.supermarket_id || null,
    onPaid: (entry, paymentData) => handleIcanPaymentReceived(paymentData, MOBILE_CARD_PAYMENT_METHOD, {
      sale: entry.sale,
      label: pendingSaleLabel(entry),
    }),
  });

  // Profile Picture Upload States
  const [uploadingProfilePic, setUploadingProfilePic] = useState(false);
  const [profilePicUrl, setProfilePicUrl] = useState(null);

  // Edit Profile & Settings Modals
  const [showEditProfileModal, setShowEditProfileModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [editProfileForm, setEditProfileForm] = useState({
    name: '',
    phone: '',
    email: '',
    languages: []
  });
  const [settingsForm, setSettingsForm] = useState({
    notifications: true,
    soundEffects: true,
    receiptPrinting: 'auto',
    theme: 'light',
    language: 'en'
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // Performance Metrics from Supabase (Real-time data)
  const [performanceMetrics, setPerformanceMetrics] = useState({
    todaySales: 0,
    todayTransactions: 0,
    averageBasketSize: 0,
    customersServed: 0,
    scanRate: 0,
    efficiency: 0,
    mobileMoneyTransactions: 0,
    cashTransactions: 0,
    cardTransactions: 0,
    loyaltySignups: 0,
    returnRate: 0
  });

  // Daily Tasks - Load from Supabase or generate based on shift
  const [dailyTasks, setDailyTasks] = useState([]);

  // Recent Transactions - Load from Supabase
  const [recentTransactions, setRecentTransactions] = useState([]);

  // Ugandan supermarket specific departments
  // Department Sales - Load from Supabase
  const [departmentSales, setDepartmentSales] = useState([]);

  // Top Products - Load from Supabase
  const [topProducts, setTopProducts] = useState([]);

  // Weekly Performance Data - Load from Supabase
  const [weeklyPerformance, setWeeklyPerformance] = useState([]);

  // Achievements - Load from Supabase or generate
  const [achievements, setAchievements] = useState([]);

  // Notifications - Load from Supabase
  const [notifications, setNotifications] = useState([]);

  // Track connectivity; on reconnect refresh products/profile from the backend
  // (replacing the saved on-device copy).
  useEffect(() => {
    const goOnline = () => {
      setIsOnline(true);
      loadersRef.current.loadProducts?.();
      loadersRef.current.loadProfile?.();
    };
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // Cash sales recorded offline sync automatically once back online.
  useEffect(() => {
    getPendingSalesCount().then(setPendingSalesCount).catch(() => {});
    const stopSync = initPosOfflineSync({ transactionService, inventoryService });
    const unsubscribe = onSyncStateChange((state) => {
      if (state.status === 'synced' || state.status === 'sync-error') {
        getPendingSalesCount().then(setPendingSalesCount).catch(() => {});
        if (state.synced > 0) {
          loadersRef.current.loadProducts?.();
        }
        if (state.failed > 0) {
          toast.warning(`⚠️ ${state.failed} offline sale${state.failed !== 1 ? 's' : ''} still pending sync — will retry.`);
        }
      }
    });
    return () => { stopSync(); unsubscribe(); };
  }, []);

  // Preserve the installed/offline experience without making the first POS
  // screen wait for every lazy chunk. The shell and the chunks already opened
  // are available immediately; the rest is saved during idle time.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      requestPersistentStorage();
      precacheAppForOffline();
    }, 8000);
    return () => window.clearTimeout(timer);
  }, []);

  // 🔥 Load products from Supabase on component mount
  useEffect(() => {
    loadProductsFromSupabase();
    
    // Subscribe to real-time product updates
    const productSubscription = inventoryService.subscribeToProductChanges((payload) => {
      console.log('📡 Product change detected in Cashier Portal:', payload);
      loadProductsFromSupabase(); // Reload products on any change
    });
    
    // Subscribe to real-time inventory updates
    const inventorySubscription = inventoryService.subscribeToInventoryChanges((payload) => {
      console.log('📡 Inventory change detected in Cashier Portal:', payload);
      loadProductsFromSupabase(); // Reload products on stock changes
    });
    
    return () => {
      // Cleanup subscriptions
      inventoryService.unsubscribeAll();
    };
  }, []);

  // The very first product load can race ahead of the cashier profile (and
  // its businessType) resolving — reload once wholesale/boutique is
  // confirmed so quantity-tier prices / variants get attached to products.
  useEffect(() => {
    if (['wholesale', 'boutique'].includes(cashierProfile?.businessType)) {
      loadProductsFromSupabase();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cashierProfile?.businessType]);

  // Function to load products from Supabase
  const loadProductsFromSupabase = async () => {
    try {
      setProductsLoading(true);
      setRefreshingProducts(true);
      
      console.log('📦 Loading products for supermarket:', cashierProfile?.supermarket_id);

      // Paint the last known catalog immediately. The network refresh below
      // still wins, but a slow online request no longer leaves the phone on a
      // blank spinner. The cache is namespaced by the verified store ID.
      const rememberedSupermarketId = cashierProfile?.supermarket_id || getCachedIdentity()?.supermarketId;
      if (rememberedSupermarketId) {
        const saved = await loadCatalog(rememberedSupermarketId);
        if (saved?.products?.length) {
          setProducts(saved.products);
          setCatalogSavedAt(saved.savedAt);
          setProductsLoading(false);
        }
      }
      
      // The initial load can happen before the profile request completes.
      // Resolve the signed-in user's supermarket directly so the cashier gets
      // the same catalog created by that supermarket's admin.
      // Always use the canonical store assignment. This prevents an admin
      // opening the cashier role from inheriting a stale profile ID.
      let supermarketId = null;
      if (navigator.onLine) {
        try {
          supermarketId = await inventoryService.getCurrentSupermarketId();
        } catch { /* backend unreachable — use the remembered one below */ }
      }
      // Offline, or the lookup couldn't reach the backend: the supermarket
      // this till last loaded is the one it belongs to.
      if (!supermarketId) supermarketId = getCachedIdentity()?.supermarketId;

      if (!supermarketId) {
        setProducts([]);
        toast.info('No supermarket is assigned to this cashier account.');
        return;
      }

      // The last good copy of this store's products, kept on the device. Used
      // whenever the live load can't complete, so the till never goes blank.
      const showSavedCatalog = async () => {
        const saved = await loadCatalog(supermarketId);
        if (!saved || saved.products.length === 0) return false;
        setProducts(saved.products);
        setCatalogSavedAt(saved.savedAt);
        return true;
      };

      if (!navigator.onLine) {
        if (!(await showSavedCatalog())) {
          toast.info('📴 Offline and no saved products on this device yet. Open the till once while online to save them.');
        }
        return;
      }

      // Supabase applies a server-side row cap when a query has no range. A
      // busy store can therefore lose products from the POS without receiving
      // an error. Read both catalog tables in pages instead.
      const fetchAllRows = async (buildQuery, pageSize = 200) => {
        const rows = [];
        for (let from = 0; ; from += pageSize) {
          const { data, error } = await buildQuery().range(from, from + pageSize - 1);
          if (error) return { data: null, error };
          rows.push(...(data || []));
          if (!data || data.length < pageSize) return { data: rows, error: null };
        }
      };

      const productColumns = 'id, name, price, selling_price, cost_price, category, barcode, sku, image_url, images, is_active, supermarket_id, inventory_mode, tax_rate, tax_included';
      const { data: productsData, error: productsError } = await fetchAllRows(() => supabase
        .from('products')
        .select(productColumns)
        // Admin Inventory treats legacy NULL status values as active. Keep
        // those products available to POS while excluding explicit false.
        .or('is_active.eq.true,is_active.is.null')
        // Strict tenant isolation: only this exact supermarket's products.
        .eq('supermarket_id', supermarketId)
        .order('id'));
      
      if (productsError) {
        console.error('❌ Error loading products:', productsError);
        if (isNetworkFailure(productsError) && await showSavedCatalog()) {
          toast.info('Using the last products saved on this device — the server could not be reached.');
          return;
        }
        throw productsError;
      }

      // Most inventory rows are store-scoped. The NULL branch keeps products
      // created before inventory isolation was introduced usable; product rows
      // themselves are still restricted to this supermarket above. Prefer an
      // exact store row over a legacy row when both exist.
      const { data: inventoryData, error: inventoryError } = await fetchAllRows(() => supabase
        .from('inventory')
        .select('product_id, current_stock, reserved_stock, minimum_stock, reorder_point, supermarket_id')
        .or(`supermarket_id.eq.${supermarketId},supermarket_id.is.null`)
        .order('product_id'));
      
      if (inventoryError) {
        console.warn('⚠️ Error loading inventory:', inventoryError);
      }

      // Create inventory lookup map
      const inventoryMap = {};
      inventoryData?.forEach(inv => {
        const previous = inventoryMap[inv.product_id];
        const isExactStoreRow = inv.supermarket_id === supermarketId;
        const previousIsLegacyRow = previous && !previous.supermarket_id;
        if (!previous || (isExactStoreRow && previousIsLegacyRow)) {
          inventoryMap[inv.product_id] = inv;
        }
      });

      // Wholesale stores price by quantity tier, not a single flat price —
      // fetch every tier for this store in one query and group by product.
      let tiersByProduct = {};
      if (cashierProfile?.businessType === 'wholesale') {
        const { data: tierRows } = await supabase
          .from('product_price_tiers')
          .select('product_id, min_quantity, unit_price')
          .eq('supermarket_id', supermarketId);
        (tierRows || []).forEach(t => {
          if (!tiersByProduct[t.product_id]) tiersByProduct[t.product_id] = [];
          tiersByProduct[t.product_id].push(t);
        });
      }

      // Boutique products may have size/color variants, each with its own
      // stock and price adjustment — fetched once per store, grouped by product.
      let variantsByProduct = {};
      if (cashierProfile?.businessType === 'boutique') {
        const { data: variantRows } = await supabase
          .from('product_variants')
          .select('id, product_id, variant_name, variant_value, price_adjustment, stock_quantity')
          .eq('supermarket_id', supermarketId)
          .eq('is_active', true);
        (variantRows || []).forEach(v => {
          if (!variantsByProduct[v.product_id]) variantsByProduct[v.product_id] = [];
          variantsByProduct[v.product_id].push(v);
        });
      }

      // Sellable batches (qualities) per product, each with its own price and
      // expiry. Empty when batch tracking isn't installed.
      const batchesByProduct = groupBatchesByProduct(await inventoryService.getBatchOverview(supermarketId));

      // Combine products with inventory
      const allProducts = (productsData || []).map(product => {
        const inv = inventoryMap[product.id];
        let rawImages = product.images;
        if (typeof rawImages === 'string') {
          try {
            const parsedImages = JSON.parse(rawImages);
            if (typeof parsedImages === 'string' || Array.isArray(parsedImages) || (parsedImages && typeof parsedImages === 'object')) rawImages = parsedImages;
          } catch { /* A plain image URL remains a single image. */ }
        }
        const imageEntries = Array.isArray(rawImages) ? rawImages : rawImages ? [rawImages] : [];
        const productImages = imageEntries
          .map(image => typeof image === 'string' ? image.trim() : image?.image_url || image?.url || image?.src || '')
          .filter(Boolean);
        const primaryImage = product.image_url || productImages[0] || null;
        return {
          id: product.id,
          name: product.name,
          sku: product.sku,
          barcode: product.barcode,
          image_url: primaryImage,
          // Admin product photos are stored in products.images; keep that
          // same public URL array on the cashier catalog and cart rows.
          images: primaryImage && !productImages.includes(primaryImage)
            ? [primaryImage, ...productImages]
            : productImages,
          price: product.price || 0,
          selling_price: product.selling_price || 0,
          tax_rate: Number(product.tax_rate ?? 0),
          tax_included: product.tax_included,
          cost_price: product.cost_price || 0,
          category: product.category || 'General',
          categoryName: product.category || 'General',
          is_active: product.is_active,
          inventoryMode: product.inventory_mode || 'stock_controlled',
          priceTiers: tiersByProduct[product.id] || [],
          variants: variantsByProduct[product.id] || [],
          batches: sellableBatches(batchesByProduct[product.id]),
          // Inventory data
          stock: Number(inv?.current_stock) || 0,
          current_stock: Number(inv?.current_stock) || 0,
          available_stock: (Number(inv?.current_stock) || 0) - (Number(inv?.reserved_stock) || 0),
          reserved_stock: Number(inv?.reserved_stock) || 0,
          minimum_stock: Number(inv?.minimum_stock) || 10,
          reorder_point: Number(inv?.reorder_point) || 20
        };
      });

      console.log('📊 Loaded products and inventory:', allProducts.length);
      console.log('🏪 Supermarket ID:', cashierProfile?.supermarket_id);
      console.log('📦 Sample product:', allProducts[0]);
      
      // Live copy loaded: it replaces the saved one and clears the "saved copy"
      // notice. Saved even when empty so deleted products don't come back.
      setCatalogSavedAt(null);
      saveCatalog(supermarketId, allProducts);
      saveCachedIdentity({ supermarketId });

      if (allProducts.length > 0) {
        setProducts(allProducts);
        // (no "Loaded N products" pop-up: the grid filling in is the confirmation)
      } else {
        setProducts([]);
        const msg = cashierProfile?.supermarket_id 
          ? 'No products found for your supermarket. Manager needs to add products.' 
          : 'No products found. You may not be assigned to a supermarket.';
        toast.info(msg);
      }
    } catch (error) {
      console.error('❌ Error loading products:', error);
      // Keep whatever is on screen (live or saved) instead of blanking the till.
      toast.error('Failed to load products: ' + error.message);
    } finally {
      setProductsLoading(false);
      setRefreshingProducts(false);
    }
  };

  // Load cashier profile from Supabase
  const loadCashierProfile = async () => {
    // Last profile loaded while online, kept on the device. Without it an
    // offline till has no supermarket_id/cashier name, so it can't load
    // products or stamp sales with who rang them up.
    const useSavedProfile = async () => {
      const identity = getCachedIdentity();
      if (identity?.userId && ['admin', 'manager'].includes(identity.role)) {
        const [adminSnapshot, managerSnapshot] = await Promise.all([
          loadPortalSnapshot('admin', identity.userId, 'profile'),
          loadPortalSnapshot('manager', identity.userId, 'profile')
        ]);
        const source = adminSnapshot?.value || managerSnapshot?.value;
        if (source) {
          const rolePreview = {
            id: source.id || identity.userId,
            user_id: identity.userId,
            supermarket_id: source.supermarket_id || identity.supermarketId || null,
            businessType: source.business_type || null,
            name: source.full_name || source.name || 'Staff',
            email: source.email || identity.email || '',
            phone: source.phone || '',
            role: 'Cashier view',
            department: source.department || 'Front End Operations',
            avatar_url: source.avatar_url || null,
            permissions: { pos: true, returns: false, voidTransactions: false, mobileMoneyTransactions: false, foreignCurrency: false, loyaltyProgram: false }
          };
          setCashierProfile(prev => ({ ...prev, ...rolePreview }));
          if (rolePreview.avatar_url) setProfilePicUrl(rolePreview.avatar_url);
          return true;
        }
      }
      const saved = await loadCachedProfile();
      if (!saved) return false;
      if (identity?.userId && saved.user_id && saved.user_id !== identity.userId) return false;
      setCashierProfile(prev => ({ ...prev, ...saved }));
      if (saved.avatar_url) setProfilePicUrl(saved.avatar_url);
      return true;
    };

    try {
      if (!navigator.onLine) {
        await useSavedProfile();
        return;
      }

      const { data: { user } } = await supabase.auth.getUser();
      
      if (!user) {
        // Signed out, or the backend just isn't reachable so getUser() couldn't confirm.
        console.error('❌ No authenticated user found');
        await useSavedProfile();
        return;
      }

      console.log('🔍 Loading cashier profile for user:', user.id);

      // Get cashier data from users table
      const { data: cashierData, error } = await supabase
        .from('users')
        .select('*')
        .or(`auth_id.eq.${user.id},id.eq.${user.id}`)
        .maybeSingle();

      if (error && error.code !== 'PGRST116') {
        console.error('❌ Error loading cashier profile:', error);
        if (isNetworkFailure(error)) await useSavedProfile();
        return;
      }

      if (cashierData) {
        console.log('📋 Raw data from Supabase:', {
          full_name: cashierData.full_name,
          employee_id: cashierData.employee_id,
          department: cashierData.department,
          phone: cashierData.phone,
          avatar_url: cashierData.avatar_url,
          metadata: cashierData.metadata,
          created_at: cashierData.created_at
        });
        
        // Parse metadata - handle both JSON string and object
        let metadata = {};
        if (cashierData.metadata) {
          if (typeof cashierData.metadata === 'string') {
            try {
              metadata = JSON.parse(cashierData.metadata);
            } catch (e) {
              console.warn('⚠️ Could not parse metadata JSON:', cashierData.metadata);
            }
          } else {
            metadata = cashierData.metadata;
          }
        }
        
        console.log('📊 Parsed metadata:', metadata);
        
        // Get profile picture from database first, fallback to localStorage
        const storageKey = `cashier_profile_pic_${user.id}`;
        const localProfilePic = localStorage.getItem(storageKey);
        const profilePicture = cashierData.avatar_url || localProfilePic || null;
        
        // The store's business type drives POS behavior (service job-status
        // stepper for laundry, wholesale tier pricing, etc.) — resolved once
        // and cached on cashierProfile, same pattern as
        // inventorySupabaseService.js's businessType lookup.
        let businessType = null;
        let storeTaxIncluded = true;
        let storeVatEnabled = false;
        let storeVatRate = 18;
        if (cashierData.supermarket_id) {
          const { data: store, error: storeError } = await supabase
            .from('supermarkets')
            .select('business_type, tax_included, vat_enabled, vat_rate')
            .eq('id', cashierData.supermarket_id)
            .maybeSingle();
          businessType = store?.business_type || null;
          storeTaxIncluded = store?.tax_included !== false;
          storeVatEnabled = store?.vat_enabled === true;
          storeVatRate = Number(store?.vat_rate) || 18;
          // Couldn't ask (flaky link) — don't downgrade a known business type
          // to "unknown", which would switch off wholesale/boutique behavior.
          if (!businessType && storeError) businessType = (await loadCachedProfile())?.businessType || null;
        }

        const profileData = {
          id: cashierData.id,
          user_id: user.id, // Auth user ID for wallet operations
          supermarket_id: cashierData.supermarket_id, // CRITICAL: Supermarket ID for RLS filtering
          businessType,
          tax_included: storeTaxIncluded,
          vat_enabled: storeVatEnabled,
          vat_rate: storeVatRate,
          name: cashierData.full_name && cashierData.full_name.trim() ? cashierData.full_name : 'Cashier',
          phone: cashierData.phone && cashierData.phone.trim() ? cashierData.phone : '+256 XXX XXX XXX',
          email: cashierData.email || user.email || 'your.email@example.com',
          role: 'Cashier',
          department: cashierData.department && cashierData.department.trim() ? cashierData.department : 'Front End Operations',
          employeeId: cashierData.employee_id && cashierData.employee_id.trim() ? cashierData.employee_id : 'CASH-001',
          joinDate: cashierData.created_at ? new Date(cashierData.created_at).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
          avatar: metadata.avatar || '🛒',
          avatar_url: profilePicture,
          shift: metadata.shift || 'Morning Shift',
          register: metadata.register || 'Till #1',
          manager: metadata.manager || 'Manager',
          location: metadata.location || 'Kampala Branch',
          languages: Array.isArray(metadata.languages) ? metadata.languages : ['English', 'Luganda'],
          permissions: metadata.permissions ? {
            pos: metadata.permissions.pos !== false,
            returns: metadata.permissions.returns !== false,
            voidTransactions: metadata.permissions.voidTransactions === true,
            mobileMoneyTransactions: metadata.permissions.mobileMoneyTransactions !== false,
            foreignCurrency: metadata.permissions.foreignCurrency === true,
            loyaltyProgram: metadata.permissions.loyaltyProgram !== false
          } : {
            pos: true,
            returns: true,
            voidTransactions: false,
            mobileMoneyTransactions: true,
            foreignCurrency: true,
            loyaltyProgram: true
          }
        };
        
        setCashierProfile(profileData);
        saveCachedProfile(profileData);
        saveCachedIdentity({ userId: user.id, supermarketId: profileData.supermarket_id });
        console.log('✅ Cashier profile successfully loaded and set:', profileData);
        
        // Set profile pic URL state
        setProfilePicUrl(profilePicture);
        console.log('🖼️ Profile picture source:', profilePicture ? (cashierData.avatar_url ? 'Database' : 'LocalStorage') : 'None');
      } else {
        console.log('⚠️ No cashier record found in database - using fallback defaults');
        
        // Use fallback profile if no data exists
        const fallbackProfile = {
          id: user.id,
          user_id: user.id,
          supermarket_id: null, // No supermarket assigned
          businessType: null,
          name: 'Cashier',
          phone: '+256 XXX XXX XXX',
          email: user.email || 'your.email@example.com',
          role: 'Cashier',
          department: 'Front End Operations',
          employeeId: 'CASH-001',
          joinDate: new Date().toISOString().split('T')[0],
          avatar: '🛒',
          avatar_url: null,
          shift: 'Morning Shift',
          register: 'Till #1',
          manager: 'Manager',
          location: 'Kampala Branch',
          languages: ['English', 'Luganda'],
          permissions: {
            pos: true,
            returns: true,
            voidTransactions: false,
            mobileMoneyTransactions: true,
            foreignCurrency: true,
            loyaltyProgram: true
          }
        };
        
        setCashierProfile(fallbackProfile);
        setProfilePicUrl(null);
        console.log('ℹ️ Using fallback defaults:', fallbackProfile);
      }
    } catch (error) {
      console.error('❌ Exception in loadCashierProfile:', error);

      // Unreachable backend: the saved profile beats a generic placeholder.
      if (isNetworkFailure(error) && await useSavedProfile()) return;

      // Always set a fallback on error
      let user = null;
      try { user = (await supabase.auth.getUser()).data.user; } catch { /* offline */ }
      if (user) {
        setCashierProfile({
          id: user.id,
          user_id: user.id, // Auth user ID for wallet operations
          name: 'Cashier',
          phone: '+256 XXX XXX XXX',
          email: user.email || 'your.email@example.com',
          role: 'Cashier',
          department: 'Front End Operations',
          employeeId: 'CASH-001',
          joinDate: new Date().toISOString().split('T')[0],
          avatar: '🛒',
          avatar_url: null,
          shift: 'Morning Shift',
          register: 'Till #1',
          manager: 'Manager',
          location: 'Kampala Branch',
          languages: ['English', 'Luganda'],
          permissions: {
            pos: true,
            returns: true,
            voidTransactions: false,
            mobileMoneyTransactions: true,
            foreignCurrency: true,
            loyaltyProgram: true
          }
        });
      }
    }
  };

  loadersRef.current = { loadProducts: loadProductsFromSupabase, loadProfile: loadCashierProfile };

  // Update profile data in Supabase (for empty fields)
  const ensureProfileDataInDatabase = async () => {
    // Nothing to repair without the backend — and a failed lookup must never
    // be mistaken for "no profile row" and trigger an insert.
    if (!navigator.onLine) return;
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      console.log('🔄 Ensuring profile data exists in database...');

      // Check if user has a profile record
      const { data: existingProfile, error: existingProfileError } = await supabase
        .from('users')
        .select('*')
        .eq('auth_id', user.id)
        .maybeSingle();
      if (existingProfileError) return;

      if (!existingProfile) {
        console.log('📝 Creating new profile record...');
        
        // Create new profile record
        const { error } = await supabase
          .from('users')
          .insert({
            auth_id: user.id,
            email: user.email,
            full_name: user.user_metadata?.full_name || 'Cashier',
            employee_id: 'CASH-' + Math.random().toString(36).substr(2, 9).toUpperCase(),
            department: 'Front End Operations',
            phone: user.user_metadata?.phone || '+256',
            role: 'cashier',
            metadata: {
              shift: 'Morning Shift',
              register: 'Till #1',
              manager: 'Manager',
              location: 'Kampala Branch',
              languages: ['English', 'Luganda'],
              permissions: {
                pos: true,
                returns: true,
                voidTransactions: false,
                mobileMoneyTransactions: true,
                foreignCurrency: true,
                loyaltyProgram: true
              }
            }
          });

        if (error) {
          console.error('❌ Error creating profile:', error);
        } else {
          console.log('✅ Profile record created successfully');
          loadCashierProfile(); // Reload to get the new data
        }
      } else if (!existingProfile.full_name || !existingProfile.employee_id) {
        console.log('📝 Updating empty profile fields...');
        
        // Update empty fields
        const { error } = await supabase
          .from('users')
          .update({
            full_name: existingProfile.full_name || user.user_metadata?.full_name || 'Cashier',
            employee_id: existingProfile.employee_id || 'CASH-' + Math.random().toString(36).substr(2, 9).toUpperCase(),
            department: existingProfile.department || 'Front End Operations',
            phone: existingProfile.phone || user.user_metadata?.phone || '+256'
          })
          .eq('auth_id', user.id);

        if (error) {
          console.error('❌ Error updating profile:', error);
        } else {
          console.log('✅ Profile fields updated successfully');
          loadCashierProfile(); // Reload to get the updated data
        }
      } else {
        console.log('✅ Profile data is complete');
      }
    } catch (error) {
      console.error('❌ Error ensuring profile data:', error);
    }
  };

  // Handle profile picture upload
  const handleProfilePictureUpload = async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    // Validate file type
    if (!file.type.startsWith('image/')) {
      toast.error('Please select an image file');
      return;
    }

    // Validate file size (max 2MB)
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Image size should be less than 2MB');
      return;
    }

    try {
      setUploadingProfilePic(true);
      const { data: { user } } = await supabase.auth.getUser();
      
      if (!user) {
        toast.error('No authenticated user');
        return;
      }

      // Convert image to base64 and store in both localStorage and database
      const reader = new FileReader();
      reader.onloadend = async () => {
        const base64String = reader.result;
        
        try {
          // Store in localStorage with user ID as key (for quick loading)
          const storageKey = `cashier_profile_pic_${user.id}`;
          localStorage.setItem(storageKey, base64String);
          
          console.log('Profile picture saved to localStorage:', storageKey);
          
          // Save to database - update avatar_url in users table
          const { error } = await supabase
            .from('users')
            .update({
              avatar_url: base64String,
              updated_at: new Date().toISOString()
            })
            .eq('auth_id', user.id);

          if (error) {
            console.error('❌ Error saving to database:', error);
            toast.error('Failed to upload profile picture');
            setUploadingProfilePic(false);
            return;
          }
          
          console.log('✅ Profile picture saved to database successfully');
          
          // Update local state immediately  
          console.log('🔄 Updating local state with base64 image...');
          setProfilePicUrl(base64String);
          
          // Also update the cashier profile state
          setCashierProfile(prev => ({
            ...prev,
            avatar_url: base64String
          }));
          
          console.log('🔄 Reloading cashier profile from database...');
          // Reload profile to ensure sync
          await loadCashierProfile();
          
          console.log('✅ Profile picture display updated!');
          
        } catch (error) {
          console.error('❌ Error in upload process:', error);
          toast.error('Failed to upload profile picture');
        } finally {
          setUploadingProfilePic(false);
        }
      };
      
      reader.onerror = () => {
        setUploadingProfilePic(false);
        toast.error('Failed to read image file');
      };
      
      reader.readAsDataURL(file);
    } catch (error) {
      console.error('Error uploading profile picture:', error);
      toast.error('Failed to upload profile picture');
    } finally {
      setUploadingProfilePic(false);
    }
  };

  // Editing now happens on the single unified profile page (role-based,
  // shared with admin/manager/customer), shown as a popup instead of a
  // portal-local modal.
  const openEditProfileModal = () => {
    setShowProfileModal(true);
  };

  // Save Profile Changes
  const handleSaveProfile = async () => {
    try {
      setSavingProfile(true);
      const { data: { user } } = await supabase.auth.getUser();
      
      if (!user) {
        toast.error('No authenticated user');
        return;
      }

      // Get current metadata
      const { data: currentData } = await supabase
        .from('users')
        .select('metadata')
        .eq('auth_id', user.id)
        .single();
      
      const currentMetadata = currentData?.metadata || {};

      // Update user profile in database
      const { error } = await supabase
        .from('users')
        .update({
          full_name: editProfileForm.name,
          phone: editProfileForm.phone,
          email: editProfileForm.email,
          metadata: {
            ...currentMetadata,
            languages: editProfileForm.languages
          },
          updated_at: new Date().toISOString()
        })
        .eq('auth_id', user.id);

      if (error) {
        console.error('Error updating profile:', error);
        toast.error('Failed to update profile');
        return;
      }

      console.log('✅ Profile updated successfully in database');

      // Reload profile from database to ensure sync
      await loadCashierProfile();

      setShowEditProfileModal(false);
    } catch (error) {
      console.error('Error saving profile:', error);
      toast.error('Failed to save profile changes');
    } finally {
      setSavingProfile(false);
    }
  };

  // Load Settings from localStorage
  const loadSettings = () => {
    try {
      const savedSettings = localStorage.getItem('cashier_settings');
      if (savedSettings) {
        const settings = JSON.parse(savedSettings);
        setSettingsForm(settings);
      }
    } catch (error) {
      console.error('Error loading settings:', error);
    }
  };

  // Open Settings Modal
  const openSettingsModal = () => {
    loadSettings();
    setShowSettingsModal(true);
  };

  // Save Settings
  const handleSaveSettings = async () => {
    try {
      setSavingSettings(true);
      
      // Save to localStorage
      localStorage.setItem('cashier_settings', JSON.stringify(settingsForm));
      
      // Optionally save to database
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        await supabase
          .from('users')
          .update({
            metadata: {
              ...cashierProfile,
              settings: settingsForm
            }
          })
          .eq('auth_id', user.id);
      }

      setShowSettingsModal(false);
    } catch (error) {
      console.error('Error saving settings:', error);
      toast.error('Failed to save settings');
    } finally {
      setSavingSettings(false);
    }
  };

  // Toggle Language in Edit Profile
  const toggleLanguage = (lang) => {
    setEditProfileForm(prev => {
      const languages = prev.languages.includes(lang)
        ? prev.languages.filter(l => l !== lang)
        : [...prev.languages, lang];
      return { ...prev, languages };
    });
  };

  // Clock timer
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  // Close the avatar dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event) => {
      const insideButton = avatarButtonRef.current && avatarButtonRef.current.contains(event.target);
      const insideMenu = avatarMenuRef.current && avatarMenuRef.current.contains(event.target);
      if (!insideButton && !insideMenu) {
        setShowAvatarMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const toggleAvatarMenu = () => {
    if (!showAvatarMenu && avatarButtonRef.current) {
      const rect = avatarButtonRef.current.getBoundingClientRect();
      setAvatarMenuPos({ top: rect.bottom + 8, right: window.innerWidth - rect.right });
    }
    setShowAvatarMenu(prev => !prev);
  };

  const handleLogout = async () => {
    if (!window.confirm('Are you sure you want to logout?')) return;
    try {
      await supabase.auth.signOut();
      localStorage.clear();
      navigate('/login');
    } catch (error) {
      console.error('Error logging out:', error);
      toast.error('Failed to logout');
    }
  };

  // Load performance metrics from Supabase
  const loadPerformanceMetrics = async () => {
    try {
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const dayEnd = new Date(dayStart);
      dayEnd.setDate(dayEnd.getDate() + 1);

      const { data: transactions, error } = await supabase
        .from('transactions')
        .select('total_amount, items_count, payment_method')
        .gte('created_at', dayStart.toISOString())
        .lt('created_at', dayEnd.toISOString())
        .order('created_at', { ascending: false });

      if (error) {
        console.error('Error loading performance metrics:', error);
        return;
      }

      if (transactions) {
        const todayTransactions = transactions.length;
        const todaySales = transactions.reduce((sum, t) => sum + (parseFloat(t.total_amount) || 0), 0);
        const averageBasketSize = todayTransactions > 0 ? todaySales / todayTransactions : 0;
        
        // Count total items sold
        const totalItems = transactions.reduce((sum, t) => sum + (parseInt(t.items_count, 10) || 0), 0);
        
        // Count payment methods
        const mobileMoneyTransactions = transactions.filter(t => 
          t.payment_method === 'mtn_momo' || t.payment_method === 'airtel_money'
        ).length;
        const cashTransactions = transactions.filter(t => t.payment_method === 'cash').length;
        const cardTransactions = transactions.filter(t => 
          t.payment_method === 'card' || t.payment_method === 'visa'
        ).length;

        // Calculate efficiency (transactions per hour)
        const hoursWorked = new Date().getHours() - 7; // Assuming 7 AM start
        const efficiency = hoursWorked > 0 ? Math.min(100, (todayTransactions / (hoursWorked * 10)) * 100) : 0;

        setPerformanceMetrics({
          todaySales,
          todayTransactions,
          averageBasketSize,
          customersServed: todayTransactions,
          scanRate: todayTransactions > 0 ? (todayTransactions * 10) / (hoursWorked || 1) : 0,
          efficiency: Math.round(efficiency),
          mobileMoneyTransactions,
          cashTransactions,
          cardTransactions,
          totalItems,
          loyaltySignups: 0, // TODO: Add loyalty program tracking
          returnRate: 0 // TODO: Add returns tracking
        });

        console.log('✅ Loaded performance metrics:', { todaySales, todayTransactions, totalItems });
      }
    } catch (error) {
      console.error('Error loading performance metrics:', error);
    }
  };

  // Load Recent Transactions from Supabase
  const loadRecentTransactions = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      // Get last 5 transactions
      const { data: transactions, error } = await supabase
        .from('transactions')
        .select('id, transaction_id, customer_name, total_amount, items_count, created_at, payment_method, status')
        .order('created_at', { ascending: false })
        .limit(5);

      if (error) {
        console.error('Error loading recent transactions:', error);
        return;
      }

      if (transactions) {
        const formatted = transactions.map(t => ({
          id: t.transaction_id || t.id,
          customer: t.customer_name || 'Customer',
          amount: t.total_amount || 0,
          items: t.items_count || 0,
          time: new Date(t.created_at).toLocaleTimeString('en-UG', { 
            hour: '2-digit', 
            minute: '2-digit' 
          }),
          method: t.payment_method === 'mtn_momo' ? 'MTN MoMo' :
                 t.payment_method === 'airtel_money' ? 'Airtel Money' :
                 t.payment_method === 'cash' ? 'Cash' :
                 t.payment_method === 'card' ? 'Visa Card' :
                 t.payment_method || 'Cash',
          status: t.status || 'completed',
          currency: 'UGX'
        }));
        
        setRecentTransactions(formatted);
        console.log('✅ Loaded recent transactions:', formatted.length);
      }
    } catch (error) {
      console.error('Error loading recent transactions:', error);
    }
  };

  // Load Top Selling Products from Supabase
  const loadTopProducts = async () => {
    try {
      // Keep the dashboard summary bounded. Loading every historical sale on
      // each refresh made older stores extremely slow.
      const { data: transactions, error } = await supabase
        .from('transactions')
        .select('items')
        .order('created_at', { ascending: false })
        .limit(200);

      if (error) {
        console.error('Error loading top products:', error);
        // Set empty data instead of returning
        setTopProducts([]);
        return;
      }

      if (transactions && transactions.length > 0) {
        // Check if items are stored as JSON in a column or if we need to join with another table
        const productStats = {};
        
        transactions.forEach(transaction => {
          // Try different possible column names for items
          const items = transaction.items || transaction.transaction_items || transaction.line_items || [];
          
          if (items && Array.isArray(items)) {
            items.forEach(item => {
              const productName = item.name || item.product_name || 'Unknown Product';
              if (!productStats[productName]) {
                productStats[productName] = {
                  name: productName,
                  sales: 0,
                  revenue: 0
                };
              }
              productStats[productName].sales += item.quantity || 1;
              productStats[productName].revenue += (item.price || 0) * (item.quantity || 1);
            });
          }
        });

        // Convert to array and sort by sales
        const topProductsArray = Object.values(productStats)
          .sort((a, b) => b.sales - a.sales)
          .slice(0, 5);

        setTopProducts(topProductsArray);
        console.log('✅ Loaded top products:', topProductsArray.length);
      }
    } catch (error) {
      console.error('Error loading top products:', error);
    }
  };

  // Load Weekly Performance Data from Supabase
  const loadWeeklyPerformance = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      // One bounded query is substantially faster than seven sequential
      // requests on a phone or a higher-latency store connection.
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const weekStart = new Date(today);
      weekStart.setDate(weekStart.getDate() - 6);
      const { data: recentTransactions, error } = await supabase
        .from('transactions')
        .select('created_at, total_amount, payment_method')
        .gte('created_at', weekStart.toISOString())
        .lt('created_at', new Date(today.getTime() + 86400000).toISOString());
      if (error) throw error;

      const weekData = Array.from({ length: 7 }, (_, offset) => {
        const date = new Date(weekStart);
        date.setDate(weekStart.getDate() + offset);
        const nextDay = new Date(date);
        nextDay.setDate(date.getDate() + 1);
        const dayTransactions = (recentTransactions || []).filter((transaction) => {
          const createdAt = new Date(transaction.created_at).getTime();
          return createdAt >= date.getTime() && createdAt < nextDay.getTime();
        });
        return {
          name: date.toLocaleDateString('en-UG', { weekday: 'short' }),
          sales: dayTransactions.reduce((sum, transaction) => sum + (Number(transaction.total_amount) || 0), 0),
          transactions: dayTransactions.length,
          momo: dayTransactions.filter((transaction) => ['mtn_momo', 'airtel_money'].includes(transaction.payment_method)).length
        };
      });

      setWeeklyPerformance(weekData);
      
      console.log('✅ Loaded weekly performance:', weekData.length);
    } catch (error) {
      console.error('Error loading weekly performance:', error);
    }
  };

  // Load Department Sales from Supabase
  const loadDepartmentSales = async () => {
    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);

      // Get today's transactions with items
      const { data: transactions, error } = await supabase
        .from('transactions')
        .select('items')
        .gte('created_at', today.toISOString())
        .lt('created_at', tomorrow.toISOString());

      if (error) {
        console.error('Error loading department sales:', error);
        return;
      }

      if (transactions && transactions.length > 0) {
        const categoryStats = {};
        
        transactions.forEach(transaction => {
          if (transaction.items && Array.isArray(transaction.items)) {
            transaction.items.forEach(item => {
              const category = item.category || item.categoryName || 'Other';
              if (!categoryStats[category]) {
                categoryStats[category] = 0;
              }
              categoryStats[category] += (item.price || 0) * (item.quantity || 1);
            });
          }
        });

        const colors = ['#22C55E', '#3B82F6', '#EF4444', '#F59E0B', '#8B5CF6', '#EC4899', '#14B8A6'];
        const totalSales = Object.values(categoryStats).reduce((sum, val) => sum + val, 0);
        
        const departmentData = Object.entries(categoryStats)
          .map(([name, value], index) => ({
            name,
            value,
            color: colors[index % colors.length],
            percentage: totalSales > 0 ? Math.round((value / totalSales) * 100) : 0
          }))
          .sort((a, b) => b.value - a.value)
          .slice(0, 5);

        setDepartmentSales(departmentData);
        console.log('✅ Loaded department sales:', departmentData.length);
      }
    } catch (error) {
      console.error('Error loading department sales:', error);
    }
  };

  // Generate Achievements based on performance
  const loadAchievements = () => {
    const achievementsList = [
      {
        id: 1,
        title: 'Mobile Money Expert',
        description: 'Processed 100+ MoMo transactions',
        icon: '📱',
        earned: performanceMetrics.mobileMoneyTransactions >= 10
      },
      {
        id: 2,
        title: 'Customer Champion',
        description: 'Served 50+ customers today',
        icon: '⭐',
        earned: performanceMetrics.customersServed >= 50
      },
      {
        id: 3,
        title: 'Sales Star',
        description: 'Hit daily sales target',
        icon: '🏆',
        earned: performanceMetrics.todaySales >= 1000000
      },
      {
        id: 4,
        title: 'Efficiency Pro',
        description: 'Maintain 80%+ efficiency',
        icon: '⚡',
        earned: performanceMetrics.efficiency >= 80
      }
    ];

    setAchievements(achievementsList);
  };

  // Notifications are the PUSHED ones only: the signed-in user's wallet-inbox rows, which the ICANera push relay
  // also delivers to their phone / PC (payments received, approvals, requests ...). Nothing is invented here: the old
  // "Welcome" / "System Status: all payment systems operational" placeholders are gone, and so are the pop-ups for
  // routine actions. Errors and warnings that need action still appear as they happen.
  const loadNotifications = async () => {
    try {
      const { data, error } = await supabase.rpc('ican_get_wallet_inbox', { p_unread_only: false });
      if (error) throw error;
      setNotifications((data || []).slice(0, 30).map((n) => ({
        id: n.id,
        title: n.title || 'Notification',
        message: n.message || '',
        time: new Date(n.created_at).toLocaleTimeString('en-UG', { hour: '2-digit', minute: '2-digit' }),
        read: Boolean(n.read_at),
        type: 'info'
      })));
    } catch (error) {
      // keep whatever is already listed; never make something up
      console.warn('Could not load notifications:', error?.message || error);
    }
  };

  useEffect(() => {
    const refresh = () => { if (!document.hidden) loadNotifications(); };
    const onWorkerMessage = (event) => { if (event.data?.type === 'PUSH_RECEIVED') loadNotifications(); };
    refresh();
    navigator.serviceWorker?.addEventListener('message', onWorkerMessage);
    document.addEventListener('visibilitychange', refresh);
    const timer = setInterval(refresh, 60000);
    return () => {
      navigator.serviceWorker?.removeEventListener('message', onWorkerMessage);
      document.removeEventListener('visibilitychange', refresh);
      clearInterval(timer);
    };
  }, []);

  // Opening the Notifications tab reads them (the badge clears, here and on every device).
  useEffect(() => {
    if (activeTab !== 'notifications') return;
    const unread = notifications.filter((n) => !n.read);
    if (!unread.length) return;
    setNotifications((current) => current.map((n) => ({ ...n, read: true })));
    // (a Supabase call only goes out once something waits on it, hence the .then)
    unread.forEach((n) => supabase.rpc('ican_mark_wallet_inbox_read', { p_notification_id: n.id }).then(() => undefined, () => undefined));
  }, [activeTab, notifications]);

  // Generate Daily Tasks based on current time and shift
  const loadDailyTasks = () => {
    const currentHour = new Date().getHours();
    const tasks = [
      { id: 1, title: 'Clock In & Till Opening', completed: currentHour > 7, priority: 'high', time: '7:00 AM' },
      { id: 2, title: 'Count Starting Cash (UGX)', completed: currentHour > 7, priority: 'high', time: '7:15 AM' },
      { id: 3, title: 'Mobile Money System Check', completed: currentHour > 7, priority: 'medium', time: '7:30 AM' },
      { id: 4, title: 'Mid-Day Till Balance', completed: currentHour > 11, priority: 'medium', time: '11:30 AM' },
      { id: 5, title: 'Process Customer Returns', completed: currentHour > 13, priority: 'medium', time: '1:00 PM' },
      { id: 6, title: 'End of Shift Cash Count', completed: currentHour > 14, priority: 'high', time: '2:45 PM' },
      { id: 7, title: 'Clean & Sanitize Station', completed: currentHour > 14, priority: 'low', time: '2:55 PM' }
    ];
    setDailyTasks(tasks);
  };

  // Load Dashboard Data
  const loadDashboardData = () => {
    loadPerformanceMetrics();
    loadRecentTransactions();
    loadTopProducts();
    loadDailyTasks();
  };

  // Load dashboard-only trends, department sales and achievement data.
  const loadPerformanceData = () => {
    loadWeeklyPerformance();
    loadDepartmentSales();
    loadAchievements();
  };

  // Load cashier profile on mount
  useEffect(() => {
    loadCashierProfile();
    ensureProfileDataInDatabase(); // Ensure profile data exists and is complete
  }, []);

  // Keep real-time analytics syncing limited to the dashboard. The POS screen
  // should spend its connection on the current sale, not background metrics.
  useEffect(() => {
    if (activeTab !== 'dashboard') return undefined;
    // Also subscribe to real-time transaction updates
    const subscription = supabase
      .channel('transactions-updates')
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'transactions'
      }, (payload) => {
        console.log('📊 Real-time update detected, refreshing metrics...', payload);
        loadDashboardData();
      })
      .subscribe();
    
    return () => {
      supabase.removeChannel(subscription);
    };
  }, [activeTab]);

  // Load weekly trends, department sales and achievements on the dashboard.
  useEffect(() => {
    if (activeTab === 'dashboard') {
      loadDashboardData();
      loadPerformanceData();
    }
  }, [activeTab]);

  // 🛒 Load Till Supplies and Order Stats
  useEffect(() => {
    const timer = window.setTimeout(loadTillSuppliesAndStats, 5000);
    return () => window.clearTimeout(timer);
  }, []);

  const loadTillSuppliesAndStats = async () => {
    try {
      const cachedUserId = getCachedIdentity()?.userId;
      if (cachedUserId) {
        const cached = await loadPortalSnapshot('cashier', cachedUserId, 'orders');
        if (cached?.value?.orderStats) setOrderStats(cached.value.orderStats);
        if (Array.isArray(cached?.value?.tillSupplies)) setTillSupplies(cached.value.tillSupplies);
      }

      // Load till supplies inventory
      const suppliesResponse = await cashierOrdersService.getTillSupplies();
      setTillSupplies(suppliesResponse.supplies || []);

      // Get current user ID (assuming you have auth)
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        // Load cashier's order statistics
        const statsResponse = await cashierOrdersService.getCashierOrders(user.id);
        setOrderStats({
          myOrders: statsResponse.orders?.length || 0,
          approved: statsResponse.stats?.approved || 0,
          totalPaid: statsResponse.stats?.totalPaid || 0,
          pending: statsResponse.stats?.pending || 0
        });
        if (cachedUserId) {
          savePortalSnapshot('cashier', cachedUserId, 'orders', {
            tillSupplies: suppliesResponse.supplies || [],
            orderStats: {
              myOrders: statsResponse.orders?.length || 0,
              approved: statsResponse.stats?.approved || 0,
              totalPaid: statsResponse.stats?.totalPaid || 0,
              pending: statsResponse.stats?.pending || 0
            }
          });
        }
      }
    } catch (error) {
      console.error('❌ Error loading till supplies:', error);
      // Use fallback static data if Supabase fails
      setTillSupplies([
        { id: 1, item_name: 'Shopping Bags (Small)', current_stock: 150, minimum_stock: 50, item_category: 'bags', unit_cost: 50 },
        { id: 2, item_name: 'Receipt Paper Rolls', current_stock: 8, minimum_stock: 15, item_category: 'paper', unit_cost: 5000 },
        { id: 3, item_name: 'Coin Trays', current_stock: 3, minimum_stock: 5, item_category: 'equipment', unit_cost: 12000 },
        { id: 4, item_name: 'Hand Sanitizer (500ml)', current_stock: 12, minimum_stock: 10, item_category: 'cleaning', unit_cost: 8000 },
        { id: 5, item_name: 'Price Tags', current_stock: 25, minimum_stock: 30, item_category: 'stationery', unit_cost: 2000 },
        { id: 6, item_name: 'Batteries (AA)', current_stock: 6, minimum_stock: 8, item_category: 'equipment', unit_cost: 3000 }
      ]);
    }
  };

  // Wholesale quantity-tier pricing: the highest tier whose min_quantity is
  // at or below the cart quantity wins, else the item's normal selling price.
  // A boutique variant line already has its price_adjustment baked into
  // item.price at add-time and is never wholesale-tiered — leave it as is.
  const getTieredUnitPrice = (item, quantity) => {
    const basePrice = item.selling_price || item.price || 0;
    if (item.variant_id || item.batch_id) return item.price;
    if (!item.priceTiers?.length) return basePrice;
    const applicable = item.priceTiers
      .filter(t => quantity >= t.min_quantity)
      .sort((a, b) => b.min_quantity - a.min_quantity)[0];
    return applicable ? parseFloat(applicable.unit_price) : basePrice;
  };

  // 🔥 ENHANCED POS Functions with Supabase Integration
  // `variant` (boutique size/color) is optional — when present, this cart
  // line is keyed by product+variant so different variants of the same
  // product stack as separate lines instead of merging into one.
  const addItemToTransaction = (product, variant = null, batch = null) => {
    // Services and listing-only items deliberately carry no POS inventory
    // row (see inventorySupabaseService.js) — their availability is
    // controlled by is_active, not stock, so skip the stock check for them.
    const isUnlimitedItem = ['service_item', 'listing_only'].includes(product.inventoryMode);
    const cartLineId = variant ? `${product.id}::${variant.id}` : batch ? `${product.id}::b::${batch.id}` : product.id;

    if (variant) {
      const currentQuantity = currentTransaction.items.find(item => item.cartLineId === cartLineId)?.quantity || 0;
      if ((variant.stock_quantity || 0) <= currentQuantity) {
        toast.error(`⚠️ Insufficient stock for ${product.name} (${variant.variant_value}). Available: ${variant.stock_quantity || 0}`);
        return;
      }
    } else if (batch) {
      const currentQuantity = currentTransaction.items.find(item => item.cartLineId === cartLineId)?.quantity || 0;
      if (Number(batch.remaining) <= currentQuantity) {
        toast.error(`⚠️ Insufficient stock for ${product.name} (${batchLabel(batch)}). Available: ${Number(batch.remaining)}`);
        return;
      }
    } else if (!isUnlimitedItem) {
      // Check if product has enough stock
      const productStock = product.stock || product.available_stock || 0;
      const currentQuantity = currentTransaction.items.find(item => item.cartLineId === cartLineId)?.quantity || 0;

      if (productStock <= currentQuantity) {
        toast.error(`⚠️ Insufficient stock for ${product.name}. Available: ${productStock}`);
        return;
      }
    }

    setCurrentTransaction(prev => {
      const existingItem = prev.items.find(item => item.cartLineId === cartLineId);
      let newItems;

      if (existingItem) {
        const newQuantity = existingItem.quantity + 1;
        newItems = prev.items.map(item =>
          item.cartLineId === cartLineId
            ? { ...item, quantity: newQuantity, price: getTieredUnitPrice(item, newQuantity) }
            : item
        );
      } else {
        // Use selling_price for Supabase products, price for sample products
        // A batch with its own price sells at that price; otherwise the product's.
        const batchPrice = batch && Number(batch.selling_price) > 0 ? Number(batch.selling_price) : null;
        const basePrice = batchPrice ?? getTieredUnitPrice(product, 1);
        const price = variant ? basePrice + (parseFloat(variant.price_adjustment) || 0) : basePrice;
        newItems = [...prev.items, {
          ...product,
          batches: undefined, // the picker's list doesn't belong on the cart line / receipt
          quantity: 1,
          price,
          cartLineId,
          variant_id: variant?.id || null,
          variant_label: variant ? `${variant.variant_name}: ${variant.variant_value}` : null,
          ...(batch ? {
            batch_id: batch.id,
            batch_label: batchLabel(batch),
            batch_expiry: batch.expiry_date,
            // totals read selling_price first, so it has to carry the batch price
            selling_price: price
          } : {}),
          name: variant ? `${product.name} (${variant.variant_value})` : batch ? `${product.name} (${batchLabel(batch)})` : product.name
        }];
      }

      const { subtotal, tax, total } = calculateTaxTotals(newItems, cashierProfile.tax_included !== false, {
        vatEnabled: cashierProfile.vat_enabled === true,
        vatRate: cashierProfile.vat_rate
      });

      return {
        ...prev,
        items: newItems,
        subtotal,
        tax,
        total
      };
    });

    // Clear cash received when cart changes
    setCashReceived('');
  };

  // Variants and batches are chosen before adding. A product with several
  // sellable batches opens the batch picker (each has its own price); a single
  // batch with its own price is used straight away.
  const chooseProductToAdd = (product) => {
    if (product.variants?.length) {
      setVariantPickerProduct(product);
      return;
    }
    const batches = product.batches || [];
    if (batches.length > 1) {
      setBatchPickerProduct(product);
      return;
    }
    const only = batches[0];
    addItemToTransaction(product, null, only && Number(only.selling_price) > 0 ? only : null);
  };

  // 🔥 Handle new product added - refresh products list
  const handleProductAdded = async (newProduct) => {
    console.log('✅ New product added:', newProduct);
    
    // Reload products to include the new one
    await loadProductsFromSupabase();
  };

  const handleBarcodeScanned = (barcode) => {
    console.log(`🔍 Searching for barcode: ${barcode}`);
    console.log(`📦 Total products in system: ${products.length}`);
    
    // Normalize barcode for better matching
    const normalizedBarcode = barcode.trim().toLowerCase();
    
    // Search in real products from Supabase with multiple matching strategies
    let product = products.find(p => {
      const barcodeMatch = p.barcode?.toLowerCase().trim() === normalizedBarcode;
      const idMatch = p.id?.toString().toLowerCase() === normalizedBarcode;
      const nameMatch = p.name?.toLowerCase().includes(normalizedBarcode);
      
      if (barcodeMatch || idMatch || nameMatch) {
        console.log(`✅ Found product: ${p.name} (Barcode: ${p.barcode})`);
        return true;
      }
      return false;
    });

    if (!product) {
      // Fallback to sample products
      product = sampleProducts.find(p => 
        p.barcode === barcode || 
        p.id === barcode ||
        p.name.toLowerCase().includes(barcode.toLowerCase())
      );
    }
    
    if (product) {
      // Product found - add to transaction (or ask which batch/variant)
      chooseProductToAdd(product);
      // ⚡ DON'T close scanner in cashier mode - keep open for continuous scanning
      // setShowBarcodeScanner(false);  // REMOVED FOR CASHIER MODE
      console.log(`✅ Product ${product.name} scanned and added to transaction!`);
    } else {
      // Product NOT found - store barcode and show notification
      console.log(`❌ Product NOT found for barcode: ${barcode}`);
      console.log(`📊 Searched ${products.length} products in inventory`);
      
      // Store the missing barcode for quick product addition
      setLastScannedBarcode(barcode);
      
      // Show warning notification with clear instructions
      toast.warning(
        <div className="space-y-3">
          <div>
            <p className="font-bold text-lg">⚠️ Product Not in System</p>
            <p className="text-sm mt-1">Barcode: <span className="font-mono font-bold text-yellow-300">{barcode}</span></p>
          </div>
          <p className="text-sm">This barcode is not registered in the inventory yet.</p>
          <div className="pt-2 border-t border-yellow-300">
            <p className="text-sm font-semibold text-yellow-100">📦 Action Required:</p>
            <p className="text-xs text-gray-200 mt-1">Please add this product to the system using the "Add Product" button to proceed with sales.</p>
          </div>
        </div>,
        { autoClose: 7000, pauseOnHover: true }
      );
      
      // Scanner stays open for user to try again or scan different product
    }
  };

  const removeItemFromTransaction = (cartLineId) => {
    setCurrentTransaction(prev => {
      const newItems = prev.items.filter(item => (item.cartLineId || item.id) !== cartLineId);
      const { subtotal, tax, total } = calculateTaxTotals(newItems, cashierProfile.tax_included !== false, {
        vatEnabled: cashierProfile.vat_enabled === true,
        vatRate: cashierProfile.vat_rate
      });

      return {
        ...prev,
        items: newItems,
        subtotal,
        tax,
        total
      };
    });

    // Clear cash received when cart changes
    setCashReceived('');
  };

  const updateItemQuantity = (cartLineId, newQuantity) => {
    if (newQuantity <= 0) {
      removeItemFromTransaction(cartLineId);
      return;
    }

    setCurrentTransaction(prev => {
      const newItems = prev.items.map(item =>
        (item.cartLineId || item.id) === cartLineId
          ? { ...item, quantity: newQuantity, price: getTieredUnitPrice(item, newQuantity) }
          : item
      );

      const { subtotal, tax, total } = calculateTaxTotals(newItems, cashierProfile.tax_included !== false, {
        vatEnabled: cashierProfile.vat_enabled === true,
        vatRate: cashierProfile.vat_rate
      });

      return {
        ...prev,
        items: newItems,
        subtotal,
        tax,
        total
      };
    });

    // Clear cash received when cart changes
    setCashReceived('');
  };

  // A cash sale should return the till to its normal state immediately. Keep
  // the receipt available as a small action prompt instead of blocking the
  // cashier with the full receipt preview.
  const presentReceipt = (data, { compact = false, delay = 0 } = {}) => {
    if (receiptPromptTimerRef.current) {
      window.clearTimeout(receiptPromptTimerRef.current);
      receiptPromptTimerRef.current = null;
    }

    setReceiptData(data);
    setReceiptDisplayMode(compact ? 'prompt' : 'preview');

    const show = () => setShowReceiptModal(true);
    if (delay > 0) window.setTimeout(show, delay);
    else show();

    if (compact) {
      receiptPromptTimerRef.current = window.setTimeout(() => {
        setShowReceiptModal(false);
        setReceiptData(null);
        setReceiptDisplayMode('preview');
        receiptPromptTimerRef.current = null;
      }, 5000 + delay);
    }
  };

  const dismissReceipt = () => {
    if (receiptPromptTimerRef.current) {
      window.clearTimeout(receiptPromptTimerRef.current);
      receiptPromptTimerRef.current = null;
    }
    setShowReceiptModal(false);
    setReceiptData(null);
    setReceiptDisplayMode('preview');
  };

  const processPayment = async (paymentMethodId) => {
    console.log('🔔 processPayment called with:', paymentMethodId);

    // A service job (e.g. laundry) can only be paid in full once it's ready
    // for collection — billing it later (drop-off, unpaid/partial) is always
    // allowed regardless of job status. Re-checked here as a safety net
    // behind the button's own disabled state.
    if (hasServiceItem && !billLater && jobStatus !== 'ready_for_collection') {
      toast.error('⚠️ Mark the job "Ready for Collection" before taking full payment, or bill the customer later.');
      return;
    }

    // IcanEra Wallet - Open wallet page with receive modal pre-filled
    if (paymentMethodId === 'icanera_wallet') {
      // The wallet needs a live QR scan/verification round trip; only cash can
      // be recorded on the device and sent later.
      if (!navigator.onLine) {
        toast.error('📴 IcanEra Wallet needs an internet connection. Take cash instead, or wait until you are back online.');
        return;
      }
      if (!currentTransaction.items.length) {
        toast.error('Add products before accepting an IcanEra payment.');
        return;
      }

      setPaymentProcessing(true);
      try {
        // Services/listing-only items have no POS inventory row, and
        // variant items are deducted from product_variants by the DB
        // trigger instead — skip all three here.
        const itemsToPreDeduct = currentTransaction.items
          .filter(item => !item.variant_id && !['service_item', 'listing_only'].includes(item.inventoryMode))
          .map(item => ({
            product_id: item.id,
            quantity: item.quantity,
            batch_id: item.batch_id || null
          }));
        const stockUpdated = itemsToPreDeduct.length === 0 ? true : await inventoryService.adjustStockAfterSale(
          itemsToPreDeduct,
          `PREPAY_${Date.now()}`,
          cashierProfile.supermarket_id
        );
        if (!stockUpdated) {
          throw new Error('Products could not be deducted from inventory. Payment was not started.');
        }
        setIcanInventoryPrepared(true);
        // Reflect the deduction immediately in the cashier's product list.
        await loadProductsFromSupabase();
      } catch (error) {
        console.error('IcanEra inventory preparation failed:', error);
        setIcanInventoryPrepared(false);
        toast.error(error.message || 'Inventory check failed. Payment was not started.');
        setPaymentProcessing(false);
        return;
      }
      setPaymentProcessing(false);
      console.log('💎 Opening IcanEra Wallet with receive tab...');
      console.log('💎 Transaction total:', currentTransaction.total);
      
      setPaymentModal(false);
      setShowIcanReceiveModal(true);
      
      return;
    }

    // IcanEra Digital Card - the customer shows the card from their IcanEra wallet, the cashier scans it and the
    // customer types their wallet PIN. Nothing is reserved while they do: stock is deducted when the payment is
    // confirmed (see handleIcanPaymentReceived), so a card that is never accepted leaves stock alone.
    if (paymentMethodId === DIGITAL_CARD_CHOOSER_ID) {
      if (!navigator.onLine) {
        toast.error('📴 A card payment needs an internet connection. Take cash instead, or wait until you are back online.');
        return;
      }
      if (!currentTransaction.items.length) {
        toast.error('Add products before taking a card payment.');
        return;
      }
      const cardProblem = digitalCardAmountProblem(currentTransaction.total);
      if (cardProblem) {
        toast.error(cardProblem);
        return;
      }
      if (!cashierProfile.supermarket_id) {
        toast.error('Your store is still loading - try again in a moment.');
        return;
      }
      setPaymentModal(false);
      setShowDigitalCardModal(true);
      return;
    }

    // IcanEra Mobile / Card - the customer needs no IcanEra account. Nothing is reserved while the
    // customer decides: stock is deducted when the payment is confirmed (see handleIcanPaymentReceived),
    // so a request that is never paid leaves stock alone.
    if (paymentMethodId === MOBILE_CARD_METHOD_ID) {
      if (!navigator.onLine) {
        toast.error('📴 Mobile Money / card needs an internet connection. Take cash instead, or wait until you are back online.');
        return;
      }
      if (!currentTransaction.items.length) {
        toast.error('Add products before taking a Mobile Money / card payment.');
        return;
      }
      const amountProblem = mobileCardAmountProblem(currentTransaction.total);
      if (amountProblem) {
        toast.error(amountProblem);
        return;
      }
      if (!cashierProfile.supermarket_id) {
        toast.error('Your store is still loading - try again in a moment.');
        return;
      }
      setPaymentModal(false);
      setShowMobileCardModal(true);
      return;
    }
    
    setPaymentProcessing(true);
    const paymentMethod = paymentMethods.find(pm => pm.id === paymentMethodId);
    const isCashPayment = paymentMethodId === 'cash_ugx';
    
    try {
      const fee = 0;
      const finalAmount = currentTransaction.total;

      // Cash - Simple validation (skipped when billing the customer later —
      // a drop-off sale can be recorded with partial or zero payment now)
      if (paymentMethodId === 'cash_ugx' && cashReceived && !billLater) {
        const cashAmount = parseFloat(cashReceived);
        if (cashAmount < currentTransaction.total) {
          throw new Error('Insufficient cash received. Please enter the correct amount.');
        }
      }

      // Amount actually paid right now. A "bill later" sale may have 0 or a
      // partial amount entered; an ordinary sale defaults to the full total
      // (preserving existing paid-in-full behavior).
      const amountPaidNow = billLater
        ? (cashReceived ? parseFloat(cashReceived) : 0)
        : finalAmount;

      // Both payments succeed - record real transactions
      const isSuccessful = true;
      
      if (!isSuccessful) {
        throw new Error('Payment failed - please try again');
      }
      
      const saleId = `SALE_${Date.now()}`;
      
      const result = {
        success: true,
        transactionId: `${paymentMethodId.toUpperCase()}_${Date.now()}`,
        amount: currentTransaction.total,
        fee: fee,
        finalAmount: finalAmount,
        paymentMethod: paymentMethod.name,
        timestamp: new Date().toISOString(),
        taxIncluded: cashierProfile.tax_included !== false,
        receipt: {
          items: currentTransaction.items,
          subtotal: currentTransaction.subtotal,
          tax: currentTransaction.tax,
          taxIncluded: cashierProfile.tax_included !== false,
          total: currentTransaction.total,
          cashier: cashierProfile.name,
          register: cashierProfile.register
        }
      };
      
      setPaymentResult(result);

      // Items with no POS inventory row (services, listing-only) and variant
      // items (deducted by the DB trigger) are skipped for stock updates.
      const itemsForStockUpdate = currentTransaction.items
        .filter(item => !item.variant_id && !['service_item', 'listing_only'].includes(item.inventoryMode))
        .map(item => ({
          product_id: item.id,
          quantity: item.quantity,
          batch_id: item.batch_id || null
        }));

      const transactionPayload = {
        items: currentTransaction.items,
        subtotal: currentTransaction.subtotal,
        tax: currentTransaction.tax,
        taxIncluded: cashierProfile.tax_included !== false,
        vatEnabled: cashierProfile.vat_enabled === true,
        vatRate: cashierProfile.vat_rate,
        total: currentTransaction.total,
        paymentMethod: paymentMethod,
        paymentReference: result.transactionId,
        paymentFee: fee,
        amountPaid: amountPaidNow,
        changeGiven: amountPaidNow > currentTransaction.total ? amountPaidNow - currentTransaction.total : 0,
        jobStatus: hasServiceItem ? jobStatus : null,
        customer: currentTransaction.customer || { name: 'Walk-in Customer' },
        cashier: cashierProfile,
        register: cashierProfile.register,
        location: cashierProfile.location || 'Kampala Main Branch',
        supermarket_id: cashierProfile.supermarket_id, // Add supermarket_id for proper isolation
        // Fixed up front so a sale that was sent but never acknowledged can be
        // replayed without inserting twice; soldAt keeps the real time of sale.
        clientTransactionId: generateTransactionId(),
        soldAt: result.timestamp
      };

      // Records the sale on this device to be sent once the backend is
      // reachable: the cash is already collected, so the sale is real now.
      // Replayed through the same saveTransaction/adjustStockAfterSale.
      const recordSaleOffline = async () => {
        await queueSale(transactionPayload, itemsForStockUpdate.length ? {
          items: itemsForStockUpdate, saleId, supermarketId: cashierProfile?.supermarket_id || null
        } : null);
        setPendingSalesCount((n) => n + 1);

        // The server's stock doesn't know about this sale yet, so take it off
        // the on-device copy too, or the same last unit could be sold again.
        if (itemsForStockUpdate.length) {
          const sold = new Map(itemsForStockUpdate.map(i => [i.product_id, i.quantity]));
          const updated = products.map(p => sold.has(p.id)
            ? { ...p, stock: Math.max(0, p.stock - sold.get(p.id)), available_stock: p.available_stock - sold.get(p.id) }
            : p);
          setProducts(updated);
          if (cashierProfile?.supermarket_id) {
            saveCatalog(cashierProfile.supermarket_id, updated, { keepSavedAt: true });
          }
        }

        presentReceipt({
          ...result,
          id: null,
          receiptNumber: `PENDING-${saleId}`,
          transactionId: result.transactionId,
          amountPaid: amountPaidNow,
          changeGiven: amountPaidNow > currentTransaction.total ? amountPaidNow - currentTransaction.total : 0,
          paymentStatus: amountPaidNow >= currentTransaction.total ? 'paid' : (amountPaidNow > 0 ? 'partial' : 'unpaid'),
          balanceDue: Math.max(0, currentTransaction.total - amountPaidNow),
          jobStatus: hasServiceItem ? jobStatus : null,
          pendingSync: true
        }, { compact: isCashPayment });
      };

      // Set when the sale went to the queue (which also covers its stock update).
      let queuedInstead = false;

      // 🔥 NEW: Save transaction to database
      let receiptSaved = false;
      let savedReceiptNumber = null;

      if (!navigator.onLine) {
        await recordSaleOffline();
        queuedInstead = true;
      } else try {
        console.log('💾 Attempting to save transaction:', {
          items: currentTransaction.items.length,
          total: currentTransaction.total,
          supermarket_id: cashierProfile?.supermarket_id,
          cashier: cashierProfile?.name
        });

        // "Online" per the browser can still mean a dead uplink where a request
        // hangs. Past this, queue the sale (the fixed clientTransactionId makes
        // a late-arriving original harmless).
        const saveResult = await Promise.race([
          transactionService.saveTransaction(transactionPayload),
          new Promise((resolve) => setTimeout(
            () => resolve({ success: false, error: 'Request timed out' }), isCashPayment ? 5000 : 15000
          ))
        ]);

        if (saveResult && saveResult.success) {
          console.log('✅ Transaction saved successfully:', {
            receiptNumber: saveResult.receiptNumber,
            transactionId: saveResult.transactionId
          });
          receiptSaved = true;
          savedReceiptNumber = saveResult.receiptNumber || `RCP-${Date.now()}`;

          // Set receipt data for display — an unpaid/partial sale renders
          // as an INVOICE (see Receipt.jsx / receiptGeneratorService.js),
          // a fully paid one renders as the usual RECEIPT.
          presentReceipt({
            ...result,
            id: saveResult.transaction?.id,
            receiptNumber: savedReceiptNumber,
            transactionId: saveResult.transactionId || result.transactionId,
            amountPaid: amountPaidNow,
            changeGiven: amountPaidNow > currentTransaction.total ? amountPaidNow - currentTransaction.total : 0,
            paymentStatus: saveResult.paymentStatus,
            balanceDue: saveResult.balanceDue,
            jobStatus: hasServiceItem ? jobStatus : null
          }, { compact: isCashPayment });
          
          // 💾 Save receipt to Supabase using receipt service
          const receiptData = {
            receiptNumber: savedReceiptNumber,
            transactionId: saveResult.transactionId || result.transactionId,
            timestamp: new Date().toISOString(),
            items: currentTransaction.items,
            subtotal: currentTransaction.subtotal,
            tax: currentTransaction.tax,
            total: currentTransaction.total,
            paymentMethod: paymentMethod.name,
            amountPaid: amountPaidNow,
            changeGiven: amountPaidNow > currentTransaction.total ? amountPaidNow - currentTransaction.total : 0,
            cashier: cashierProfile.name
          };

          // Save to Supabase via receipt service
          try {
            const receiptSaveResult = await Promise.race([
              receiptService.saveReceipt({
              receiptNumber: savedReceiptNumber,
              transactionId: saveResult.transactionId || result.transactionId,
              cashierId: cashierProfile?.user_id || cashierProfile?.id,
              cashierName: cashierProfile.name,
              customerName: result.customer?.name || 'Walk-in Customer',
              totalAmount: currentTransaction.total,
              paymentMethod: paymentMethod.name,
              itemsJson: currentTransaction.items,
              subtotal: currentTransaction.subtotal,
              taxAmount: currentTransaction.tax,
              amountPaid: amountPaidNow,
              changeGiven: amountPaidNow > currentTransaction.total ? amountPaidNow - currentTransaction.total : 0,
              registerNumber: cashierProfile.register || 'POS-001',
              storeLocation: cashierProfile.location || 'Kampala Main Branch'
              }),
              new Promise((resolve) => setTimeout(
                () => resolve({ success: false, error: 'Receipt history is saving in the background' }),
                250
              ))
            ]);
            
            if (receiptSaveResult.success) {
              console.log('✅ Receipt saved to Supabase:', receiptSaveResult.receipt);
            } else {
              console.warn('⚠️ Could not save receipt to Supabase:', receiptSaveResult.error);
            }
          } catch (supabaseError) {
            console.warn('⚠️ Supabase receipt save failed:', supabaseError);
          }
          
          // Also save to localStorage as backup
          try {
            const existingReceipts = JSON.parse(localStorage.getItem('receipts') || '[]');
            existingReceipts.unshift(receiptData);
            localStorage.setItem('receipts', JSON.stringify(existingReceipts.slice(0, 100))); // Keep last 100
            console.log('💾 Receipt saved to local storage as backup');
          } catch (storageError) {
            console.warn('⚠️ Could not save to localStorage:', storageError);
          }
          
          // Show receipt modal after a brief delay
        } else if (isNetworkFailure(saveResult?.error)) {
          // Browser says online but the backend didn't answer: queue it.
          console.warn('⚠️ Backend unreachable, queueing sale:', saveResult?.error);
          await recordSaleOffline();
          queuedInstead = true;
        } else {
          console.error('❌ Failed to save transaction:', saveResult?.error);
          
          // Fallback: Create receipt with temporary number
          savedReceiptNumber = `RCP-${Date.now()}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`;
          console.warn('⚠️ Using fallback receipt number:', savedReceiptNumber);
          
          presentReceipt({
            ...result,
            receiptNumber: savedReceiptNumber,
            transactionId: result.transactionId,
            amountPaid: amountPaidNow,
            changeGiven: amountPaidNow > currentTransaction.total ? amountPaidNow - currentTransaction.total : 0
          }, { compact: isCashPayment });
          
          // 💾 Save fallback receipt to localStorage
          try {
            const existingReceipts = JSON.parse(localStorage.getItem('receipts') || '[]');
            existingReceipts.unshift({
              receiptNumber: savedReceiptNumber,
              transactionId: result.transactionId,
              timestamp: new Date().toISOString(),
              items: currentTransaction.items,
              subtotal: currentTransaction.subtotal,
              tax: currentTransaction.tax,
              total: currentTransaction.total,
              paymentMethod: paymentMethod.name,
              amountPaid: amountPaidNow,
              changeGiven: amountPaidNow > currentTransaction.total ? amountPaidNow - currentTransaction.total : 0,
              cashier: cashierProfile.name,
              syncStatus: 'pending' // Mark for sync later
            });
            localStorage.setItem('receipts', JSON.stringify(existingReceipts.slice(0, 100)));
            console.log('💾 Fallback receipt saved to local storage');
            receiptSaved = true;
          } catch (storageError) {
            console.warn('⚠️ Could not save to localStorage:', storageError);
          }
          
          toast.warning('⚠️ Receipt saved locally - syncing with server...');
        }
      } catch (saveError) {
        console.error('❌ Error saving transaction:', saveError);

        if (isNetworkFailure(saveError)) {
          await recordSaleOffline();
          queuedInstead = true;
        } else {
        // Fallback: Save to localStorage
        savedReceiptNumber = `RCP-${Date.now()}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`;
        
        presentReceipt({
          ...result,
          receiptNumber: savedReceiptNumber,
          transactionId: result.transactionId,
          amountPaid: amountPaidNow,
          changeGiven: amountPaidNow > currentTransaction.total ? amountPaidNow - currentTransaction.total : 0
        }, { compact: isCashPayment });
        
        try {
          const existingReceipts = JSON.parse(localStorage.getItem('receipts') || '[]');
          existingReceipts.unshift({
            receiptNumber: savedReceiptNumber,
            transactionId: result.transactionId,
            timestamp: new Date().toISOString(),
            items: currentTransaction.items,
            subtotal: currentTransaction.subtotal,
            tax: currentTransaction.tax,
            total: currentTransaction.total,
            paymentMethod: paymentMethod.name,
            amountPaid: amountPaidNow,
            changeGiven: amountPaidNow > currentTransaction.total ? amountPaidNow - currentTransaction.total : 0,
            cashier: cashierProfile.name,
            syncStatus: 'pending'
          });
          localStorage.setItem('receipts', JSON.stringify(existingReceipts.slice(0, 100)));
          receiptSaved = true;
          console.log('💾 Receipt saved to local storage (error fallback)');
        } catch (storageError) {
          console.warn('⚠️ Could not save to localStorage:', storageError);
        }
        
        toast.warning('⚠️ Receipt saved locally - will sync when online');
        }
      }

      // 🔥 Update stock in Supabase after successful payment (skipped when the
      // sale was queued — the queue replays the stock update with the sale).
      // See itemsForStockUpdate above for which lines are excluded and why.
      if (!queuedInstead) {
        const updateStock = async () => { try {
        const stockUpdated = itemsForStockUpdate.length === 0
          ? true
          : await inventoryService.adjustStockAfterSale(itemsForStockUpdate, saleId);

        if (stockUpdated) {
          console.log('✅ Stock updated successfully in Supabase');
          
          // Reload products to reflect updated stock
          setTimeout(() => {
            loadProductsFromSupabase();
          }, 1000);
        } else {
          console.warn('⚠️ Stock update failed, but payment successful');
          toast.warning('⚠️ Payment successful but stock update failed. Please check inventory.');
        }
      } catch (stockError) {
        console.error('❌ Error updating stock:', stockError);
        toast.warning('⚠️ Payment successful but stock update failed.');
        }
        };
        if (isCashPayment) void updateStock();
        else await updateStock();
      }
      
      // Clear transaction after successful payment
      const clearCompletedSale = () => {
        setCurrentTransaction({
          items: [],
          subtotal: 0,
          tax: 0,
          total: 0,
          paymentMethod: null,
          customer: null
        });
        setShowMobileCartPage(false);
        setPaymentModal(false);
        setPaymentResult(null);
        setBillLater(false);
        setJobStatus('pending');
      };
      if (isCashPayment) clearCompletedSale();
      else setTimeout(clearCompletedSale, 3000);
      
    } catch (error) {
      setPaymentResult({
        success: false,
        error: error.message,
        paymentMethod: paymentMethod.name
      });
    } finally {
      setPaymentProcessing(false);
    }
  };

  const emptyTransaction = { items: [], subtotal: 0, tax: 0, total: 0, paymentMethod: null, customer: null };

  // Leave the payment screen, keeping its sale waiting (or putting a new sale on hold so the till is free).
  const closeMobileCardScreen = () => {
    setShowMobileCardModal(false);
    setMobileCardResume(null);
    pending.setForegroundId(null);
  };

  const parkMobileCardSale = ({ charge, contact }) => {
    if (mobileCardResume) { closeMobileCardScreen(); return; } // already on the list: just go back to the till
    const id = pending.park({ charge, sale: currentTransaction, contact });
    if (!id) { toast.error('Too many sales are already waiting - finish or cancel one first.'); return; }
    closeMobileCardScreen();
    setShowMobileCartPage(false);
    setCurrentTransaction(emptyTransaction);
    setCashReceived('');
    setBillLater(false);
    setJobStatus('pending');
  };

  const openPendingSale = (entry) => {
    pending.setForegroundId(entry.id);
    setMobileCardResume(entry);
    setShowMobileCardModal(true);
  };

  // A waiting sale's receipt, opened on request. It never touches the basket on screen.
  const openParkedReceipt = (receipt) => {
    if (showReceiptModal) { toast.info('Close the receipt on screen first.'); return; }
    setReceiptData({ ...receipt, parked: true });
    setShowReceiptModal(true);
  };

  // A confirmed IcanEra payment (wallet QR, or Mobile Money / card): record the sale, receipt and stock.
  // `parked` is set for a sale that was waiting for its payment while the cashier served someone else: it is recorded
  // from its own saved basket (never the one on screen), no screen is closed, and the receipt is handed to
  // parked.onReceipt instead of opening over whatever the cashier is doing. Resolves the receipt data (or null).
  const handleIcanPaymentReceived = async (paymentData, method, parked = null) => {
    // Payment received successfully!
    // A customer who was sent the Mobile / Card link may still have chosen to pay from their IcanEra
    // wallet (no fee): book the sale under the way it was really paid.
    const paidMethod = method.id === MOBILE_CARD_METHOD_ID && paymentData.channel === 'wallet'
      ? WALLET_PAYMENT_METHOD
      : method;
    const isMobileCard = paidMethod.id === MOBILE_CARD_METHOD_ID;
    const sale = parked?.sale || currentTransaction;
    let presentedReceipt = null;
    const presentReceipt = (data) => {
      presentedReceipt = parked ? { ...data, parked: true } : data;
      if (parked) {
        parked.onReceipt?.(presentedReceipt);
      } else {
        setReceiptData(data);
        setTimeout(() => setShowReceiptModal(true), 500);
      }
    };
    console.log(`💎 ${paidMethod.name} payment received:`, paymentData);

    // Close whichever receive modal collected it (a parked sale has none open: the cashier is elsewhere)
    if (!parked) {
      setShowIcanReceiveModal(false);
      setShowMobileCardModal(false);
      setShowDigitalCardModal(false);
    }

    const customerName = sale.customer?.name || paymentData.payerName || 'Walk-in Customer';
    const customer = sale.customer || { name: customerName };
    const receiptNote = isMobileCard
      ? `Mobile Money / card via Flutterwave (${mobileCardChannelLabel(paymentData.channel)}) | ref ${paymentData.paymentCode}`
        + (paymentData.processingFeeUGX > 0 ? ` | customer also paid a UGX ${Number(paymentData.processingFeeUGX).toLocaleString()} processing fee` : '')
      : paymentData.cardLast4
        ? `IcanEra digital card ending ${paymentData.cardLast4} (PIN approved at the till) | ref ${paymentData.paymentCode}`
        : `ICAN payment code: ${paymentData.paymentCode}`;
    // Mobile / card holds no stock while waiting, and a wallet QR payment only has it once prepared.
    const stockAlreadyDeducted = !isMobileCard && method.id !== MOBILE_CARD_METHOD_ID && icanInventoryPrepared;
    
    // Create receipt data
    const result = {
      success: true,
      transactionId: paymentData.transactionId || (isMobileCard ? paymentData.paymentCode : `ICAN_${Date.now()}`),
      amount: sale.total,
      fee: 0,
      finalAmount: sale.total,
      paymentMethod: paidMethod.name,
      timestamp: new Date().toISOString(),
      taxIncluded: cashierProfile.tax_included !== false,
      receipt: {
        items: sale.items,
        subtotal: sale.subtotal,
        tax: sale.tax,
        taxIncluded: cashierProfile.tax_included !== false,
        total: sale.total,
        cashier: cashierProfile.name,
        register: cashierProfile.register
      }
    };

    // The reference stored with the sale: the charge reference for Mobile / Card, the ICAN transaction otherwise.
    const paymentReference = isMobileCard ? paymentData.paymentCode : result.transactionId;

    // A confirmed payment is already final even if the POS transaction
    // insert fails because of a legacy schema column. Preserve a
    // cashier/admin receipt for the completed payment.
    const saveWalletFallbackReceipt = async () => {
      const receiptNumber = `ICAN-RCP-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
      const transactionId = paymentData.transactionId || result.transactionId;
      await receiptService.saveReceipt({
        receiptNumber,
        transactionId,
        cashierId: cashierProfile?.user_id || cashierProfile?.id,
        cashierName: cashierProfile.name,
        customerName,
        totalAmount: sale.total,
        paymentMethod: paidMethod.name,
        paymentReference,
        itemsJson: sale.items,
        subtotal: sale.subtotal,
        taxAmount: sale.tax,
        amountPaid: sale.total,
        changeGiven: 0,
        registerNumber: cashierProfile.register || 'POS-001',
        storeLocation: cashierProfile.location || 'Kampala Main Branch',
        notes: receiptNote
      });
      presentReceipt({
        ...result,
        receiptNumber,
        transactionId,
        amountPaid: sale.total,
        changeGiven: 0
      });
      return receiptNumber;
    };

    // Save transaction to database. Inventory is finalized separately
    // below so a receipt/RLS failure cannot leave a paid sale in stock.
    let inventoryUpdated = false;
    try {
      const saveResult = await transactionService.saveTransaction({
        items: sale.items,
        subtotal: sale.subtotal,
        tax: sale.tax,
        total: sale.total,
        vatEnabled: cashierProfile.vat_enabled === true,
        vatRate: cashierProfile.vat_rate,
        paymentMethod: { id: paidMethod.id, name: paidMethod.name },
        paymentReference,
        paymentFee: 0,
        amountPaid: sale.total,
        changeGiven: 0,
        customer,
        cashier: cashierProfile,
        register: cashierProfile.register,
        location: cashierProfile.location || 'Kampala Main Branch',
        supermarket_id: cashierProfile.supermarket_id, // Add supermarket_id
        icanAmount: paymentData.icanAmount,
        merchantName: 'SupermartKera',
        walletTransactionId: paymentData.transactionId,
        expenditureType: 'business',
        expenditureCategory: 'business_expense',
        clientTransactionId: isMobileCard ? `TXN_${paymentData.paymentCode}` : null
      });

      if (saveResult.success) {
        console.log('✅ Transaction saved:', saveResult.receiptNumber);
        
        // Persist the cashier-side receipt as proof of the completed ICAN payment.
        const cashierReceipt = await receiptService.saveReceipt({
          receiptNumber: saveResult.receiptNumber,
          transactionId: saveResult.transactionId || result.transactionId,
          cashierId: cashierProfile?.user_id || cashierProfile?.id,
          cashierName: cashierProfile.name,
          customerName,
          totalAmount: sale.total,
          paymentMethod: paidMethod.name,
          paymentReference,
          itemsJson: sale.items,
          subtotal: sale.subtotal,
          taxAmount: sale.tax,
          amountPaid: sale.total,
          changeGiven: 0,
          registerNumber: cashierProfile.register || 'POS-001',
          storeLocation: cashierProfile.location || 'Kampala Main Branch',
          notes: receiptNote
        });
        if (!cashierReceipt.success) {
          console.warn('Cashier receipt was not persisted:', cashierReceipt.error);
        }

        // Set receipt data for display
        presentReceipt({
          ...result,
          receiptNumber: saveResult.receiptNumber,
          transactionId: saveResult.transactionId,
          amountPaid: sale.total,
          changeGiven: 0
        });
        
        // Inventory is normally deducted before the QR/PIN flow opens.
        // Reconcile older/in-flight payments that reached this callback
        // without that preparation marker.
        if (stockAlreadyDeducted) {
          inventoryUpdated = true;
        } else {
          // Services / listing-only items have no stock row and variants are deducted by the DB trigger.
          const itemsToDeduct = sale.items
            .filter(item => !item.variant_id && !['service_item', 'listing_only'].includes(item.inventoryMode))
            .map(item => ({
              product_id: item.id,
              quantity: item.quantity,
              batch_id: item.batch_id || null
            }));
          inventoryUpdated = itemsToDeduct.length === 0 ? true : await inventoryService.adjustStockAfterSale(
            itemsToDeduct,
            `SALE_${Date.now()}`,
            cashierProfile.supermarket_id
          );
        }
        if (inventoryUpdated) {
          await loadProductsFromSupabase();
        }
      } else {
        console.error('❌ Failed to save transaction:', saveResult.error);
        const fallbackReceipt = await saveWalletFallbackReceipt();
        toast.warning(`⚠️ Payment saved with receipt ${fallbackReceipt}`);
      }
    } catch (saveError) {
      console.error('❌ Error saving transaction:', saveError);
      const fallbackReceipt = await saveWalletFallbackReceipt();
      toast.warning(`⚠️ Payment saved with receipt ${fallbackReceipt}`);
    }

    if (!inventoryUpdated) {
      toast.error('Payment received but the stock could not be deducted. Please reconcile this sale.');
    }
    if (!isMobileCard) setIcanInventoryPrepared(false);
    return presentedReceipt;
  };

  const formatUGX = (amount) => {
    return new Intl.NumberFormat('en-UG', {
      style: 'currency',
      currency: 'UGX',
      minimumFractionDigits: 0
    }).format(amount);
  };

  const getPaymentMethodData = () => [
    { name: 'Mobile money', value: performanceMetrics.mobileMoneyTransactions, color: '#c4a052' },
    { name: 'Cash', value: performanceMetrics.cashTransactions, color: '#0f766e' },
    { name: 'Card', value: performanceMetrics.cardTransactions, color: '#312e81' }
  ].filter(method => method.value > 0);

  // 🛒 ORDER SUBMISSION FUNCTION
  const submitSupplyOrder = async (orderDataFromModal) => {
    try {
      setSubmittingOrder(true);

      // Get current user
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        toast.error('❌ You must be logged in to submit orders');
        return;
      }

      // Prepare order data (use camelCase as expected by service)
      const orderData = {
        cashierId: user.id,
        cashierName: user.user_metadata?.full_name || user.email || 'Cashier',
        registerNumber: 'POS-01', // You can make this dynamic
        location: 'Kampala Main Branch',
        items: orderDataFromModal.items.map(item => ({
          name: item.item_name,
          category: item.item_category,
          quantity: item.quantity,
          unitCost: item.unit_cost,
          supplyId: item.id
        })),
        priority: orderDataFromModal.priority,
        notes: orderDataFromModal.notes
      };

      // Submit order to Supabase
      const result = await cashierOrdersService.createOrder(orderData);

      if (result.success) {
        setShowOrderModal(false);
        
        // Reload order stats
        await loadTillSuppliesAndStats();
      } else {
        throw new Error(result.error);
      }
      
    } catch (error) {
      console.error('❌ Error submitting order:', error);
      toast.error(`Failed to submit order: ${error.message}`);
    } finally {
      setSubmittingOrder(false);
    }
  };

  const getGreeting = () => {
    const hour = currentTime.getHours();
    if (hour < 12) return 'Good Morning';
    if (hour < 17) return 'Good Afternoon';
    return 'Good Evening';
  };

  const getShiftStatus = () => {
    const hour = currentTime.getHours();
    if (hour >= 7 && hour < 15) return { status: 'On Shift', icon: '🛒', color: 'text-green-600' };
    if (hour >= 15 && hour < 23) return { status: 'Off Shift', icon: '🏠', color: 'text-blue-600' };
    return { status: 'Closed', icon: '🌙', color: 'text-purple-600' };
  };

  const toggleTask = (taskId) => {
    setDailyTasks(tasks => 
      tasks.map(task => 
        task.id === taskId 
          ? { ...task, completed: !task.completed }
          : task
      )
    );
  };

  // Service items (e.g. laundry) have no stock and go through the job-status
  // + invoice/receipt flow instead of a simple paid-in-full sale.
  const hasServiceItem = currentTransaction.items.some(item => item.inventoryMode === 'service_item');
  const mobileCartQuantity = currentTransaction.items.reduce((sum, item) => sum + item.quantity, 0);
  const normalizedSearchTerm = searchTerm.trim().toLowerCase();
  const filteredCatalogProducts = products.filter(product => {
    if (!normalizedSearchTerm) return true;
    return [product.name, product.sku, product.barcode, product.category, product.categoryName]
      .some(value => String(value || '').toLowerCase().includes(normalizedSearchTerm));
  });
  const renderPOS = () => (
    <div className={`cashier-pos-page animate-fadeInUp${showMobileCartPage ? ' is-mobile-cart-open' : ''}`}>
      <header className="cashier-pos-heading">
        <div>
          <p className="classic-eyebrow">Cashier · Sales counter</p>
          <h2><FiShoppingCart aria-hidden="true" /> Point of Sale</h2>
          <p>Find an item, add it to the basket, and complete the sale.</p>
        </div>
        <div className="cashier-pos-register">
          <FiHash aria-hidden="true" />
          <span><small>Register</small><strong>{cashierProfile?.register || 'Till #1'}</strong></span>
        </div>
      </header>

      <div className={`cashier-pos-columns${showProducts ? '' : ' is-scan-mode'}${posPanelFocus === 'catalog' ? ' is-catalog-focus' : ''}${posPanelFocus === 'basket' ? ' is-basket-focus' : ''}`}>
        {/* Product Selection */}
        <section className={`cashier-pos-catalog${posPanelFocus === 'basket' ? ' is-collapsed' : ''}`} aria-labelledby="cashier-pos-catalog-title">
          <button
            type="button"
            className="cashier-pos-collapsed-toggle"
            onClick={() => setPosPanelFocus('catalog')}
            aria-label="Expand products and scanner"
            title="Expand products and scanner"
          >
            {showProducts ? <FiPackage aria-hidden="true" /> : <FiCamera aria-hidden="true" />}
            <span>{showProducts ? 'Products' : 'Scan'}</span>
            <FiMaximize2 aria-hidden="true" />
          </button>
          <div className="cashier-pos-catalog-content">
          <div className="cashier-pos-catalog-header">
            <div>
              <p className="classic-eyebrow">{showProducts ? 'Store catalogue' : 'Scan mode'}</p>
              <h3 id="cashier-pos-catalog-title">{showProducts ? 'Choose products' : 'Scan products'}</h3>
            </div>
            <div className="cashier-pos-catalog-actions">
              {/* Show the product grid, or hide it and let scanning take the large area */}
              <div className="cashier-pos-view-toggle" role="group" aria-label="Catalogue view">
                <button
                  type="button"
                  className={showProducts ? 'is-active' : ''}
                  aria-pressed={showProducts}
                  onClick={() => setShowProducts(true)}
                  title="Show the product grid"
                >
                  <FiPackage aria-hidden="true" />
                  <span>Products</span>
                </button>
                <button
                  type="button"
                  aria-pressed={!showProducts}
                  onClick={() => setShowProducts(false)}
                  title="Scan a product with the camera or a barcode scanner"
                  aria-label="Scan products"
                  className={`cashier-pos-scan-toggle${!showProducts ? ' is-active' : ''}`}
                >
                  <span>Scan</span>
                </button>
              </div>
              <button
                onClick={loadProductsFromSupabase}
                disabled={refreshingProducts}
                className="cashier-pos-action"
                title="Refresh products from Manager Portal"
              >
                <FiRefreshCw className={refreshingProducts ? 'animate-spin' : ''} />
                <span>{refreshingProducts ? 'Loading...' : 'Refresh'}</span>
              </button>
              <button
                type="button"
                className="cashier-pos-action cashier-pos-focus-action"
                onClick={() => setPosPanelFocus(posPanelFocus === 'catalog' ? 'split' : 'catalog')}
                aria-pressed={posPanelFocus === 'catalog'}
                title={posPanelFocus === 'catalog' ? 'Return to split view' : 'Focus products or scanner'}
              >
                {posPanelFocus === 'catalog' ? <FiMinimize2 aria-hidden="true" /> : <FiMaximize2 aria-hidden="true" />}
                <span>{posPanelFocus === 'catalog' ? 'Split view' : 'Focus'}</span>
              </button>
              {/* COMMENTED OUT - Add Product button removed from POS
              <button
                onClick={() => setShowAddProductModal(true)}
                className="px-3 py-2 md:px-4 bg-gradient-to-r from-purple-600 to-pink-600 text-white rounded-lg font-bold hover:from-purple-700 hover:to-pink-700 transition-all duration-300 transform hover:scale-105 flex items-center justify-center space-x-2 shadow-lg text-sm md:text-base"
              >
                <FiPlus className="h-4 w-4 md:h-5 md:w-5" />
                <span className="hidden xs:inline">Add Product</span>
              </button>
              */}
            </div>
          </div>

          {!showProducts ? (
            /* Scan mode: the scanner fills the catalogue area; the basket stays on the right. Paused while a
               payment or picker is open so a stray barcode cannot add items to a sale being paid. */
            <div className="cashier-pos-scan-stage">
              <div className="cashier-pos-scan-sale" aria-live="polite">
                <div className="cashier-pos-scan-sale-heading">
                  <div>
                    <p className="classic-eyebrow">Current sale</p>
                    <strong>{currentTransaction.items.length ? `${currentTransaction.items.length} product${currentTransaction.items.length === 1 ? '' : 's'} in basket` : 'Basket is ready'}</strong>
                  </div>
                  <strong className="cashier-pos-scan-sale-total">{formatUGX(currentTransaction.total)}</strong>
                </div>
                {currentTransaction.items.length ? (
                  <ul className="cashier-pos-scan-sale-items">
                    {currentTransaction.items.slice(-3).reverse().map((item) => (
                      <li key={item.cartLineId || item.id}>
                        <span className="cashier-pos-scan-sale-quantity">{item.quantity}×</span>
                        <span className="cashier-pos-scan-sale-name">{item.name}</span>
                        <span className="cashier-pos-scan-sale-price">{formatUGX((item.selling_price || item.price || 0) * item.quantity)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="cashier-pos-scan-sale-empty">Scan a product to add it to this sale.</p>
                )}
              </div>
              <DualScannerInterface
                embedded
                context="cashier"
                onBarcodeScanned={handleBarcodeScanned}
                onClose={() => setShowProducts(true)}
                paused={paymentModal || showIcanReceiveModal || showMobileCardModal || showDigitalCardModal || showReceiptModal || showBarcodeScanner || !!variantPickerProduct || !!batchPickerProduct || showAddProductModal}
              />
            </div>
          ) : (
          <>
          {/* Search Bar */}
          <div className="cashier-pos-search">
            <div className="relative">
              <FiSearch className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-5 w-5" />
              <input
                type="text"
                placeholder="Search products by name, SKU, or barcode..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-10 py-2 md:py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm md:text-base"
              />
              {searchTerm && (
                <button
                  onClick={() => setSearchTerm('')}
                  className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  <FiX className="h-5 w-5" />
                </button>
              )}
            </div>
            {searchTerm && (
              <p className="text-xs text-gray-500 mt-2">
                Found {filteredCatalogProducts.length} products
              </p>
            )}
          </div>

          {/* 🔥 SUPABASE PRODUCTS GRID - Real-time inventory */}
          <div className="cashier-pos-product-grid">
            {productsLoading ? (
              <div className="cashier-pos-grid-state">
                <div className="cashier-pos-spinner"></div>
                <p>Loading products from your store...</p>
              </div>
            ) : products.length === 0 ? (
              <div className="cashier-pos-grid-state">
                <FiPackage aria-hidden="true" />
                <p>No products available</p>
                <button 
                  onClick={loadProductsFromSupabase}
                  className="cashier-pos-action"
                >
                  <FiRefreshCw className="inline mr-2" />
                  Reload products
                </button>
              </div>
            ) : (
              (() => {
                if (filteredCatalogProducts.length === 0) {
                  return (
                    <div className="cashier-pos-grid-state">
                      <FiSearch aria-hidden="true" />
                      <p>No products found for “{searchTerm}”</p>
                      <button
                        onClick={() => setSearchTerm('')}
                        className="cashier-pos-action"
                      >
                        Clear Search
                      </button>
                    </div>
                  );
                }

                return filteredCatalogProducts.map((product) => {
                const productPrice = product.selling_price || product.price || 0;
                const productStock = product.stock || product.available_stock || 0;
                const categoryName = product.categoryName || product.category || 'General';
                const storedImage = Array.isArray(product.images) ? product.images[0] : product.images;
                const productImage = typeof storedImage === 'string'
                  ? storedImage
                  : storedImage?.image_url || storedImage?.url || product.image_url || null;
                const isUnlimitedItem = ['service_item', 'listing_only'].includes(product.inventoryMode);
                const isLowStock = !isUnlimitedItem && productStock <= (product.minStock || 10);
                const isOutOfStock = !isUnlimitedItem && productStock === 0;
                const selectProduct = () => {
                  if (isOutOfStock) return;
                  chooseProductToAdd(product);
                };

                return (
                  <div
                    key={product.id}
                    role="button"
                    tabIndex={isOutOfStock ? -1 : 0}
                    aria-disabled={isOutOfStock}
                    aria-label={`${isOutOfStock ? 'Out of stock: ' : 'Add '}${product.name} for ${formatUGX(productPrice)}`}
                    onClick={selectProduct}
                    onKeyDown={(event) => {
                      if (!isOutOfStock && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault();
                        selectProduct();
                      }
                    }}
                    className={`cashier-pos-product-card${isOutOfStock ? ' is-unavailable' : ''}`}
                  >
                    <div className="cashier-pos-product-media">
                      <div className="cashier-pos-product-placeholder" aria-hidden="true">
                        <span>
                        {categoryName.toLowerCase().includes('produce') ? '🥬' :
                         categoryName.toLowerCase().includes('dairy') ? '🥛' :
                         categoryName.toLowerCase().includes('bakery') ? '🍞' :
                         categoryName.toLowerCase().includes('personal') ? '🧼' :
                         categoryName.toLowerCase().includes('electronics') ? '📱' : '🌾'}
                        </span>
                      </div>
                      {productImage && !failedProductImages[productImage] && (
                        <img
                          src={productImage}
                          alt={product.name}
                          loading="lazy"
                          onError={() => setFailedProductImages(current => ({ ...current, [productImage]: true }))}
                        />
                      )}
                      {isOutOfStock && <span className="cashier-pos-unavailable-badge">Out of stock</span>}
                    </div>
                    <div className="cashier-pos-product-details">
                      <span className="cashier-pos-category">{categoryName}</span>
                      <h4>{product.name}</h4>
                      {product.sku && <p className="cashier-pos-sku">SKU · {product.sku}</p>}
                      <div className="cashier-pos-product-footer">
                        <p className="cashier-pos-price">{formatUGX(productPrice)}</p>
                        <span className="cashier-pos-add-mark" aria-hidden="true">+</span>
                      </div>
                      <div className="cashier-pos-stock">
                        {isUnlimitedItem ? (
                          <span className="is-service">Service item</span>
                        ) : isOutOfStock ? (
                          <span className="is-out">Out of stock</span>
                        ) : isLowStock ? (
                          <span className="is-low">Low stock · {productStock}</span>
                        ) : (
                          <span>{productStock} in stock</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              });
            })()
            )}
          </div>
          </>
          )}
          </div>
        </section>

        {/* Transaction Summary */}
        <aside
          className={`cashier-pos-checkout${showMobileCartPage ? ' is-mobile-cart-page' : ''}${posPanelFocus === 'catalog' && !showMobileCartPage ? ' is-collapsed' : ''}`}
          aria-labelledby={showMobileCartPage ? 'cashier-pos-mobile-cart-title' : 'cashier-pos-checkout-title'}
        >
          <button
            type="button"
            className="cashier-pos-collapsed-toggle"
            onClick={() => setPosPanelFocus('basket')}
            aria-label="Expand customer basket"
            title="Expand customer basket"
          >
            <FiShoppingCart aria-hidden="true" />
            <span>Basket</span>
            <b>{mobileCartQuantity}</b>
            <FiMaximize2 aria-hidden="true" />
          </button>
          <header className="cashier-pos-mobile-cart-header">
            <button
              type="button"
              onClick={() => setShowMobileCartPage(false)}
              className="cashier-pos-mobile-cart-back"
              aria-label="Back to products"
            >
              <FiChevronRight aria-hidden="true" />
              <span>Products</span>
            </button>
            <div>
              <p className="classic-eyebrow">Cashier · Customer basket</p>
              <h2 id="cashier-pos-mobile-cart-title">Current sale</h2>
            </div>
            <span className="cashier-pos-mobile-cart-count">{mobileCartQuantity}</span>
          </header>

          {/* Customers whose payment is still on its way — serve the next one meanwhile */}
          <PendingSalesPanel
            sales={pending.entries}
            formatUGX={formatUGX}
            onOpen={openPendingSale}
            onCancel={async (entry) => {
              await pending.cancel(entry.id);
            }}
            onReceipt={(entry) => openParkedReceipt(entry.receipt)}
            onDismiss={(entry) => pending.remove(entry.id)}
          />
          <div className={`cashier-pos-checkout-heading${showMobileCartPage ? ' is-mobile-cart-heading-hidden' : ''}`}>
            <div>
              <p className="classic-eyebrow">Customer basket</p>
              <h3 id="cashier-pos-checkout-title">Current transaction</h3>
            </div>
            <div className="cashier-pos-checkout-actions">
              <span>{currentTransaction.items.reduce((sum, item) => sum + item.quantity, 0)} items</span>
              <button
                type="button"
                className="cashier-pos-action cashier-pos-focus-action"
                onClick={() => setPosPanelFocus(posPanelFocus === 'basket' ? 'split' : 'basket')}
                aria-pressed={posPanelFocus === 'basket'}
                title={posPanelFocus === 'basket' ? 'Return to split view' : 'Focus customer basket'}
              >
                {posPanelFocus === 'basket' ? <FiMinimize2 aria-hidden="true" /> : <FiMaximize2 aria-hidden="true" />}
                <span>{posPanelFocus === 'basket' ? 'Split view' : 'Focus'}</span>
              </button>
            </div>
          </div>
          
          {/* Transaction Items */}
          <div className="cashier-pos-cart-list">
            {currentTransaction.items.length === 0 ? (
              <p className="text-gray-500 text-center py-8">No items added</p>
            ) : (
              currentTransaction.items.map((item) => {
                const itemPrice = item.selling_price || item.price || 0;
                const lineId = item.cartLineId || item.id;
                return (
                  <div key={lineId} className="cashier-pos-cart-item">
                    {item.images?.[0] && !failedProductImages[item.images[0]] && (
                      <img className="cashier-pos-cart-image" src={item.images[0]} alt="" loading="lazy" />
                    )}
                    <div className="flex-1">
                      <h4 className="font-medium text-gray-900 text-xs md:text-sm">{item.name}</h4>
                      <p className="text-xs md:text-sm text-gray-600">{formatUGX(itemPrice)} x {item.quantity}</p>
                    </div>
                    <div className="flex items-center space-x-2">
                      <button
                        onClick={() => updateItemQuantity(lineId, item.quantity - 1)}
                        className="w-6 h-6 bg-red-500 text-white rounded-full flex items-center justify-center text-xs hover:bg-red-600"
                    >
                      <FiMinus />
                    </button>
                    <span className="w-8 text-center font-semibold">{item.quantity}</span>
                    <button
                      onClick={() => updateItemQuantity(lineId, item.quantity + 1)}
                      className="w-6 h-6 bg-green-500 text-white rounded-full flex items-center justify-center text-xs hover:bg-green-600"
                    >
                      <FiPlus />
                    </button>
                  </div>
                  <button
                    onClick={() => removeItemFromTransaction(lineId)}
                    className="ml-2 text-red-500 hover:text-red-700"
                  >
                    <FiX className="h-4 w-4" />
                  </button>
                </div>
                );
              })
            )}
          </div>

          {/* Transaction Totals */}
          {currentTransaction.items.length > 0 && (
            <div className="border-t pt-2 md:pt-3 space-y-2 md:space-y-3">
              {/* Subtotal and Tax */}
              <div className="space-y-1 md:space-y-2">
                <div className="flex justify-between text-xs">
                  <span className="text-gray-600">Subtotal (before tax):</span>
                  <span className="font-semibold text-gray-900">{formatUGX(currentTransaction.subtotal)}</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-gray-600">{getTaxTreatmentLabel(currentTransaction.items, cashierProfile.tax_included !== false)}:</span>
                  <span className="font-semibold text-gray-900">{formatUGX(currentTransaction.tax)}</span>
                </div>
              </div>
              
              {/* Total Amount Due */}
              <div className="cashier-pos-total flex justify-between text-base md:text-xl font-bold border-t-2 border-b-2 border-gray-300 py-2 md:py-3 bg-gradient-to-r from-green-50 to-emerald-50">
                <span className="text-gray-900">TOTAL:</span>
                <span className="text-green-600">{formatUGX(currentTransaction.total)}</span>
              </div>
              
              {/* Service Job Status - laundry/service tickets only */}
              {hasServiceItem && (
                <div className="cashier-pos-job-status bg-purple-50 border-2 border-purple-200 rounded-lg md:rounded-xl p-2 md:p-3 space-y-2">
                  <label className="block text-xs font-semibold text-purple-900">
                    🧺 Job Status
                  </label>
                  <div className="grid grid-cols-4 gap-1">
                    {JOB_STATUS_STAGES.map(stage => (
                      <button
                        key={stage.value}
                        onClick={() => setJobStatus(stage.value)}
                        className={`px-1 py-1.5 rounded-lg text-[10px] md:text-xs font-semibold transition-colors ${
                          jobStatus === stage.value
                            ? 'bg-purple-600 text-white'
                            : 'bg-white text-purple-700 border border-purple-200'
                        }`}
                      >
                        <div>{stage.icon}</div>
                        <div>{stage.label}</div>
                      </button>
                    ))}
                  </div>
                  <label className="flex items-center gap-2 text-xs text-purple-900 pt-1">
                    <input
                      type="checkbox"
                      checked={billLater}
                      onChange={(e) => setBillLater(e.target.checked)}
                    />
                    Customer hasn't paid yet — bill later (creates an invoice)
                  </label>
                </div>
              )}

              {/* Cash Received Input */}
              <div className="cashier-pos-cash-entry bg-blue-50 border-2 border-blue-200 rounded-lg md:rounded-xl p-2 md:p-3 space-y-2 md:space-y-3">
                <label className="block text-xs font-semibold text-blue-900">
                  {billLater ? '💵 Amount Paid Now (optional)' : '💵 Cash Received (UGX)'}
                </label>
                <input
                  type="number"
                  value={cashReceived}
                  onChange={(e) => {
                    const value = e.target.value;
                    setCashReceived(value);
                  }}
                  onFocus={(e) => e.target.select()}
                  placeholder="Enter amount..."
                  className="w-full px-2 md:px-3 py-1 md:py-2 text-lg md:text-xl font-bold text-center border-2 border-blue-300 rounded-lg focus:ring-4 focus:ring-blue-500 focus:border-blue-500 bg-white"
                />
                
                {/* Quick Cash Buttons */}
                <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                  {[
                    Math.ceil(currentTransaction.total / 1000) * 1000, // Round up to nearest 1000
                    Math.ceil(currentTransaction.total / 5000) * 5000, // Round up to nearest 5000
                    Math.ceil(currentTransaction.total / 10000) * 10000, // Round up to nearest 10000
                  ].filter((amount, index, arr) => arr.indexOf(amount) === index && amount >= currentTransaction.total)
                   .slice(0, 3)
                   .map((amount) => (
                    <button
                      key={amount}
                      onClick={() => setCashReceived(amount.toString())}
                      className="px-3 py-2 md:px-3 md:py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-all duration-200 text-base md:text-base font-bold transform hover:scale-105 shadow-md whitespace-nowrap"
                    >
                      {formatUGX(amount)}
                    </button>
                  ))}
                </div>
                
                {/* Exact Amount Button */}
                <button
                  onClick={() => setCashReceived(currentTransaction.total.toString())}
                  className="w-full px-2 py-1 md:py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-all duration-200 text-xs font-semibold"
                >
                  ✓ Exact Amount
                </button>
              </div>
              
              {/* Change Calculator */}
              {cashReceived && parseFloat(cashReceived) >= currentTransaction.total && (
                <div className="cashier-pos-change bg-gradient-to-r from-yellow-50 to-orange-50 border-2 border-yellow-300 rounded-lg md:rounded-xl p-2 md:p-3">
                  <div className="flex items-center justify-between mb-1 md:mb-2">
                    <span className="text-xs md:text-base font-bold text-yellow-900">💰 CHANGE:</span>
                    <span className="text-lg md:text-2xl font-bold text-orange-600">
                      {formatUGX(parseFloat(cashReceived) - currentTransaction.total)}
                    </span>
                  </div>
                  
                  {/* Change Breakdown */}
                  {(() => {
                    const change = parseFloat(cashReceived) - currentTransaction.total;
                    const denominations = [50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50];
                    let remaining = change;
                    const breakdown = [];
                    
                    denominations.forEach(denom => {
                      if (remaining >= denom) {
                        const count = Math.floor(remaining / denom);
                        breakdown.push({ denom, count });
                        remaining = remaining % denom;
                      }
                    });
                    
                    return breakdown.length > 0 && (
                      <div className="mt-3 pt-3 border-t border-yellow-300">
                        <p className="text-xs font-semibold text-yellow-900 mb-2">💵 Breakdown:</p>
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          {breakdown.map(({ denom, count }) => (
                            <div key={denom} className="flex justify-between bg-white/50 rounded px-2 py-1">
                              <span className="font-semibold">{formatUGX(denom)}:</span>
                              <span className="text-yellow-900">{count}x</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
              
              {/* Warning if insufficient cash (not applicable when billing later) */}
              {!billLater && cashReceived && parseFloat(cashReceived) < currentTransaction.total && (
                <div className="bg-red-50 border-2 border-red-300 rounded-lg md:rounded-xl p-2 flex items-center space-x-2">
                  <FiAlertTriangle className="h-4 w-4 text-red-600 flex-shrink-0" />
                  <span className="text-xs font-semibold text-red-900">
                    Need {formatUGX(currentTransaction.total - parseFloat(cashReceived))} more
                  </span>
                </div>
              )}

              {/* Warning: a service job must be Ready for Collection before it can be paid in full */}
              {hasServiceItem && !billLater && jobStatus !== 'ready_for_collection' && (
                <div className="bg-amber-50 border-2 border-amber-300 rounded-lg md:rounded-xl p-2 flex items-center space-x-2">
                  <FiAlertTriangle className="h-4 w-4 text-amber-600 flex-shrink-0" />
                  <span className="text-xs font-semibold text-amber-900">
                    Mark the job "Ready" above before collecting full payment — or check "bill later" to save it as a drop-off.
                  </span>
                </div>
              )}

              {/* Process Payment Button */}
              {(() => {
                const cashOk = billLater || !cashReceived || parseFloat(cashReceived) >= currentTransaction.total;
                const jobOk = !hasServiceItem || billLater || jobStatus === 'ready_for_collection';
                const canProceed = cashOk && jobOk;
                return (
                  <button
                    onClick={() => setPaymentModal(true)}
                    disabled={!canProceed}
                    className={`cashier-pos-pay-button w-full py-2 md:py-3 rounded-lg md:rounded-xl font-bold text-xs md:text-sm transition-all duration-300 mt-2 md:mt-3 ${
                      canProceed
                        ? 'bg-gradient-to-r from-green-500 to-emerald-600 text-white hover:from-green-600 hover:to-emerald-700'
                        : 'bg-gradient-to-r from-yellow-500 to-red-600 text-white hover:from-yellow-600 hover:to-red-700'
                    }`}
                  >
                    {billLater ? (
                      <>🧾 Create Invoice</>
                    ) : cashReceived && parseFloat(cashReceived) >= currentTransaction.total ? (
                      <>✅ Complete Sale</>
                    ) : (
                      <>💳 Process Payment</>
                    )}
                  </button>
                );
              })()}
            </div>
          )}
        </aside>
      </div>

      {mobileCartQuantity > 0 && (
        <button
          type="button"
          className="cashier-pos-mobile-cart-trigger"
          onClick={() => setShowMobileCartPage(true)}
          aria-label={`Open basket with ${mobileCartQuantity} item${mobileCartQuantity === 1 ? '' : 's'}, total ${formatUGX(currentTransaction.total)}`}
        >
          <span className="cashier-pos-mobile-cart-trigger-count">{mobileCartQuantity}</span>
          <span className="cashier-pos-mobile-cart-trigger-copy">
            <strong>View basket</strong>
            <small>{mobileCartQuantity} item{mobileCartQuantity === 1 ? '' : 's'}</small>
          </span>
          <strong className="cashier-pos-mobile-cart-trigger-total">{formatUGX(currentTransaction.total)}</strong>
          <FiChevronRight aria-hidden="true" />
        </button>
      )}
    </div>
  );

  const renderDashboard = () => (
    <div className="cashier-dashboard animate-fadeInUp">
      <section className="cashier-dashboard-hero" aria-labelledby="cashier-dashboard-title">
        <div className="cashier-dashboard-welcome">
          <p className="classic-eyebrow">Cashier overview · {branding.name}</p>
          <h1 id="cashier-dashboard-title">{getGreeting()}, {cashierProfile?.name || 'Cashier'}.</h1>
          <p>Today’s sales, service, and shift activity in one place.</p>
          <div className="cashier-dashboard-context">
            <span><FiClock aria-hidden="true" /> {currentTime.toLocaleTimeString('en-UG')}</span>
            <span><FiMapPin aria-hidden="true" /> {cashierProfile?.location || 'Kampala Branch'}</span>
            <span><FiShoppingCart aria-hidden="true" /> {cashierProfile?.register || 'Till #1'}</span>
            <span className={`cashier-dashboard-shift ${getShiftStatus().color}`}>{getShiftStatus().icon} {getShiftStatus().status}</span>
          </div>
        </div>
        <div className="cashier-dashboard-actions">
          <button onClick={() => setActiveTab('pos')} className="cashier-dashboard-action-primary">
            <FiShoppingCart aria-hidden="true" /> Start a sale
          </button>
          <button onClick={() => setShowBarcodeScanner(true)} className="cashier-dashboard-action-secondary">
            <FiCamera aria-hidden="true" /> Scan a product
          </button>
        </div>
      </section>

      <section className="cashier-dashboard-metrics" aria-label="Today's cashier metrics">
        {[
          { label: 'Sales today', value: formatUGX(performanceMetrics.todaySales), detail: 'Gross sales', Icon: FiDollarSign },
          { label: 'Transactions', value: performanceMetrics.todayTransactions, detail: 'Completed today', Icon: FiCreditCard },
          { label: 'Average basket', value: formatUGX(performanceMetrics.averageBasketSize), detail: 'Per transaction', Icon: FiTrendingUp },
          { label: 'Customers served', value: performanceMetrics.customersServed, detail: 'Today', Icon: FiUsers }
        ].map(({ label, value, detail, Icon }) => (
          <article className="cashier-dashboard-metric" key={label}>
            <span className="cashier-dashboard-metric-icon"><Icon aria-hidden="true" /></span>
            <div><span>{label}</span><strong>{value}</strong><small>{detail}</small></div>
          </article>
        ))}
      </section>

      {renderPerformance()}

      {/* Daily Tasks */}
      <div className="cashier-dashboard-panel bg-white rounded-xl p-6 shadow-lg">
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-xl font-bold text-gray-900">📋 Daily Cashier Tasks</h3>
          {dailyTasks.length > 0 && (
            <span className="text-sm text-gray-500 bg-gray-100 px-3 py-1 rounded-full">
              {dailyTasks.filter(t => t.completed).length} of {dailyTasks.length} completed
            </span>
          )}
        </div>
        <div className="space-y-3">
          {dailyTasks && dailyTasks.length > 0 ? (
            dailyTasks.map((task) => (
              <div key={task.id} className={`flex items-center p-4 border rounded-lg transition-all duration-300 ${
                task.completed ? 'bg-green-50 border-green-200' : 'bg-white border-gray-200 hover:border-gray-300'
              }`}>
                <button
                  onClick={() => toggleTask(task.id)}
                  className={`w-6 h-6 rounded-full border-2 flex items-center justify-center mr-4 transition-all duration-300 ${
                    task.completed 
                      ? 'bg-green-500 border-green-500 text-white' 
                      : 'border-gray-300 hover:border-green-500'
                  }`}
                >
                  {task.completed && <FiCheck className="h-4 w-4" />}
                </button>
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <h4 className={`font-medium ${task.completed ? 'text-green-800 line-through' : 'text-gray-900'}`}>
                      {task.title}
                    </h4>
                    <span className="text-sm text-gray-500 font-mono">{task.time}</span>
                  </div>
                  <div className="flex items-center mt-1">
                    <span className={`inline-flex px-2 py-1 text-xs font-semibold rounded-full ${
                      task.priority === 'high' ? 'bg-red-100 text-red-800' :
                      task.priority === 'medium' ? 'bg-yellow-100 text-yellow-800' :
                      'bg-green-100 text-green-800'
                    }`}>
                      {task.priority} priority
                    </span>
                  </div>
                </div>
              </div>
            ))
          ) : (
            <div className="text-center py-8">
              <span className="text-4xl mb-2 block">📋</span>
              <p className="text-gray-500 font-medium">Loading daily tasks...</p>
              <p className="text-sm text-gray-400">Your shift tasks will appear shortly</p>
            </div>
          )}
        </div>
      </div>

      {/* Recent Transactions & Top Products */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2 md:gap-4">
        <div className="cashier-dashboard-panel bg-white rounded-lg md:rounded-xl p-2 md:p-4 shadow-md md:shadow-lg">
          <h3 className="text-base md:text-lg font-bold text-gray-900 mb-2 md:mb-4">💳 Recent Transactions</h3>
          <div className="space-y-2">
            {recentTransactions.length > 0 ? (
              recentTransactions.map((transaction) => (
                <div key={transaction.id} className="flex items-center justify-between p-2 md:p-3 border rounded-lg hover:shadow-md transition-all duration-300">
                  <div className="flex items-center space-x-2 md:space-x-3">
                    <div className="cashier-dashboard-transaction-icon">
                      <FiShoppingCart className="h-4 w-4 md:h-5 md:w-5 text-white" />
                    </div>
                    <div>
                      <div className="flex items-center space-x-1 md:space-x-2">
                        <span className="font-medium text-gray-900 text-xs md:text-sm truncate">{transaction.id}</span>
                        <span className={`inline-flex px-1 md:px-2 py-0.5 md:py-1 text-xs font-semibold rounded-full ${
                          transaction.method.includes('MoMo') || transaction.method.includes('Money') ? 'bg-orange-100 text-orange-800' :
                          transaction.method === 'Cash' ? 'bg-green-100 text-green-800' :
                          'bg-blue-100 text-blue-800'
                        }`}>
                          {transaction.method}
                        </span>
                      </div>
                      <p className="text-xs md:text-sm text-gray-500">{transaction.items} items • {transaction.time}</p>
                    </div>
                  </div>
                  <div className="text-right ml-2">
                    <p className="font-semibold text-gray-900 text-sm md:text-base">{formatUGX(transaction.amount)}</p>
                    <span className="inline-flex px-1 md:px-2 py-0.5 md:py-1 text-xs font-semibold rounded-full bg-green-100 text-green-800">
                      {transaction.status}
                    </span>
                  </div>
                </div>
              ))
            ) : (
              <div className="text-center py-8">
                <FiShoppingCart className="h-12 w-12 text-gray-300 mx-auto mb-3" />
                <p className="text-gray-500 font-medium">No transactions yet</p>
                <p className="text-sm text-gray-400">Start processing sales to see them here</p>
              </div>
            )}
          </div>
        </div>

        <div className="cashier-dashboard-panel bg-white rounded-lg md:rounded-xl p-2 md:p-4 shadow-md md:shadow-lg">
          <h3 className="text-base md:text-lg font-bold text-gray-900 mb-2 md:mb-4">🥇 Top Products (Today)</h3>
          <div className="space-y-2">
            {topProducts.length > 0 ? (
              topProducts.map((product, index) => (
                <div key={index} className="flex items-center justify-between p-2 md:p-3 bg-gray-50 rounded-lg">
                  <div className="flex items-center space-x-2 md:space-x-3">
                    <div className="cashier-dashboard-rank">
                      {index + 1}
                    </div>
                    <div>
                      <p className="font-medium text-gray-900 text-sm md:text-base">{product.name}</p>
                      <p className="text-xs md:text-sm text-gray-500">{product.sales} units sold</p>
                    </div>
                  </div>
                  <div className="text-right ml-2">
                    <p className="font-semibold text-gray-900 text-sm md:text-base">{formatUGX(product.revenue)}</p>
                  </div>
                </div>
              ))
            ) : (
              <div className="text-center py-8">
                <FiShoppingBag className="h-12 w-12 text-gray-300 mx-auto mb-3" />
                <p className="text-gray-500 font-medium">No sales data yet</p>
                <p className="text-sm text-gray-400">Make some sales to see top products</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  const renderProfile = () => {
    console.log('🎨 Rendering profile header - profilePicUrl:', profilePicUrl ? 'exists' : 'null', 'cashierProfile.avatar_url:', cashierProfile.avatar_url ? 'exists' : 'null');
    return (<div className="space-y-6 animate-fadeInUp">
      {/* Profile Header Card */}
      <div className="bg-gradient-to-r from-yellow-500 via-red-600 to-black rounded-2xl shadow-2xl overflow-hidden">
        <div className="p-8">
          <div className="flex items-start justify-between">
            <div className="flex items-center space-x-6">
              {/* Profile Avatar with Upload */}
              <div className="relative group">
                <div className="w-32 h-32 bg-white rounded-full flex items-center justify-center shadow-xl overflow-hidden">
                  {(profilePicUrl || cashierProfile.avatar_url) ? (
                    <img 
                      key={`${profilePicUrl || cashierProfile.avatar_url}-${Date.now()}`}
                      src={profilePicUrl || cashierProfile.avatar_url} 
                      alt="Profile" 
                      className="w-full h-full object-cover"
                      onError={(e) => {
                        console.error('❌ Image failed to load');
                        e.target.style.display = 'none';
                      }}
                      onLoad={() => console.log('✅ Image loaded successfully')}
                    />
                  ) : (
                    <span className="text-6xl">{cashierProfile.avatar}</span>
                  )}
                </div>
                
                {/* Upload Button Overlay */}
                <label 
                  htmlFor="cashier-profile-pic-upload"
                  className="absolute inset-0 bg-black bg-opacity-0 group-hover:bg-opacity-60 rounded-full flex items-center justify-center cursor-pointer transition-all duration-300"
                >
                  <div className="opacity-0 group-hover:opacity-100 transition-opacity duration-300 text-white text-center">
                    {uploadingProfilePic ? (
                      <div className="flex flex-col items-center">
                        <FiRefreshCw className="h-8 w-8 animate-spin mb-2" />
                        <span className="text-xs">Uploading...</span>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center">
                        <FiCamera className="h-8 w-8 mb-2" />
                        <span className="text-xs font-medium">Change Photo</span>
                      </div>
                    )}
                  </div>
                  <input
                    id="cashier-profile-pic-upload"
                    type="file"
                    accept="image/*"
                    onChange={handleProfilePictureUpload}
                    disabled={uploadingProfilePic}
                    className="hidden"
                  />
                </label>
                
                <div className="absolute bottom-0 right-0 w-10 h-10 bg-green-500 rounded-full border-4 border-white flex items-center justify-center">
                  <FiCheckCircle className="text-white h-5 w-5" />
                </div>
              </div>
              
              {/* Profile Info */}
              <div className="text-white">
                <h1 className="text-4xl font-bold mb-2">{cashierProfile.name}</h1>
                <p className="text-xl text-yellow-200 mb-4">{cashierProfile.role}</p>
                <div className="flex items-center space-x-6 text-sm">
                  <div className="flex items-center space-x-2">
                    <FiShield className="h-5 w-5" />
                    <span>ID: {cashierProfile.employeeId}</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <FiCalendar className="h-5 w-5" />
                    <span>Joined: {new Date(cashierProfile.joinDate).toLocaleDateString('en-US', { 
                      month: 'long', 
                      year: 'numeric' 
                    })}</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <FiMapPin className="h-5 w-5" />
                    <span>{cashierProfile.location}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Quick Actions */}
            <div className="flex flex-col space-y-2">
              <button 
                onClick={openEditProfileModal}
                className="px-4 py-2 bg-white text-red-600 rounded-lg hover:bg-gray-100 transition-all flex items-center space-x-2 font-medium"
              >
                <FiEdit className="h-4 w-4" />
                <span>Edit Profile</span>
              </button>
              <button 
                onClick={openSettingsModal}
                className="px-4 py-2 bg-white/20 backdrop-blur-sm text-white rounded-lg hover:bg-white/30 transition-all flex items-center space-x-2 font-medium"
              >
                <FiSettings className="h-4 w-4" />
                <span>Settings</span>
              </button>
            </div>
          </div>
        </div>

        {/* Stats Bar */}
        <div className="bg-black/30 backdrop-blur-sm px-8 py-4">
          <div className="grid grid-cols-4 gap-6">
            <div className="text-center">
              <p className="text-yellow-200 text-sm mb-1">Today's Sales</p>
              <p className="text-white text-2xl font-bold">UGX {performanceMetrics.todaySales.toLocaleString()}</p>
            </div>
            <div className="text-center">
              <p className="text-yellow-200 text-sm mb-1">Transactions</p>
              <p className="text-white text-2xl font-bold">{performanceMetrics.todayTransactions}</p>
            </div>
            <div className="text-center">
              <p className="text-yellow-200 text-sm mb-1">Efficiency</p>
              <p className="text-white text-2xl font-bold">{performanceMetrics.efficiency}%</p>
            </div>
            <div className="text-center">
              <p className="text-yellow-200 text-sm mb-1">Scan Rate</p>
              <p className="text-white text-2xl font-bold">{performanceMetrics.scanRate} /min</p>
            </div>
          </div>
        </div>
      </div>

      {/* Profile Details Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Personal Information */}
        <div className="bg-white rounded-xl shadow-lg p-6">
          <div className="flex items-center justify-between mb-6">
            <h3 className="text-xl font-bold text-gray-900">Personal Information</h3>
            <FiUser className="h-6 w-6 text-gray-400" />
          </div>
          <div className="space-y-4">
            <div>
              <p className="text-sm text-gray-500">Full Name</p>
              <p className="text-base font-semibold text-gray-900">{cashierProfile.name}</p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Employee ID</p>
              <p className="text-base font-semibold text-gray-900">{cashierProfile.employeeId}</p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Department</p>
              <p className="text-base font-semibold text-gray-900">{cashierProfile.department}</p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Position</p>
              <p className="text-base font-semibold text-gray-900">{cashierProfile.role}</p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Join Date</p>
              <p className="text-base font-semibold text-gray-900">
                {new Date(cashierProfile.joinDate).toLocaleDateString('en-US', { 
                  day: 'numeric',
                  month: 'long', 
                  year: 'numeric' 
                })}
              </p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Languages</p>
              <div className="flex flex-wrap gap-2 mt-2">
                {cashierProfile.languages.map(lang => (
                  <span key={lang} className="px-3 py-1 bg-blue-100 text-blue-700 rounded-full text-sm font-medium">
                    {lang}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Work Details */}
        <div className="bg-white rounded-xl shadow-lg p-6">
          <div className="flex items-center justify-between mb-6">
            <h3 className="text-xl font-bold text-gray-900">Work Details</h3>
            <FiClock className="h-6 w-6 text-gray-400" />
          </div>
          <div className="space-y-4">
            <div>
              <p className="text-sm text-gray-500">Current Shift</p>
              <p className="text-base font-semibold text-gray-900">{cashierProfile.shift}</p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Assigned Register</p>
              <p className="text-base font-semibold text-gray-900">{cashierProfile.register}</p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Branch Location</p>
              <p className="text-base font-semibold text-gray-900">{cashierProfile.location}</p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Direct Manager</p>
              <p className="text-base font-semibold text-gray-900">{cashierProfile.manager}</p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Work Status</p>
              <span className="inline-flex items-center px-3 py-1 bg-green-100 text-green-700 rounded-full text-sm font-medium">
                <div className="w-2 h-2 bg-green-500 rounded-full mr-2 animate-pulse"></div>
                Active
              </span>
            </div>
          </div>
        </div>

        {/* Permissions & Access */}
        <div className="bg-white rounded-xl shadow-lg p-6">
          <div className="flex items-center justify-between mb-6">
            <h3 className="text-xl font-bold text-gray-900">Permissions & Access</h3>
            <FiShield className="h-6 w-6 text-gray-400" />
          </div>
          <div className="space-y-3">
            {Object.entries(cashierProfile.permissions).map(([key, value]) => (
              <div key={key} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                <span className="text-sm font-medium text-gray-700 capitalize">
                  {key.replace(/([A-Z])/g, ' $1').trim()}
                </span>
                {value ? (
                  <span className="flex items-center text-green-600">
                    <FiCheckCircle className="h-5 w-5" />
                  </span>
                ) : (
                  <span className="flex items-center text-red-600">
                    <FiXCircle className="h-5 w-5" />
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Performance Overview */}
      <div className="bg-white rounded-xl shadow-lg p-6">
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-xl font-bold text-gray-900">Performance Overview</h3>
          <FiTrendingUp className="h-6 w-6 text-green-500" />
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
          <div className="text-center p-4 bg-gradient-to-br from-blue-50 to-blue-100 rounded-xl">
            <FiDollarSign className="h-8 w-8 text-blue-600 mx-auto mb-2" />
            <p className="text-sm text-blue-600 mb-1">Today's Sales</p>
            <p className="text-2xl font-bold text-gray-900">
              UGX {(performanceMetrics.todaySales / 1000).toFixed(0)}K
            </p>
            <p className="text-xs text-gray-600 mt-1">+12% from yesterday</p>
          </div>
          <div className="text-center p-4 bg-gradient-to-br from-green-50 to-green-100 rounded-xl">
            <FiShoppingCart className="h-8 w-8 text-green-600 mx-auto mb-2" />
            <p className="text-sm text-green-600 mb-1">Transactions</p>
            <p className="text-2xl font-bold text-gray-900">{performanceMetrics.todayTransactions}</p>
            <p className="text-xs text-gray-600 mt-1">+8% from yesterday</p>
          </div>
          <div className="text-center p-4 bg-gradient-to-br from-purple-50 to-purple-100 rounded-xl">
            <FiZap className="h-8 w-8 text-purple-600 mx-auto mb-2" />
            <p className="text-sm text-purple-600 mb-1">Efficiency</p>
            <p className="text-2xl font-bold text-gray-900">{performanceMetrics.efficiency}%</p>
            <p className="text-xs text-gray-600 mt-1">Above target</p>
          </div>
          <div className="text-center p-4 bg-gradient-to-br from-orange-50 to-orange-100 rounded-xl">
            <FiUsers className="h-8 w-8 text-orange-600 mx-auto mb-2" />
            <p className="text-sm text-orange-600 mb-1">Customers Served</p>
            <p className="text-2xl font-bold text-gray-900">{performanceMetrics.customersServed}</p>
            <p className="text-xs text-gray-600 mt-1">Great service!</p>
          </div>
        </div>
      </div>

      {/* Achievements & Badges */}
      <div className="bg-white rounded-xl shadow-lg p-6">
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-xl font-bold text-gray-900">Achievements & Recognition</h3>
          <FiAward className="h-6 w-6 text-yellow-500" />
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="text-center p-4 bg-gradient-to-br from-yellow-50 to-yellow-100 rounded-xl border-2 border-yellow-300">
            <div className="text-4xl mb-2">🏆</div>
            <p className="text-sm font-bold text-gray-900">Top Performer</p>
            <p className="text-xs text-gray-600">This Month</p>
          </div>
          <div className="text-center p-4 bg-gradient-to-br from-blue-50 to-blue-100 rounded-xl border-2 border-blue-300">
            <div className="text-4xl mb-2">⭐</div>
            <p className="text-sm font-bold text-gray-900">Customer Favorite</p>
            <p className="text-xs text-gray-600">5-Star Rating</p>
          </div>
          <div className="text-center p-4 bg-gradient-to-br from-green-50 to-green-100 rounded-xl border-2 border-green-300">
            <div className="text-4xl mb-2">🎯</div>
            <p className="text-sm font-bold text-gray-900">100% Accuracy</p>
            <p className="text-xs text-gray-600">Last Week</p>
          </div>
          <div className="text-center p-4 bg-gradient-to-br from-purple-50 to-purple-100 rounded-xl border-2 border-purple-300">
            <div className="text-4xl mb-2">💎</div>
            <p className="text-sm font-bold text-gray-900">Loyalty Expert</p>
            <p className="text-xs text-gray-600">Most Signups</p>
          </div>
        </div>
      </div>
    </div>
    );
  }

  const renderPerformance = () => (
    <section className="cashier-dashboard-performance" aria-labelledby="cashier-dashboard-performance-title">
      <header className="cashier-dashboard-section-heading">
        <div>
          <p className="classic-eyebrow">Sales intelligence</p>
          <h2 id="cashier-dashboard-performance-title">Performance & growth</h2>
        </div>
        <span>Updated from store sales</span>
      </header>
      <div className="cashier-dashboard-panel bg-white rounded-xl p-6 shadow-lg">
        <h3 className="text-xl font-bold text-gray-900 mb-6">Weekly sales and transaction trends</h3>
        {weeklyPerformance.length > 0 ? (
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={weeklyPerformance}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--cashier-dashboard-grid)" />
              <XAxis dataKey="name" stroke="var(--cashier-dashboard-muted)" tick={{ fill: 'var(--cashier-dashboard-muted)' }} />
              <YAxis yAxisId="sales" stroke="var(--cashier-dashboard-muted)" tick={{ fill: 'var(--cashier-dashboard-muted)' }} />
              <YAxis yAxisId="count" orientation="right" allowDecimals={false} stroke="var(--cashier-dashboard-muted)" tick={{ fill: 'var(--cashier-dashboard-muted)' }} />
              <Tooltip formatter={(value, name) => name === 'sales' || name === 'Sales (UGX)' ? [formatUGX(value), 'Sales'] : [value, name]} />
              <Legend />
              <Line yAxisId="sales" type="monotone" dataKey="sales" stroke="var(--cashier-dashboard-chart-sales)" strokeWidth={3} name="Sales (UGX)" />
              <Line yAxisId="count" type="monotone" dataKey="transactions" stroke="var(--cashier-dashboard-chart-transactions)" strokeWidth={3} name="Transactions" />
              <Line yAxisId="count" type="monotone" dataKey="momo" stroke="var(--cashier-dashboard-chart-mobile)" strokeWidth={3} name="Mobile Money" />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="text-center py-12">
            <FiTrendingUp className="h-16 w-16 text-gray-300 mx-auto mb-4" />
            <p className="text-gray-500 font-medium">No performance data yet</p>
            <p className="text-sm text-gray-400">Start making sales to see your weekly trends</p>
          </div>
        )}
      </div>

      <div className="cashier-dashboard-performance-breakdown grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="cashier-dashboard-panel bg-white rounded-xl p-6 shadow-lg">
          <h3 className="text-xl font-bold text-gray-900 mb-6">Sales by department today</h3>
          {departmentSales.length > 0 ? (
            <ResponsiveContainer width="100%" height={300}>
              <PieChart>
                <Pie
                  data={departmentSales}
                  cx="50%"
                  cy="50%"
                  labelLine={false}
                  label={({ name, percentage }) => `${name} ${percentage}%`}
                  outerRadius={80}
                  fill="#8884d8"
                  dataKey="value"
                >
                  {departmentSales.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip formatter={(value) => [formatUGX(value), 'Sales']} />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <div className="text-center py-12">
              <FiPieChart className="h-16 w-16 text-gray-300 mx-auto mb-4" />
              <p className="text-gray-500 font-medium">No sales by department yet</p>
              <p className="text-sm text-gray-400">Make sales to see department breakdown</p>
            </div>
          )}
        </div>

        <div className="cashier-dashboard-panel bg-white rounded-xl p-6 shadow-lg">
          <h3 className="text-xl font-bold text-gray-900 mb-6">Payment methods today</h3>
          {getPaymentMethodData().length > 0 ? (
            <ResponsiveContainer width="100%" height={300}>
              <PieChart>
                <Pie
                  data={getPaymentMethodData()}
                  cx="50%"
                  cy="50%"
                  innerRadius={48}
                  outerRadius={88}
                  paddingAngle={3}
                  dataKey="value"
                >
                  {getPaymentMethodData().map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip formatter={(value) => [`${value} transactions`, 'Payment count']} />
                <Legend verticalAlign="bottom" />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <div className="text-center py-12">
              <FiCreditCard className="h-16 w-16 text-gray-300 mx-auto mb-4" />
              <p className="text-gray-500 font-medium">No payment activity yet</p>
              <p className="text-sm text-gray-400">Payment methods will appear after sales are processed</p>
            </div>
          )}
        </div>

        <div className="cashier-dashboard-panel bg-white rounded-xl p-6 shadow-lg">
          <h3 className="text-xl font-bold text-gray-900 mb-6">Shift achievements</h3>
          <div className="grid grid-cols-1 gap-4">
            {achievements.length > 0 ? (
              achievements.map((achievement) => (
                <div key={achievement.id} className={`p-4 border rounded-lg text-center transition-all duration-300 ${
                  achievement.earned 
                    ? 'bg-gradient-to-r from-yellow-50 to-orange-50 border-yellow-200' 
                    : 'bg-gray-50 border-gray-200'
                }`}>
                  <div className="flex items-center space-x-3">
                    <div className="text-2xl">{achievement.icon}</div>
                    <div className="text-left">
                      <h4 className="font-semibold text-gray-900">{achievement.title}</h4>
                      <p className="text-sm text-gray-600">{achievement.description}</p>
                      <span className={`inline-flex px-2 py-1 text-xs font-semibold rounded-full mt-1 ${
                        achievement.earned 
                          ? 'bg-green-100 text-green-800' 
                          : 'bg-gray-100 text-gray-600'
                      }`}>
                        {achievement.earned ? '✅ Earned' : '🎯 In Progress'}
                      </span>
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="text-center py-8">
                <FiAward className="h-12 w-12 text-gray-300 mx-auto mb-3" />
                <p className="text-gray-500 font-medium">No achievements yet</p>
                <p className="text-sm text-gray-400">Start working to unlock achievements</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );

  const renderInventory = () => (
    <div className="space-y-6 animate-zoomIn">
      {/* Enhanced Inventory Header */}
      <div className="bg-gradient-to-r from-blue-500 to-emerald-600 rounded-xl p-6 text-white shadow-xl">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-2xl font-bold mb-2">📦 Complete Inventory Management</h3>
            <p className="text-blue-100">Full product inventory with reorder and adjustment capabilities</p>
          </div>
          <div className="text-right">
            <div className="text-3xl font-bold">6</div>
            <div className="text-blue-100 text-sm">Products Available</div>
          </div>
        </div>
      </div>


      {/* 
        COMMENTED OUT - TILL SUPPLIES ORDERING DISABLED FOR CASHIERS
        
        Till supplies are now managed exclusively through the Manager Portal's
        🇺🇬 Supplier Order Verification & Management system.
        
        Cashiers no longer need to request supplies directly.
        All supply chain management is handled by management layer.
        
        {/* Till Supplies - Simple Request Button for Cashiers *\/}
        <div className="bg-gradient-to-br from-blue-50 to-cyan-50 rounded-xl p-6 shadow-lg border-2 border-blue-200">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-xl font-bold text-gray-900 flex items-center mb-2">
                <span className="mr-3 text-2xl">🏪</span>
                Till & Station Supplies
              </h4>
              <p className="text-sm text-gray-600">⛔ Cashiers are not allowed to create orders. Contact management for supply requests.</p>
            </div>
            <button
              disabled
              className="px-8 py-4 bg-gray-400 text-white rounded-lg font-bold cursor-not-allowed opacity-60 flex items-center space-x-2 shadow-lg"
            >
              <FiShoppingCart className="h-6 w-6" />
              <span>Order Creation Disabled</span>
            </button>
          </div>
          
          {/* My Requests Status - Simple View *\/}
          {orderStats.myOrders > 0 && (
            <div className="mt-4 grid grid-cols-3 gap-3">
              <div className="bg-white rounded-lg p-3 text-center">
                <p className="text-xs text-gray-600 mb-1">My Requests</p>
                <p className="text-2xl font-bold text-blue-600">{orderStats.myOrders}</p>
              </div>
              <div className="bg-white rounded-lg p-3 text-center">
                <p className="text-xs text-gray-600 mb-1">✅ Approved</p>
                <p className="text-2xl font-bold text-green-600">{orderStats.approved}</p>
              </div>
              <div className="bg-white rounded-lg p-3 text-center">
                <p className="text-xs text-gray-600 mb-1">⏳ Pending</p>
                <p className="text-2xl font-bold text-orange-600">{orderStats.pending}</p>
              </div>
            </div>
          )}
        </div>
      */}

      {/* Full Product Inventory Interface */}
      <div className="bg-white rounded-xl shadow-xl overflow-hidden border border-gray-200">
        <ProductInventoryInterface />
      </div>

      {/* Cashier Quick Actions */}
      <div className="bg-white rounded-xl p-6 shadow-lg border border-gray-200">
        <h4 className="text-lg font-semibold text-gray-900 mb-4 flex items-center">
          <FiZap className="mr-2 h-5 w-5 text-yellow-500" />
          Quick Cashier Actions
        </h4>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { 
              title: 'Price Check', 
              Icon: FiTag, 
              iconBg: 'bg-blue-500',
              color: 'bg-blue-600 hover:bg-blue-700', 
              action: () => {
                setShowBarcodeScanner(true);
              }
            },
            { 
              title: 'Stock Alert', 
              Icon: FiAlertCircle, 
              iconBg: 'bg-yellow-500',
              color: 'bg-yellow-600 hover:bg-yellow-700', 
              action: () => {
                const lowStockItems = products.filter(p => p.stock <= p.minStock);
                if (lowStockItems.length > 0) {
                  toast.warning(`⚠️ ${lowStockItems.length} items are low on stock`);
                }
              }
            },
            { 
              title: 'Request Restock', 
              Icon: FiPhone, 
              iconBg: 'bg-green-500',
              color: 'bg-green-600 hover:bg-green-700', 
              action: () => {
                // Not wired to anything yet: it used to claim "Restock request sent to manager" without sending one.
              }
            },
            { 
              title: 'Report Issue', 
              Icon: FiAlertCircle, 
              iconBg: 'bg-red-500',
              color: 'bg-red-600 hover:bg-red-700', 
              action: () => {
                // Not wired to anything yet: it used to claim "Issue reporting system opened" without opening anything.
              }
            }
          ].map((action, index) => {
            const IconComponent = action.Icon;
            return (
              <button
                key={index}
                onClick={action.action}
                className={`${action.color} text-white p-6 rounded-xl transition-all duration-300 transform hover:scale-105 hover:shadow-2xl flex flex-col items-center space-y-3 text-sm font-medium group`}
              >
                <div className={`${action.iconBg} w-14 h-14 rounded-full flex items-center justify-center group-hover:scale-110 transition-transform shadow-lg`}>
                  <IconComponent className="h-7 w-7 text-white" />
                </div>
                <span className="font-semibold">{action.title}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  const renderNotifications = () => (
    <ClassicNotificationList
      notifications={notifications}
      eyebrow="Cashier / Updates"
      description="Select a notification to read the full message."
      idPrefix="cashier-notification"
      storageKey={`cashier-notification-dismissals:${cashierProfile.user_id || cashierProfile.id || 'default'}`}
      className="animate-slideInRight"
      onDelete={(notification) => {
        setNotifications((current) => current.filter((item) => item.id !== notification.id));
        supabase.rpc('ican_delete_wallet_inbox_notification', { p_notification_id: notification.id }).then(() => undefined, () => undefined);
      }}
    />
  );

  // "My Profile" no longer lives here - it's reachable from the avatar
  // dropdown in the header, so it isn't duplicated as a nav tab too.
  const tabs = [
    { id: 'pos', label: 'POS System', icon: FiShoppingCart },
    { id: 'dashboard', label: 'Dashboard', icon: FiBarChart },
    { id: 'transactions', label: 'My Receipts', icon: FiPrinter },
    // { id: 'inventory', label: 'Till Supplies', icon: FiPackage }, // DISABLED - Supply ordering removed from cashier portal
    { id: 'notifications', label: 'Notifications', icon: FiBell },
    { id: 'ican-wallet', label: '₡ IcanEra Wallet', icon: FiCreditCard },
  ];

  const unreadNotificationsCount = notifications.filter(n => !n.read).length;

  return (
    <div
      className="min-h-screen sk-portal-themed bg-cover bg-center bg-fixed"
      style={branding.backgroundUrl ? {
        backgroundImage: `linear-gradient(var(--sk-portal-branding-wash)), url(${branding.backgroundUrl})`
      } : undefined}
    >
      <style dangerouslySetInnerHTML={{
        __html: `
          @keyframes fadeInUp {
            from { opacity: 0; transform: translateY(30px); }
            to { opacity: 1; transform: translateY(0); }
          }
          @keyframes slideInLeft {
            from { opacity: 0; transform: translateX(-50px); }
            to { opacity: 1; transform: translateX(0); }
          }
          @keyframes slideInRight {
            from { opacity: 0; transform: translateX(50px); }
            to { opacity: 1; transform: translateX(0); }
          }
          @keyframes zoomIn {
            from { opacity: 0; transform: scale(0.95); }
            to { opacity: 1; transform: scale(1); }
          }
          @keyframes bounce {
            0%, 100% { transform: translateY(0); }
            50% { transform: translateY(-10px); }
          }
          @keyframes glow {
            0%, 100% { box-shadow: 0 0 10px rgba(255, 193, 7, 0.5); }
            50% { box-shadow: 0 0 20px rgba(255, 193, 7, 0.8); }
          }
          @keyframes rotate3d {
            0% { transform: perspective(1000px) rotateX(0deg) rotateY(0deg); }
            100% { transform: perspective(1000px) rotateX(360deg) rotateY(360deg); }
          }
          @keyframes shimmer {
            0% { background-position: -100% 0; }
            100% { background-position: 100% 0; }
          }
          .animate-fadeInUp { animation: fadeInUp 0.8s ease-out; }
          .animate-slideInLeft { animation: slideInLeft 0.8s ease-out; }
          .animate-slideInRight { animation: slideInRight 0.8s ease-out; }
          .animate-zoomIn { animation: zoomIn 0.5s ease-out; }
          .animate-bounce { animation: bounce 2s infinite; }
          .animate-glow { animation: glow 2s infinite; }
          .animate-rotate3d { animation: rotate3d 10s linear infinite; }
          .animate-shimmer {
            background: linear-gradient(90deg, transparent, rgba(255,255,255,0.2), transparent);
            background-size: 200% 100%;
            animation: shimmer 2s infinite;
          }
          .container-3d {
            transform-style: preserve-3d;
            perspective: 1000px;
            transition: transform 0.5s;
          }
          .container-3d:hover {
            transform: rotateY(5deg) rotateX(5deg);
          }
          .container-glass {
            background: rgba(255, 255, 255, 0.8);
            border: 1px solid rgba(255, 255, 255, 0.3);
          }
          @supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
            .container-glass {
              -webkit-backdrop-filter: blur(10px);
              backdrop-filter: blur(10px);
            }
          }
          .container-neon {
            box-shadow: 0 0 15px rgba(255, 193, 7, 0.5);
            border: 2px solid rgba(255, 193, 7, 0.3);
          }
          .container-gradient {
            background: linear-gradient(135deg, rgba(255,255,255,1) 0%, rgba(249,250,251,1) 100%);
          }
        `
      }} />
      
      {/* Shared Supermartkera header (BodaGoEra layout) */}
      <PortalHeader
        avatarUrl={profilePicUrl}
        badgeCount={unreadNotificationsCount}
        onProfile={() => setShowProfileModal(true)}
        onSignOut={handleLogout}
        menuItems={[
          { label: unreadNotificationsCount > 0 ? `Notifications (${unreadNotificationsCount})` : 'Notifications', icon: FiBell, onClick: () => setActiveTab('notifications') }
        ]}
      />

      {/* Section navigator: same as the customer dashboard */}
      <PortalTabNavigator
        tabs={tabs.map((t) => (t.id === 'notifications' ? { ...t, badge: unreadNotificationsCount } : t))}
        activeTab={activeTab}
        onSelect={setActiveTab}
        name={cashierProfile.name}
        email={cashierProfile.email}
        initial={(cashierProfile.name || 'C').charAt(0).toUpperCase()}
        bottomTabs={[
          { id: 'pos', label: 'POS' },
          { id: 'dashboard', label: 'Dashboard' },
          { id: 'transactions', label: 'Receipts' },
          { id: 'ican-wallet', label: 'Wallet' }
        ]}
      />

      {/* Main Content */}
      <div className={`${isMobile ? 'w-full px-0' : 'max-w-7xl mx-auto px-4 sm:px-6 lg:px-8'} ${isMobile ? 'pt-4 pb-28' : 'py-8'}`}>
        {(!isOnline || catalogSavedAt || pendingSalesCount > 0) && (
          <div role="status" className="mb-4 mx-4 md:mx-0 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 flex flex-wrap gap-x-4 gap-y-1">
            {!isOnline && (
              <span title="No internet connection. Cash sales are saved on this device and sent automatically when it returns.">📴 Offline mode — cash sales only</span>
            )}
            {catalogSavedAt && (
              <span title="Products and stock levels shown are the last copy saved on this device, not live.">
                📦 Saved products (as of {new Date(catalogSavedAt).toLocaleString('en-UG', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })})
              </span>
            )}
            {pendingSalesCount > 0 && (
              <span title="Cash sales recorded offline, syncing automatically once back online">
                📴 {pendingSalesCount} sale{pendingSalesCount !== 1 ? 's' : ''} pending sync
              </span>
            )}
          </div>
        )}
        {activeTab === 'pos' && renderPOS()}
        {activeTab === 'dashboard' && renderDashboard()}
        {activeTab === 'transactions' && (
          <div className="cashier-receipts-page">
            <header className="cashier-receipts-heading">
              <p className="classic-eyebrow">Cashier · Point of sale</p>
              <h2><FiPrinter aria-hidden="true" /> My Receipts</h2>
              <p>Review and reprint completed sales.</p>
            </header>
            <TransactionHistory
              cashierId={cashierProfile?.user_id || cashierProfile?.id}
              supermarketId={cashierProfile?.supermarket_id}
              savedReceipts={savedReceipts}
              classicLayout
            />
          </div>
        )}
        {activeTab === 'profile' && renderProfile()}
        {activeTab === 'inventory' && renderInventory()}
        {activeTab === 'notifications' && renderNotifications()}
        {activeTab === 'ican-wallet' && (
          <div className="mt-0 -mx-4 sm:-mx-0">
            <ICANWalletPage 
              embedded={true}
              initialModal={sessionStorage.getItem('ican_receive_amount') ? 'receive' : null}
              receiveAmount={sessionStorage.getItem('ican_receive_amount')}
              receiveDescription={sessionStorage.getItem('ican_receive_description') || ''}
            />
          </div>
        )}
      </div>

      {/* Payment Modal - classic: the total in serif type, one slim row per way to pay. z-[70]: above the phone's bottom
          tab bar (z-[60]), which used to cover the Cancel button. */}
      {paymentModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#12251f]/45 p-3 backdrop-blur-[2px]">
          <div className="w-full max-w-md overflow-y-auto rounded-2xl border border-[#d8ccb4] bg-[#fbfaf6] p-4 shadow-[0_24px_70px_rgba(12,30,25,0.28)] sm:p-5">
            <div className="flex items-start justify-between gap-4 border-b border-[#e3dac3] pb-4">
              <div>
                <p className="classic-eyebrow">Point of sale</p>
                <h2 className="font-serif text-2xl font-bold leading-tight text-[#173d32]">Choose Payment Method</h2>
              </div>
              <div className="text-right">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#7b817c]">Total due</p>
                <p className="font-serif text-2xl font-bold tabular-nums text-[#173d32]">{formatUGX(currentTransaction.total)}</p>
              </div>
            </div>

            {!paymentProcessing && !paymentResult && (
              <div className="mt-4 space-y-2">
                {paymentMethods.map((method) => (
                  <button
                    key={method.id}
                    onClick={() => processPayment(method.id)}
                    className="group flex w-full items-center gap-3 rounded-xl border border-[#d8ccb4] bg-white px-3 py-3 text-left transition-colors hover:border-[#173d32] hover:bg-[#f3ecd8] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#c8a85c] focus-visible:ring-offset-1"
                  >
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[#eef2ec] text-xl" aria-hidden="true">{method.icon}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block font-semibold text-[#173d32]">{method.name}</span>
                      <span className="block text-xs text-[#68736d]">{method.description}</span>
                    </span>
                    {method.fee > 0 && (
                      <span className="shrink-0 text-right text-xs">
                        <span className="block">Fee {(method.fee * 100).toFixed(1)}%</span>
                        <span className="block">{formatUGX(currentTransaction.total * method.fee)}</span>
                      </span>
                    )}
                    <FiChevronRight className="shrink-0 text-[#9a8a60] transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}

            {paymentProcessing && (
              <div className="py-10 text-center">
                <div className="mx-auto mb-4 h-9 w-9 animate-spin rounded-full border-2 border-[#d8ccb4] border-t-[#173d32]"></div>
                <p className="font-semibold text-[#173d32]">Processing payment…</p>
                <p className="mt-1 text-xs text-[#68736d]">The till will be ready shortly.</p>
              </div>
            )}

            {paymentResult && (
              <div className="text-center py-6">
                {paymentResult.success ? (
                  <div>
                    <div className="text-5xl mb-3">✅</div>
                    <h3 className="font-classic-display text-xl font-bold text-gray-900 mb-1">Payment successful</h3>
                    <p className="text-xs text-gray-500 mb-4 break-all">Transaction ID: {paymentResult.transactionId}</p>
                    <div className="bg-emerald-50 border border-emerald-200 p-3 rounded-xl">
                      <p className="text-sm text-emerald-800">
                        Amount: {formatUGX(paymentResult.amount)}<br/>
                        {paymentResult.fee > 0 && <>Fee: {formatUGX(paymentResult.fee)}<br/></>}
                        Method: {paymentResult.paymentMethod}<br/>
                        Time: {new Date(paymentResult.timestamp).toLocaleTimeString()}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="text-5xl mb-3">❌</div>
                    <h3 className="font-classic-display text-xl font-bold text-gray-900 mb-1">Payment failed</h3>
                    <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3 mb-4">{paymentResult.error}</p>
                    <button
                      onClick={() => {
                        setPaymentResult(null);
                        setPaymentProcessing(false);
                      }}
                      className="w-full rounded-xl bg-[#173d32] px-4 py-3 font-semibold text-white hover:bg-[#10291f]"
                    >
                      Try again
                    </button>
                  </div>
                )}
              </div>
            )}

            {!paymentProcessing && !paymentResult && (
              <button
                onClick={() => setPaymentModal(false)}
                className="mt-4 w-full rounded-xl border border-[#d8ccb4] bg-white py-2.5 text-sm font-semibold text-[#56615f] transition-colors hover:bg-[#f3ecd8] hover:text-[#173d32]"
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      )}

      {/* Add Product Modal - Supabase Connected */}
      <AddProductModal
        isOpen={showAddProductModal}
        onClose={() => {
          setShowAddProductModal(false);
          setLastScannedBarcode(null);
        }}
        onProductAdded={handleProductAdded}
        prefilledData={lastScannedBarcode ? { barcode: lastScannedBarcode, sku: lastScannedBarcode } : {}}
      />

      {/* 👗 Variant Picker - boutique size/color, shown before adding to cart */}
      {variantPickerProduct && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl p-6 max-w-sm w-full shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-gray-900">Choose a variant</h3>
              <button onClick={() => setVariantPickerProduct(null)} className="text-gray-400 hover:text-gray-600">
                <FiX className="h-5 w-5" />
              </button>
            </div>
            <p className="text-sm text-gray-600 mb-3">{variantPickerProduct.name}</p>
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {variantPickerProduct.variants.map(v => {
                const outOfStock = (v.stock_quantity || 0) <= 0;
                return (
                  <button
                    key={v.id}
                    disabled={outOfStock}
                    onClick={() => {
                      addItemToTransaction(variantPickerProduct, v);
                      setVariantPickerProduct(null);
                    }}
                    className={`w-full flex items-center justify-between px-4 py-3 rounded-lg border text-left ${
                      outOfStock
                        ? 'opacity-50 cursor-not-allowed bg-gray-50 border-gray-200'
                        : 'hover:bg-pink-50 border-gray-200 hover:border-pink-300'
                    }`}
                  >
                    <span className="font-medium text-gray-900">{v.variant_name}: {v.variant_value}</span>
                    <span className="text-sm text-gray-500">
                      {outOfStock ? 'Out of stock' : `${v.stock_quantity} left`}
                      {v.price_adjustment ? ` · ${v.price_adjustment > 0 ? '+' : ''}${formatUGX(v.price_adjustment)}` : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 📦 Batch Picker - qualities of one product, each with its own price */}
      {batchPickerProduct && (
        <BatchPickerModal
          product={batchPickerProduct}
          batches={batchPickerProduct.batches || []}
          formatPrice={formatUGX}
          onPick={(batch) => {
            addItemToTransaction(batchPickerProduct, null, batch);
            setBatchPickerProduct(null);
          }}
          onClose={() => setBatchPickerProduct(null)}
        />
      )}

      {/* 🧾 Receipt Modal - Show after successful payment */}
      {showReceiptModal && receiptData && (
        <Receipt
          transaction={{}}
          receiptData={receiptData}
          supermarketBranding={branding}
          compact={receiptDisplayMode === 'prompt'}
          onClose={() => {
            if (receiptDisplayMode === 'prompt') {
              dismissReceipt();
              return;
            }
            setShowReceiptModal(false);
            // A waiting sale's receipt: leave the customer being served (basket, cash, payment screen) alone.
            if (receiptData?.parked) {
              setReceiptData(null);
              return;
            }
            setReceiptData(null);
            
            // Clear current transaction
            setCurrentTransaction({
              items: [],
              subtotal: 0,
              tax: 0,
              total: 0,
              paymentMethod: null,
              customer: null
            });
            
            // Clear cash received
            setCashReceived('');
            
            // Close payment modal
            setPaymentModal(false);
            setPaymentResult(null);
          }}
        />
      )}

      {/* 💎 IcanEra Receive Payment Modal */}
      {showIcanReceiveModal && (
        <CashierReceiveIcanModal
          isOpen={showIcanReceiveModal}
          onClose={() => setShowIcanReceiveModal(false)}
          userId={cashierProfile?.user_id}
          supermarketId={cashierProfile?.supermarket_id}
          merchantName="SupermartKera"
          amountUGX={currentTransaction.total}
          orderDescription={`Supermarket purchase - ${currentTransaction.items.length} items`}
          onPaymentReceived={(paymentData) => handleIcanPaymentReceived(paymentData, WALLET_PAYMENT_METHOD)}
        />
      )}

      {/* 📲 IcanEra Mobile / Card - customer pays by Mobile Money or card, no IcanEra account needed */}
      {showMobileCardModal && (
        <CashierIcanMobileCardModal
          key={mobileCardResume?.id || 'new-sale'}
          isOpen={showMobileCardModal}
          onClose={closeMobileCardScreen}
          supermarketId={cashierProfile?.supermarket_id}
          merchantName={branding?.name || 'SupermartKera'}
          amountUGX={mobileCardResume ? mobileCardResume.charge.amount_ugx : currentTransaction.total}
          orderDescription={`Supermarket purchase - ${(mobileCardResume ? mobileCardResume.sale : currentTransaction).items.length} items`}
          resumeCharge={mobileCardResume?.charge || null}
          initialContact={mobileCardResume?.contact || ''}
          onPark={parkMobileCardSale}
          parkDisabledReason={pending.canPark ? null : 'Five sales are already waiting - finish or cancel one first.'}
          // The wallet QR bills the basket on screen, so it is only offered for the sale being rung up now.
          onUseWallet={mobileCardResume ? null : () => {
            setShowMobileCardModal(false);
            processPayment('icanera_wallet');
          }}
          onPaymentReceived={async (paymentData) => {
            if (!mobileCardResume) {
              handleIcanPaymentReceived(paymentData, MOBILE_CARD_PAYMENT_METHOD);
              return;
            }
            // Paid while reopened from the waiting list: record THAT sale, then show its receipt.
            const entry = mobileCardResume;
            closeMobileCardScreen();
            const receipt = await pending.complete(entry, paymentData);
            if (receipt) openParkedReceipt(receipt);
          }}
        />
      )}

      {/* 💳 IcanEra Digital Card - the customer shows the card from their IcanEra wallet, scanned here, PIN typed on the till */}
      {showDigitalCardModal && (
        <CashierDigitalCardModal
          isOpen={showDigitalCardModal}
          onClose={() => setShowDigitalCardModal(false)}
          supermarketId={cashierProfile?.supermarket_id}
          amountUGX={currentTransaction.total}
          orderDescription={`Supermarket purchase - ${currentTransaction.items.length} items`}
          onChooseAnother={() => {
            setShowDigitalCardModal(false);
            setPaymentModal(true);
          }}
          onPaymentReceived={(paymentData) => handleIcanPaymentReceived(paymentData, MOBILE_CARD_PAYMENT_METHOD)}
        />
      )}

      {/* Order Supplies Modal */}
      <OrderSuppliesModal
        isOpen={showOrderModal}
        onClose={() => setShowOrderModal(false)}
        tillSupplies={tillSupplies}
        onSubmitOrder={submitSupplyOrder}
        submitting={submittingOrder}
      />

      {/* Barcode Scanner Modal */}
      {showBarcodeScanner && (
        <DualScannerInterface
          onBarcodeScanned={handleBarcodeScanned}
          onClose={() => setShowBarcodeScanner(false)}
          context="cashier"
          inventoryProducts={products}
        />
      )}

      {/* Edit Profile Modal */}
      {showEditProfileModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="bg-gradient-to-r from-red-600 to-red-700 text-white px-6 py-4 flex items-center justify-between rounded-t-2xl">
              <div className="flex items-center space-x-3">
                <FiEdit className="h-6 w-6" />
                <h2 className="text-2xl font-bold">Edit Profile</h2>
              </div>
              <button
                onClick={() => setShowEditProfileModal(false)}
                className="text-white hover:bg-white/20 rounded-lg p-2 transition-all"
              >
                <FiX className="h-6 w-6" />
              </button>
            </div>

            {/* Form Content */}
            <div className="p-6 space-y-6">
              {/* Profile Picture Section */}
              <div className="flex items-center space-x-4 pb-4 border-b">
                <div className="relative">
                  {profilePicUrl || cashierProfile.avatar_url ? (
                    <img
                      src={profilePicUrl || cashierProfile.avatar_url}
                      alt="Profile"
                      className="w-20 h-20 rounded-full object-cover border-4 border-red-100"
                    />
                  ) : (
                    <div className="w-20 h-20 rounded-full bg-gradient-to-br from-red-500 to-red-600 flex items-center justify-center text-3xl border-4 border-red-100">
                      {cashierProfile.avatar}
                    </div>
                  )}
                  <div className="absolute -bottom-1 -right-1 bg-green-500 rounded-full p-1">
                    <FiCheck className="h-3 w-3 text-white" />
                  </div>
                </div>
                <div>
                  <h3 className="font-semibold text-lg">{cashierProfile.name}</h3>
                  <p className="text-sm text-gray-600">{cashierProfile.role}</p>
                  <p className="text-xs text-gray-500">{cashierProfile.employeeId}</p>
                </div>
              </div>

              {/* Full Name */}
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  Full Name
                </label>
                <input
                  type="text"
                  value={editProfileForm.name}
                  onChange={(e) => setEditProfileForm({ ...editProfileForm, name: e.target.value })}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500 transition-all"
                  placeholder="Enter your full name"
                />
              </div>

              {/* Phone Number */}
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  <FiPhone className="inline h-4 w-4 mr-1" />
                  Phone Number
                </label>
                <input
                  type="tel"
                  value={editProfileForm.phone}
                  onChange={(e) => setEditProfileForm({ ...editProfileForm, phone: e.target.value })}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500 transition-all"
                  placeholder="+256 XXX XXX XXX"
                />
              </div>

              {/* Email */}
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  <FiMail className="inline h-4 w-4 mr-1" />
                  Email Address
                </label>
                <input
                  type="email"
                  value={editProfileForm.email}
                  onChange={(e) => setEditProfileForm({ ...editProfileForm, email: e.target.value })}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500 transition-all"
                  placeholder="your.email@example.com"
                />
              </div>

              {/* Languages */}
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  <FiGlobe className="inline h-4 w-4 mr-1" />
                  Languages Spoken
                </label>
                <div className="flex flex-wrap gap-2">
                  {['English', 'Luganda', 'Swahili', 'Runyankole', 'Ateso', 'Lusoga'].map((lang) => (
                    <button
                      key={lang}
                      onClick={() => toggleLanguage(lang)}
                      className={`px-4 py-2 rounded-lg font-medium transition-all ${
                        editProfileForm.languages.includes(lang)
                          ? 'bg-red-600 text-white shadow-lg'
                          : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                      }`}
                    >
                      {lang}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Footer Actions */}
            <div className="bg-gray-50 px-6 py-4 flex justify-end space-x-3 rounded-b-2xl">
              <button
                onClick={() => setShowEditProfileModal(false)}
                disabled={savingProfile}
                className="px-6 py-3 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 transition-all font-medium disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveProfile}
                disabled={savingProfile}
                className="px-6 py-3 bg-gradient-to-r from-red-600 to-red-700 text-white rounded-lg hover:shadow-lg transition-all font-medium flex items-center space-x-2 disabled:opacity-50"
              >
                {savingProfile ? (
                  <>
                    <FiRefreshCw className="h-4 w-4 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <FiCheck className="h-4 w-4" />
                    <span>Save Changes</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Settings Modal */}
      {showSettingsModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="bg-gradient-to-r from-gray-800 to-gray-900 text-white px-6 py-4 flex items-center justify-between rounded-t-2xl">
              <div className="flex items-center space-x-3">
                <FiSettings className="h-6 w-6" />
                <h2 className="text-2xl font-bold">Settings</h2>
              </div>
              <button
                onClick={() => setShowSettingsModal(false)}
                className="text-white hover:bg-white/20 rounded-lg p-2 transition-all"
              >
                <FiX className="h-6 w-6" />
              </button>
            </div>

            {/* Settings Content */}
            <div className="p-6 space-y-6">
              {/* Notifications */}
              <div className="flex items-center justify-between pb-4 border-b">
                <div className="flex items-center space-x-3">
                  <FiBell className="h-5 w-5 text-gray-600" />
                  <div>
                    <h3 className="font-semibold text-gray-900">Notifications</h3>
                    <p className="text-sm text-gray-600">Enable desktop notifications</p>
                  </div>
                </div>
                <button
                  onClick={() => setSettingsForm({ ...settingsForm, notifications: !settingsForm.notifications })}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                    settingsForm.notifications ? 'bg-red-600' : 'bg-gray-300'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      settingsForm.notifications ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Sound Effects */}
              <div className="flex items-center justify-between pb-4 border-b">
                <div className="flex items-center space-x-3">
                  <FiZap className="h-5 w-5 text-gray-600" />
                  <div>
                    <h3 className="font-semibold text-gray-900">Sound Effects</h3>
                    <p className="text-sm text-gray-600">Play sounds for actions</p>
                  </div>
                </div>
                <button
                  onClick={() => setSettingsForm({ ...settingsForm, soundEffects: !settingsForm.soundEffects })}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                    settingsForm.soundEffects ? 'bg-red-600' : 'bg-gray-300'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      settingsForm.soundEffects ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Receipt Printing */}
              <div className="pb-4 border-b">
                <div className="flex items-center space-x-3 mb-3">
                  <FiPrinter className="h-5 w-5 text-gray-600" />
                  <div>
                    <h3 className="font-semibold text-gray-900">Receipt Printing</h3>
                    <p className="text-sm text-gray-600">Default printing behavior</p>
                  </div>
                </div>
                <div className="flex gap-2">
                  {[
                    { value: 'auto', label: 'Auto Print', icon: '🖨️' },
                    { value: 'ask', label: 'Ask Me', icon: '❓' },
                    { value: 'manual', label: 'Manual', icon: '👆' }
                  ].map((option) => (
                    <button
                      key={option.value}
                      onClick={() => setSettingsForm({ ...settingsForm, receiptPrinting: option.value })}
                      className={`flex-1 px-4 py-3 rounded-lg font-medium transition-all ${
                        settingsForm.receiptPrinting === option.value
                          ? 'bg-red-600 text-white shadow-lg'
                          : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                      }`}
                    >
                      <span className="text-lg mr-2">{option.icon}</span>
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Theme */}
              <div className="pb-4 border-b">
                <div className="flex items-center space-x-3 mb-3">
                  <FiEye className="h-5 w-5 text-gray-600" />
                  <div>
                    <h3 className="font-semibold text-gray-900">Display Theme</h3>
                    <p className="text-sm text-gray-600">Choose your preferred theme</p>
                  </div>
                </div>
                <div className="flex gap-2">
                  {[
                    { value: 'light', label: 'Light', icon: '☀️' },
                    { value: 'dark', label: 'Dark', icon: '🌙' },
                    { value: 'auto', label: 'Auto', icon: '🔄' }
                  ].map((option) => (
                    <button
                      key={option.value}
                      onClick={() => setSettingsForm({ ...settingsForm, theme: option.value })}
                      className={`flex-1 px-4 py-3 rounded-lg font-medium transition-all ${
                        settingsForm.theme === option.value
                          ? 'bg-red-600 text-white shadow-lg'
                          : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                      }`}
                    >
                      <span className="text-lg mr-2">{option.icon}</span>
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Language */}
              <div>
                <div className="flex items-center space-x-3 mb-3">
                  <FiGlobe className="h-5 w-5 text-gray-600" />
                  <div>
                    <h3 className="font-semibold text-gray-900">Display Language</h3>
                    <p className="text-sm text-gray-600">Choose interface language</p>
                  </div>
                </div>
                <select
                  value={settingsForm.language}
                  onChange={(e) => setSettingsForm({ ...settingsForm, language: e.target.value })}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500 transition-all"
                >
                  <option value="en">English</option>
                  <option value="lg">Luganda</option>
                  <option value="sw">Swahili</option>
                </select>
              </div>
            </div>

            {/* Footer Actions */}
            <div className="bg-gray-50 px-6 py-4 flex justify-end space-x-3 rounded-b-2xl">
              <button
                onClick={() => setShowSettingsModal(false)}
                disabled={savingSettings}
                className="px-6 py-3 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 transition-all font-medium disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveSettings}
                disabled={savingSettings}
                className="px-6 py-3 bg-gradient-to-r from-gray-800 to-gray-900 text-white rounded-lg hover:shadow-lg transition-all font-medium flex items-center space-x-2 disabled:opacity-50"
              >
                {savingSettings ? (
                  <>
                    <FiRefreshCw className="h-4 w-4 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <FiCheck className="h-4 w-4" />
                    <span>Save Settings</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      <ProfileModal isOpen={showProfileModal} onClose={() => setShowProfileModal(false)} />
    </div>
  );
};

export default CashierPortal;


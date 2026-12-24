import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  FiUser, FiShoppingBag, FiPackage, FiTruck, FiTrendingUp,
  FiZap, FiAward, FiBell, FiSettings, FiLogOut, FiSearch,
  FiCreditCard, FiShield, FiMessageCircle, FiCalendar,
  FiMapPin, FiClock, FiUsers, FiShare2, FiEye, FiThumbsUp,
  FiGrid, FiList, FiChevronRight, FiChevronDown, FiPlus, FiMinus, FiRefreshCw, FiMaximize2, FiMinimize2,
  FiDollarSign, FiTarget, FiAlertCircle, FiAlertTriangle, FiCheckCircle, FiEdit,
  FiDownload, FiUpload, FiPrinter, FiMail, FiStar, FiHeart,
  FiShoppingCart, FiTag, FiHash, FiImage, FiInfo, FiHelpCircle,
  FiBarChart, FiPieChart, FiActivity, FiGift, FiNavigation,
  FiX, FiXCircle, FiCheck, FiPercent, FiPhone, FiWifi, FiGlobe, FiCamera,
  FiSun, FiMoon, FiServer, FiLock
} from 'react-icons/fi';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  BarChart, Bar, PieChart, Pie, Cell, AreaChart, Area
} from 'recharts';
import { toast } from 'react-toastify';
import DualScannerInterface from '../components/DualScannerInterface';
import ProductInventoryInterface from '../components/ProductInventoryInterface';
import Receipt from '../components/Receipt';
import TransactionHistory from '../components/TransactionHistory';
import ClassicNotificationList from '../components/ClassicNotificationList';
import TillSuppliesSection from '../components/TillSuppliesSection';
import OrderSuppliesModal from '../components/OrderSuppliesModal';
import inventoryService from '../services/inventorySupabaseService';
import { calculateTaxTotals, getTaxTreatmentLabel } from '../utils/taxPricing';
import BatchPickerModal from '../components/BatchPickerModal';
import { groupBatchesByProduct, sellableBatches, batchLabel } from '../utils/productBatches';
import transactionService from '../services/transactionService';
import cashierOrdersService from '../services/cashierOrdersService';
import {
  getReceiptPrivacyPinStatus,
  validateReceiptPrivacyPin,
  verifyReceiptPrivacyPin,
} from '../services/receiptPrivacyService';
import { queueSale, initPosOfflineSync, onSyncStateChange, getPendingSalesCount, generateTransactionId } from '../services/posOfflineQueue';
import {
  saveCatalog, loadCatalog, saveCachedProfile, loadCachedProfile,
  getCachedIdentity, getCachedAuthUserId, loadPortalSnapshot, savePortalSnapshot, saveCachedIdentity,
  getPosDraftKey, loadPosDraft, savePosDraft, clearPosDraft, isNetworkFailure, precacheAppForOffline
} from '../services/posOfflineCache';
import { supabase, supabaseConfig } from '../services/supabase';
import { clearLocalStaffSession, getLocalStaffSession } from '../services/localBusinessStaffService';
import ICANWalletPage from './ICANWalletPage';
import useSupermarketBranding from '../hooks/useSupermarketBranding';
import PortalHeader from '../components/PortalHeader';
import PortalTabNavigator from '../components/PortalTabNavigator';
import ProfileModal from '../components/ProfileModal';
import CashierReceiveIcanModal from '../components/CashierReceiveIcanModal';
import CashierIcanMobileCardModal from '../components/CashierIcanMobileCardModal';
import CashierDigitalCardModal from '../components/CashierDigitalCardModal';
import { MOBILE_CARD_METHOD_ID, MOBILE_CARD_METHOD_NAME, mobileCardAmountProblem } from '../utils/mobileCardPayment';
import { DIGITAL_CARD_CHOOSER_ID, DIGITAL_CARD_CHOOSER_NAME, digitalCardAmountProblem } from '../utils/digitalCardPayment';
import { findProductByBarcode } from '../utils/barcodeHelper';
import { listLocalCatalog } from '../services/localInventoryService';
import {
  getPendingLocalCashSalesCount,
  initLocalCashSaleSync,
  onLocalCashSaleSyncStateChange,
  queueLocalCashSale,
  commitLocalCashSale,
  syncPendingLocalCashSales,
} from '../services/localCashSaleQueue';
import '../styles/supermartkera-portals.css';
import '../components/adminDashboard/AdminDashboardHome.css';
import './CushierPortal.css';
import { useBackLayer } from '../hooks/useBackLayer';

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
  const [currentTransaction, setCurrentTransaction] = useState({
    items: [],
    subtotal: 0,
    tax: 0,
    total: 0,
    paymentMethod: null,
    customer: null
  });
  const [paymentModal, setPaymentModal] = useState(false);
  const localSaleAttemptIdRef = useRef(null);
  const posDraftKey = getPosDraftKey({
    scope: supabaseConfig.localBusinessServer ? 'local-cashier' : 'cloud-cashier',
    businessId: supabaseConfig.localBusinessServer
      ? supabaseConfig.businessId
      : getCachedIdentity()?.supermarketId,
    userId: supabaseConfig.localBusinessServer
      ? getLocalStaffSession()?.user?.id
      : (getCachedAuthUserId() || getCachedIdentity()?.userId),
  });
  const posDraftHydratedRef = useRef(false);
  const posDraftWriteRef = useRef(0);
  const [posRefreshing, setPosRefreshing] = useState(false);
  const [cashReceived, setCashReceived] = useState('');
  const [jobStatus, setJobStatus] = useState('pending');
  const [billLater, setBillLater] = useState(false);
  useBackLayer(paymentModal, () => setPaymentModal(false));
  const [showMobileCartPage, setShowMobileCartPage] = useState(false);
  // Let a cashier focus either the catalogue/scanner or the customer basket
  // without losing the quick switch back to the normal split view.
  const [posPanelFocus, setPosPanelFocus] = useState(() => {
    try {
      const saved = localStorage.getItem('cashier_pos_panel_focus');
      return saved === 'catalog' || saved === 'basket' ? saved : 'split';
    } catch { return 'split'; }
  });
  useEffect(() => {
    try { localStorage.setItem('cashier_pos_panel_focus', posPanelFocus); } catch { /* best effort */ }
  }, [posPanelFocus]);
  useBackLayer(showMobileCartPage, () => setShowMobileCartPage(false));
  useEffect(() => {
    const closeCartOnWideScreen = () => {
      if (window.innerWidth > 640) setShowMobileCartPage(false);
    };
    window.addEventListener('resize', closeCartOnWideScreen);
    return () => window.removeEventListener('resize', closeCartOnWideScreen);
  }, []);

  // Keep the active basket on the device. A reload, reconnect, or safe POS
  // refresh must not turn already-scanned goods into an empty transaction.
  useEffect(() => {
    let active = true;
    posDraftHydratedRef.current = false;
    if (!posDraftKey) {
      posDraftHydratedRef.current = true;
      return undefined;
    }

    loadPosDraft(posDraftKey)
      .then((snapshot) => {
        if (!active) return;
        const draft = snapshot?.value;
        if (draft?.transaction && Array.isArray(draft.transaction.items) && draft.transaction.items.length) {
          setCurrentTransaction((current) => ({
            ...current,
            ...draft.transaction,
            items: draft.transaction.items,
          }));
          if (typeof draft.cashReceived === 'string') setCashReceived(draft.cashReceived);
          if (typeof draft.billLater === 'boolean') setBillLater(draft.billLater);
          if (draft.jobStatus) setJobStatus(draft.jobStatus);
          toast.info('Your unsent POS basket was restored from this device.', { autoClose: 5000 });
        }
      })
      .catch((error) => console.warn('[POS draft] restore failed:', error))
      .finally(() => {
        if (active) posDraftHydratedRef.current = true;
      });

    return () => { active = false; };
  }, [posDraftKey]);

  useEffect(() => {
    if (!posDraftHydratedRef.current || !posDraftKey) return;
    const draft = {
      transaction: currentTransaction,
      cashReceived,
      billLater,
      jobStatus,
    };
    if (!currentTransaction.items?.length) {
      clearPosDraft(posDraftKey).catch((error) => console.warn('[POS draft] clear failed:', error));
      return;
    }
    const writeId = ++posDraftWriteRef.current;
    savePosDraft(posDraftKey, draft).catch((error) => {
      if (writeId === posDraftWriteRef.current) console.warn('[POS draft] save failed:', error);
    });
  }, [posDraftKey, currentTransaction, cashReceived, billLater, jobStatus]);
  const [showIcanReceiveModal, setShowIcanReceiveModal] = useState(false);
  const [showMobileCardModal, setShowMobileCardModal] = useState(false);
  const [showDigitalCardModal, setShowDigitalCardModal] = useState(false);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState(null);
  const [paymentProcessing, setPaymentProcessing] = useState(false);
  const [paymentResult, setPaymentResult] = useState(null);
  
  // 💰 CASH HANDLING - Track cash received and change

  // 🧺 SERVICE SALES (e.g. laundry) - job-status ticket + bill-later/invoice
  // support. Reset with the cart via clearTransaction/removeItemFromTransaction.
  // Cash sales recorded while offline, queued in posOfflineQueue's IndexedDB
  // (or the local-server queue) and not yet synced — see processPayment.
  const [pendingSalesCount, setPendingSalesCount] = useState(0);
  // Browser's own connectivity flag — drives the offline banner. Whether the
  // *backend* is reachable is decided per request (see isNetworkFailure).
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  // Effects below are set up once on mount, so their callbacks would otherwise
  // keep calling the first render's loaders (which don't know the cashier's
  // business type yet). Pointed at the latest ones after they're defined.
  const loadersRef = useRef({});
  const [catalogSavedAt, setCatalogSavedAt] = useState(null); // set while showing the on-device product copy
  const JOB_STATUS_STAGES = [
    { value: 'pending', label: 'Pending', icon: '🕓' },
    { value: 'in_progress', label: 'In Progress', icon: '🧺' },
    { value: 'ready_for_collection', label: 'Ready', icon: '📦' },
    { value: 'collected', label: 'Collected', icon: '✅' },
  ];
  const [quickCashAmounts, setQuickCashAmounts] = useState([]);
  const [showBarcodeScanner, setShowBarcodeScanner] = useState(false);
  const [showDualScanner, setShowDualScanner] = useState(false);

  // 👗 Boutique variant picker - shown before adding a product with
  // size/color variants to the cart
  const [variantPickerProduct, setVariantPickerProduct] = useState(null);
  useBackLayer(!!variantPickerProduct, () => setVariantPickerProduct(null));
  // Batch (quality) picker - shown when a product has more than one sellable batch
  const [batchPickerProduct, setBatchPickerProduct] = useState(null);
  
  // 🧾 RECEIPT & TRANSACTION HISTORY
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [receiptData, setReceiptData] = useState(null);
  const [receiptDisplayMode, setReceiptDisplayMode] = useState('preview');
  const receiptPromptTimerRef = useRef(null);
  const [receiptAccessGranted, setReceiptAccessGranted] = useState(false);
  const [showReceiptPinModal, setShowReceiptPinModal] = useState(false);
  const [receiptPin, setReceiptPin] = useState('');
  const [receiptPinError, setReceiptPinError] = useState('');
  const [receiptPinBusy, setReceiptPinBusy] = useState(false);
  const [receiptPinConfigured, setReceiptPinConfigured] = useState(null);

  useEffect(() => () => {
    if (receiptPromptTimerRef.current) window.clearTimeout(receiptPromptTimerRef.current);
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
  const [productsLoading, setProductsLoading] = useState(false); // Start as false, set to true only when actively loading
  const productsRef = useRef([]);
  const productRefreshInFlightRef = useRef(false);
  const productRefreshQueuedRef = useRef(false);
  useEffect(() => {
    productsRef.current = products;
  }, [products]);
  const [searchTerm, setSearchTerm] = useState('');
  const productSearchInputRef = useRef(null);
  const searchTermRef = useRef(searchTerm);
  searchTermRef.current = searchTerm;
  const hardwareScannerRef = useRef({ buffer: '', startedAt: 0, lastKeyAt: 0, searchInput: false, previousSearch: '' });
  const [selectedCategory, setSelectedCategory] = useState('');
  const [showSearchTab, setShowSearchTab] = useState(false);
  const [searchFilters, setSearchFilters] = useState({
    name: '',
    category: '',
    minPrice: '',
    maxPrice: '',
    stockStatus: 'all'
  });
  useBackLayer(showSearchTab, () => setShowSearchTab(false));

  // IcanEra wallet, digital card, and Flutterwave mobile/card payments all
  // have dedicated confirmation screens; only cash is recorded directly.
  const paymentMethods = [
    {
      id: 'icanera_wallet',
      name: 'IcanEra Wallet',
      icon: '💎',
      color: 'bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700',
      description: 'Receive Payment - Customer Scans QR Code',
      fee: 0,
      limit: Infinity,
      features: ['receive'],
      primary: true
    },
    {
      id: DIGITAL_CARD_CHOOSER_ID,
      name: DIGITAL_CARD_CHOOSER_NAME,
      icon: '💳',
      color: 'bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700',
      description: 'Scan their card and approve with PIN',
      fee: 0,
      limit: Infinity,
      features: ['receive'],
      primary: false
    },
    {
      id: MOBILE_CARD_METHOD_ID,
      name: MOBILE_CARD_METHOD_NAME,
      icon: '📱',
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
      description: 'Physical Cash Payment',
      fee: 0,
      limit: Infinity,
      features: ['receive'],
      primary: false
    }
  ];

  // Cashier Profile - Load from Supabase (no mock data)
  const [cashierProfile, setCashierProfile] = useState({
    id: null,
    user_id: null,
    supermarket_id: null,
    vat_enabled: false,
    vat_rate: 18,
    businessType: null,
    name: 'Cashier',
    role: 'Cashier',
    department: 'Front End Operations',
    employeeId: 'Loading...',
    joinDate: new Date().toISOString().split('T')[0],
    avatar: '🛒',
    avatar_url: null,
    shift: 'Current Shift',
    register: 'Till',
    manager: 'Manager',
    location: 'Branch',
    languages: ['English'],
    permissions: {
      pos: true,
      returns: true,
      voidTransactions: false,
      mobileMoneyTransactions: true,
      foreignCurrency: false,
      loyaltyProgram: true
    }
  });

  // Receipt history is deliberately re-locked whenever the cashier leaves
  // the protected tab. A manager/admin must authorize each visit on a shared
  // till, so a cashier cannot return later and browse the previous cashier's
  // receipts.
  useEffect(() => {
    let alive = true;
    setReceiptAccessGranted(false);
    setReceiptPinConfigured(null);
    setReceiptPinError('');
    setRecentTransactions([]);
    if (!cashierProfile?.supermarket_id) return undefined;

    getReceiptPrivacyPinStatus(cashierProfile.supermarket_id)
      .then((result) => {
        if (!alive) return;
        setReceiptPinConfigured(result?.success ? Boolean(result.configured) : false);
      })
      .catch(() => {
        if (alive) setReceiptPinConfigured(false);
      });

    return () => { alive = false; };
  }, [cashierProfile?.supermarket_id]);

  // Profile Picture Upload States
  const [uploadingProfilePic, setUploadingProfilePic] = useState(false);
  const [profilePicUrl, setProfilePicUrl] = useState(null);

  // Edit Profile & Settings Modals
  const [showEditProfileModal, setShowEditProfileModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  useBackLayer(showSettingsModal, () => setShowSettingsModal(false));
  useBackLayer(showEditProfileModal, () => setShowEditProfileModal(false));
  const [editProfileForm, setEditProfileForm] = useState({
    name: '',
    phone: '',
    email: '',
    languages: []
  });
  const [settingsForm, setSettingsForm] = useState({
    notifications: true,
    soundEffects: true,
    quickSearchShortcut: true,
    receiptPrinting: 'auto',
    theme: 'light',
    language: 'en'
  });
  // Quick POS search for admins using the cashier counter, and cashiers who
  // enable it in Settings: Ctrl+F on Windows/Linux, Cmd+F on Mac.
  useEffect(() => {
    if (!settingsForm.quickSearchShortcut || activeTab !== 'pos' || paymentModal || showIcanReceiveModal || showMobileCardModal || showDigitalCardModal || showBarcodeScanner || showSearchTab || showReceiptModal || showSettingsModal || showEditProfileModal || variantPickerProduct || batchPickerProduct) {
      return undefined;
    }
    const focusProductSearch = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'f') return;
      event.preventDefault();
      productSearchInputRef.current?.focus();
      productSearchInputRef.current?.select();
    };
    window.addEventListener('keydown', focusProductSearch);
    return () => window.removeEventListener('keydown', focusProductSearch);
  }, [settingsForm.quickSearchShortcut, activeTab, paymentModal, showIcanReceiveModal, showMobileCardModal, showDigitalCardModal, showBarcodeScanner, showSearchTab, showReceiptModal, showSettingsModal, showEditProfileModal, variantPickerProduct, batchPickerProduct]);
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

  // 🔥 Load products from Supabase on component mount
  useEffect(() => {
    // Then load products
    loadersRef.current.loadProducts?.();
    
    if (supabaseConfig.localBusinessServer) {
      if (supabaseConfig.localServerEdition === 'lite') {
        const refreshTimer = window.setInterval(() => loadersRef.current.loadProducts?.(), 15000);
        return () => window.clearInterval(refreshTimer);
      }
      const localCatalogChannel = supabase
        .channel(`local_catalog_${supabaseConfig.businessId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'business_local_catalog',
            filter: `business_id=eq.${supabaseConfig.businessId}`,
          },
          () => loadersRef.current.loadProducts?.()
        )
        .subscribe();
      return () => { supabase.removeChannel(localCatalogChannel); };
    }

    // Subscribe to real-time product updates
    const productSubscription = inventoryService.subscribeToProductChanges((payload) => {
      console.log('📡 Product change detected in Cashier Portal:', payload);
      loadersRef.current.loadProducts?.(); // Refresh without hiding the loaded catalog
    });
    
    // Subscribe to real-time inventory updates
    const inventorySubscription = inventoryService.subscribeToInventoryChanges((payload) => {
      console.log('📡 Inventory change detected in Cashier Portal:', payload);
      loadersRef.current.loadProducts?.(); // Refresh without hiding the loaded catalog
    });
    
    return () => {
      // Cleanup subscriptions
      inventoryService.unsubscribeAll();
    };
  }, []);

  useEffect(() => {
    const goOnline = () => {
      setIsOnline(true);
      // Swap the saved copies for live data the moment the connection is
      // back (the sale queue syncs itself via initPosOfflineSync below).
      loadersRef.current.loadProducts?.();
      loadersRef.current.loadProfile?.();
    };
    const goOffline = () => {
      setIsOnline(false);
      // Restore the saved catalog as soon as the connection drops. The cloud
      // loader sees navigator.onLine=false and will not start a network fetch.
      if (!supabaseConfig.localBusinessServer) loadersRef.current.loadProducts?.();
    };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // Ask the service worker to keep this whole build on the device (every
  // lazily-loaded chunk, not just the ones this session happened to open) so
  // an installed till still launches and works after the connection is gone.
  useEffect(() => { precacheAppForOffline(); }, []);

  // Cash sales recorded offline (see processPayment) sync automatically the
  // moment the till is back online — no separate "sync now" button to
  // remember to press, same auto-sync-on-reconnect pattern as ICAN's
  // offlineAuthManager/syncManager.
  useEffect(() => {
    if (supabaseConfig.localBusinessServer) {
      getPendingLocalCashSalesCount().then(setPendingSalesCount).catch(() => {});
      const stopSync = initLocalCashSaleSync();
      const unsubscribe = onLocalCashSaleSyncStateChange((state) => {
        if (state.status === 'synced' || state.status === 'sync-error') {
          getPendingLocalCashSalesCount().then(setPendingSalesCount).catch(() => {});
          if (state.synced > 0) {
            toast.success(`🔄 Synced ${state.synced} local cash sale${state.synced !== 1 ? 's' : ''} to this server.`);
            loadersRef.current.loadProducts?.();
          }
        }
      });
      return () => { stopSync(); unsubscribe(); };
    }

    getPendingSalesCount().then(setPendingSalesCount).catch(() => {});
    const stopSync = initPosOfflineSync({ transactionService, inventoryService });
    const unsubscribe = onSyncStateChange((state) => {
      if (state.status === 'synced' || state.status === 'sync-error') {
        getPendingSalesCount().then(setPendingSalesCount).catch(() => {});
        if (state.synced > 0) {
          toast.success(`🔄 Synced ${state.synced} offline sale${state.synced !== 1 ? 's' : ''}.`);
          loadersRef.current.loadProducts?.();
        }
        if (state.failed > 0) {
          toast.warning(`⚠️ ${state.failed} offline sale${state.failed !== 1 ? 's' : ''} still pending sync — will retry.`);
        }
      }
    });
    return () => { stopSync(); unsubscribe(); };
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

  // Function to load products from Supabase using secure RPC
  const loadProductsFromSupabase = async () => {
    // Realtime events, the local-server poll, reconnects, and offline-sale
    // syncs can arrive together. Keep one refresh in flight and do at most one
    // gentle follow-up instead of stacking requests and repainting the grid.
    if (productRefreshInFlightRef.current) {
      productRefreshQueuedRef.current = true;
      return;
    }
    productRefreshInFlightRef.current = true;
    const hadVisibleProducts = productsRef.current.length > 0;

    try {
      console.log('🛒 Loading products from Supabase...');
      
      // The first product load can run before the profile request completes.
      // Resolve the authenticated user's supermarket directly so this query
      // always reads the catalog created by that supermarket's admin.
      let supermarketId = supabaseConfig.localBusinessServer
        ? (supabaseConfig.businessType === 'supermarket' ? supabaseConfig.businessId : null)
        : cashierProfile?.supermarket_id;
      if (!supermarketId && navigator.onLine) {
        try {
          supermarketId = await inventoryService.getCurrentSupermarketId();
        } catch { /* backend unreachable — use the remembered one below */ }
      }
      // Offline, or the lookup couldn't reach the backend: the supermarket
      // this till last loaded is the one it belongs to.
      if (!supermarketId) supermarketId = getCachedIdentity()?.supermarketId;
      if (!supermarketId) {
        const savedProfile = await loadCachedProfile();
        const cachedIdentity = getCachedIdentity();
        const belongsToCurrentUser = !cachedIdentity?.userId
          || !savedProfile?.user_id
          || savedProfile.user_id === cachedIdentity.userId;
        if (belongsToCurrentUser) supermarketId = savedProfile?.supermarket_id;
      }
      console.log('Loading products for supermarket:', supermarketId);

      if (!supermarketId) {
        if (!productsRef.current.length) {
          setProducts([]);
          toast.info('No supermarket is assigned to this cashier account.');
        }
        return;
      }

      // The last good copy of this store's products, kept on the device. Used
      // whenever the live load can't complete, so the till never goes blank.
      const showSavedCatalog = async () => {
        if (productsRef.current.length > 0) return true;
        const saved = await loadCatalog(supermarketId);
        if (!saved || saved.products.length === 0) return false;
        setProducts(saved.products);
        setCatalogSavedAt(saved.savedAt);
        return true;
      };

      // Render the on-device copy before refreshing the live catalog. This
      // keeps the till usable through slow connections and repeated refreshes.
      const hasSavedCatalog = await showSavedCatalog();

      // A business server is the cashier's local database, so it remains
      // reachable over localhost/LAN even when the browser reports no internet.
      // Always read its current stock after a sale instead of showing the old
      // per-device offline cache. Cloud tills still use that cache when offline.
      if (!navigator.onLine && !supabaseConfig.localBusinessServer) {
        setProductsLoading(false);
        if (!hasSavedCatalog) {
          toast.info('📴 Offline and no saved products on this device yet. Open the till once while online to save them.');
        }
        return;
      }

      // Show a spinner only when there is nothing on screen yet. A refresh can
      // continue in the background while the saved products remain usable.
      if (!hasSavedCatalog && !productsRef.current.length) setProductsLoading(true);

      // Reads every row of a store's table. Cursor paging is important here:
      // PostgREST may return fewer rows than requested because of its own
      // maximum-row setting; offset paging would then skip the rows between
      // pages and make the till stop part-way through the alphabet.
      const fetchAllRows = async (buildQuery, orderColumn = 'id') => {
        const PAGE_SIZE = 500;
        const MAX_PAGES = 2000;
        const rows = [];
        let lastValue = null;
        for (let pageNumber = 0; pageNumber < MAX_PAGES; pageNumber += 1) {
          let query = buildQuery().order(orderColumn).limit(PAGE_SIZE);
          if (lastValue) query = query.gt(orderColumn, lastValue);
          const { data, error } = await query;
          if (error) return { data: [], error };
          const page = data || [];
          if (!page.length) break;
          rows.push(...page);
          const nextLastValue = page[page.length - 1]?.[orderColumn];
          if (!nextLastValue || nextLastValue === lastValue) {
            return { data: [], error: new Error(`The local catalog returned an invalid ${orderColumn} cursor.`) };
          }
          lastValue = nextLastValue;
        }
        if (lastValue && rows.length >= MAX_PAGES * PAGE_SIZE) {
          return { data: [], error: new Error('The product catalog is larger than the supported page limit.') };
        }
        return { data: rows, error: null };
      };

      if (supabaseConfig.localBusinessServer) {
        let catalogResult;
        try {
          catalogResult = { data: await listLocalCatalog({ businessId: supermarketId }), error: null };
        } catch (error) {
          catalogResult = { data: [], error };
        }

        if (catalogResult.error) {
          console.warn('Local catalog is unavailable:', catalogResult.error);
          if (await showSavedCatalog()) {
            if (!hadVisibleProducts) {
              toast.info('Using the last catalog saved on this device while the local server reconnects.');
            }
          } else {
            toast.info('The local server catalog is still syncing or is unavailable. Try refresh in a moment.');
          }
          return;
        }

        const localProducts = (catalogResult.data || []).map((row) => ({
          id: row.product_id,
          name: row.name,
          sku: row.sku || `SKU-${row.product_id.slice(0, 8)}`,
          selling_price: Number(row.selling_price) || 0,
          price: Number(row.price ?? row.selling_price) || 0,
          stock: Number(row.current_stock) || 0,
          available_stock: (Number(row.current_stock) || 0) - (Number(row.reserved_stock) || 0),
          barcode: row.barcode,
          inventoryMode: row.inventory_mode || 'stock_controlled',
          tax_rate: Number(row.tax_rate) || 0,
          tax_included: row.tax_included,
          category_id: row.category_id,
          priceTiers: [],
          variants: [],
          category: row.category_name || row.category || 'General',
          categoryName: row.category_name || row.category || 'General',
          vat_treatment: row.vat_treatment || null,
          vat_exempt: row.vat_exempt === true || row.vat_treatment === 'exempt',
        }));

        // A transient empty catalog must not blank a working till. A non-empty
        // response replaces the rows atomically, so the visible grid never
        // passes through a loading/empty state.
        if (localProducts.length || !productsRef.current.length) {
          setCatalogSavedAt(null);
          setProducts(localProducts);
        }
        saveCatalog(supermarketId, localProducts);
        saveCachedIdentity({ supermarketId });
        if (localProducts.length && !hadVisibleProducts) {
          toast.success(`Loaded ${localProducts.length} products from the business server.`);
        } else if (!localProducts.length && !hadVisibleProducts) {
          toast.info('No products have synced to this business server yet.');
        }
        return;
      }

      const LOAD_TIMEOUT_MS = 8000;

      // Load products and inventory in parallel with timeouts
      const [productsResult, inventoryResult] = await Promise.all([
        Promise.race([
          fetchAllRows(() => supabase
            .from('products')
        .select('id, name, price, selling_price, cost_price, category_id, barcode, sku, image_url, images, is_active, inventory_mode, tax_rate, tax_included')
            // Match Admin Inventory's legacy-status behavior: NULL means the
            // product predates the status column and is still sellable.
            .or('is_active.eq.true,is_active.is.null')
            .eq('supermarket_id', supermarketId)),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Timeout')), LOAD_TIMEOUT_MS)
          )
        ]).catch(err => ({ data: [], error: err })),

        Promise.race([
          fetchAllRows(() => supabase
            .from('inventory')
            .select('id, product_id, current_stock, reserved_stock, minimum_stock, reorder_point')
            .eq('supermarket_id', supermarketId)),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Timeout')), LOAD_TIMEOUT_MS)
          )
        ]).catch(err => ({ data: [], error: err }))
      ]);

      console.log(`📦 Products found: ${productsResult.data?.length || 0}`);
      console.log(`📊 Inventory records: ${inventoryResult.data?.length || 0}`);

      // A failed/timed-out fetch comes back as empty data, which used to wipe
      // the list and claim the store has no products. Products without their
      // stock levels would show everything as out of stock, so either query
      // failing counts. Keep selling from the saved copy instead.
      if (productsResult.error || inventoryResult.error) {
        console.warn('⚠️ Live product load failed, using saved copy:', productsResult.error || inventoryResult.error);
        if (await showSavedCatalog()) {
          if (!hadVisibleProducts) {
            toast.info("📴 Can't reach the server — showing products saved on this device.");
          }
          return;
        }
        toast.error("Couldn't load products and none are saved on this device yet.");
        return;
      }

      // Carry category VAT treatment onto cart lines. This lets the admin tax
      // report identify exempt farm produce even when checkout VAT is disabled.
      let categoryRows = [];
      if (productsResult.data?.length) {
        const categoryResult = await supabase
          .from('categories')
          .select('id, name, vat_treatment')
          .order('name');
        if (categoryResult.error) {
          const legacyCategoryResult = await supabase.from('categories').select('id, name').order('name');
          categoryRows = legacyCategoryResult.data || [];
        } else {
          categoryRows = categoryResult.data || [];
        }
      }
      const categoriesById = Object.fromEntries(categoryRows.map((category) => [category.id, category]));

      // Create stock map
      const stockMap = {};
      if (inventoryResult.data) {
        (inventoryResult.data || []).forEach(inv => {
          stockMap[inv.product_id] = inv;
        });
      }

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

      // Transform products with stock data (show ALL products, inventory is optional)
      const productsWithInventory = ((productsResult.data || []).map(p => {
        let rawImages = p.images;
        if (typeof rawImages === 'string') {
          try {
            const parsedImages = JSON.parse(rawImages);
            if (typeof parsedImages === 'string' || Array.isArray(parsedImages) || (parsedImages && typeof parsedImages === 'object')) rawImages = parsedImages;
          } catch { /* A plain image URL remains a single image. */ }
        }
        const imageEntries = Array.isArray(rawImages) ? rawImages : rawImages ? [rawImages] : [];
        const images = imageEntries
          .map(image => typeof image === 'string' ? image.trim() : image?.image_url || image?.url || image?.src || '')
          .filter(Boolean);
        const primaryImage = p.image_url || images[0] || null;
        return {
          id: p.id,
          name: p.name,
          sku: p.sku || `SKU-${p.id.substring(0, 8)}`,
          cost_price: Number(p.cost_price) || 0,
          selling_price: parseFloat(p.selling_price) || 0,
          price: parseFloat(p.selling_price) || 0,
          tax_rate: Number(p.tax_rate ?? 0),
          tax_included: p.tax_included,
          stock: stockMap[p.id]?.current_stock || 0,  // 0 if no inventory record
          available_stock: (stockMap[p.id]?.current_stock || 0) - (stockMap[p.id]?.reserved_stock || 0),
          barcode: p.barcode,
          image_url: primaryImage,
          images: primaryImage && !images.includes(primaryImage) ? [primaryImage, ...images] : images,
          inventoryMode: p.inventory_mode || 'stock_controlled',
          priceTiers: tiersByProduct[p.id] || [],
          variants: variantsByProduct[p.id] || [],
          batches: sellableBatches(batchesByProduct[p.id]),
          category_id: p.category_id || null,
          category: categoriesById[p.category_id]?.name || 'General',
          categoryName: categoriesById[p.category_id]?.name || 'General',
          vat_treatment: categoriesById[p.category_id]?.vat_treatment || null,
          vat_exempt: categoriesById[p.category_id]?.vat_treatment === 'exempt'
        };
      })).sort((a, b) => a.name.localeCompare(b.name));

      console.log(`✅ Total products to display: ${productsWithInventory.length}`);
      
      // Live copy loaded: it replaces the saved one and clears the "saved
      // copy" notice. Saved even when empty, so a store that really has no
      // products doesn't resurrect deleted ones from an older copy.
      setCatalogSavedAt(null);
      saveCatalog(supermarketId, productsWithInventory);
      saveCachedIdentity({ supermarketId });

      if (productsWithInventory.length > 0) {
        setProducts(productsWithInventory);
        if (!hadVisibleProducts) toast.success(`✅ Loaded ${productsWithInventory.length} products`);
        console.log(`🎯 Refreshed ${productsWithInventory.length} products from database`);
      } else {
        // Do not erase a working catalog because a refresh briefly returned no
        // rows (for example while RLS/session state is settling).
        if (!productsRef.current.length) {
          setProducts([]);
          console.log('⚠️ No products found in products table');
          toast.info('No products in database. Go to Admin Portal to add products.');
        } else {
          console.warn('⚠️ Refresh returned no products; keeping the loaded catalog on screen.');
        }
      }
    } catch (error) {
      console.error('❌ Error loading products:', error);
      // Keep whatever is already on screen (live or saved) instead of blanking
      // the till over a failed refresh.
      if (!hadVisibleProducts && !productsRef.current.length) {
        toast.error('Failed to load products: ' + error.message);
      } else {
        console.warn('Background product refresh failed; keeping the loaded catalog:', error.message);
      }
    } finally {
      setProductsLoading(false);
      productRefreshInFlightRef.current = false;
      if (productRefreshQueuedRef.current) {
        productRefreshQueuedRef.current = false;
        window.setTimeout(() => loadersRef.current.loadProducts?.(), 250);
      }
    }
  };

  const refreshPosSafely = async () => {
    if (posRefreshing) return;
    setPosRefreshing(true);
    try {
      // The draft effect already mirrors the basket synchronously. Await one
      // write here as an extra guarantee before replacing the catalog view.
      if (posDraftKey && currentTransaction.items.length) {
        await savePosDraft(posDraftKey, { transaction: currentTransaction, cashReceived, billLater, jobStatus });
      }
      if (supabaseConfig.localBusinessServer) {
        await syncPendingLocalCashSales({ quiet: true });
        setPendingSalesCount(await getPendingLocalCashSalesCount());
      }
      await loadProductsFromSupabase();
      toast.success('POS refreshed. The current basket was kept safe.', { autoClose: 3500 });
    } catch (error) {
      toast.warning(`POS stayed safe, but refresh could not finish: ${error.message || 'server unavailable'}`);
    } finally {
      setPosRefreshing(false);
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
            sourceRole: String(identity.role || '').toLowerCase(),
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
      if (supabaseConfig.localBusinessServer) {
        const localStaff = getLocalStaffSession()?.user;
        if (!localStaff) {
          setCashierProfile((prev) => ({ ...prev, name: 'Local staff', email: '', supermarket_id: supabaseConfig.businessType === 'supermarket' ? supabaseConfig.businessId : null }));
          return;
        }
        const loadedProfile = {
          id: localStaff.id,
          user_id: localStaff.id,
          local_staff_id: localStaff.id,
          supermarket_id: supabaseConfig.businessType === 'supermarket' ? supabaseConfig.businessId : null,
          businessType: null,
          sourceRole: String(localStaff.localRole || localStaff.role || '').toLowerCase(),
          name: localStaff.name || localStaff.full_name || localStaff.username,
          phone: '',
          email: localStaff.username,
          role: localStaff.role,
          department: 'Business team',
          employeeId: localStaff.username,
          joinDate: new Date().toISOString().slice(0, 10),
          avatar: '🛒',
          avatar_url: null,
          shift: 'Local Shift',
          register: 'Local Till',
          manager: 'Business owner',
          location: 'Business LAN',
          languages: ['English'],
          permissions: { pos: true, returns: false, voidTransactions: false, mobileMoneyTransactions: false, foreignCurrency: false, loyaltyProgram: false },
        };
        setCashierProfile(loadedProfile);
        saveCachedProfile(loadedProfile);
        return;
      }

      if (!navigator.onLine) {
        await useSavedProfile();
        return;
      }

      const { data: { user } } = await supabase.auth.getUser();
      
      if (!user) {
        // No user could be resolved: signed out, or (more often for a till)
        // the backend just isn't reachable so getUser() couldn't confirm.
        console.error('No authenticated user');
        await useSavedProfile();
        return;
      }

      // Get cashier data from users table — matched by auth_id only (already
      // "my own row"); an admin visiting via the role-hierarchy switcher has
      // role='admin', not 'cashier', so filtering on role would find nothing.
      const { data: cashierData, error } = await supabase
        .from('users')
        .select('*')
        .or(`auth_id.eq.${user.id},id.eq.${user.id}`)
        .maybeSingle();

      if (error && error.code !== 'PGRST116') {
        console.error('Error loading cashier profile:', error);
        if (isNetworkFailure(error)) await useSavedProfile();
        return;
      }

      if (cashierData) {
        // Parse metadata if it exists
        const metadata = cashierData.metadata || {};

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

        const loadedProfile = {
          id: cashierData.id,
          user_id: user.id, // Auth user ID for wallet operations
          supermarket_id: cashierData.supermarket_id,
          sourceRole: String(cashierData.role || '').toLowerCase(),
          businessType,
          tax_included: storeTaxIncluded,
          vat_enabled: storeVatEnabled,
          vat_rate: storeVatRate,
          name: cashierData.full_name || 'Cashier',
          phone: cashierData.phone || '+256 XXX XXX XXX',
          email: cashierData.email || user.email || 'your.email@example.com',
          role: 'Cashier',
          department: cashierData.department || 'Front End Operations',
          employeeId: cashierData.employee_id || 'CASH-001',
          joinDate: new Date(cashierData.created_at).toISOString().split('T')[0],
          avatar: metadata.avatar || '🛒',
          avatar_url: profilePicture,
          shift: metadata.shift || 'Morning Shift',
          register: metadata.register || 'Till #1',
          manager: metadata.manager || 'Manager',
          location: metadata.location || 'Kampala Branch',
          languages: metadata.languages || ['English', 'Luganda'],
          permissions: metadata.permissions || {
            pos: true,
            returns: true,
            voidTransactions: false,
            mobileMoneyTransactions: true,
            foreignCurrency: true,
            loyaltyProgram: true
          }
        };
        setCashierProfile(loadedProfile);
        saveCachedProfile(loadedProfile);
        saveCachedIdentity({ userId: user.id, supermarketId: loadedProfile.supermarket_id });
        
        // Set profile pic URL state - always update, even if null
        setProfilePicUrl(profilePicture);
        console.log('✅ Profile picture loaded:', profilePicture ? 'Image found' : 'No image', 'from:', cashierData.avatar_url ? 'database' : 'localStorage');
      } else {
        console.log('⚠️ No cashier data found for this user');
      }
    } catch (error) {
      console.error('Error loading cashier profile:', error);
      if (isNetworkFailure(error)) await useSavedProfile();
    }
  };

  loadersRef.current = { loadProducts: loadProductsFromSupabase, loadProfile: loadCashierProfile };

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
          toast.success('✅ Profile picture updated successfully!');
          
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

      toast.success('✅ Profile updated successfully!');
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
        setSettingsForm((current) => ({ ...current, ...settings, quickSearchShortcut: settings.quickSearchShortcut !== false }));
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

      toast.success('⚙️ Settings saved successfully!');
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

  const operatorRole = String(cashierProfile?.sourceRole || getCachedIdentity()?.role || '').toLowerCase();
  const privilegedCashierOperator = ['admin', 'manager', 'super_admin', 'superadmin'].includes(operatorRole);
  const receiptHistoryUnlocked = receiptAccessGranted || privilegedCashierOperator;

  const handleReceiptTabSelect = (nextTab) => {
    if (nextTab === 'transactions' && !receiptHistoryUnlocked) {
      setReceiptPin('');
      setReceiptPinError('');
      setShowReceiptPinModal(true);
      return;
    }

    if (nextTab !== 'transactions') {
      setReceiptAccessGranted(false);
      setReceiptPin('');
      setReceiptPinError('');
      setRecentTransactions([]);
    }
    setActiveTab(nextTab);
  };

  const unlockReceiptHistory = async (event) => {
    event?.preventDefault?.();
    setReceiptPinError('');
    if (!validateReceiptPrivacyPin(receiptPin, supabaseConfig.localBusinessServer)) {
      setReceiptPinError(supabaseConfig.localBusinessServer
        ? 'Enter the manager/admin PIN (6-12 digits).'
        : 'Enter the manager/admin PIN (4-6 digits).');
      return;
    }

    setReceiptPinBusy(true);
    try {
      const result = await verifyReceiptPrivacyPin(cashierProfile?.supermarket_id, receiptPin);
      if (!result?.success || result?.verified === false) {
        setReceiptPinError(result?.error || 'That manager/admin PIN was not accepted.');
        return;
      }
      setReceiptAccessGranted(true);
      setShowReceiptPinModal(false);
      setReceiptPin('');
      setActiveTab('transactions');
    } catch (error) {
      setReceiptPinError(error.message || 'Could not verify the manager/admin PIN.');
    } finally {
      setReceiptPinBusy(false);
    }
  };

  const handleLogout = async () => {
    if (!window.confirm('Are you sure you want to logout?')) return;
    if (supabaseConfig.localBusinessServer) {
      clearLocalStaffSession();
      toast.success('Signed out of the local business server.');
      navigate('/local-staff-login', { replace: true });
      return;
    }
    try {
      await supabase.auth.signOut();
      localStorage.clear();
      toast.success('👋 Logged out successfully');
      navigate('/login');
    } catch (error) {
      console.error('Error logging out:', error);
      toast.error('Failed to logout');
    }
  };

  // Load performance metrics from Supabase
  const loadPerformanceMetrics = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      // Get today's date range
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);

      // Load today's transactions for this cashier
      let transactions = [];
      try {
        const { data, error } = await supabase
          .from('transactions')
          // Dashboard performance needs totals only; never preload receipt
          // items/customer data while the receipt-history lock is closed.
          .select('total_amount, payment_method, created_at')
          .eq('cashier_id', user.id)
          .gte('created_at', today.toISOString())
          .lt('created_at', tomorrow.toISOString());
        if (!error) transactions = data || [];
      } catch (e) {
        console.warn('⚠️ Transactions table not available');
      }

      if (!transactions || transactions.length === 0) {
        return;
      }

      if (transactions && transactions.length > 0) {
        // Calculate metrics from transactions
        const todaySales = transactions.reduce((sum, t) => sum + (t.total_amount || 0), 0);
        const todayTransactions = transactions.length;
        const averageBasketSize = todayTransactions > 0 ? todaySales / todayTransactions : 0;
        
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
          loyaltySignups: 0, // TODO: Add loyalty program tracking
          returnRate: 0 // TODO: Add returns tracking
        });

        console.log('✅ Loaded performance metrics:', { todaySales, todayTransactions });
      }
    } catch (error) {
      console.error('Error loading performance metrics:', error);
    }
  };

  // Load Top Selling Products from Supabase
  const loadTopProducts = async () => {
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
        console.error('Error loading top products:', error);
        return;
      }

      if (transactions && transactions.length > 0) {
        // Aggregate product sales
        const productStats = {};
        
        transactions.forEach(transaction => {
          if (transaction.items && Array.isArray(transaction.items)) {
            transaction.items.forEach(item => {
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

      // Get last 7 days of data
      const weekData = [];
      const today = new Date();
      
      for (let i = 6; i >= 0; i--) {
        const date = new Date(today);
        date.setDate(date.getDate() - i);
        date.setHours(0, 0, 0, 0);
        const nextDay = new Date(date);
        nextDay.setDate(nextDay.getDate() + 1);

        const { data: dayTransactions, error } = await supabase
          .from('transactions')
          .select('*')
          .gte('created_at', date.toISOString())
          .lt('created_at', nextDay.toISOString());

        if (!error && dayTransactions) {
          const sales = dayTransactions.reduce((sum, t) => sum + (t.total_amount || 0), 0);
          const transactions = dayTransactions.length;
          const momo = dayTransactions.filter(t => 
            t.payment_method === 'mtn_momo' || t.payment_method === 'airtel_money'
          ).length;

          weekData.push({
            name: date.toLocaleDateString('en-UG', { weekday: 'short' }),
            sales,
            transactions,
            momo
          });
        }
      }

      setWeeklyPerformance(weekData.length > 0 ? weekData : [
        { name: 'Mon', sales: 0, transactions: 0, momo: 0 },
        { name: 'Tue', sales: 0, transactions: 0, momo: 0 },
        { name: 'Wed', sales: 0, transactions: 0, momo: 0 },
        { name: 'Thu', sales: 0, transactions: 0, momo: 0 },
        { name: 'Fri', sales: 0, transactions: 0, momo: 0 },
        { name: 'Sat', sales: 0, transactions: 0, momo: 0 },
        { name: 'Sun', sales: 0, transactions: 0, momo: 0 }
      ]);
      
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

  // Load Notifications from Supabase
  const loadNotifications = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      // Try to load notifications from table, but have fallback if table doesn't exist
      let notificationsData = [];
      
      try {
        const { data, error } = await supabase
          .from('notifications')
          .select('*')
          .or(`user_id.eq.${user.id},user_id.is.null`)
          .order('created_at', { ascending: false })
          .limit(10);

        if (!error) {
          notificationsData = data || [];
        }
      } catch (tableError) {
        // Table doesn't exist, will use system notifications below
        console.log('Notifications table not accessible, using system notifications');
      }


      // Nothing from the table (or no table): show an empty list, never made-up "System Status" messages.
      if (!notificationsData || notificationsData.length === 0) {
        setNotifications([]);
        return;
      }

      // Format notifications from database
      const formatted = notificationsData.map(n => ({
        id: n.id,
        title: n.title || 'Notification',
        message: n.message || '',
        time: new Date(n.created_at).toLocaleTimeString('en-UG', { 
          hour: '2-digit', 
          minute: '2-digit' 
        }),
        read: n.read || false,
        type: n.type || 'info'
      }));
      
      setNotifications(formatted);
      console.log('✅ Loaded notifications:', formatted.length);
    } catch (error) {
      console.error('Error loading notifications:', error);
      setNotifications([]);
    }
  };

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
    loadTopProducts();
    loadNotifications();
    loadDailyTasks();
  };

  // Load Performance Data (separate function for performance tab)
  const loadPerformanceData = () => {
    loadWeeklyPerformance();
    loadDepartmentSales();
    loadAchievements();
  };

  // Load cashier profile on mount
  useEffect(() => {
    loadCashierProfile();
    loadDashboardData();
    
    // Refresh dashboard data every 5 minutes
    const dashboardInterval = setInterval(loadDashboardData, 5 * 60 * 1000);
    
    return () => clearInterval(dashboardInterval);
  }, []);

  // Load performance data when switching to performance tab
  useEffect(() => {
    if (activeTab === 'performance') {
      loadPerformanceData();
    }
  }, [activeTab]);

  // 🛒 Load Till Supplies and Order Stats
  useEffect(() => {
    loadTillSuppliesAndStats();
  }, []);

  const loadTillSuppliesAndStats = async () => {
    const identity = getCachedIdentity();
    const cacheUserId = cashierProfile?.user_id || identity?.userId;
    const cached = cacheUserId
      ? await loadPortalSnapshot('cashier', cacheUserId, 'supplies')
      : null;
    const restoreSavedSupplies = () => {
      if (!cached?.value) return false;
      if (Array.isArray(cached.value.supplies)) setTillSupplies(cached.value.supplies);
      if (cached.value.orderStats) setOrderStats(cached.value.orderStats);
      return true;
    };

    try {
      // A refresh while disconnected must render the last known supply/order
      // state immediately. It is a snapshot, not a replacement for a later
      // live refresh when the connection comes back.
      if (!navigator.onLine) {
        restoreSavedSupplies();
        return;
      }

      // Load till supplies inventory
      const suppliesResponse = await cashierOrdersService.getTillSupplies();
      if (suppliesResponse.success !== false) {
        setTillSupplies(suppliesResponse.supplies || []);
      } else if (!restoreSavedSupplies()) {
        return;
      }

      // Get current user ID (assuming you have auth)
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        // Load cashier's order statistics
        const statsResponse = await cashierOrdersService.getCashierOrders(user.id);
        const nextOrderStats = statsResponse.success !== false
          ? {
            myOrders: statsResponse.orders?.length || 0,
            approved: statsResponse.stats?.approved || statsResponse.approved || 0,
            totalPaid: statsResponse.stats?.totalPaid || statsResponse.totalPaid || 0,
            pending: statsResponse.stats?.pending || statsResponse.pending || 0
          }
          : (cached?.value?.orderStats || orderStats);
        if (statsResponse.success !== false) setOrderStats(nextOrderStats);
        const snapshotUserId = user.id || cacheUserId;
        if (snapshotUserId) {
          await savePortalSnapshot('cashier', snapshotUserId, 'supplies', {
            supplies: suppliesResponse.success !== false ? (suppliesResponse.supplies || []) : (cached?.value?.supplies || []),
            orderStats: nextOrderStats
          });
        }
      } else {
        restoreSavedSupplies();
      }
    } catch (error) {
      console.error('❌ Error loading till supplies:', error);
      // Keep the last real state instead of replacing it with an empty or
      // fabricated list when Supabase is temporarily unavailable.
      restoreSavedSupplies();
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
    localSaleAttemptIdRef.current = null;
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

  // Adds the scanned product to the cart. Returns true when the barcode matched a
  // product in this store's catalog, so the caller can keep the scanner open on a miss.
  const handleBarcodeScanned = (barcode) => {
    const product = findProductByBarcode(products, barcode);

    if (!product) {
      toast.error(`❌ Barcode ${barcode} is not in this store's products`);
      return false;
    }

    chooseProductToAdd(product);
    return true;
  };
  const handleBarcodeScannedRef = useRef(handleBarcodeScanned);
  handleBarcodeScannedRef.current = handleBarcodeScanned;

  // USB and wireless handheld scanners act like a keyboard and send the barcode
  // as a fast burst followed by Enter. Listen on the Products tab so a scan
  // adds to the sale even when the camera scanner panel is closed.
  useEffect(() => {
    const scanState = hardwareScannerRef.current;
    scanState.buffer = '';
    if (activeTab !== 'pos' || paymentModal || showIcanReceiveModal || showMobileCardModal || showDigitalCardModal || showBarcodeScanner || showReceiptModal || variantPickerProduct || batchPickerProduct) {
      return undefined;
    }

    const clearBuffer = () => {
      scanState.buffer = '';
      scanState.startedAt = 0;
      scanState.lastKeyAt = 0;
      scanState.searchInput = false;
      scanState.previousSearch = '';
    };

    const handleHardwareScannerKey = (event) => {
      if (['Shift', 'CapsLock', 'NumLock'].includes(event.key)) return;
      if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.repeat) {
        clearBuffer();
        return;
      }

      const target = event.target instanceof Element ? event.target : null;
      // The embedded scanner already owns its explicit manual-entry and hidden
      // gun inputs. Let those fields process their own Enter key exactly once.
      if (target?.matches('input[name="manualBarcode"], input[aria-hidden="true"]')) {
        clearBuffer();
        return;
      }

      const isSearchInput = target?.matches('input[aria-label="Search products by name, SKU, or barcode"]') || false;
      const isEditable = target?.matches('input, textarea, select, [contenteditable="true"]') || false;
      if (isEditable && !isSearchInput) {
        clearBuffer();
        return;
      }

      const now = Date.now();
      const terminator = event.key === 'Enter' || event.key === 'Tab';
      if (terminator) {
        const barcode = scanState.buffer.trim();
        const fastScan = barcode.length >= 3
          && now - scanState.startedAt <= 2500
          && now - scanState.lastKeyAt <= 180;
        const restoreSearch = scanState.searchInput;
        const previousSearch = scanState.previousSearch;
        clearBuffer();
        if (fastScan) {
          event.preventDefault();
          event.stopPropagation();
          if (restoreSearch) setSearchTerm(previousSearch);
          handleBarcodeScannedRef.current(barcode);
        }
        return;
      }

      if (event.key.length !== 1 || /\s/.test(event.key)) {
        clearBuffer();
        return;
      }

      if (scanState.buffer && now - scanState.lastKeyAt > 120) clearBuffer();
      if (!scanState.buffer) {
        scanState.startedAt = now;
        scanState.searchInput = isSearchInput;
        scanState.previousSearch = isSearchInput ? searchTermRef.current : '';
      }
      scanState.buffer += event.key;
      scanState.lastKeyAt = now;
    };

    window.addEventListener('keydown', handleHardwareScannerKey, true);
    return () => {
      window.removeEventListener('keydown', handleHardwareScannerKey, true);
      clearBuffer();
    };
  }, [activeTab, paymentModal, showIcanReceiveModal, showMobileCardModal, showDigitalCardModal, showBarcodeScanner, showReceiptModal, variantPickerProduct, batchPickerProduct]);

  const removeItemFromTransaction = (cartLineId) => {
    localSaleAttemptIdRef.current = null;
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
    localSaleAttemptIdRef.current = null;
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

  const clearCompletedSale = () => {
    setCurrentTransaction({
      items: [],
      subtotal: 0,
      tax: 0,
      total: 0,
      paymentMethod: null,
      customer: null
    });
    setCashReceived('');
    setPaymentModal(false);
    setPaymentResult(null);
    setBillLater(false);
    setJobStatus('pending');
  };

  const processPayment = async (paymentMethodId) => {
    if (supabaseConfig.localBusinessServer) {
      if (paymentMethodId !== 'cash_ugx') {
        toast.error('This business server currently accepts cash sales only.');
        return;
      }

      const paymentMethod = paymentMethods.find((method) => method.id === paymentMethodId);
      const amountPaid = cashReceived ? Number(cashReceived) : Number(currentTransaction.total);
      if (!Number.isFinite(amountPaid) || amountPaid < currentTransaction.total) {
        setPaymentResult({
          success: false,
          error: `Enter at least ${formatUGX(currentTransaction.total)} in cash received.`,
          paymentMethod: paymentMethod?.name || 'Cash (UGX)',
        });
        return;
      }

      if (!localSaleAttemptIdRef.current) localSaleAttemptIdRef.current = generateTransactionId();
      setPaymentProcessing(true);
      let soldAt;
      let items;
      let localSale;
      try {
        soldAt = new Date().toISOString();
        items = currentTransaction.items.map((item) => ({
          ...item,
          // The cart's `price` is the effective price after batch, variant or
          // quantity-tier adjustments; send it explicitly for server validation.
          selling_price: Number(item.price ?? item.selling_price),
          product_id: item.id,
          tax_included: item.tax_included ?? (cashierProfile.tax_included !== false),
        }));
        localSale = {
          items,
          subtotal: currentTransaction.subtotal,
          tax: currentTransaction.tax,
          taxIncluded: cashierProfile.tax_included !== false,
          total: currentTransaction.total,
          paymentMethod: { id: 'cash_ugx', name: paymentMethod?.name || 'Cash (UGX)' },
          paymentReference: localSaleAttemptIdRef.current,
          amountPaid,
          changeGiven: Math.max(0, amountPaid - currentTransaction.total),
          customer: currentTransaction.customer || { name: 'Walk-in Customer' },
          cashier: cashierProfile,
          register: cashierProfile.register,
          location: cashierProfile.location || 'Business LAN',
          clientTransactionId: localSaleAttemptIdRef.current,
          soldAt,
        };
        const localCommit = await commitLocalCashSale(localSale);
        if (localCommit.status !== 'saved') {
          // The sale is already durable in IndexedDB. Show a pending receipt
          // and clear only the active basket; the sync queue owns the retry.
          const pendingReceipt = {
            success: true,
            id: null,
            localServerSale: true,
            pendingLocalServer: true,
            transactionId: localSale.clientTransactionId,
            receiptNumber: `PENDING-${localSale.clientTransactionId}`,
            amount: currentTransaction.total,
            fee: 0,
            finalAmount: currentTransaction.total,
            paymentMethod: 'Cash (UGX)',
            timestamp: soldAt,
            taxIncluded: cashierProfile.tax_included !== false,
            amountPaid,
            changeGiven: Math.max(0, amountPaid - currentTransaction.total),
            paymentStatus: 'paid',
            balanceDue: 0,
            receipt: {
              items,
              subtotal: currentTransaction.subtotal,
              tax: currentTransaction.tax,
              total: currentTransaction.total,
              cashier: cashierProfile.name,
              register: cashierProfile.register,
              location: cashierProfile.location || 'Business LAN',
            },
          };
          setPaymentResult(pendingReceipt);
          presentReceipt(pendingReceipt, { compact: true });

          const soldByProduct = new Map();
          items.forEach((item) => {
            const productId = String(item.id || item.product_id || '');
            if (productId) soldByProduct.set(productId, (soldByProduct.get(productId) || 0) + Number(item.quantity || 0));
          });
          const updatedProducts = products.map((product) => {
            const quantity = soldByProduct.get(String(product.id));
            if (!quantity || product.inventoryMode !== 'stock_controlled') return product;
            const stock = Math.max(0, Number(product.stock || 0) - quantity);
            const reserved = Number(product.reserved_stock || 0);
            return { ...product, stock, available_stock: Math.max(0, stock - reserved) };
          });
          setProducts(updatedProducts);
          if (supabaseConfig.businessId) void saveCatalog(supabaseConfig.businessId, updatedProducts, { keepSavedAt: true });
          localSaleAttemptIdRef.current = null;
          clearCompletedSale();
          setPendingSalesCount((count) => count + 1);
          toast.success('Sale saved on this till. It will sync to the local server automatically.');
          return;
        }
        const savedSale = localCommit.sale;

        const savedItems = Array.isArray(savedSale.items) && savedSale.items.length ? savedSale.items : items;
        const receiptItems = savedItems.map((savedItem, index) => {
          const productId = savedItem.product_id || savedItem.id || savedItem.productId;
          const cartItem = items.find((item) => String(item.id || item.product_id) === String(productId)) || items[index] || {};
          const catalogProduct = products.find((product) => String(product.id) === String(productId));
          const name = savedItem.name || savedItem.product_name || savedItem.productName || cartItem.name || catalogProduct?.name || 'Item';
          const price = Number(savedItem.selling_price ?? savedItem.price ?? cartItem.price ?? 0);
          return {
            ...cartItem,
            ...savedItem,
            id: productId || cartItem.id || null,
            product_id: productId || cartItem.id || null,
            name,
            product_name: name,
            price: Number.isFinite(price) ? price : 0,
            selling_price: Number.isFinite(price) ? price : 0,
          };
        });
        const completedSale = {
          success: true,
          id: null,
          localServerSale: true,
          transactionId: savedSale.transactionId,
          receiptNumber: savedSale.receiptNumber,
          amount: Number(savedSale.total) || currentTransaction.total,
          fee: 0,
          finalAmount: Number(savedSale.total) || currentTransaction.total,
          paymentMethod: 'Cash (UGX)',
          timestamp: savedSale.createdAt || soldAt,
          taxIncluded: cashierProfile.tax_included !== false,
          amountPaid: Number(savedSale.amountPaid) || amountPaid,
          changeGiven: Number(savedSale.changeGiven) || 0,
          paymentStatus: 'paid',
          balanceDue: 0,
          receipt: {
            items: receiptItems,
            subtotal: Number(savedSale.subtotal) || currentTransaction.subtotal,
            tax: Number(savedSale.tax) || currentTransaction.tax,
            total: Number(savedSale.total) || currentTransaction.total,
            cashier: savedSale.cashier || cashierProfile.name,
            register: savedSale.register || cashierProfile.register,
            location: cashierProfile.location || 'Business LAN',
          },
        };

        setPaymentResult(completedSale);
        presentReceipt(completedSale, { compact: true });
        const soldByProduct = new Map();
        items.forEach((item) => {
          const productId = String(item.id || item.product_id || '');
          if (productId) soldByProduct.set(productId, (soldByProduct.get(productId) || 0) + Number(item.quantity || 0));
        });
        setProducts((current) => current.map((product) => {
          const remaining = soldByProduct.get(String(product.id));
          if (!remaining || product.inventoryMode !== 'stock_controlled') return product;
          const stock = Math.max(0, Number(product.stock || 0) - remaining);
          const reserved = Number(product.reserved_stock || 0);
          return { ...product, stock, available_stock: Math.max(0, stock - reserved) };
        }));
        localSaleAttemptIdRef.current = null;
        clearCompletedSale();
        toast.success(`Cash sale saved on this server. Receipt: ${savedSale.receiptNumber}`);
        loadProductsFromSupabase();
      } catch (error) {
        if (isNetworkFailure(error)) {
          try {
            // The cash has already been collected. Keep the sale on this till
            // and replay the same local RPC when the node is reachable again;
            // its clientTransactionId makes a request that completed just
            // before a network drop safe to retry.
            await queueLocalCashSale(localSale);
            const pendingReceipt = {
              success: true,
              id: null,
              localServerSale: true,
              pendingLocalServer: true,
              transactionId: localSale.clientTransactionId,
              receiptNumber: `PENDING-${localSale.clientTransactionId}`,
              amount: currentTransaction.total,
              fee: 0,
              finalAmount: currentTransaction.total,
              paymentMethod: 'Cash (UGX)',
              timestamp: soldAt,
              taxIncluded: cashierProfile.tax_included !== false,
              amountPaid,
              changeGiven: Math.max(0, amountPaid - currentTransaction.total),
              paymentStatus: 'paid',
              balanceDue: 0,
              receipt: {
                items,
                subtotal: currentTransaction.subtotal,
                tax: currentTransaction.tax,
                total: currentTransaction.total,
                cashier: cashierProfile.name,
                register: cashierProfile.register,
                location: cashierProfile.location || 'Business LAN',
              },
            };
            setPaymentResult(pendingReceipt);
            presentReceipt(pendingReceipt, { compact: true });

            const soldByProduct = new Map();
            items.forEach((item) => {
              const productId = String(item.id || item.product_id || '');
              if (productId) soldByProduct.set(productId, (soldByProduct.get(productId) || 0) + Number(item.quantity || 0));
            });
            const updatedProducts = products.map((product) => {
              const quantity = soldByProduct.get(String(product.id));
              if (!quantity || product.inventoryMode !== 'stock_controlled') return product;
              const stock = Math.max(0, Number(product.stock || 0) - quantity);
              const reserved = Number(product.reserved_stock || 0);
              return { ...product, stock, available_stock: Math.max(0, stock - reserved) };
            });
            setProducts(updatedProducts);
            if (supabaseConfig.businessId) {
              void saveCatalog(supabaseConfig.businessId, updatedProducts, { keepSavedAt: true });
            }
            localSaleAttemptIdRef.current = null;
            clearCompletedSale();
            setPendingSalesCount((count) => count + 1);
            toast.success('Sale recorded on this till. It will sync to the local server automatically.');
          } catch (queueError) {
            setPaymentResult({
              success: false,
              error: queueError.message || 'The local server is unavailable and this till could not save a pending sale.',
              paymentMethod: paymentMethod?.name || 'Cash (UGX)',
            });
          }
        } else {
          setPaymentResult({
            success: false,
            error: error.message || 'Could not save the local cash sale.',
            paymentMethod: paymentMethod?.name || 'Cash (UGX)',
          });
        }
      } finally {
        setPaymentProcessing(false);
      }
      return;
    }

    console.log('🔔 processPayment called with:', paymentMethodId);

    // Only a cash sale can go through with no connection — the money's
    // already physically in hand, so recording it is the only thing left,
    // and that can be queued (see the offline branch below). The IcanEra
    // Wallet needs a live QR scan/verification round trip there's no way to
    // fake or defer, so it's blocked outright while offline instead of
    // opening a modal that can only fail.
    if (paymentMethodId === 'icanera_wallet' && !navigator.onLine) {
      toast.error('📴 IcanEra Wallet needs an internet connection. Cash sales still work offline.');
      return;
    }

    // IcanEra Wallet - Open receive modal instead of processing directly
    if (paymentMethodId === 'icanera_wallet') {
      console.log('💎 Opening IcanEra Wallet receive modal...');
      console.log('💎 Current user_id:', cashierProfile?.user_id);
      console.log('💎 Transaction total:', currentTransaction.total);
      setPaymentModal(false); // Close payment selection modal
      setShowIcanReceiveModal(true); // Open IcanEra receive modal
      console.log('💎 Modal state set to true');
      return;
    }

    // A digital card is confirmed by scanning its QR and entering the card
    // PIN. Its successful sale is recorded as an IcanEra Wallet payment.
    if (paymentMethodId === DIGITAL_CARD_CHOOSER_ID || paymentMethodId === MOBILE_CARD_METHOD_ID) {
      const methodName = paymentMethodId === DIGITAL_CARD_CHOOSER_ID
        ? DIGITAL_CARD_CHOOSER_NAME
        : MOBILE_CARD_METHOD_NAME;
      if (!navigator.onLine) {
        toast.error(`${methodName} needs an internet connection. Take cash instead, or try again when online.`);
        return;
      }
      if (!currentTransaction.items.length) {
        toast.error('Add products before taking this payment.');
        return;
      }
      const amountProblem = paymentMethodId === DIGITAL_CARD_CHOOSER_ID
        ? digitalCardAmountProblem(currentTransaction.total)
        : mobileCardAmountProblem(currentTransaction.total);
      if (amountProblem) {
        toast.error(amountProblem);
        return;
      }
      if (!cashierProfile.supermarket_id) {
        toast.error('Your store is still loading - try again in a moment.');
        return;
      }
      setPaymentModal(false);
      if (paymentMethodId === DIGITAL_CARD_CHOOSER_ID) setShowDigitalCardModal(true);
      else setShowMobileCardModal(true);
      return;
    }
    
    // A service job (e.g. laundry) can only be paid in full once it's ready
    // for collection — billing it later (drop-off, unpaid/partial) is always
    // allowed regardless of job status. Re-checked here as a safety net
    // behind the button's own disabled state.
    if (hasServiceItem && !billLater && jobStatus !== 'ready_for_collection') {
      toast.error('⚠️ Mark the job "Ready for Collection" before taking full payment, or bill the customer later.');
      return;
    }

    setPaymentProcessing(true);
    const paymentMethod = paymentMethods.find(pm => pm.id === paymentMethodId);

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
        : (cashReceived ? parseFloat(cashReceived) : finalAmount);

      // Both payments succeed - record real transactions
      const isSuccessful = true;
      
      if (!isSuccessful) {
        throw new Error('Payment failed - please try again');
      }
      
      const saleId = `SALE_${Date.now()}`;
      // Persist the effective price actually sold. This matters for wholesale
      // tiers, variants, and batches, and gives day-close profit a reliable
      // selling-price snapshot alongside the product cost.
      const saleItems = currentTransaction.items.map((item) => ({
        ...item,
        selling_price: Number(item.price ?? item.selling_price ?? 0),
        product_id: item.id,
        tax_included: item.tax_included ?? (cashierProfile.tax_included !== false)
      }));
      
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
          items: saleItems,
          subtotal: currentTransaction.subtotal,
          tax: currentTransaction.tax,
          taxIncluded: cashierProfile.tax_included !== false,
          total: currentTransaction.total,
          cashier: cashierProfile.name,
          register: cashierProfile.register
        }
      };
      
      setPaymentResult(result);

      // Items with no POS inventory row (services, listing-only) are
      // skipped, same as the online path below — adjustStockAfterSale's
      // .single() lookup would throw for them. Variant items (boutique
      // size/color) are also skipped: the DB trigger
      // (deduct_inventory_on_transaction) already deducts product_variants
      // stock for them; deducting the shared product's inventory row too
      // would double-count the sale.
      const itemsForStockUpdate = currentTransaction.items
        .filter(item => !item.variant_id && !['service_item', 'listing_only'].includes(item.inventoryMode))
        .map(item => ({
          product_id: item.id,
          quantity: item.quantity,
          batch_id: item.batch_id || null
        }));

      const transactionPayload = {
        items: saleItems,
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
        // Fixed up front so that if this attempt fails halfway (request sent,
        // answer never received) and the sale is queued, the replay can tell
        // it's the same sale instead of inserting it twice. soldAt keeps the
        // real time of sale on the record when it syncs later.
        clientTransactionId: generateTransactionId(),
        soldAt: result.timestamp
      };

      // Records the sale on this device to be sent once the backend is
      // reachable: the cash is already collected, so the sale is real now.
      const recordSaleOffline = async () => {
        await queueSale(transactionPayload, itemsForStockUpdate.length ? {
          items: itemsForStockUpdate, saleId, supermarketId: cashierProfile?.supermarket_id || null
        } : null);
        setPendingSalesCount((n) => n + 1);

        // The server's stock doesn't know about this sale yet, so take it off
        // the on-device copy too — otherwise the same last unit could be sold
        // again before anything syncs.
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
        }, { compact: true });
        toast.success('📴 Sale recorded on this device — will sync automatically when the connection is back.');
      };

      // Set when the online attempt below couldn't reach the backend and the
      // sale went to the queue instead (which also covers its stock update).
      let queuedInstead = false;

      if (!navigator.onLine) {
        // WhatsApp-style offline recording (see posOfflineQueue.js): replayed
        // through the same transactionService.saveTransaction /
        // inventoryService.adjustStockAfterSale once back online — no receipt
        // number yet (generating one reads today's transaction count from
        // Supabase), no server-side stock deduction yet, both happen for real
        // at sync time.
        await recordSaleOffline();
        queuedInstead = true;
      } else {
        // 🔥 Save transaction to database
        try {
          // "Online" per the browser can still mean a dead uplink where a
          // request hangs for a minute+. Don't leave the cashier and customer
          // staring at a spinner: past this, queue the sale (the fixed
          // clientTransactionId makes a late-arriving original harmless).
          const saveResult = await Promise.race([
            transactionService.saveTransaction(transactionPayload),
            new Promise((resolve) => setTimeout(
              () => resolve({ success: false, error: 'Request timed out' }), paymentMethodId === 'cash_ugx' ? 5000 : 15000
            ))
          ]);

          if (saveResult.success) {
            console.log('✅ Transaction saved:', saveResult.receiptNumber);

            // Set receipt data for display — an unpaid/partial sale renders
            // as an INVOICE (see Receipt.jsx / receiptGeneratorService.js),
            // a fully paid one renders as the usual RECEIPT.
            presentReceipt({
              ...result,
              id: saveResult.transaction?.id,
              receiptNumber: saveResult.receiptNumber,
              transactionId: saveResult.transactionId,
              amountPaid: amountPaidNow,
              changeGiven: amountPaidNow > currentTransaction.total ? amountPaidNow - currentTransaction.total : 0,
              paymentStatus: saveResult.paymentStatus,
              balanceDue: saveResult.balanceDue,
              jobStatus: hasServiceItem ? jobStatus : null
            }, { compact: paymentMethodId === 'cash_ugx' });

            toast.success(
              saveResult.paymentStatus === 'paid'
                ? `✅ Payment successful! Receipt: ${saveResult.receiptNumber}`
                : `🧾 Invoice created: ${saveResult.receiptNumber} — balance due ${formatUGX(saveResult.balanceDue)}`
            );
          } else if (isNetworkFailure(saveResult.error)) {
            // The browser says it's online but the backend didn't answer.
            // Previously this dropped the sale ("receipt not saved"); now it
            // waits in the queue like any offline sale.
            console.warn('⚠️ Backend unreachable, queueing sale:', saveResult.error);
            await recordSaleOffline();
            queuedInstead = true;
          } else {
            console.error('❌ Failed to save transaction:', saveResult.error);
            toast.warning('⚠️ Payment successful but receipt not saved');
          }
        } catch (saveError) {
          console.error('❌ Error saving transaction:', saveError);
          if (isNetworkFailure(saveError)) {
            await recordSaleOffline();
            queuedInstead = true;
          } else {
            toast.warning('⚠️ Payment successful but receipt not saved');
          }
        }

        if (paymentMethodId === 'cash_ugx') clearCompletedSale();

        // 🔥 Update stock in Supabase after successful payment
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
          if (paymentMethodId === 'cash_ugx') void updateStock();
          else await updateStock();
        }
      }

      // Cashiers should be ready for the next customer immediately. The
      // stock refresh above may continue without keeping the payment screen open.
      if (paymentMethodId === 'cash_ugx') clearCompletedSale();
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

  const handleConfirmedIcanPayment = async (paymentData, method) => {
    // Mobile Money / card can also settle from the customer's IcanEra wallet.
    // Record the method the customer actually used on the receipt.
    const paidMethod = method.id === MOBILE_CARD_METHOD_ID && paymentData.channel === 'wallet'
      ? { id: 'icanera_wallet', name: 'IcanEra Wallet' }
      : method;
    const isMobileCard = paidMethod.id === MOBILE_CARD_METHOD_ID;
    const paymentReference = isMobileCard
      ? paymentData.paymentCode || paymentData.transactionId || `ICAN_${Date.now()}`
      : paymentData.transactionId || paymentData.paymentCode || `ICAN_${Date.now()}`;
    const transactionId = paymentData.transactionId || paymentReference;
    const saleItems = currentTransaction.items.map((item) => ({
      ...item,
      selling_price: Number(item.price ?? item.selling_price ?? 0),
      product_id: item.id,
      tax_included: item.tax_included ?? (cashierProfile.tax_included !== false)
    }));
    const result = {
      success: true,
      transactionId,
      amount: currentTransaction.total,
      fee: 0,
      finalAmount: currentTransaction.total,
      paymentMethod: paidMethod.name,
      timestamp: new Date().toISOString(),
      taxIncluded: cashierProfile.tax_included !== false,
      receipt: {
        items: saleItems,
        subtotal: currentTransaction.subtotal,
        tax: currentTransaction.tax,
        taxIncluded: cashierProfile.tax_included !== false,
        total: currentTransaction.total,
        cashier: cashierProfile.name,
        register: cashierProfile.register
      }
    };

    setShowIcanReceiveModal(false);
    setShowMobileCardModal(false);
    setShowDigitalCardModal(false);

    try {
      const saveResult = await transactionService.saveTransaction({
        items: saleItems,
        subtotal: currentTransaction.subtotal,
        tax: currentTransaction.tax,
        total: currentTransaction.total,
        vatEnabled: cashierProfile.vat_enabled === true,
        vatRate: cashierProfile.vat_rate,
        paymentMethod: paidMethod,
        paymentReference,
        paymentFee: 0,
        amountPaid: currentTransaction.total,
        changeGiven: 0,
        customer: currentTransaction.customer || { name: paymentData.payerName || 'Walk-in Customer' },
        cashier: cashierProfile,
        register: cashierProfile.register,
        location: cashierProfile.location || 'Kampala Main Branch',
        supermarket_id: cashierProfile.supermarket_id,
        icanAmount: paymentData.icanAmount,
        merchantName: 'SupermartKera',
        walletTransactionId: paymentData.transactionId,
        expenditureType: 'business',
        expenditureCategory: 'business_expense',
        clientTransactionId: isMobileCard ? `TXN_${paymentReference}` : null
      });

      if (!saveResult.success) {
        throw new Error(saveResult.error || 'Could not save the payment receipt.');
      }

      setReceiptData({
        ...result,
        receiptNumber: saveResult.receiptNumber,
        transactionId: saveResult.transactionId || transactionId,
        amountPaid: currentTransaction.total,
        changeGiven: 0
      });

      const itemsForStockUpdate = currentTransaction.items
        .filter(item => !item.variant_id && !['service_item', 'listing_only'].includes(item.inventoryMode))
        .map(item => ({
          product_id: item.id,
          quantity: item.quantity,
          batch_id: item.batch_id || null
        }));
      const stockUpdated = itemsForStockUpdate.length === 0
        ? true
        : await inventoryService.adjustStockAfterSale(itemsForStockUpdate, `SALE_${Date.now()}`, cashierProfile.supermarket_id);

      if (stockUpdated) {
        loadProductsFromSupabase();
      } else {
        toast.error('Payment received but the stock could not be deducted. Please reconcile this sale.');
      }

      setTimeout(() => setShowReceiptModal(true), 500);
      toast.success(`${paidMethod.name} payment received! Receipt: ${saveResult.receiptNumber}`);
    } catch (error) {
      console.error('Payment received but receipt could not be saved:', error);
      toast.warning('Payment successful but receipt not saved. Please check transaction history.');
    }
  };

  const formatUGX = (amount) => {
    return new Intl.NumberFormat('en-UG', {
      style: 'currency',
      currency: 'UGX',
      minimumFractionDigits: 0
    }).format(amount);
  };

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
        toast.success(`✅ Order ${result.orderNumber} submitted successfully!`);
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

  const renderPOS = () => {
    const getProductPrice = (product) => Number(product.selling_price ?? product.price ?? 0);
    const getProductStock = (product) => Number(product.stock ?? product.available_stock ?? 0);
    const getProductCategory = (product) => product.categoryName || product.category || 'General';
    const mobileCartQuantity = currentTransaction.items.reduce((sum, item) => sum + item.quantity, 0);
    const productCategories = Array.from(new Set(products.map(getProductCategory))).sort((a, b) => a.localeCompare(b));
    const normalizedSearch = searchTerm.trim().toLowerCase();
    const filteredProducts = products.filter((product) => {
      const fields = [product.name, product.sku, product.barcode, getProductCategory(product)];
      const matchesSearch = !normalizedSearch || fields.some((field) => String(field || '').toLowerCase().includes(normalizedSearch));
      return matchesSearch && (!selectedCategory || getProductCategory(product) === selectedCategory);
    });
    const normalizedAdvancedSearch = searchFilters.name.trim().toLowerCase();
    const searchResults = products.filter((product) => {
      const price = getProductPrice(product);
      const stock = getProductStock(product);
      const isUnlimitedItem = ['service_item', 'listing_only'].includes(product.inventoryMode);
      const fields = [product.name, product.sku, product.barcode];
      const matchesName = !normalizedAdvancedSearch || fields.some((field) => String(field || '').toLowerCase().includes(normalizedAdvancedSearch));
      const matchesCategory = !searchFilters.category || getProductCategory(product) === searchFilters.category;
      const matchesMinPrice = !searchFilters.minPrice || price >= Number(searchFilters.minPrice);
      const matchesMaxPrice = !searchFilters.maxPrice || price <= Number(searchFilters.maxPrice);
      const matchesStock = searchFilters.stockStatus === 'all'
        || (searchFilters.stockStatus === 'in-stock' && (isUnlimitedItem || stock > 10))
        || (searchFilters.stockStatus === 'low-stock' && !isUnlimitedItem && stock > 0 && stock <= 10)
        || (searchFilters.stockStatus === 'out-of-stock' && !isUnlimitedItem && stock === 0);
      return matchesName && matchesCategory && matchesMinPrice && matchesMaxPrice && matchesStock;
    });

    return (
    <>
    <div className="adh animate-fadeInUp cashier-pos">
      <div className={`cashier-pos-columns cashier-pos-focus-columns gap-4 md:gap-6 h-screen md:h-auto flex flex-col md:flex-row${posPanelFocus === 'catalog' ? ' is-catalog-focus' : ''}${posPanelFocus === 'basket' ? ' is-basket-focus' : ''}`}>
        {/* Product Selection - Optimized for mobile */}
        <div className={`cashier-pos-catalog bg-white rounded-lg md:rounded-xl p-3 md:p-6 shadow-lg flex flex-col${posPanelFocus === 'basket' ? ' is-collapsed' : ''}`}>
          <button
            type="button"
            className="cashier-pos-collapsed-toggle"
            onClick={() => setPosPanelFocus('catalog')}
            aria-label="Expand products and scanner"
            title="Expand products and scanner"
          >
            {showDualScanner ? <FiCamera aria-hidden="true" /> : <FiPackage aria-hidden="true" />}
            <span>{showDualScanner ? 'Scan' : 'Products'}</span>
            <FiMaximize2 aria-hidden="true" />
          </button>
          <div className="cashier-pos-catalog-content">
          <div className="flex items-center justify-between mb-3 md:mb-6 flex-shrink-0">
            <h3 className="text-base md:text-xl font-bold text-gray-900 flex items-center gap-2">
              🛒 <span>Products</span>
            </h3>
            <div className="flex items-center gap-1 md:gap-2">
              <button
                type="button"
                onClick={() => setShowDualScanner((isOpen) => !isOpen)}
                aria-pressed={showDualScanner}
                aria-label={showDualScanner ? 'Close scanner' : 'Scan'}
                className={`min-w-16 px-3 md:px-4 py-2 ${showDualScanner ? 'bg-amber-600 hover:bg-amber-700' : 'bg-indigo-800 hover:bg-indigo-900'} text-white rounded-xl text-xs md:text-sm font-bold transition-all duration-200 flex items-center justify-center shadow-sm`}
                title={showDualScanner ? 'Close the scanner and return to product browsing' : 'Open the scanner while keeping products visible'}
              >
                <span>{showDualScanner ? 'Close' : 'Scan'}</span>
              </button>
              <button
                type="button"
                onClick={refreshPosSafely}
                disabled={posRefreshing}
                aria-label="Refresh POS safely"
                className="min-w-16 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-bold text-white shadow-sm transition-all hover:bg-emerald-800 disabled:cursor-wait disabled:opacity-60 md:px-4 md:text-sm"
                title="Refresh products and sync pending sales without clearing the basket"
              >
                <FiRefreshCw className={`mr-1 inline h-4 w-4 ${posRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>Refresh</span>
              </button>
              <button
                type="button"
                onClick={() => setPosPanelFocus(posPanelFocus === 'catalog' ? 'split' : 'catalog')}
                aria-pressed={posPanelFocus === 'catalog'}
                className="cashier-pos-action cashier-pos-focus-action"
                title={posPanelFocus === 'catalog' ? 'Return to split view' : 'Focus products or scanner'}
              >
                {posPanelFocus === 'catalog' ? <FiMinimize2 aria-hidden="true" /> : <FiMaximize2 aria-hidden="true" />}
                <span>{posPanelFocus === 'catalog' ? 'Split view' : 'Focus'}</span>
              </button>
            </div>
          </div>

          {showDualScanner && (
            <div className="mb-3 h-[min(48vh,28rem)] min-h-[18rem] overflow-hidden rounded-xl border border-indigo-200 bg-white shadow-sm">
              <DualScannerInterface
                embedded
                context="cashier"
                inventoryProducts={products}
                onScanHandled
                onBarcodeScanned={handleBarcodeScanned}
                onClose={() => setShowDualScanner(false)}
                paused={paymentModal || showIcanReceiveModal || showBarcodeScanner || showSearchTab || showReceiptModal || !!variantPickerProduct || !!batchPickerProduct}
              />
            </div>
          )}
          
          <div className="mb-2 flex flex-col gap-2 border-b border-gray-100 pb-3 md:mb-4 md:flex-row">
            <div className="relative min-w-0 flex-1">
              <FiSearch className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" aria-hidden="true" />
              <input
                ref={productSearchInputRef}
                type="text"
                aria-label="Search products by name, SKU, or barcode"
                aria-keyshortcuts="Control+F Meta+F"
                placeholder="Search products, SKU, or scan barcode..."
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                className="w-full rounded-xl border-2 border-gray-300 bg-gray-50 py-2.5 pl-10 pr-10 text-sm focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-200 md:py-3 md:text-base"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  aria-label="Clear product search"
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                >
                  <FiX className="h-4 w-4" />
                </button>
              )}
            </div>
            <select
              aria-label="Filter products by category"
              value={selectedCategory}
              onChange={(event) => setSelectedCategory(event.target.value)}
              className="min-h-11 rounded-xl border-2 border-gray-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 md:min-w-44"
            >
              <option value="">All Categories</option>
              {productCategories.map((category) => <option key={category} value={category}>{category}</option>)}
            </select>
            <button
              type="button"
              onClick={() => setShowSearchTab(true)}
              aria-pressed={showSearchTab}
              className="flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 via-blue-600 to-cyan-600 px-4 py-2 text-sm font-bold text-white shadow-md transition hover:from-indigo-700 hover:to-cyan-700 md:text-base"
              title="Filter by product name, price, category, and stock status"
            >
              <FiSearch className="h-5 w-5" aria-hidden="true" />
              <span>Search Products</span>
            </button>
          </div>
          <p className="mb-2 text-xs text-gray-500" aria-live="polite">
            Showing {filteredProducts.length} of {products.length} products
            <span className="ml-2 font-semibold text-emerald-700">· Hand scanner ready</span>
            {settingsForm.quickSearchShortcut && <span className="ml-2 text-gray-400">· Press Ctrl+F / ⌘F to search</span>}
          </p>

          {/* Products Grid - Optimized for mobile */}
          <div className="cashier-product-grid-scroll flex-1 overflow-y-auto">
            <div className="grid grid-cols-3 md:grid-cols-4 gap-2 md:gap-4">
              {productsLoading && products.length === 0 && isOnline ? (
                <div className="col-span-3 md:col-span-4 text-center py-8">
                  <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
                  <p className="text-gray-500 mt-2 text-sm">Loading products...</p>
                </div>
              ) : products.length === 0 ? (
                <div className="col-span-3 md:col-span-4 text-center py-8">
                  <p className="text-gray-500 text-sm">No products available</p>
                  <button 
                    onClick={loadProductsFromSupabase}
                    className="mt-2 px-3 md:px-4 py-1 md:py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm"
                  >
                    <FiRefreshCw className="inline mr-1" />
                    Reload
                  </button>
                </div>
              ) : filteredProducts.length === 0 ? (
                <div className="col-span-3 py-10 text-center md:col-span-4">
                  <FiSearch className="mx-auto mb-3 h-9 w-9 text-gray-400" aria-hidden="true" />
                  <p className="text-sm font-semibold text-gray-700">No products found{normalizedSearch ? ` for “${searchTerm}”` : ''}.</p>
                  <button
                    type="button"
                    onClick={() => { setSearchTerm(''); setSelectedCategory(''); }}
                    className="mt-3 rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800"
                  >
                    Clear Search
                  </button>
                </div>
              ) : (
                filteredProducts.map((product) => {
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

                  return (
                    <div
                      key={product.id}
                      onClick={() => {
                        if (isOutOfStock) return;
                        chooseProductToAdd(product);
                      }}
                      className={`border rounded-lg p-2 md:p-4 hover:shadow-md transition-all duration-300 text-center ${
                        isOutOfStock 
                          ? 'cursor-not-allowed opacity-50 bg-gray-100 border-gray-300' 
                          : 'cursor-pointer hover:bg-yellow-50 border-gray-200 hover:border-yellow-300'
                      }`}
                    >
                      <div className="relative mb-1 aspect-square overflow-hidden rounded-md bg-gray-50 md:mb-2">
                        <div className="absolute inset-0 grid place-items-center text-2xl md:text-3xl" aria-hidden="true">
                          {categoryName.toLowerCase().includes('produce') ? '🥬' :
                           categoryName.toLowerCase().includes('dairy') ? '🥛' :
                           categoryName.toLowerCase().includes('bakery') ? '🍞' :
                           categoryName.toLowerCase().includes('personal') ? '🧼' :
                           categoryName.toLowerCase().includes('electronics') ? '📱' : '🌾'}
                        </div>
                        {productImage && (
                          <img
                            src={productImage}
                            alt={product.name}
                            loading="lazy"
                            className="absolute inset-0 z-10 h-full w-full object-contain p-1"
                            onError={(event) => { event.currentTarget.style.display = 'none'; }}
                          />
                        )}
                      </div>
                      <h4 className="font-semibold text-xs md:text-sm text-gray-900 mb-0.5 md:mb-1 line-clamp-2">{product.name}</h4>
                      <p className="text-green-600 font-bold text-xs md:text-base">{formatUGX(productPrice)}</p>
                      <div className="flex items-center justify-center text-xs mt-0.5 md:mt-1">
                        {isUnlimitedItem ? (
                          <span className="text-purple-600 font-semibold">🧺 Service</span>
                        ) : isOutOfStock ? (
                          <span className="text-red-600 font-semibold">❌</span>
                        ) : isLowStock ? (
                          <span className="text-orange-600 font-semibold">⚠️ {productStock}</span>
                        ) : (
                          <span className="text-gray-500">✓ {productStock}</span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
        </div>

        {/* Transaction Summary - Optimized for mobile */}
        <div className={`cashier-pos-checkout cashier-transaction-summary bg-white rounded-lg md:rounded-xl p-3 md:p-6 shadow-lg flex flex-col h-auto md:h-auto${showMobileCartPage ? ' is-mobile-page' : ''}${posPanelFocus === 'catalog' && !showMobileCartPage ? ' is-collapsed' : ''}`}>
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
          <div className="cashier-mobile-cart-page-header">
            <button type="button" onClick={() => setShowMobileCartPage(false)} aria-label="Back to products">← Products</button>
            <strong>Basket</strong>
            <span>{mobileCartQuantity}</span>
          </div>
          <div className={`cashier-pos-checkout-heading${showMobileCartPage ? ' is-mobile-cart-heading-hidden' : ''}`}>
          <div className="cashier-transaction-heading-copy">
            <span className="cashier-transaction-eyebrow">Current sale</span>
            <h3 className="text-base md:text-xl font-bold text-gray-900 flex items-center gap-2 flex-shrink-0">
              🧾 <span>Transaction</span>
            </h3>
          </div>
          <div className="cashier-transaction-heading-actions">
            <span className="cashier-transaction-count" aria-live="polite">
              {mobileCartQuantity} {mobileCartQuantity === 1 ? 'item' : 'items'}
            </span>
            <button
              type="button"
              onClick={() => setPosPanelFocus(posPanelFocus === 'basket' ? 'split' : 'basket')}
              aria-pressed={posPanelFocus === 'basket'}
              className="cashier-pos-action cashier-pos-focus-action"
              title={posPanelFocus === 'basket' ? 'Return to split view' : 'Focus customer basket'}
            >
              {posPanelFocus === 'basket' ? <FiMinimize2 aria-hidden="true" /> : <FiMaximize2 aria-hidden="true" />}
              <span>{posPanelFocus === 'basket' ? 'Split view' : 'Focus'}</span>
            </button>
          </div>
          </div>

          {/* Transaction items stay in their own scroll region so long scans do
              not push the totals and payment controls out of the basket. */}
          <div className="cashier-transaction-items" aria-label="Scanned products">
            {currentTransaction.items.length === 0 ? (
              <p className="text-gray-500 text-center py-6 md:py-8 text-sm">No items</p>
            ) : (
              currentTransaction.items.map((item) => {
                const itemPrice = item.selling_price || item.price || 0;
                const lineId = item.cartLineId || item.id;
                const storedImage = Array.isArray(item.images) ? item.images[0] : item.images;
                const itemImage = typeof storedImage === 'string'
                  ? storedImage
                  : storedImage?.image_url || storedImage?.url || item.image_url || null;
                return (
                  <div key={lineId} className="cashier-transaction-item flex items-center justify-between p-2 md:p-3 bg-gray-50 rounded-lg">
                    {itemImage && (
                      <img
                        src={itemImage}
                        alt=""
                        loading="lazy"
                        className="mr-2 h-10 w-10 flex-none rounded-md bg-white object-contain p-0.5"
                        onError={(event) => { event.currentTarget.style.display = 'none'; }}
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <h4 className="font-medium text-gray-900 text-xs md:text-sm truncate">{item.name}</h4>
                      <div className="cashier-transaction-item-pricing" aria-label={`${item.name}: unit price ${formatUGX(itemPrice)}, quantity ${item.quantity}, line total ${formatUGX(itemPrice * item.quantity)}`}>
                        <span className="cashier-transaction-unit-price">
                          <small>Unit price</small>
                          <strong>{formatUGX(itemPrice)}</strong>
                        </span>
                        <span className="cashier-transaction-quantity">
                          <small>Qty</small>
                          <strong>× {item.quantity}</strong>
                        </span>
                        <span className="cashier-transaction-line-total">
                          <small>Line total</small>
                          <strong>{formatUGX(itemPrice * item.quantity)}</strong>
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 md:gap-2 flex-shrink-0">
                      <button
                        onClick={() => updateItemQuantity(lineId, item.quantity - 1)}
                        className="w-5 md:w-6 h-5 md:h-6 bg-red-500 text-white rounded-full flex items-center justify-center text-xs hover:bg-red-600"
                      >
                        <FiMinus className="h-3 md:h-4 w-3 md:w-4" />
                      </button>
                      <span className="w-6 md:w-8 text-center font-semibold text-xs md:text-sm">{item.quantity}</span>
                      <button
                        onClick={() => updateItemQuantity(lineId, item.quantity + 1)}
                        className="w-5 md:w-6 h-5 md:h-6 bg-green-500 text-white rounded-full flex items-center justify-center text-xs hover:bg-green-600"
                      >
                        <FiPlus className="h-3 md:h-4 w-3 md:w-4" />
                      </button>
                      <button
                        onClick={() => removeItemFromTransaction(lineId)}
                        className="text-red-500 hover:text-red-700 flex-shrink-0"
                      >
                        <FiX className="h-3 md:h-4 w-3 md:w-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Transaction Totals - Compact */}
          {currentTransaction.items.length > 0 && (
            <div className="cashier-transaction-totals border-t pt-2 md:pt-4 space-y-2 md:space-y-3 flex-shrink-0">
              {/* Subtotal and Tax */}
              <div className="space-y-1 md:space-y-2">
                <div className="flex justify-between text-xs md:text-sm">
                  <span className="text-gray-600">Subtotal (before tax):</span>
                  <span className="font-semibold text-gray-900">{formatUGX(currentTransaction.subtotal)}</span>
                </div>
                <div className="flex justify-between text-xs md:text-sm">
                  <span className="text-gray-600">{getTaxTreatmentLabel(currentTransaction.items, cashierProfile.tax_included !== false)}:</span>
                  <span className="font-semibold text-gray-900">{formatUGX(currentTransaction.tax)}</span>
                </div>
              </div>
              
              {/* Total Amount Due */}
              <div className="flex justify-between text-lg md:text-2xl font-bold border-t-2 border-b-2 border-gray-300 py-2 md:py-3 bg-gradient-to-r from-green-50 to-emerald-50">
                <span className="text-gray-900">TOTAL:</span>
                <span className="text-green-600">{formatUGX(currentTransaction.total)}</span>
              </div>
              
              {/* Service Job Status - laundry/service tickets only */}
              {hasServiceItem && !supabaseConfig.localBusinessServer && (
                <div className="bg-purple-50 border-2 border-purple-200 rounded-lg md:rounded-xl p-2 md:p-4 space-y-2">
                  <label className="block text-xs md:text-sm font-semibold text-purple-900">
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
                  <label className="flex items-center gap-2 text-xs md:text-sm text-purple-900 pt-1">
                    <input
                      type="checkbox"
                      checked={billLater}
                      onChange={(e) => setBillLater(e.target.checked)}
                    />
                    Customer hasn't paid yet — bill later (creates an invoice)
                  </label>
                </div>
              )}

              {/* Cash Received Input - Compact */}
              <div className="bg-blue-50 border-2 border-blue-200 rounded-lg md:rounded-xl p-2 md:p-4 space-y-2 md:space-y-3">
                <label className="block text-xs md:text-sm font-semibold text-blue-900">
                  {billLater ? '💵 Amount Paid Now (optional)' : '💵 Cash Received'}
                </label>
                <input
                  type="number"
                  value={cashReceived}
                  onChange={(e) => {
                    const value = e.target.value;
                    setCashReceived(value);
                  }}
                  onFocus={(e) => e.target.select()}
                  placeholder="Enter..."
                  className="w-full px-2 md:px-4 py-2 md:py-3 text-xl md:text-2xl font-bold text-center border-2 border-blue-300 rounded-lg focus:ring-4 focus:ring-blue-500 focus:border-blue-500 bg-white text-sm md:text-base"
                />
                
                {/* Quick Cash Buttons - Responsive */}
                <div className="grid grid-cols-3 gap-1 md:gap-2">
                  {[
                    Math.ceil(currentTransaction.total / 1000) * 1000,
                    Math.ceil(currentTransaction.total / 5000) * 5000,
                    Math.ceil(currentTransaction.total / 10000) * 10000,
                  ].filter((amount, index, arr) => arr.indexOf(amount) === index && amount >= currentTransaction.total)
                   .slice(0, 3)
                   .map((amount) => (
                    <button
                      key={amount}
                      onClick={() => setCashReceived(amount.toString())}
                      className="px-1 md:px-3 py-1 md:py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-all duration-200 text-xs md:text-sm font-semibold transform hover:scale-105"
                    >
                      {formatUGX(amount).replace('USh ', '')}
                    </button>
                  ))}
                </div>
                
                {/* Exact Amount Button */}
                <button
                  onClick={() => setCashReceived(currentTransaction.total.toString())}
                  className="w-full px-2 md:px-3 py-1 md:py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-all duration-200 text-xs md:text-sm font-semibold"
                >
                  ✓ Exact
                </button>
              </div>
              
              {/* Change Calculator - Compact */}
              {cashReceived && parseFloat(cashReceived) >= currentTransaction.total && (
                <div className="bg-gradient-to-r from-yellow-50 to-orange-50 border-2 border-yellow-300 rounded-lg md:rounded-xl p-2 md:p-4 animate-pulse">
                  <div className="flex items-center justify-between mb-1 md:mb-2">
                    <span className="text-sm md:text-lg font-bold text-yellow-900">💰 CHANGE:</span>
                    <span className="text-xl md:text-3xl font-bold text-orange-600">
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
                      <div className="mt-1 md:mt-3 pt-1 md:pt-3 border-t border-yellow-300">
                        <p className="text-xs font-semibold text-yellow-900 mb-1">💵 Breakdown:</p>
                        <div className="grid grid-cols-2 md:grid-cols-3 gap-1 md:gap-2 text-xs">
                          {breakdown.map(({ denom, count }) => (
                            <div key={denom} className="flex justify-between bg-white/50 rounded px-1 md:px-2 py-0.5 md:py-1">
                              <span className="font-semibold">{formatUGX(denom).replace('USh ', '')}</span>
                              <span className="text-yellow-900">x{count}</span>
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
                <div className="bg-red-50 border-2 border-red-300 rounded-lg md:rounded-xl p-2 md:p-3 flex items-center gap-2">
                  <FiAlertTriangle className="h-4 md:h-5 w-4 md:w-5 text-red-600 flex-shrink-0" />
                  <span className="text-xs md:text-sm font-semibold text-red-900">
                    Need {formatUGX(currentTransaction.total - parseFloat(cashReceived))} more
                  </span>
                </div>
              )}

              {/* Warning: a service job must be Ready for Collection before it can be paid in full */}
              {hasServiceItem && !billLater && jobStatus !== 'ready_for_collection' && (
                <div className="bg-amber-50 border-2 border-amber-300 rounded-lg md:rounded-xl p-2 md:p-3 flex items-center gap-2">
                  <FiAlertTriangle className="h-4 md:h-5 w-4 md:w-5 text-amber-600 flex-shrink-0" />
                  <span className="text-xs md:text-sm font-semibold text-amber-900">
                    Mark the job "Ready" above before collecting full payment — or check "bill later" to save it as a drop-off.
                  </span>
                </div>
              )}

              {/* Process Payment Button */}
              {(() => {
                const cashOk = billLater || !cashReceived || parseFloat(cashReceived) >= currentTransaction.total;
                const jobOk = supabaseConfig.localBusinessServer || !hasServiceItem || billLater || jobStatus === 'ready_for_collection';
                const canProceed = currentTransaction.items.length > 0 && cashOk && jobOk;
                return (
                  <button
                    onClick={() => { setShowMobileCartPage(false); setPaymentModal(true); }}
                    disabled={!canProceed}
                    className={`w-full py-2 md:py-4 rounded-lg md:rounded-xl font-bold text-sm md:text-lg transition-all duration-300 mt-2 md:mt-4 transform hover:scale-105 shadow-lg ${
                      canProceed
                        ? 'bg-gradient-to-r from-green-500 to-emerald-600 text-white hover:from-green-600 hover:to-emerald-700'
                        : 'bg-gradient-to-r from-yellow-500 to-red-600 text-white hover:from-yellow-600 hover:to-red-700'
                    }`}
                  >
                    {supabaseConfig.localBusinessServer ? (
                      <>Complete local cash sale</>
                    ) : billLater ? (
                      <>🧾 Create Invoice</>
                    ) : cashReceived && parseFloat(cashReceived) >= currentTransaction.total ? (
                      <>✅ Confirm - Change: {formatUGX(parseFloat(cashReceived) - currentTransaction.total).replace('USh ', '')}</>
                    ) : (
                      <>💳 Process</>
                    )}
                  </button>
                );
              })()}
            </div>
          )}
        </div>
        {mobileCartQuantity > 0 && !showMobileCartPage && (
          <button
            type="button"
            className="cashier-mobile-cart-trigger"
            onClick={() => setShowMobileCartPage(true)}
            aria-label={`View cart with ${mobileCartQuantity} items, total ${formatUGX(currentTransaction.total)}`}
          >
            <span>{mobileCartQuantity}</span>
            <strong>View cart</strong>
            <strong>{formatUGX(currentTransaction.total)}</strong>
          </button>
        )}
      </div>
    </div>
    {showSearchTab && createPortal(
      <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="cashier-advanced-search-title"
          className="flex max-h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        >
          <header className="flex items-center justify-between bg-gradient-to-r from-indigo-600 via-blue-600 to-cyan-600 p-5 text-white md:p-6">
            <div className="flex items-center gap-3">
              <FiSearch className="h-7 w-7" aria-hidden="true" />
              <div>
                <h2 id="cashier-advanced-search-title" className="text-xl font-bold md:text-2xl">Advanced Product Search</h2>
                <p className="text-sm text-blue-100">Find products by name, price, category, or stock status.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowSearchTab(false)}
              className="rounded-lg p-2 transition-colors hover:bg-white/20"
              aria-label="Close advanced product search"
            >
              <FiX className="h-6 w-6" />
            </button>
          </header>

          <div className="overflow-y-auto bg-gray-50">
            <div className="sticky top-0 z-10 border-b border-gray-200 bg-white p-4 md:p-6">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-5">
                <label className="block text-sm font-medium text-gray-700">
                  Product Name / SKU
                  <input
                    type="text"
                    value={searchFilters.name}
                    onChange={(event) => setSearchFilters((current) => ({ ...current, name: event.target.value }))}
                    placeholder="Enter product name..."
                    className="mt-2 w-full rounded-lg border-2 border-gray-300 px-3 py-2 font-normal focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
                  />
                </label>
                <label className="block text-sm font-medium text-gray-700">
                  Category
                  <select
                    value={searchFilters.category}
                    onChange={(event) => setSearchFilters((current) => ({ ...current, category: event.target.value }))}
                    className="mt-2 w-full rounded-lg border-2 border-gray-300 bg-white px-3 py-2 font-normal focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="">All Categories</option>
                    {productCategories.map((category) => <option key={category} value={category}>{category}</option>)}
                  </select>
                </label>
                <label className="block text-sm font-medium text-gray-700">
                  Min Price
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={searchFilters.minPrice}
                    onChange={(event) => setSearchFilters((current) => ({ ...current, minPrice: event.target.value }))}
                    placeholder="Min..."
                    className="mt-2 w-full rounded-lg border-2 border-gray-300 px-3 py-2 font-normal focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
                  />
                </label>
                <label className="block text-sm font-medium text-gray-700">
                  Max Price
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={searchFilters.maxPrice}
                    onChange={(event) => setSearchFilters((current) => ({ ...current, maxPrice: event.target.value }))}
                    placeholder="Max..."
                    className="mt-2 w-full rounded-lg border-2 border-gray-300 px-3 py-2 font-normal focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
                  />
                </label>
                <label className="block text-sm font-medium text-gray-700">
                  Stock Status
                  <select
                    value={searchFilters.stockStatus}
                    onChange={(event) => setSearchFilters((current) => ({ ...current, stockStatus: event.target.value }))}
                    className="mt-2 w-full rounded-lg border-2 border-gray-300 bg-white px-3 py-2 font-normal focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="all">All Stock</option>
                    <option value="in-stock">In Stock (&gt;10)</option>
                    <option value="low-stock">Low Stock (1-10)</option>
                    <option value="out-of-stock">Out of Stock</option>
                  </select>
                </label>
              </div>
              <div className="mt-4 flex items-center justify-between gap-3">
                <p className="text-sm text-gray-600" aria-live="polite">
                  <strong className="text-indigo-600">{searchResults.length}</strong> products found
                </p>
                <button
                  type="button"
                  onClick={() => setSearchFilters({ name: '', category: '', minPrice: '', maxPrice: '', stockStatus: 'all' })}
                  className="text-sm font-medium text-blue-600 hover:text-blue-800"
                >
                  Clear Filters
                </button>
              </div>
            </div>

            <div className="p-4 md:p-6">
              {searchResults.length > 0 ? (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {searchResults.map((product) => {
                    const price = getProductPrice(product);
                    const stock = getProductStock(product);
                    const isUnlimitedItem = ['service_item', 'listing_only'].includes(product.inventoryMode);
                    const isOutOfStock = !isUnlimitedItem && stock <= 0;
                    return (
                      <article key={product.id} className="overflow-hidden rounded-xl border-2 border-gray-200 bg-white shadow-sm transition hover:border-indigo-500 hover:shadow-lg">
                        <div className="border-b border-gray-200 bg-gradient-to-r from-indigo-50 to-blue-50 p-4">
                          <h3 className="line-clamp-2 text-sm font-bold text-gray-900">{product.name}</h3>
                          <p className="mt-1 text-xs text-gray-500">SKU: {product.sku || 'N/A'} · {getProductCategory(product)}</p>
                        </div>
                        <div className="space-y-3 p-4">
                          <div>
                            <p className="text-xs text-gray-500">Price</p>
                            <p className="text-xl font-bold text-gray-900">{formatUGX(price)}</p>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm text-gray-600">{isUnlimitedItem ? 'Service item' : `${stock} units`}</span>
                            <span className={`rounded-full px-3 py-1 text-xs font-bold ${isOutOfStock ? 'bg-red-100 text-red-700' : stock > 10 || isUnlimitedItem ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'}`}>
                              {isOutOfStock ? 'Out of Stock' : stock > 10 || isUnlimitedItem ? 'In Stock' : 'Low Stock'}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={isOutOfStock}
                            onClick={() => {
                              setShowSearchTab(false);
                              chooseProductToAdd(product);
                            }}
                            className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-green-500 to-emerald-500 py-2 font-bold text-white transition hover:from-green-600 hover:to-emerald-600 disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-500"
                          >
                            <FiPlus className="h-4 w-4" aria-hidden="true" />
                            <span>{isOutOfStock ? 'Out of Stock' : 'Add to Sale'}</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="py-16 text-center">
                  <FiSearch className="mx-auto mb-4 h-12 w-12 text-gray-400" aria-hidden="true" />
                  <h3 className="text-xl font-bold text-gray-600">No products found</h3>
                  <p className="mt-2 text-gray-400">Try adjusting your search filters or clear them to see all available products.</p>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>,
      document.body
    )}
    </>
  );
  };

  const renderDashboard = () => (
    <div className="adh cashier-dashboard animate-fadeInUp">
      {/* Ugandan-themed Welcome Section - Responsive */}
      <div className="adh-hero cashier-dashboard-hero">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 md:gap-6">
          <div className="flex-1">
            <p className="adh-eyebrow">Cashier portal</p>
            <h1 className="adh-hero-title">
              {getGreeting()}, {cashierProfile.name}! 🇺🇬
            </h1>
            <p className="adh-hero-sub">
              Welcome to your cashier portal - Ready to serve customers!
            </p>
            <div className="adh-hero-meta text-xs md:text-sm">
              <div className="flex items-center gap-1 md:gap-2">
                <FiClock className="h-4 md:h-5 w-4 md:w-5 flex-shrink-0" />
                <span>{currentTime.toLocaleTimeString('en-UG')}</span>
              </div>
              <div className="flex items-center gap-1 md:gap-2">
                <FiMapPin className="h-4 md:h-5 w-4 md:w-5 flex-shrink-0" />
                <span>{cashierProfile.location}</span>
              </div>
              <div className="flex items-center gap-1 md:gap-2">
                <span className={`font-semibold ${getShiftStatus().color}`}>
                  {getShiftStatus().icon} {getShiftStatus().status}
                </span>
              </div>
              <div className="flex items-center gap-1 md:gap-2">
                <FiShoppingCart className="h-4 md:h-5 w-4 md:w-5 flex-shrink-0" />
                <span>{cashierProfile.register}</span>
              </div>
              {!isOnline && (
                <div className="flex items-center gap-1 md:gap-2">
                  <span className="font-semibold text-amber-200" title="No internet connection. Cash sales are saved on this device and sent automatically when it returns.">
                    📴 Offline mode
                  </span>
                </div>
              )}
              {catalogSavedAt && (
                <div className="flex items-center gap-1 md:gap-2">
                  <span className="font-semibold text-amber-200" title="Products and stock levels shown are the last copy saved on this device, not live.">
                    📦 Saved products (as of {new Date(catalogSavedAt).toLocaleString('en-UG', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })})
                  </span>
                </div>
              )}
              {pendingSalesCount > 0 && (
                <div className="flex items-center gap-1 md:gap-2">
                  <span className="font-semibold text-amber-200" title="Cash sales recorded offline, syncing automatically once back online">
                    📴 {pendingSalesCount} sale{pendingSalesCount !== 1 ? 's' : ''} pending sync
                  </span>
                </div>
              )}
            </div>
          </div>
          <div className="cashier-dashboard-brand flex w-full flex-col gap-2 sm:max-w-xs">
            <p className="adh-hero-store"><span className="adh-hero-store-name">{branding.name}</span></p>
            <p className="adh-hero-sub">Supermarket</p>
            
            {/* Quick Scanner Access */}
            <button
              onClick={() => setShowBarcodeScanner(true)}
              type="button"
              className="adh-hero-add cashier-scan-button"
            >
              <span className="adh-hero-add-icon"><FiCamera /></span>
              <span className="adh-hero-add-text"><strong>Quick scan</strong><small>Scan or enter a barcode</small></span>
            </button>
          </div>
        </div>
      </div>

      {/* Ugandan Performance Metrics - Responsive Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 md:gap-4 lg:gap-6">
        {[
          { title: 'Today\'s Sales', value: formatUGX(performanceMetrics.todaySales), icon: FiDollarSign, tone: 'emerald', change: '+15.2%', desc: 'vs yesterday' },
          { title: 'Customers', value: performanceMetrics.customersServed, icon: FiUsers, tone: 'indigo', change: '+12.3%', desc: 'customers' },
          { title: 'Avg Basket', value: formatUGX(performanceMetrics.averageBasketSize), icon: FiShoppingBag, tone: 'gold', change: '+8.2%', desc: 'per customer' },
          { title: 'Mobile Money', value: `${performanceMetrics.mobileMoneyTransactions}`, icon: FiPhone, tone: 'amber', change: '+18.7%', desc: 'transactions' },
          { title: 'Efficiency', value: `${performanceMetrics.efficiency}%`, icon: FiTarget, tone: 'teal', change: '+2.1%', desc: 'accuracy' },
          { title: 'Loyalty', value: performanceMetrics.loyaltySignups, icon: FiAward, tone: 'plum', change: '+6', desc: 'new members' },
          { title: 'Returns', value: `${performanceMetrics.returnRate}%`, icon: FiRefreshCw, tone: 'rose', change: '-0.5%', desc: 'returns' },
          { 
            title: 'Quick Scan', 
            value: '📱', 
            icon: FiCamera, 
            tone: 'indigo',
            change: 'Ready', 
            desc: 'Tap to scan',
            isButton: true,
            onClick: () => setShowBarcodeScanner(true)
          }
        ].map((metric) => {
          const cardClass = `adh-card tone-${metric.tone} cashier-stat-card${metric.isButton ? ' cashier-stat-action' : ''}`;
          const contents = (
            <>
              <div className="adh-card-top">
                <span className="adh-card-icon"><metric.icon aria-hidden="true" /></span>
                <span className="adh-card-go">{metric.change}</span>
              </div>
              <span className="adh-card-label">{metric.title}</span>
              <span className="adh-card-value">{metric.isButton ? 'Open' : metric.value}</span>
              <span className="adh-card-sub">{metric.desc}</span>
            </>
          );

          return metric.isButton ? (
            <button key={metric.title} type="button" className={cardClass} onClick={metric.onClick}>
              {contents}
            </button>
          ) : (
            <article key={metric.title} className={cardClass}>
              {contents}
            </article>
          );
        })}
      </div>

      {/* Payment Methods - Ugandan Focus - Responsive */}
      <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-4 gap-2 md:gap-4">
        {[
          { title: 'MTN Mobile Money', count: performanceMetrics.mobileMoneyTransactions, icon: '📱', tone: 'amber' },
          { title: 'Cash (UGX)', count: performanceMetrics.cashTransactions, icon: '💵', tone: 'emerald' },
          { title: 'Airtel Money', count: performanceMetrics.mobileMoneyTransactions, icon: '📲', tone: 'rose' },
          { title: 'Card Payments', count: performanceMetrics.cardTransactions, icon: '💳', tone: 'indigo' }
        ].map((method) => (
          <div key={method.title} className={`adh-panel cashier-payment-method tone-${method.tone}`}>
            <span className="adh-card-icon cashier-payment-icon" aria-hidden="true">{method.icon}</span>
            <div className="cashier-payment-copy">
              <div className="cashier-payment-count">{method.count}</div>
              <div className="cashier-payment-label">{method.title}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Daily Tasks - Responsive */}
      <div className="bg-white rounded-lg md:rounded-xl p-4 md:p-6 shadow-lg">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between mb-4 md:mb-6 gap-2 sm:gap-4">
          <h3 className="text-lg md:text-xl font-bold text-gray-900">📋 Daily Cashier Tasks</h3>
          {dailyTasks.length > 0 && (
            <span className="text-xs md:text-sm text-gray-500 bg-gray-100 px-3 py-1 rounded-full w-fit">
              {dailyTasks.filter(t => t.completed).length} of {dailyTasks.length} completed
            </span>
          )}
        </div>
        <div className="space-y-2 md:space-y-3">
          {dailyTasks && dailyTasks.length > 0 ? (
            dailyTasks.map((task) => (
              <div key={task.id} className={`flex items-start md:items-center gap-2 md:gap-4 p-3 md:p-4 border rounded-lg transition-all duration-300 ${
                task.completed ? 'bg-green-50 border-green-200' : 'bg-white border-gray-200 hover:border-gray-300'
              }`}>
                <button
                  onClick={() => toggleTask(task.id)}
                  className={`w-5 md:w-6 h-5 md:h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-all duration-300 ${
                    task.completed 
                      ? 'bg-green-500 border-green-500 text-white' 
                      : 'border-gray-300 hover:border-green-500'
                  }`}
                >
                  {task.completed && <FiCheck className="h-3 md:h-4 w-3 md:w-4" />}
                </button>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-4">
                    <h4 className={`font-medium text-sm md:text-base ${task.completed ? 'text-green-800 line-through' : 'text-gray-900'}`}>
                      {task.title}
                    </h4>
                    <span className="text-xs md:text-sm text-gray-500 font-mono flex-shrink-0">{task.time}</span>
                  </div>
                  <div className="flex items-center mt-1">
                    <span className={`inline-flex px-2 py-0.5 md:py-1 text-xs font-semibold rounded-full ${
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
            <div className="text-center py-6 md:py-8">
              <span className="text-3xl md:text-4xl mb-2 block">📋</span>
              <p className="text-gray-500 font-medium text-sm md:text-base">Loading daily tasks...</p>
              <p className="text-xs md:text-sm text-gray-400">Your shift tasks will appear shortly</p>
            </div>
          )}
        </div>
      </div>

      {/* Recent Transactions & Top Products - Responsive Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 md:gap-6">
        <div className="bg-white rounded-lg md:rounded-xl p-4 md:p-6 shadow-lg">
          <h3 className="text-lg md:text-xl font-bold text-gray-900 mb-4 md:mb-6">💳 Recent Transactions</h3>
          {!receiptHistoryUnlocked ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-5 py-8 text-center">
              <FiLock className="mx-auto mb-3 h-10 w-10 text-slate-400" />
              <p className="font-semibold text-slate-800">Manager/admin PIN required</p>
              <p className="mt-1 text-sm text-slate-500">Receipt history stays hidden on this cashier till.</p>
            </div>
          ) : (
            <div className="space-y-2 md:space-y-3 max-h-96 overflow-y-auto">
            {recentTransactions.length > 0 ? (
              recentTransactions.map((transaction) => (
                <div key={transaction.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-3 md:p-4 border rounded-lg hover:shadow-md transition-all duration-300">
                  <div className="flex items-start sm:items-center gap-2 md:gap-4 flex-1 min-w-0">
                    <div className="w-8 md:w-10 h-8 md:h-10 bg-gradient-to-r from-yellow-500 to-red-600 rounded-full flex items-center justify-center flex-shrink-0">
                      <FiShoppingCart className="h-4 md:h-5 w-4 md:w-5 text-white" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-gray-900 text-xs md:text-sm truncate">{transaction.id}</span>
                        <span className={`inline-flex px-2 py-0.5 md:py-1 text-xs font-semibold rounded-full flex-shrink-0 ${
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
                  <div className="text-right flex-shrink-0">
                    <p className="font-semibold text-sm md:text-base text-gray-900">{formatUGX(transaction.amount)}</p>
                    <span className="inline-flex px-2 py-0.5 text-xs font-semibold rounded-full bg-green-100 text-green-800">
                      {transaction.status}
                    </span>
                  </div>
                </div>
              ))
            ) : (
              <div className="text-center py-6 md:py-8">
                <FiShoppingCart className="h-10 md:h-12 w-10 md:w-12 text-gray-300 mx-auto mb-2 md:mb-3" />
                <p className="text-gray-500 font-medium text-sm md:text-base">No transactions yet</p>
                <p className="text-xs md:text-sm text-gray-400">Start processing sales to see them here</p>
              </div>
            )}
            </div>
          )}
        </div>

        <div className="bg-white rounded-lg md:rounded-xl p-4 md:p-6 shadow-lg">
          <h3 className="text-lg md:text-xl font-bold text-gray-900 mb-4 md:mb-6">🥇 Top Selling Products (Today - Supabase)</h3>
          <div className="space-y-2 md:space-y-4 max-h-96 overflow-y-auto">
            {topProducts.length > 0 ? (
              topProducts.map((product, index) => (
                <div key={index} className="flex items-center justify-between gap-2 md:gap-3 p-2 md:p-3 bg-gray-50 rounded-lg">
                  <div className="flex items-center gap-2 md:gap-3 flex-1 min-w-0">
                    <div className="w-7 md:w-8 h-7 md:h-8 bg-yellow-500 rounded-full flex items-center justify-center text-white font-bold flex-shrink-0 text-sm md:text-base">
                      {index + 1}
                    </div>
                    <div className="min-w-0">
                      <p className="font-medium text-gray-900 text-sm md:text-base truncate">{product.name}</p>
                      <p className="text-xs md:text-sm text-gray-500">{product.sales} units sold</p>
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="font-semibold text-sm md:text-base text-gray-900">{formatUGX(product.revenue)}</p>
                  </div>
                </div>
              ))
            ) : (
              <div className="text-center py-6 md:py-8">
                <FiShoppingBag className="h-10 md:h-12 w-10 md:w-12 text-gray-300 mx-auto mb-2 md:mb-3" />
                <p className="text-gray-500 font-medium text-sm md:text-base">No sales data yet</p>
                <p className="text-xs md:text-sm text-gray-400">Make some sales to see top products</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  const renderProfile = () => {
    console.log('🎨 Rendering profile header - profilePicUrl:', profilePicUrl ? 'exists' : 'null', 'cashierProfile.avatar_url:', cashierProfile.avatar_url ? 'exists' : 'null');
    return (
    <div className="adh animate-fadeInUp">
      {/* Profile Header Card */}
      <div className="adh-hero cashier-profile-hero">
        <div className="p-8">
          <div className="flex items-start justify-between">
            <div className="flex items-center space-x-6">
              {/* Profile Avatar with Upload */}
              <div className="relative group">
                <div className="w-32 h-32 bg-white rounded-full flex items-center justify-center shadow-xl overflow-hidden">
                  {profilePicUrl || cashierProfile.avatar_url ? (
                    <img 
                      key={profilePicUrl || cashierProfile.avatar_url}
                      src={profilePicUrl || cashierProfile.avatar_url} 
                      alt="Profile" 
                      className="w-full h-full object-cover"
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
                className="px-4 py-2 bg-white text-indigo-800 rounded-xl hover:bg-[#faf8f3] transition-all flex items-center space-x-2 font-semibold border border-[#c4a052]/30"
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

  const renderPerformance = () => (
    <div className="space-y-6 animate-slideInRight container-neon rounded-2xl p-8">
      <div className="bg-white rounded-xl p-6 shadow-lg">
        <h3 className="text-xl font-bold text-gray-900 mb-6">📈 Weekly Performance Trends (Real-time from Supabase)</h3>
        {weeklyPerformance.length > 0 ? (
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={weeklyPerformance}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="name" />
              <YAxis />
              <Tooltip formatter={(value, name) => name === 'sales' ? [formatUGX(value), 'Sales'] : [value, name]} />
              <Line type="monotone" dataKey="sales" stroke="#3B82F6" strokeWidth={3} name="Sales (UGX)" />
              <Line type="monotone" dataKey="transactions" stroke="#10B981" strokeWidth={3} name="Transactions" />
              <Line type="monotone" dataKey="momo" stroke="#F59E0B" strokeWidth={3} name="Mobile Money" />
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl p-6 shadow-lg">
          <h3 className="text-xl font-bold text-gray-900 mb-6">🏪 Department Sales (Today - Supabase)</h3>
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

        <div className="bg-white rounded-xl p-6 shadow-lg">
          <h3 className="text-xl font-bold text-gray-900 mb-6">🏆 Achievements (Based on Performance)</h3>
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
    </div>
    );
  };

  const renderInventory = () => (
    <div className="space-y-6 animate-zoomIn">
      {/* 🎯 NEW: Order-Based Inventory Management System */}
      <div className="bg-gradient-to-r from-purple-500 to-pink-600 rounded-xl p-8 text-white shadow-xl">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-2xl font-bold mb-2 flex items-center">
              <span className="mr-3 text-4xl">📦</span>
              Order-Based Inventory System
            </h3>
            <p className="text-purple-100 mb-4">
              ✨ Use the <strong>Till Supplies Order System</strong> to manage inventory. Manager confirms orders → Inventory auto-updates!
            </p>
            <div className="space-y-2 text-sm text-purple-50">
              <p>🔄 <strong>How it works:</strong> Submit supply requests → Manager approves → Inventory automatically updated</p>
              <p>🎯 <strong>No manual inventory management</strong> - Everything happens through order confirmations</p>
              <p>👥 <strong>Full control stays with Manager Portal</strong> - Admins & Managers update inventory via order approval</p>
            </div>
          </div>
          <div className="text-right">
            <div className="text-5xl font-bold">📋</div>
            <div className="text-purple-100 text-sm mt-2">Integrated System</div>
          </div>
        </div>
      </div>

      {/* Till Supplies - Order Request Section */}
      <div className="bg-gradient-to-br from-red-50 to-orange-50 rounded-xl p-6 shadow-lg border-2 border-red-300">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h4 className="text-2xl font-bold text-gray-900 flex items-center mb-2">
              <span className="mr-3 text-3xl">⛔</span>
              Till & Station Supplies
            </h4>
            <p className="text-sm text-gray-700 font-medium">
              🚫 Cashiers are not allowed to create orders. Please contact management for any supply requests.
            </p>
          </div>
          <button
            disabled
            className="px-8 py-4 bg-gray-400 text-white rounded-lg font-bold cursor-not-allowed opacity-60 flex items-center space-x-2 shadow-lg"
          >
            <FiShoppingCart className="h-6 w-6" />
            <span>Order Creation Disabled</span>
          </button>
        </div>
        
        {/* My Supply Request Status */}
        {orderStats.myOrders > 0 && (
          <div className="mt-6 grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="bg-white rounded-lg p-4 text-center border-l-4 border-blue-500">
              <p className="text-xs text-gray-600 font-semibold mb-1">📦 Total Requests</p>
              <p className="text-3xl font-bold text-blue-600">{orderStats.myOrders}</p>
            </div>
            <div className="bg-white rounded-lg p-4 text-center border-l-4 border-green-500">
              <p className="text-xs text-gray-600 font-semibold mb-1">✅ Approved & Updated</p>
              <p className="text-3xl font-bold text-green-600">{orderStats.approved}</p>
              <p className="text-xs text-green-600 mt-1">Inventory auto-updated</p>
            </div>
            <div className="bg-white rounded-lg p-4 text-center border-l-4 border-orange-500">
              <p className="text-xs text-gray-600 font-semibold mb-1">⏳ Pending Review</p>
              <p className="text-3xl font-bold text-orange-600">{orderStats.pending}</p>
              <p className="text-xs text-orange-600 mt-1">Waiting for manager</p>
            </div>
            <div className="bg-white rounded-lg p-4 text-center border-l-4 border-purple-500">
              <p className="text-xs text-gray-600 font-semibold mb-1">ℹ️ Next Step</p>
              <p className="text-sm font-bold text-purple-600">Manager Portal</p>
              <p className="text-xs text-purple-600 mt-1">Check approval status</p>
            </div>
          </div>
        )}

        {/* Information Cards */}
        <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-gradient-to-r from-blue-100 to-blue-50 rounded-lg p-4 border border-blue-300">
            <h5 className="font-bold text-blue-900 mb-2 flex items-center">
              <span className="text-2xl mr-2">📋</span> What You Can Request
            </h5>
            <ul className="text-sm text-blue-800 space-y-1">
              <li>✓ Till supplies (papers, bags, rolls)</li>
              <li>✓ Station equipment replacements</li>
              <li>✓ Point-of-sale materials</li>
              <li>✓ Operational consumables</li>
            </ul>
          </div>
          <div className="bg-gradient-to-r from-purple-100 to-purple-50 rounded-lg p-4 border border-purple-300">
            <h5 className="font-bold text-purple-900 mb-2 flex items-center">
              <span className="text-2xl mr-2">⚙️</span> Inventory Magic
            </h5>
            <ul className="text-sm text-purple-800 space-y-1">
              <li>✓ Manager approves → Inventory updates instantly</li>
              <li>✓ No manual entry needed</li>
              <li>✓ Real-time stock synchronization</li>
              <li>✓ Full audit trail maintained</li>
            </ul>
          </div>
        </div>
      </div>

      {/* ❌ COMMENTED OUT: Old Inventory Management UI
      
      <div className="bg-white rounded-xl shadow-xl overflow-hidden border border-gray-200">
        <ProductInventoryInterface />
      </div>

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
              tone: 'indigo',
              action: () => {
                toast.info('🏷️ Price check scanner activated');
                setShowBarcodeScanner(true);
              }
            },
            { 
              title: 'Stock Alert', 
              Icon: FiAlertCircle, 
              iconBg: 'bg-yellow-500',
              tone: 'amber',
              action: () => {
                const lowStockItems = products.filter(p => p.stock <= p.minStock);
                if (lowStockItems.length > 0) {
                  toast.warning(`⚠️ ${lowStockItems.length} items are low on stock`);
                } else {
                  toast.success('✅ All items are well stocked');
                }
              }
            },
            { 
              title: 'Request Restock', 
              Icon: FiPhone, 
              iconBg: 'bg-green-500',
              tone: 'emerald',
              action: () => {
                toast.success('📞 Restock request sent to manager');
              }
            },
            { 
              title: 'Report Issue', 
              Icon: FiAlertCircle, 
              iconBg: 'bg-red-500',
              tone: 'rose',
              action: () => {
                toast.info('🚨 Issue reporting system opened');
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
      
      */}
    </div>
  );

  const renderNotifications = () => (
    <ClassicNotificationList
      notifications={notifications}
      eyebrow="Cashier / Updates"
      description="Select a notification to read the full message."
      idPrefix="legacy-cashier-notification"
      storageKey={`legacy-cashier-notification-dismissals:${cashierProfile.user_id || cashierProfile.id || 'default'}`}
      className="animate-slideInRight"
      onDelete={(notification) => setNotifications((current) => current.filter((item) => item.id !== notification.id))}
    />
  );

  // "My Profile" no longer lives here - it's reachable from the avatar
  // dropdown in the header, so it isn't duplicated as a nav tab too.
  const tabs = [
    { id: 'pos', label: 'POS System', icon: FiShoppingCart },
    { id: 'dashboard', label: 'Dashboard', icon: FiBarChart },
    { id: 'transactions', label: 'My Receipts', icon: FiPrinter },
    { id: 'performance', label: 'Performance', icon: FiTrendingUp },
    { id: 'inventory', label: 'Till Supplies', icon: FiPackage },
    { id: 'notifications', label: 'Notifications', icon: FiBell },
    { id: 'ican-wallet', label: '₡ IcanEra Wallet', icon: FiCreditCard },
  ];

  const unreadNotificationsCount = notifications.filter(n => !n.read).length;

  return (
    <div
      className="min-h-screen sk-portal-themed bg-cover bg-center bg-fixed"
      style={branding.backgroundUrl ? {
        backgroundImage: `linear-gradient(rgba(255,255,255,0.92), rgba(236,253,245,0.92)), url(${branding.backgroundUrl})`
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
        onSelect={handleReceiptTabSelect}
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
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-28 sm:pb-8">
        {activeTab === 'pos' && renderPOS()}
        {activeTab === 'dashboard' && renderDashboard()}
        {activeTab === 'transactions' && receiptHistoryUnlocked && (
          <div className="animate-fadeInUp">
            <div className="mb-6">
              <h2 className="text-3xl font-bold text-gray-900 mb-2 flex items-center">
                🧾 My Transaction History
              </h2>
              <p className="text-gray-600">View and reprint your receipts</p>
            </div>
            <TransactionHistory
              cashierId={cashierProfile?.user_id || cashierProfile?.id}
              supermarketId={cashierProfile?.supermarket_id}
              allowCloseDay={receiptHistoryUnlocked}
            />
          </div>
        )}
        {activeTab === 'profile' && renderProfile()}
        {activeTab === 'performance' && renderPerformance()}
        {activeTab === 'inventory' && renderInventory()}
        {activeTab === 'notifications' && renderNotifications()}
        {activeTab === 'ican-wallet' && (
          <div className="mt-0 -mx-4 sm:-mx-0">
            <ICANWalletPage embedded={true} />
          </div>
        )}
      </div>

      {/* Manager/admin authorization for receipt history and day closing */}
      {showReceiptPinModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true" aria-labelledby="receipt-pin-title">
          <form onSubmit={unlockReceiptHistory} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl sm:p-8">
            <div className="mb-5 flex items-start gap-3">
              <div className="rounded-xl bg-slate-100 p-3 text-slate-700"><FiLock className="h-6 w-6" /></div>
              <div>
                <h2 id="receipt-pin-title" className="text-xl font-bold text-slate-900">Manager/admin PIN required</h2>
                <p className="mt-1 text-sm text-slate-600">Receipt history and closing the cashier day are protected on this till.</p>
              </div>
            </div>
            <label className="block">
              <span className="mb-2 block text-sm font-semibold text-slate-700">Enter manager/admin PIN</span>
              <input
                autoFocus
                type="password"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={supabaseConfig.localBusinessServer ? 12 : 6}
                value={receiptPin}
                onChange={(event) => setReceiptPin(event.target.value.replace(/\D/g, '').slice(0, supabaseConfig.localBusinessServer ? 12 : 6))}
                className="w-full rounded-xl border border-slate-300 px-4 py-3 text-lg tracking-[0.35em] outline-none focus:border-slate-700 focus:ring-2 focus:ring-slate-200"
                placeholder={supabaseConfig.localBusinessServer ? '6-12 digits' : '4-6 digits'}
                disabled={receiptPinBusy}
              />
            </label>
            {receiptPinConfigured === false && (
              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">A manager/admin must set the receipt history PIN before a cashier can open this page.</p>
            )}
            {receiptPinError && <p className="mt-3 text-sm font-medium text-red-700" role="alert">{receiptPinError}</p>}
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                className="rounded-xl border border-slate-300 px-4 py-2.5 font-semibold text-slate-700 hover:bg-slate-50"
                onClick={() => { setShowReceiptPinModal(false); setReceiptPin(''); setReceiptPinError(''); }}
                disabled={receiptPinBusy}
              >
                Cancel
              </button>
              <button type="submit" className="rounded-xl bg-slate-800 px-4 py-2.5 font-semibold text-white hover:bg-slate-900 disabled:opacity-60" disabled={receiptPinBusy}>
                {receiptPinBusy ? 'Checking…' : 'Unlock receipts'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Payment Modal */}
      {paymentModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#12251f]/45 p-3 backdrop-blur-[2px]">
          <div className="w-full max-w-md overflow-y-auto rounded-2xl border border-[#d8ccb4] bg-[#fbfaf6] p-4 shadow-[0_24px_70px_rgba(12,30,25,0.28)] sm:p-5">
            <div className="flex items-start justify-between gap-4 border-b border-[#e3dac3] pb-4">
              <h3 className="font-serif text-2xl font-bold leading-tight text-[#173d32]">Choose Payment Method</h3>
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#7b817c]">Total due: <span className="font-serif text-2xl normal-case tracking-normal text-[#173d32]">{formatUGX(currentTransaction.total)}</span></p>
            </div>

            {!paymentProcessing && !paymentResult && (
              <div className="mt-4 space-y-2">
                {paymentMethods
                  .filter((method) => !supabaseConfig.localBusinessServer || method.id === 'cash_ugx')
                  .map((method) => (
                  <button
                    key={method.id}
                    onClick={() => processPayment(method.id)}
                    className="group flex w-full items-center gap-3 rounded-xl border border-[#d8ccb4] bg-white px-3 py-3 text-left font-semibold transition-colors hover:border-[#173d32] hover:bg-[#f3ecd8] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#c8a85c] focus-visible:ring-offset-1"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-3">
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[#eef2ec] text-xl" aria-hidden="true">{method.icon}</span>
                        <div className="text-left">
                          <div className="font-semibold text-[#173d32]">{method.name}</div>
                          <div className="text-xs text-[#68736d]">{method.description}</div>
                        </div>
                      </div>
                      {method.fee > 0 && (
                        <div className="text-right text-xs text-[#68736d]">
                          <div>Fee: {(method.fee * 100).toFixed(1)}%</div>
                          <div>{formatUGX(currentTransaction.total * method.fee)}</div>
                        </div>
                      )}
                    </div>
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
              <div className="text-center py-8">
                {paymentResult.success ? (
                  <div>
                    <div className="text-6xl mb-4">✅</div>
                    <h3 className="text-xl font-bold text-green-600 mb-2">Payment Successful!</h3>
                    <p className="text-gray-600 mb-4">Transaction ID: {paymentResult.transactionId}</p>
                    <div className="bg-green-50 p-4 rounded-lg">
                      <p className="text-sm text-green-800">
                        Amount: {formatUGX(paymentResult.amount)}<br/>
                        {paymentResult.fee > 0 && `Fee: ${formatUGX(paymentResult.fee)}`}<br/>
                        Method: {paymentResult.paymentMethod}<br/>
                        Time: {new Date(paymentResult.timestamp).toLocaleTimeString()}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="text-6xl mb-4">❌</div>
                    <h3 className="text-xl font-bold text-red-600 mb-2">Payment Failed</h3>
                    <p className="text-gray-600 mb-4">{paymentResult.error}</p>
                    <button
                      onClick={() => {
                        setPaymentResult(null);
                        setPaymentProcessing(false);
                      }}
                      className="w-full rounded-xl bg-[#173d32] px-4 py-3 font-semibold text-white hover:bg-[#10291f]"
                    >
                      Try Again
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

      {/* Barcode Scanner - Using Dual Scanner Mode */}
      {showBarcodeScanner && (
        <DualScannerInterface
          inventoryProducts={products}
          onBarcodeScanned={(barcode) => {
            if (handleBarcodeScanned(barcode)) setShowBarcodeScanner(false);
          }}
          onClose={() => setShowBarcodeScanner(false)}
        />
      )}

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
            
            toast.success('🎉 Transaction completed! Ready for next customer.');
          }}
        />
      )}

      {/* IcanEra wallet payment */}
      {showIcanReceiveModal && (
        <CashierReceiveIcanModal
          isOpen={showIcanReceiveModal}
          onClose={() => setShowIcanReceiveModal(false)}
          userId={cashierProfile?.user_id}
          supermarketId={cashierProfile?.supermarket_id}
          merchantName="SupermartKera"
          amountUGX={currentTransaction.total}
          orderDescription={`Supermarket purchase - ${currentTransaction.items.length} items`}
          onPaymentReceived={(paymentData) => handleConfirmedIcanPayment(paymentData, { id: 'icanera_wallet', name: 'IcanEra Wallet' })}
        />
      )}

      {/* IcanEra digital card (scan the card QR and approve with PIN) */}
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
          onPaymentReceived={(paymentData) => handleConfirmedIcanPayment(paymentData, { id: 'icanera_wallet', name: 'IcanEra Wallet' })}
        />
      )}

      {/* Mobile Money, cards, and other Flutterwave payment channels */}
      {showMobileCardModal && (
        <CashierIcanMobileCardModal
          isOpen={showMobileCardModal}
          onClose={() => setShowMobileCardModal(false)}
          supermarketId={cashierProfile?.supermarket_id}
          merchantName="SupermartKera"
          amountUGX={currentTransaction.total}
          orderDescription={`Supermarket purchase - ${currentTransaction.items.length} items`}
          onPaymentReceived={(paymentData) => handleConfirmedIcanPayment(paymentData, { id: MOBILE_CARD_METHOD_ID, name: MOBILE_CARD_METHOD_NAME })}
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

              {/* POS Quick Search */}
              <div className="flex items-center justify-between border-b pb-4">
                <div className="flex items-center gap-3">
                  <FiSearch className="h-5 w-5 text-gray-600" aria-hidden="true" />
                  <div>
                    <h3 className="font-semibold text-gray-900">POS Quick Search</h3>
                    <p className="text-sm text-gray-600">Press Ctrl+F or ⌘F to jump to product search.</p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settingsForm.quickSearchShortcut}
                  aria-label="Enable POS quick search keyboard shortcut"
                  onClick={() => setSettingsForm((current) => ({ ...current, quickSearchShortcut: !current.quickSearchShortcut }))}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${settingsForm.quickSearchShortcut ? 'bg-red-600' : 'bg-gray-300'}`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${settingsForm.quickSearchShortcut ? 'translate-x-6' : 'translate-x-1'}`}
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

              <div className="rounded-xl border border-cyan-200 bg-cyan-50 p-4">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <FiServer className="mt-1 h-5 w-5 shrink-0 text-cyan-800" />
                    <div>
                      <h3 className="font-semibold text-gray-900">Optional offline business server</h3>
                      <p className="mt-1 text-sm leading-5 text-gray-600">Manage a local server for your business and its cloud sync pairing.</p>
                    </div>
                  </div>
                  <button type="button" onClick={() => navigate('/business-local-server?returnTo=%2Fcashier-portal')} className="shrink-0 rounded-lg bg-cyan-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-cyan-800">
                    Open server settings
                  </button>
                </div>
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


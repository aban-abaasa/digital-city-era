import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'react-toastify';
import { supabase as sharedSupabase, supabaseConfig } from '../services/supabase';
import { listLocalCatalog } from '../services/localInventoryService';
import inventoryService from '../services/inventorySupabaseService';
import { calculateTaxTotals, getTaxTreatmentLabel } from '../utils/taxPricing';
import ReceiptModal from '../components/ReceiptModal';
import DualScannerInterface from '../components/DualScannerInterface';
import SupplierOrderManagement from '../components/SupplierOrderManagement';
import useSupermarketBranding from '../hooks/useSupermarketBranding';
import {
  FiSearch,
  FiPlus,
  FiMinus,
  FiTrash2,
  FiShoppingCart,
  FiUser,
  FiCreditCard,
  FiCheck,
  FiCamera,
  FiStar,
  FiGift,
  FiZap,
  FiTrendingUp,
  FiClock,
  FiMic,
  FiWifi,
  FiSmartphone,
  FiDollarSign,
  FiPercent,
  FiAward,
  FiHeart,
  FiTarget,
  FiRefreshCw,
  FiSettings,
  FiBarChart2,
  FiMapPin,
  FiCalendar,
  FiPrinter,
  FiX,
  FiVolume2,
  FiPackage,
  FiFileText,
  FiTruck,
  FiServer
} from 'react-icons/fi';
import { useBackLayer } from '../hooks/useBackLayer';
import {
  getCachedAuthUserId,
  getCachedIdentity,
  getPosDraftKey,
  loadPosDraft,
  savePosDraft,
  clearPosDraft,
} from '../services/posOfflineCache';
import { getLocalStaffSession } from '../services/localBusinessStaffService';
import {
  commitLocalCashSale,
  syncPendingLocalCashSales,
} from '../services/localCashSaleQueue';

const POS = () => {
  const navigate = useNavigate();
  const [storeTaxIncluded, setStoreTaxIncluded] = useState(true);
  const [storeVatEnabled, setStoreVatEnabled] = useState(false);
  const [storeVatRate, setStoreVatRate] = useState(18);

  useEffect(() => {
    let active = true;
    inventoryService.getCurrentSupermarketId().then(async (storeId) => {
      if (!storeId) return;
      const { data } = await supabase.from('supermarkets')
        .select('tax_included, vat_enabled, vat_rate')
        .eq('id', storeId)
        .maybeSingle();
      if (active && data) {
        setStoreTaxIncluded(data.tax_included !== false);
        setStoreVatEnabled(data.vat_enabled === true);
        setStoreVatRate(Number(data.vat_rate) || 18);
      }
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const branding = useSupermarketBranding();
  const storeName = branding?.name || 'Your Supermarket';

  // Every portal, including this legacy POS route, must use the shared
  // resilient client so it receives the same cache, circuit, and outbox
  // behavior instead of silently talking to an old hardcoded project.
  const supabase = sharedSupabase;

  // Core state
  const [products, setProducts] = useState([]);
  const [cart, setCart] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [categories, setCategories] = useState([]);
  
  // Customer & Loyalty
  const [customer, setCustomer] = useState(null);
  const [customerPhone, setCustomerPhone] = useState('');
  const [loyaltyPoints, setLoyaltyPoints] = useState(0);
  
  // Payment & Creative Features
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [loading, setLoading] = useState(false);
  const [amountReceived, setAmountReceived] = useState('');
  const posDraftKey = getPosDraftKey({
    scope: supabaseConfig.localBusinessServer ? 'local-pos' : 'cloud-pos',
    businessId: supabaseConfig.localBusinessServer
      ? supabaseConfig.businessId
      : getCachedIdentity()?.supermarketId,
    userId: supabaseConfig.localBusinessServer
      ? getLocalStaffSession()?.user?.id
      : (getCachedAuthUserId() || getCachedIdentity()?.userId),
  });
  const posDraftHydratedRef = useRef(false);
  const [posRefreshing, setPosRefreshing] = useState(false);
  
  // UI Enhancement Features
  const [currentTime, setCurrentTime] = useState(new Date());
  const [todaysSales, setTodaysSales] = useState(0);
  const [dailyTarget, setDailyTarget] = useState(500000); // UGX 500k target
  const [quickItems, setQuickItems] = useState([]);
  const [recentSales, setRecentSales] = useState([]);
  const [showReceipt, setShowReceipt] = useState(false);
  const [lastSale, setLastSale] = useState(null);
  const [theme, setTheme] = useState('vibrant'); // vibrant, minimal, dark
  const [soundEnabled, setSoundEnabled] = useState(true);
  
  // Creative Features
  const [cashierMood, setCashierMood] = useState('happy'); // happy, focused, energetic
  const [customerSatisfaction, setCustomerSatisfaction] = useState(95);
  const [peakHours, setPeakHours] = useState([9, 12, 17, 19]); // Rush hours
  const [weatherWidget, setWeatherWidget] = useState('sunny');
  const [celebrations, setCelebrations] = useState([]);
  
  // Barcode Scanner State
  const [showBarcodeScanner, setShowBarcodeScanner] = useState(false);
  const [barcodeInput, setBarcodeInput] = useState('');
  const [lastScannedProduct, setLastScannedProduct] = useState(null);
  
  // Search Tab State
  const [showSearchTab, setShowSearchTab] = useState(false);
  const [searchFilters, setSearchFilters] = useState({
    name: '',
    category: '',
    minPrice: '',
    maxPrice: '',
    stockStatus: 'all' // all, in-stock, low-stock, out-of-stock
  });
  const [searchResults, setSearchResults] = useState([]);
  
  // Refs
  const audioRef = useRef(null);
  const barcodeRef = useRef(null);
  
  // Supplier Order Management
  const [showOrderManagement, setShowOrderManagement] = useState(false);
  useBackLayer(showOrderManagement, () => setShowOrderManagement(false));
  useBackLayer(showSearchTab, () => setShowSearchTab(false));

  // Keep the active POS cart durable across browser refreshes and temporary
  // server outages. The cache service also writes a synchronous mirror.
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
        if (draft?.cart && Array.isArray(draft.cart) && draft.cart.length) {
          setCart(draft.cart);
          if (draft.customer) setCustomer(draft.customer);
          if (typeof draft.customerPhone === 'string') setCustomerPhone(draft.customerPhone);
          if (typeof draft.amountReceived === 'string') setAmountReceived(draft.amountReceived);
          if (draft.paymentMethod) setPaymentMethod(draft.paymentMethod);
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
    if (!cart.length) {
      clearPosDraft(posDraftKey).catch((error) => console.warn('[POS draft] clear failed:', error));
      return;
    }
    savePosDraft(posDraftKey, {
      cart,
      customer,
      customerPhone,
      amountReceived,
      paymentMethod,
    }).catch((error) => console.warn('[POS draft] save failed:', error));
  }, [posDraftKey, cart, customer, customerPhone, amountReceived, paymentMethod]);

  useEffect(() => {
    fetchProducts();
    fetchCategories();
    fetchTodaysSales();
    generateQuickItems();
    
    // Live clock
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    
    // Check for celebrations
    checkForCelebrations();
    
    return () => clearInterval(timer);
  }, []);

  // Auto-focus barcode scanner
  useEffect(() => {
    // DualScannerInterface handles its own focus management
  }, []);

  // Dynamic mood changes based on sales performance
  useEffect(() => {
    const progress = (todaysSales / dailyTarget) * 100;
    if (progress >= 100) setCashierMood('energetic');
    else if (progress >= 70) setCashierMood('happy');
    else setCashierMood('focused');
  }, [todaysSales, dailyTarget]);

  // Handle advanced product search
  useEffect(() => {
    if (!showSearchTab) return;
    
    let results = [...products];
    
    // Filter by name
    if (searchFilters.name.trim()) {
      results = results.filter(p =>
        p.name.toLowerCase().includes(searchFilters.name.toLowerCase()) ||
        p.sku?.toLowerCase().includes(searchFilters.name.toLowerCase())
      );
    }
    
    // Filter by category
    if (searchFilters.category) {
      results = results.filter(p => p.category_id === searchFilters.category);
    }
    
    // Filter by price range
    if (searchFilters.minPrice) {
      results = results.filter(p => p.price >= parseFloat(searchFilters.minPrice));
    }
    if (searchFilters.maxPrice) {
      results = results.filter(p => p.price <= parseFloat(searchFilters.maxPrice));
    }
    
    // Filter by stock status
    if (searchFilters.stockStatus !== 'all') {
      results = results.filter(p => {
        const stock = p.stock || 0;
        if (searchFilters.stockStatus === 'in-stock') return stock > 10;
        if (searchFilters.stockStatus === 'low-stock') return stock > 0 && stock <= 10;
        if (searchFilters.stockStatus === 'out-of-stock') return stock === 0;
        return true;
      });
    }
    
    // Filter to active products only
    results = results.filter(p => p.isActive);
    
    setSearchResults(results);
  }, [showSearchTab, searchFilters, products]);

  // Dynamic mood changes based on sales performance
  useEffect(() => {
    const progress = (todaysSales / dailyTarget) * 100;
    if (progress >= 100) setCashierMood('energetic');
    else if (progress >= 70) setCashierMood('happy');
    else setCashierMood('focused');
  }, [todaysSales, dailyTarget]);

  // Real-time subscription to products table
  useEffect(() => {
    // Initial fetch
    fetchProducts();

    // Lite omits Supabase Realtime to stay within its memory limit. Poll the
    // local catalog and refresh when the network returns or this tab is shown.
    if (supabaseConfig.localBusinessServer && supabaseConfig.localServerEdition === 'lite') {
      const refreshCatalog = () => {
        if (document.visibilityState === 'visible') fetchProducts({ silent: true });
      };
      const refreshWhenVisible = () => {
        if (document.visibilityState === 'visible') refreshCatalog();
      };
      const refreshTimer = window.setInterval(refreshCatalog, 15000);
      window.addEventListener('online', refreshCatalog);
      document.addEventListener('visibilitychange', refreshWhenVisible);

      return () => {
        window.clearInterval(refreshTimer);
        window.removeEventListener('online', refreshCatalog);
        document.removeEventListener('visibilitychange', refreshWhenVisible);
      };
    }

    // Subscribe to product changes
    const subscription = supabase
      .channel('products_realtime')
      .on(
        'postgres_changes',
        {
          event: '*', // Listen to all events: INSERT, UPDATE, DELETE
          schema: 'public',
          table: supabaseConfig.localBusinessServer ? 'business_local_catalog' : 'products',
          ...(supabaseConfig.localBusinessServer && supabaseConfig.businessId
            ? { filter: `business_id=eq.${supabaseConfig.businessId}` }
            : {})
        },
        (payload) => {
          console.log('🔄 Real-time product update:', payload);
          
          if (payload.eventType === 'INSERT' || payload.eventType === 'DELETE') {
            // New product added - refresh the products list
            console.log('🆕 New product detected:', payload.new.name);
            fetchProducts();
          } else if (payload.eventType === 'UPDATE') {
            // Product updated - refresh the products list
            console.log('📝 Product updated:', payload.new.name);
            fetchProducts();
          }
        }
      )
      .subscribe();

    // Cleanup subscription on unmount
    return () => {
      if (subscription) {
        supabase.removeChannel(subscription);
      }
    };
  }, []);

  const fetchProducts = async ({ silent = false } = {}) => {
    try {
      if (supabaseConfig.localBusinessServer) {
        if (supabaseConfig.businessType !== 'supermarket' || !supabaseConfig.businessId) {
          setProducts([]);
          return;
        }

        const data = await listLocalCatalog({ businessId: supabaseConfig.businessId });

        setProducts((data || []).map((product) => ({
          _id: product.product_id,
          id: product.product_id,
          name: product.name,
          price: Number(product.price ?? product.selling_price) || 0,
          selling_price: Number(product.selling_price) || 0,
          tax_rate: Number(product.tax_rate) || 0,
          barcode: product.barcode,
          sku: product.sku,
          stock: Number(product.current_stock) || 0,
          minimum_stock: 0,
          maximum_stock: 1000,
          category_id: product.category_id,
          isActive: product.is_active,
          inventoryStatus: 'available',
          sourcePortal: 'Business Local Server',
          source: 'business_local_server',
        })));
        return;
      }

      // OPTIMIZED: Load products and inventory in parallel
      const [productsResult, inventoryResult] = await Promise.all([
        // Load products with timeout
        Promise.race([
          supabase
            .from('products')
          .select('id, name, price, selling_price, cost_price, tax_rate, tax_included, barcode, sku, category_id, is_active')
            .eq('is_active', true)
            .limit(100),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Timeout')), 2000)
          )
        ]).catch(err => ({ data: [], error: err })),
        
        // Load inventory data with timeout
        Promise.race([
          supabase
            .from('inventory')
            .select('product_id, current_stock'),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Timeout')), 2000)
          )
        ]).catch(err => ({ data: [], error: err }))
      ]);

      // Create stock map from inventory
      const stockMap = {};
      if (productsResult.data) {
        (inventoryResult.data || []).forEach(inv => {
          stockMap[inv.product_id] = inv.current_stock;
        });
      }

      // Transform products with stock data
      const allProducts = ((productsResult.data || []).map(product => ({
        _id: product.id,
        id: product.id,
        name: product.name,
        price: product.price || product.selling_price || 0,
        selling_price: product.selling_price,
        cost_price: product.cost_price,
        tax_rate: product.tax_rate ?? 0,
        tax_included: product.tax_included,
        barcode: product.barcode,
        sku: product.sku,
        stock: stockMap[product.id] || 0, // Get from inventory map
        minimum_stock: 0,
        maximum_stock: 1000,
        category_id: product.category_id,
        isActive: product.is_active,
        inventoryStatus: 'available',
        sourcePortal: 'Admin Portal',
        source: 'admin'
      }))).sort((a, b) => a.name.localeCompare(b.name));

      setProducts(allProducts);
      console.log(`✅ Products loaded: ${allProducts.length}, Stock data available for ${Object.keys(stockMap).length} items`);
      
    } catch (error) {
      if (silent && supabaseConfig.localBusinessServer) return;
      console.error('❌ Failed to fetch products:', error);
      if (!silent || !supabaseConfig.localBusinessServer) {
        toast.error('Failed to load products');
        if (!supabaseConfig.localBusinessServer) setProducts([]);
      }
    }
  };

  const refreshPosSafely = async () => {
    if (posRefreshing) return;
    setPosRefreshing(true);
    try {
      if (supabaseConfig.localBusinessServer) await syncPendingLocalCashSales({ quiet: true });
      await fetchProducts();
      toast.success('POS refreshed. The current basket was kept safe.', { autoClose: 3500 });
    } catch (error) {
      toast.warning(`POS stayed safe, but refresh could not finish: ${error.message || 'server unavailable'}`);
    } finally {
      setPosRefreshing(false);
    }
  };

  const fetchCategories = async () => {
    try {
      const response = await axios.get('/api/products/categories/list');
      setCategories(response.data.categories || []);
    } catch (error) {
      console.error('Failed to fetch categories:', error);
      setCategories([]);
    }
  };

  const fetchTodaysSales = async () => {
    try {
      const today = new Date().toISOString().split('T')[0];
      const response = await axios.get(`/api/sales/stats/daily?date=${today}`);
      setTodaysSales(response.data.totalSales || 0);
    } catch (error) {
      console.error('Failed to fetch daily stats:', error);
    }
  };

  const generateQuickItems = () => {
    // Most sold items based on category or frequent purchases
    const quick = [
      { name: 'Bread', price: 2500, icon: '🍞' },
      { name: 'Milk', price: 3500, icon: '🥛' },
      { name: 'Sugar', price: 4500, icon: '🍯' },
      { name: 'Salt', price: 1500, icon: '🧂' },
      { name: 'Tea', price: 5000, icon: '🍵' },
      { name: 'Rice', price: 8000, icon: '🍚' }
    ];
    setQuickItems(quick);
  };

  const checkForCelebrations = () => {
    const today = new Date();
    const celebrations = [];
    
    // Check for special occasions
    if (today.getDate() === 1) celebrations.push('🎉 New Month Goals!');
    if (today.getDay() === 1) celebrations.push('💪 Monday Motivation!');
    if (today.getDay() === 5) celebrations.push('🎊 Friday Energy!');
    if (today.getHours() === 12) celebrations.push('🍽️ Lunch Rush Time!');
    
    setCelebrations(celebrations);
  };

  const playSound = (type) => {
    if (!soundEnabled) return;
    // In a real app, you'd play actual sounds
    console.log(`🔊 Playing ${type} sound`);
  };

  const formatCurrency = (amount) => {
    return new Intl.NumberFormat('en-UG', {
      style: 'currency',
      currency: 'UGX',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(amount);
  };

  const searchCustomer = async () => {
    if (!customerPhone.trim()) return;

    try {
      const response = await axios.get(`/api/customers/search/phone/${customerPhone}`);
      setCustomer(response.data.customer);
      setLoyaltyPoints(response.data.customer.loyaltyPoints || 0);
      playSound('customer_found');
      toast.success(`🎉 Welcome back, ${response.data.customer.firstName}! You have ${response.data.customer.loyaltyPoints || 0} loyalty points!`);
    } catch (error) {
      setCustomer(null);
      toast.error('👤 Customer not found - New customer?');
    }
  };

  const searchByBarcode = (barcode) => {
    const code = String(barcode || '').trim().toLowerCase();
    if (!code) return false;

    const product = products.find((item) =>
      [item.barcode, item.sku, item._id, item.id]
        .some((value) => String(value || '').trim().toLowerCase() === code)
    );

    if (!product) {
      playSound('error');
      toast.error(`Product not found for barcode ${barcode}`, { autoClose: 2500 });
      return false;
    }

    addToCart(product);
    setLastScannedProduct(product);
    playSound('scan_success');
    return true;
  };

  const handleBarcodeScanned = (barcode) => searchByBarcode(barcode);

  const submitBarcode = () => {
    if (searchByBarcode(barcodeInput)) setBarcodeInput('');
    barcodeRef.current?.focus();
  };

  const addQuickItem = (quickItem) => {
    // Find product by name or create a quick sale item
    const existingProduct = products.find(p => 
      p.name.toLowerCase().includes(quickItem.name.toLowerCase())
    );
    
    if (existingProduct) {
      addToCart(existingProduct);
    } else {
      // Create temporary quick item
      const quickProduct = {
        _id: `quick_${Date.now()}`,
        name: quickItem.name,
        price: quickItem.price,
        stock: 999,
        sku: `QUICK_${quickItem.name.toUpperCase()}`
      };
      addToCart(quickProduct);
    }
  };

  const addToCart = (product) => {
    if (product.stock <= 0) {
      playSound('error');
      toast.error('Product out of stock');
      return;
    }

    let addedNewItem = false;
    setCart((currentCart) => {
      const existingItem = currentCart.find((item) => item.productId === product._id);
      if (existingItem) {
        if (existingItem.quantity >= product.stock) {
          toast.error('Not enough stock available');
          return currentCart;
        }
        return currentCart.map((item) => item.productId === product._id
          ? { ...item, quantity: item.quantity + 1 }
          : item
        );
      }
      addedNewItem = true;
      return [...currentCart, {
        productId: product._id,
        name: product.name,
        price: product.price,
        tax_rate: product.tax_rate,
        tax_included: product.tax_included,
        quantity: 1,
        stock: product.stock,
        addedAt: new Date(),
        emoji: getProductEmoji(product.category)
      }];
    });
    if (addedNewItem) toast.success(`${product.name} added to cart!`);
    playSound('add_to_cart');
  };

  const getProductEmoji = (category) => {
    const emojiMap = {
      'Beverages': '🥤',
      'Dairy': '🥛',
      'Meat': '🥩',
      'Fruits': '🍎',
      'Vegetables': '🥬',
      'Bakery': '🍞',
      'Snacks': '🍿',
      'Cleaning': '🧽',
      'Personal Care': '🧴',
      'default': '📦'
    };
    return emojiMap[category] || emojiMap['default'];
  };

  const updateCartQuantity = (productId, newQuantity) => {
    if (newQuantity <= 0) {
      removeFromCart(productId);
      return;
    }

    const product = (products || []).find(p => p._id === productId);
    if (product && newQuantity > product.stock) {
      toast.error('Not enough stock available');
      return;
    }

    setCart((cart || []).map(item =>
      item.productId === productId
        ? { ...item, quantity: newQuantity }
        : item
    ));
  };

  const removeFromCart = (productId) => {
    setCart((cart || []).filter(item => item.productId !== productId));
  };

  const clearCart = () => {
    setCart([]);
    setCustomer(null);
    setCustomerPhone('');
  };

  const calculateSubtotal = () => {
    return (cart || []).reduce((sum, item) => sum + (item.price * item.quantity), 0);
  };

  const taxOptions = { vatEnabled: storeVatEnabled, vatRate: storeVatRate };

  const calculateTax = () => {
    return calculateTaxTotals(cart, storeTaxIncluded, taxOptions).tax;
  };

  const calculateLoyaltyDiscount = () => {
    if (!customer) return 0;
    const points = customer.loyaltyPoints || 0;
    if (points >= 1000) return calculateSubtotal() * 0.1; // 10% for 1000+ points
    if (points >= 500) return calculateSubtotal() * 0.05; // 5% for 500+ points
    return 0;
  };

  const calculateTotal = () => {
    const discount = calculateLoyaltyDiscount();
    return calculateTaxTotals(cart, storeTaxIncluded, taxOptions).total - discount;
  };

  const getChange = () => {
    const received = parseFloat(amountReceived) || 0;
    return Math.max(0, received - calculateTotal());
  };

  const getSalesProgress = () => {
    return Math.min(100, (todaysSales / dailyTarget) * 100);
  };

  const getMoodEmoji = () => {
    const moods = {
      happy: '😊',
      focused: '🎯', 
      energetic: '⚡'
    };
    return moods[cashierMood] || '😊';
  };

  const resetSearchFilters = () => {
    setSearchFilters({
      name: '',
      category: '',
      minPrice: '',
      maxPrice: '',
      stockStatus: 'all'
    });
  };

  const processSale = async () => {
    if ((cart || []).length === 0) {
      playSound('error');
      toast.error('🛒 Cart is empty! Add some items first.');
      return;
    }

    const amountDue = supabaseConfig.localBusinessServer
      ? calculateTaxTotals(cart, storeTaxIncluded, taxOptions).total
      : calculateTotal();
    if (paymentMethod === 'cash' && parseFloat(amountReceived) < amountDue) {
      playSound('error');
      toast.error('💰 Insufficient payment amount!');
      return;
    }

    setLoading(true);
    if (supabaseConfig.localBusinessServer) {
      try {
        if (paymentMethod !== 'cash') throw new Error('This business server currently accepts cash sales only.');
        const staff = getLocalStaffSession()?.user;
        const subtotal = calculateTaxTotals(cart, storeTaxIncluded, taxOptions).subtotal;
        const tax = calculateTax();
        // The local cash RPC validates the catalog total and does not apply
        // the cloud-only loyalty discount path.
        const total = calculateTaxTotals(cart, storeTaxIncluded, taxOptions).total;
        const amountPaid = Number(amountReceived);
        const clientTransactionId = `POS-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        const soldAt = new Date().toISOString();
        const items = cart.map((item) => ({
          ...item,
          id: item.productId,
          product_id: item.productId,
          selling_price: Number(item.price),
          tax_included: item.tax_included ?? storeTaxIncluded,
        }));
        const localSale = {
          items,
          subtotal,
          tax,
          taxIncluded: storeTaxIncluded,
          total,
          paymentMethod: { id: 'cash_ugx', name: 'Cash (UGX)' },
          paymentReference: clientTransactionId,
          amountPaid,
          changeGiven: Math.max(0, amountPaid - total),
          customer: customer || { name: 'Walk-in Customer' },
          cashier: { name: staff?.name || staff?.full_name || 'Local Cashier' },
          register: 'Local Till',
          location: 'Business LAN',
          clientTransactionId,
          soldAt,
        };
        const commit = await commitLocalCashSale(localSale);
        const pending = commit.status !== 'saved';
        const saved = pending ? null : commit.sale;
        const saleWithDetails = {
          ...(saved || {}),
          ...localSale,
          items: cart,
          receiptNumber: saved?.receiptNumber || `PENDING-${clientTransactionId}`,
          transactionId: saved?.transactionId || clientTransactionId,
          change: saved?.changeGiven ?? localSale.changeGiven,
          pendingLocalServer: pending,
          receipt: {
            items: cart,
            subtotal: Number(saved?.subtotal) || subtotal,
            tax: Number(saved?.tax) || tax,
            total: Number(saved?.total) || total,
            cashier: saved?.cashier || localSale.cashier.name,
            register: saved?.register || localSale.register,
            location: localSale.location,
          },
        };
        setLastSale(saleWithDetails);
        setTodaysSales((value) => value + total);
        setShowReceipt(true);
        setProducts((current) => current.map((product) => {
          const sold = items
            .filter((item) => String(item.product_id) === String(product.id))
            .reduce((sum, item) => sum + Number(item.quantity || 0), 0);
          return sold ? { ...product, stock: Math.max(0, Number(product.stock || 0) - sold) } : product;
        }));
        clearCart();
        if (pending) {
          toast.success('Sale saved on this till. It will sync to the local server automatically.');
        } else {
          toast.success(`Sale completed successfully. Receipt: ${saved.receiptNumber}`);
        }
      } catch (error) {
        // If IndexedDB itself fails, retain the basket so the cashier can try
        // again; never claim that cash was safely recorded without a durable
        // local copy.
        playSound('error');
        toast.error(`Sale kept in the basket: ${error.message || 'local storage is unavailable'}`);
      } finally {
        setLoading(false);
      }
      return;
    }

    try {
      const saleData = {
        items: (cart || []).map(item => ({
          productId: item.productId,
          quantity: item.quantity,
          price: item.price
        })),
        customerId: customer?._id,
        paymentMethod,
        subtotal: calculateTaxTotals(cart, storeTaxIncluded, taxOptions).subtotal,
        tax: calculateTax(),
        discount: calculateLoyaltyDiscount(),
        total: calculateTotal(),
        loyaltyPointsEarned: Math.floor(calculateTotal() / 1000), // 1 point per 1000 UGX
        notes: customer ? `Customer: ${customer.firstName} ${customer.lastName}` : '',
      };

      const response = await axios.post('/api/sales', saleData);
      
      // Update today's sales
      setTodaysSales(prev => prev + calculateTotal());
      
      // Set last sale for receipt
      const saleWithDetails = {
        ...response.data.sale,
        items: cart,
        change: getChange(),
        customer: customer,
        paymentMethod: paymentMethod,
        subtotal: calculateSubtotal(),
        tax: calculateTax(),
        discount: calculateLoyaltyDiscount(),
        total: calculateTotal(),
        loyaltyPointsEarned: saleData.loyaltyPointsEarned
      };
      
      setLastSale(saleWithDetails);
      
      playSound('sale_complete');
      toast.success(`🎉 Sale completed successfully! ${saleData.loyaltyPointsEarned} points earned!`);
      
      setShowReceipt(true);
      clearCart();
      
    } catch (error) {
      playSound('error');
      toast.error(error.response?.data?.message || 'Failed to process sale');
    } finally {
      setLoading(false);
    }
  };

  const filteredProducts = (products || []).filter(product => {
    const matchesSearch = (product.name?.toLowerCase() || '').includes(searchTerm.toLowerCase()) ||
                         (product.sku?.toLowerCase() || '').includes(searchTerm.toLowerCase());
    const matchesCategory = !selectedCategory || product.category === selectedCategory;
    return matchesSearch && matchesCategory && product.isActive;
  });

  return (
    <div className="h-screen flex bg-gradient-to-br from-purple-50 via-pink-50 to-blue-50">
      {/* Product Selection */}
      <div className="flex-1 flex flex-col">
        {/* Creative Header */}
        <div className="bg-gradient-to-r from-purple-600 via-pink-600 to-blue-600 shadow-xl">
          <div className="p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-4">
                <div className="bg-white/20 p-3 rounded-xl backdrop-blur-sm">
                  <FiShoppingCart className="h-8 w-8 text-white" />
                </div>
                <div>
                  <h1 className="text-3xl font-bold text-white flex items-center">
                    🇺🇬 {storeName} POS {getMoodEmoji()}
                  </h1>
                  <p className="text-purple-100">Smart Point of Sale • {currentTime.toLocaleTimeString()}</p>
                </div>
              </div>
              
              {/* Live Dashboard */}
              <div className="flex items-center space-x-6 text-white">
                <div className="text-center">
                  <p className="text-sm text-purple-100">Today's Sales</p>
                  <p className="text-2xl font-bold">{formatCurrency(todaysSales)}</p>
                  <div className="w-16 bg-white/20 rounded-full h-2 mt-1">
                    <div 
                      className="bg-yellow-400 h-2 rounded-full transition-all duration-500"
                      style={{ width: `${getSalesProgress()}%` }}
                    ></div>
                  </div>
                </div>
                <div className="text-center">
                  <p className="text-sm text-purple-100">Cart Total</p>
                  <p className="text-2xl font-bold text-yellow-300">{formatCurrency(calculateTotal())}</p>
                  <p className="text-xs text-purple-200">
                    {(cart || []).reduce((sum, item) => sum + item.quantity, 0)} items
                  </p>
                </div>
                <div className="text-center">
                  <p className="text-sm text-purple-100">Satisfaction</p>
                  <p className="text-xl font-bold text-green-300 flex items-center">
                    <FiHeart className="h-4 w-4 mr-1" />
                    {customerSatisfaction}%
                  </p>
                </div>
              </div>
            </div>

            {/* Celebrations Bar */}
            {celebrations.length > 0 && (
              <div className="mt-4 bg-white/10 backdrop-blur-sm rounded-lg p-3">
                <div className="flex items-center space-x-4 text-white animate-pulse">
                  <FiStar className="h-5 w-5 text-yellow-300" />
                  {celebrations.map((celebration, index) => (
                    <span key={index} className="text-sm font-medium">{celebration}</span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Enhanced Search & Quick Actions */}
        <div className="bg-white border-b border-gray-200 p-6">
          <div className="flex items-center space-x-4 mb-4">
            {/* Search Bar */}
            <div className="flex-1 relative">
              <FiSearch className="absolute left-4 top-1/2 transform -translate-y-1/2 text-gray-400 h-5 w-5" />
              <input
                type="text"
                placeholder="🔍 Search products, SKU, or scan barcode..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-12 pr-4 py-3 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-purple-500 focus:border-purple-500 text-lg bg-gray-50"
              />
            </div>

            {/* Category Filter */}
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="px-4 py-3 border-2 border-gray-300 rounded-xl bg-white focus:ring-2 focus:ring-purple-500 focus:border-purple-500 text-lg min-w-48"
            >
              <option value="">🏪 All Categories</option>
              {(categories || []).map(category => (
                <option key={category} value={category}>
                  {getProductEmoji(category)} {category}
                </option>
              ))}
            </select>

            {/* Scan */}
            <button
              onClick={() => setShowBarcodeScanner((value) => !value)}
              className="relative px-6 py-3 rounded-xl font-bold transition-all flex items-center space-x-2 bg-gradient-to-r from-green-600 via-blue-600 to-purple-600 text-white shadow-xl transform hover:scale-105 hover:shadow-2xl animate-pulse"
            >
              <div className="relative">
                <FiCamera className="h-6 w-6" />
                <div className="absolute -top-1 -right-1 w-3 h-3 bg-green-400 rounded-full border-2 border-white animate-ping"></div>
              </div>
              <div className="flex flex-col items-start">
                <span className="text-sm font-bold">Scan</span>
                <span className="text-xs opacity-80">Camera or barcode gun</span>
              </div>
              <div className="absolute inset-0 bg-gradient-to-r from-yellow-400/20 to-orange-400/20 rounded-xl animate-pulse"></div>
            </button>

            {/* Product Search Tab */}
            <button
              onClick={() => setShowSearchTab(!showSearchTab)}
              className="relative px-6 py-3 rounded-xl font-bold transition-all flex items-center space-x-2 bg-gradient-to-r from-indigo-600 via-blue-600 to-cyan-600 text-white shadow-xl transform hover:scale-105 hover:shadow-2xl"
            >
              <FiSearch className="h-6 w-6" />
              <div className="flex flex-col items-start">
                <span className="text-sm font-bold">🔍 Search Products</span>
                <span className="text-xs opacity-80">Advanced Filter</span>
              </div>
              {showSearchTab && (
                <div className="absolute inset-0 bg-gradient-to-r from-yellow-400/20 to-orange-400/20 rounded-xl"></div>
              )}
            </button>

            {/* Receipt History */}
            <button
              onClick={() => lastSale && setShowReceipt(true)}
              disabled={!lastSale}
              className={`px-4 py-3 rounded-xl transition-all ${
                lastSale 
                  ? 'bg-orange-100 text-orange-700 hover:bg-orange-200' 
                  : 'bg-gray-100 text-gray-400 cursor-not-allowed'
              }`}
              title="View Last Receipt"
            >
              <FiFileText className="h-6 w-6" />
            </button>

            <button
              type="button"
              onClick={refreshPosSafely}
              disabled={posRefreshing}
              className="rounded-xl bg-emerald-100 px-4 py-3 text-emerald-800 transition-all hover:bg-emerald-200 disabled:cursor-wait disabled:opacity-60"
              aria-label="Refresh POS safely"
              title="Refresh products and sync pending sales without clearing the basket"
            >
              <FiRefreshCw className={`h-6 w-6 ${posRefreshing ? 'animate-spin' : ''}`} />
            </button>

            {/* Settings */}
            <button
              onClick={() => setSoundEnabled(!soundEnabled)}
              className={`px-4 py-3 rounded-xl transition-all ${
                soundEnabled ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-500'
              }`}
            >
              <FiVolume2 className="h-6 w-6" />
            </button>

            <button
              type="button"
              onClick={() => navigate('/business-local-server?returnTo=%2Fpos')}
              className="px-4 py-3 rounded-xl bg-cyan-100 text-cyan-800 transition-all hover:bg-cyan-200"
              aria-label="Open offline business server settings"
              title="Offline business server settings"
            >
              <FiServer className="h-6 w-6" />
            </button>
          </div>


          {/* Quick Items Bar */}
          <div className="mt-4">
            <p className="text-sm font-bold text-gray-600 mb-2">⚡ Quick Add:</p>
            <div className="flex space-x-2 overflow-x-auto">
              {quickItems.map((item, index) => (
                <button
                  key={index}
                  onClick={() => addQuickItem(item)}
                  className="flex-shrink-0 bg-gradient-to-r from-yellow-400 to-orange-500 text-white px-4 py-2 rounded-xl font-bold hover:from-yellow-500 hover:to-orange-600 transition-all transform hover:scale-105 shadow-lg"
                >
                  {item.icon} {item.name}
                  <span className="block text-xs">{formatCurrency(item.price)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* POS Inventory Header with Orders Button */}
        <div className="bg-gradient-to-r from-green-600 to-teal-600 text-white p-6 flex items-center justify-between shadow-lg">
          <div>
            <h2 className="text-2xl font-bold flex items-center mb-1">
              🛒 POS Inventory
            </h2>
            <p className="text-green-100 text-sm">Products available for sale in POS system</p>
          </div>
          <div className="flex items-center space-x-3">
            <span className="text-3xl font-bold text-green-100">{filteredProducts.length}</span>
            <span className="text-green-100 font-semibold">Products</span>
            {/* Commented out Add Product button - Manager portal orders disabled
            <button
              onClick={() => setShowOrderManagement(true)}
              className="ml-6 px-6 py-3 rounded-xl transition-all bg-gradient-to-r from-orange-500 to-red-600 text-white hover:from-orange-600 hover:to-red-700 shadow-lg font-bold flex items-center space-x-2 transform hover:scale-105"
              title="Manage Supplier Orders"
            >
              <FiTruck className="h-5 w-5" />
              <span>📦 Add Product</span>
            </button>
            */}
          </div>
        </div>

        {/* Barcode entry stays available alongside the single Scan control. */}
        <div className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
          <FiPackage className="h-5 w-5 text-slate-500" aria-hidden="true" />
          <input
            ref={barcodeRef}
            type="text"
            value={barcodeInput}
            onChange={(event) => setBarcodeInput(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); submitBarcode(); } }}
            placeholder="Enter or scan a barcode to add a product"
            aria-label="Barcode entry"
            className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
          />
          <button type="button" onClick={submitBarcode} disabled={!barcodeInput.trim()} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50">Add</button>
        </div>
        {showBarcodeScanner ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3 bg-slate-50 p-3 lg:flex-row">
            <div className="min-h-[320px] flex-1 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm lg:min-h-0">
              <DualScannerInterface embedded context="cashier" inventoryProducts={products} onScanHandled onBarcodeScanned={handleBarcodeScanned} onClose={() => setShowBarcodeScanner(false)} />
            </div>
            <div className="flex flex-col justify-center rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-950 lg:w-64">
              <div className="flex items-center gap-3"><span className="rounded-full bg-emerald-100 p-3"><FiCamera className="h-6 w-6 text-emerald-700" /></span><div><p className="font-bold">Scan to add</p><p className="text-sm text-emerald-800">Scanned items go straight into this sale.</p></div></div>
              {lastScannedProduct ? <div className="mt-5 rounded-lg border border-emerald-200 bg-white p-3"><p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Last added</p><p className="mt-1 font-bold">{lastScannedProduct.name}</p><p className="text-sm text-slate-600">{formatCurrency(lastScannedProduct.price)}</p></div> : <p className="mt-5 text-sm text-emerald-800">Point the scanner at a product barcode. Each scan adds one to the cart.</p>}
              <button type="button" onClick={() => setShowBarcodeScanner(false)} className="mt-5 rounded-lg border border-emerald-300 bg-white px-4 py-2 text-sm font-semibold text-emerald-900 hover:bg-emerald-100">Done scanning</button>
            </div>
          </div>
        ) : (
        <>
        {/* Creative Products Grid - Compact Mobile Format */}
        <div className="flex-1 overflow-y-auto p-4">
          {filteredProducts.length > 0 ? (
            <div className="space-y-2">
              {filteredProducts.map(product => {
                const stock = product.stock || 0;
                const stockStatus = stock > 10 ? 'text-green-600' : stock > 0 ? 'text-yellow-600' : 'text-red-600';
                
                return (
                  <div
                    key={product._id}
                    onClick={() => addToCart(product)}
                    className="bg-white rounded-lg p-3 border border-gray-200 hover:border-blue-400 transition-all hover:shadow-md cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-gray-800 text-sm break-words flex items-center">
                          <span className="mr-2 text-lg">{getProductEmoji(product.category)}</span>
                          {product.name}
                        </p>
                        <div className="flex flex-wrap gap-2 mt-1">
                          <span className="text-xs bg-gray-100 text-gray-700 px-2 py-1 rounded">SKU: {product.sku || 'N/A'}</span>
                          <span className={`text-xs font-bold px-2 py-1 rounded ${stockStatus}`}>
                            {stock > 10 ? '✓ Stock' : stock > 0 ? '⚠️ Low' : '❌ Out'}: {stock}
                          </span>
                        </div>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <p className="text-sm font-bold text-green-600">{formatCurrency(product.price)}</p>
                        <p className="text-xs text-gray-600 mt-1">{product.brand || 'N/A'}</p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-center py-12">
              <div className="h-24 w-24 mx-auto bg-gray-100 rounded-full flex items-center justify-center mb-4">
                <FiPackage className="h-12 w-12 text-gray-400" />
              </div>
              <h3 className="text-lg font-bold text-gray-500 mb-2">No products found</h3>
              <p className="text-gray-400">Try adjusting your search or category filter</p>
            </div>
          )}
        </div>
        </>
        )}
      </div>

      {/* Cart and Checkout */}
      <div className="w-96 bg-white shadow-lg flex flex-col">
        {/* Cart Header */}
        <div className="p-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">Shopping Cart</h2>
        </div>

        {/* Customer Search */}
        <div className="p-4 border-b border-gray-200">
          <div className="flex space-x-2">
            <div className="flex-1">
              <input
                type="text"
                placeholder="Customer phone..."
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                className="block w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <button
              onClick={searchCustomer}
              className="px-3 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <FiUser className="h-4 w-4" />
            </button>
          </div>
          {customer && (
            <div className="mt-2 p-2 bg-green-50 border border-green-200 rounded-md">
              <p className="text-sm text-green-800">
                {customer.firstName} {customer.lastName}
              </p>
              <p className="text-xs text-green-600">
                Points: {customer.loyaltyPoints}
              </p>
            </div>
          )}
        </div>

        {/* Cart Items */}
        <div className="flex-1 overflow-y-auto p-4">
          {(cart || []).length === 0 ? (
            <div className="text-center text-gray-500 py-8">
              <FiShoppingCart className="h-12 w-12 mx-auto mb-2 text-gray-300" />
              <p>Cart is empty</p>
            </div>
          ) : (
            <div className="space-y-3">
              {(cart || []).map(item => (
                <div key={item.productId} className="flex items-center space-x-3 p-2 bg-gray-50 rounded-lg">
                  <div className="flex-1">
                    <h4 className="text-sm font-medium text-gray-900">{item.name}</h4>
                    <p className="text-xs text-gray-500">${item.price.toFixed(2)} each</p>
                  </div>
                  <div className="flex items-center space-x-2">
                    <button
                      onClick={() => updateCartQuantity(item.productId, item.quantity - 1)}
                      className="p-1 text-gray-400 hover:text-gray-600"
                    >
                      <FiMinus className="h-4 w-4" />
                    </button>
                    <span className="text-sm font-medium w-8 text-center">{item.quantity}</span>
                    <button
                      onClick={() => updateCartQuantity(item.productId, item.quantity + 1)}
                      className="p-1 text-gray-400 hover:text-gray-600"
                    >
                      <FiPlus className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => removeFromCart(item.productId)}
                      className="p-1 text-red-400 hover:text-red-600"
                    >
                      <FiTrash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Payment Method */}
        <div className="p-4 border-b border-gray-200">
          <label className="block text-sm font-medium text-gray-700 mb-2">
            Payment Method
          </label>
          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            className="block w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-blue-500 focus:border-blue-500"
          >
            <option value="cash">Cash</option>
            <option value="card">Card</option>
            <option value="mobile_payment">Mobile Payment</option>
            <option value="check">Check</option>
          </select>
        </div>

        {/* Totals */}
        <div className="p-4 border-b border-gray-200">
          <div className="space-y-2">
            <div className="flex justify-between text-sm">
              <span className="text-gray-600">Subtotal:</span>
              <span className="font-medium">${calculateSubtotal().toFixed(2)}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-gray-600">{getTaxTreatmentLabel(cart, storeTaxIncluded)}:</span>
              <span className="font-medium">${calculateTax().toFixed(2)}</span>
            </div>
            <div className="flex justify-between text-lg font-semibold border-t border-gray-200 pt-2">
              <span>Total:</span>
              <span>${calculateTotal().toFixed(2)}</span>
            </div>
          </div>
        </div>

        {/* Checkout Button */}
        <div className="p-4">
          <button
            onClick={processSale}
            disabled={(cart || []).length === 0 || loading}
            className="w-full flex items-center justify-center px-4 py-3 border border-transparent text-base font-medium rounded-md text-white bg-green-600 hover:bg-green-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? (
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
            ) : (
              <>
                <FiCheck className="h-5 w-5 mr-2" />
                Complete Sale
              </>
            )}
          </button>
        </div>
      </div>

      {/* Receipt Modal */}
      <ReceiptModal 
        isOpen={showReceipt}
        onClose={() => setShowReceipt(false)}
        saleData={lastSale}
      />

      {/* Inline scanner is shown beside the cart in the product area. */}

      {/* Supplier Order Management Modal */}
      {showOrderManagement && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-7xl max-h-[90vh] overflow-hidden">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-orange-500 to-red-600 text-white p-6 flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <FiTruck className="h-8 w-8" />
                <h2 className="text-2xl font-bold">📦 Supplier Order Management</h2>
              </div>
              <button
                onClick={() => setShowOrderManagement(false)}
                className="p-2 hover:bg-white/20 rounded-lg transition-all"
              >
                <FiX className="h-6 w-6" />
              </button>
            </div>
            
            {/* Modal Content */}
            <div className="overflow-y-auto max-h-[calc(90vh-80px)]">
              <SupplierOrderManagement onPosUpdated={(addedProducts) => {
                if (addedProducts && addedProducts.length > 0) {
                  // Update POS items immediately with new products
                  setProducts(prevProducts => {
                    const productMap = new Map(prevProducts.map(p => [p.name, p]));
                    addedProducts.forEach(added => {
                      const existing = productMap.get(added.name);
                      if (existing) {
                        existing.stock = added.newStock || added.quantity;
                      } else {
                        productMap.set(added.name, {
                          id: `temp-${Date.now()}`,
                          name: added.name,
                          price: 0,
                          selling_price: 0,
                          cost_price: 0,
                          stock: added.newStock || added.quantity,
                          isActive: true,
                          source: 'admin'
                        });
                      }
                    });
                    return Array.from(productMap.values());
                  });
                }
              }} />
            </div>
          </div>
        </div>
      )}

      {/* Advanced Product Search Modal */}
      {showSearchTab && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-6xl max-h-[90vh] overflow-hidden flex flex-col">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-indigo-600 via-blue-600 to-cyan-600 text-white p-6 flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <FiSearch className="h-8 w-8" />
                <div>
                  <h2 className="text-2xl font-bold">🔍 Advanced Product Search</h2>
                  <p className="text-blue-100 text-sm">Find products by name, price, category, or stock status</p>
                </div>
              </div>
              <button
                onClick={() => setShowSearchTab(false)}
                className="p-2 hover:bg-white/20 rounded-lg transition-all"
              >
                <FiX className="h-8 w-8" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="overflow-y-auto flex-1 bg-gray-50">
              {/* Search Filters */}
              <div className="bg-white border-b border-gray-200 p-6 sticky top-0 z-10">
                <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                  {/* Product Name/SKU Search */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Product Name / SKU
                    </label>
                    <input
                      type="text"
                      placeholder="Enter product name..."
                      value={searchFilters.name}
                      onChange={(e) => setSearchFilters({...searchFilters, name: e.target.value})}
                      className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                    />
                  </div>

                  {/* Category Filter */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Category
                    </label>
                    <select
                      value={searchFilters.category}
                      onChange={(e) => setSearchFilters({...searchFilters, category: e.target.value})}
                      className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                    >
                      <option value="">All Categories</option>
                      {(categories || []).map(category => (
                        <option key={category} value={category}>
                          {category}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Min Price */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Min Price
                    </label>
                    <input
                      type="number"
                      placeholder="Min..."
                      value={searchFilters.minPrice}
                      onChange={(e) => setSearchFilters({...searchFilters, minPrice: e.target.value})}
                      className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                    />
                  </div>

                  {/* Max Price */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Max Price
                    </label>
                    <input
                      type="number"
                      placeholder="Max..."
                      value={searchFilters.maxPrice}
                      onChange={(e) => setSearchFilters({...searchFilters, maxPrice: e.target.value})}
                      className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                    />
                  </div>

                  {/* Stock Status */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Stock Status
                    </label>
                    <select
                      value={searchFilters.stockStatus}
                      onChange={(e) => setSearchFilters({...searchFilters, stockStatus: e.target.value})}
                      className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                    >
                      <option value="all">All Stock</option>
                      <option value="in-stock">In Stock (&gt;10)</option>
                      <option value="low-stock">Low Stock (1-10)</option>
                      <option value="out-of-stock">Out of Stock</option>
                    </select>
                  </div>
                </div>

                {/* Filter Results Count */}
                <div className="mt-4 flex items-center justify-between">
                  <p className="text-sm text-gray-600">
                    <span className="font-bold text-indigo-600">{searchResults.length}</span> products found
                  </p>
                  <button
                    onClick={() => setSearchFilters({name: '', category: '', minPrice: '', maxPrice: '', stockStatus: 'all'})}
                    className="text-sm text-blue-600 hover:text-blue-800 font-medium"
                  >
                    Clear Filters
                  </button>
                </div>
              </div>

              {/* Search Results Grid */}
              <div className="p-6">
                {searchResults.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {searchResults.map(product => (
                      <div
                        key={product.id}
                        className="bg-white rounded-xl border-2 border-gray-200 hover:border-indigo-500 transition-all shadow-sm hover:shadow-lg overflow-hidden group"
                      >
                        {/* Product Header */}
                        <div className="bg-gradient-to-r from-indigo-50 to-blue-50 p-4 border-b border-gray-200">
                          <h3 className="font-bold text-gray-900 text-sm line-clamp-2 group-hover:text-indigo-600">
                            {product.name}
                          </h3>
                          <p className="text-xs text-gray-500 mt-1">SKU: {product.sku || 'N/A'}</p>
                        </div>

                        {/* Product Details */}
                        <div className="p-4 space-y-3">
                          {/* Price */}
                          <div>
                            <p className="text-xs text-gray-500">Price</p>
                            <p className="text-xl font-bold text-gray-900">
                              {formatCurrency(product.price)}
                            </p>
                          </div>

                          {/* Stock Status */}
                          <div>
                            <p className="text-xs text-gray-500">Stock Available</p>
                            <div className="flex items-center justify-between">
                              <p className="text-lg font-bold text-gray-900">{product.stock || 0} units</p>
                              <span className={`px-3 py-1 rounded-full text-xs font-bold ${
                                (product.stock || 0) > 10 
                                  ? 'bg-green-100 text-green-700' 
                                  : (product.stock || 0) > 0 
                                  ? 'bg-yellow-100 text-yellow-700'
                                  : 'bg-red-100 text-red-700'
                              }`}>
                                {(product.stock || 0) > 10 ? '✅ In Stock' : (product.stock || 0) > 0 ? '⚠️ Low' : '❌ Out'}
                              </span>
                            </div>
                          </div>

                          {/* Category */}
                          {product.category_id && (
                            <div>
                              <p className="text-xs text-gray-500">Category</p>
                              <p className="text-sm text-gray-700 font-medium">{product.category_id}</p>
                            </div>
                          )}

                          {/* Add to Cart Button */}
                          <button
                            onClick={() => {
                              if (product.stock > 0) {
                                addToCart(product);
                                toast.success(`✅ ${product.name} added to cart!`);
                              } else {
                                toast.error('❌ Product out of stock');
                              }
                            }}
                            disabled={product.stock <= 0}
                            className={`w-full py-2 rounded-lg font-bold transition-all flex items-center justify-center space-x-2 ${
                              product.stock > 0
                                ? 'bg-gradient-to-r from-green-500 to-emerald-500 text-white hover:from-green-600 hover:to-emerald-600'
                                : 'bg-gray-200 text-gray-500 cursor-not-allowed'
                            }`}
                          >
                            <FiPlus className="h-4 w-4" />
                            <span>Add to Cart</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-20">
                    <div className="h-32 w-32 mx-auto bg-gray-100 rounded-full flex items-center justify-center mb-4">
                      <FiSearch className="h-16 w-16 text-gray-400" />
                    </div>
                    <h3 className="text-xl font-bold text-gray-600 mb-2">No products found</h3>
                    <p className="text-gray-400 max-w-md mx-auto">
                      Try adjusting your search filters or clear them to see all available products.
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="bg-white border-t border-gray-200 p-6 flex items-center justify-between">
              <p className="text-sm text-gray-600">
                💡 Tip: Click any product card to add it to your cart
              </p>
              <button
                onClick={() => setShowSearchTab(false)}
                className="px-6 py-2 bg-gray-200 text-gray-800 font-bold rounded-lg hover:bg-gray-300 transition-all"
              >
                Close Search
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default POS;

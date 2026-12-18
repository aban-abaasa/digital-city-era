/**
 * Add Product Modal - Supabase Connected
 * Reusable component for adding products across all portals
 * Works with Manager, Employee, and Supplier portals
 *
 * mode="store" (default) adds a product to the signed-in store's inventory.
 * mode="supplier" is the SAME form, but the item goes to the supplier's own
 * catalog (what supermarkets see when they order) instead of any store's
 * stock: store-only sections (POS mode, pharmacy, warehouse) are swapped for
 * supply terms (unit, minimum order) and bulk price tiers.
 */

import React, { useState, useEffect, useRef } from 'react';
import BookingTypePicker from './booking/BookingTypePicker';
import {
  FiX, FiSave, FiPackage, FiDollarSign, FiHash, FiTag,
  FiBox, FiTruck, FiMapPin, FiAlertCircle, FiCheck, FiUpload, FiZap, FiCamera, FiImage
} from 'react-icons/fi';
import { toast } from 'react-toastify';
import inventoryService from '../services/inventorySupabaseService';
import DualScannerInterface from './DualScannerInterface';
import ProductPhotoSource from './ProductPhotoSource';
import { attachExistingProductImage } from '../services/productImageLibrary';
import { supabase, supabaseConfig } from '../services/supabase';
import { barcodeVariants } from '../utils/barcodeHelper';
import { compressImageFile } from '../utils/imageCompression';
import {
  SUPPLIER_CATALOG_CATEGORIES, SUPPLIER_CATALOG_UNITS, saveSupplierCatalogItem, queueSupplierCatalogItem
} from '../utils/supplierCatalog';
import StableCoinStyles from '../styles/StableCoinStyles';
import { getStableQuote, savePricingMode } from '../services/stablePricingService';
import { PRICE_UNIT_LOCAL, PRICE_UNIT_STABLE, localToStable, stableToLocal } from '../utils/stablePricing';
import { priceModeOf, buildServicePricing } from '../utils/servicePrice';
import { useBackLayer } from '../hooks/useBackLayer';
import { createOfflineUuid, isNetworkFailure } from '../services/posOfflineCache';

const PRODUCT_IMAGE_BUCKET = 'product-photos';
const firstProductImage = (product) => (Array.isArray(product?.images) ? product.images : [])
  .find((url) => typeof url === 'string' && url.trim())?.trim() || null;

// Name-only starters for the Add Service form (no prices: what a service costs is the business's call).
const SERVICE_SUGGESTIONS = [
  'Haircut & styling', 'Laundry - wash & fold', 'Home cleaning', 'Repair & maintenance',
  'Consultation', 'Installation', 'Delivery / errand'
];

const AddProductModal = ({ isOpen, onClose, onProductAdded, prefilledData = {}, editingProductId = null, mode = 'store', supplierUserId = null, supplierAuthId = null, enableCatalogProductSuggestions = false }) => {
  useBackLayer(isOpen, onClose);
  const isSupplierMode = mode === 'supplier';
  const canSuggestCatalogProducts = enableCatalogProductSuggestions && !supabaseConfig.localBusinessServer;
  const [loading, setLoading] = useState(false);
  const [categories, setCategories] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [loadingData, setLoadingData] = useState(true);
  const isEditMode = Boolean(editingProductId);

  // Product photo
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState(
    Array.isArray(prefilledData.images) ? prefilledData.images[0] || null : null
  );
  const [uploadingImage, setUploadingImage] = useState(false);
  const fileInputRef = useRef(null);

  // A photo already uploaded for this product elsewhere (any store), picked
  // from the library instead of uploading the same picture again. Mutually
  // exclusive with imageFile: whichever was chosen last wins.
  const [selectedImageUrl, setSelectedImageUrl] = useState(null);
  const [showImagePicker, setShowImagePicker] = useState(false);

  const handleImageSelect = (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Please select an image file');
      return;
    }
    setImageFile(file);
    setSelectedImageUrl(null);
    setImagePreview(URL.createObjectURL(file));
  };

  const handleExistingImageSelect = (url) => {
    setSelectedImageUrl(url);
    setImageFile(null);
    setImagePreview(url);
    setShowImagePicker(false);
  };

  // Quick add mode for fast product entry (not relevant once editing an existing product)
  const [quickAddMode, setQuickAddMode] = useState(!isEditMode);
  
  // Scanner state
  const [showBarcodeScanner, setShowBarcodeScanner] = useState(false);
  const [barcodeMatches, setBarcodeMatches] = useState([]);
  const [searchingBarcodeMatches, setSearchingBarcodeMatches] = useState(false);
  const [catalogLookupMode, setCatalogLookupMode] = useState(null);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogSearchResults, setCatalogSearchResults] = useState([]);
  const [searchingCatalog, setSearchingCatalog] = useState(false);
  const [catalogSearchError, setCatalogSearchError] = useState('');
  
  // Form state
  const [formData, setFormData] = useState({
    sku: '',
    barcode: '',
    name: '',
    description: '',
    category_id: '',
    supplier_id: '',
    brand: '',
    cost_price: '',
    selling_price: '',
    price_max: '',
    tax_rate: '18', // Uganda VAT
    tax_included: null,
    inventory_mode: 'stock_controlled',
    generic_name: '',
    medicine_category: '',
    strength: '',
    dosage_form: '',
    manufacturer: '',
    prescription_required: false,
    controlled_medicine: false,
    is_bookable: false,
    booking_type: 'slot',
    expiry_date: '',
    batch_number: '',
    initial_stock: '0',
    minimum_stock: '10',
    maximum_stock: '1000',
    reorder_point: '20',
    location: 'Main Storage',
    warehouse: 'Main Warehouse',
    unit: 'kg',
    min_order_qty: '1',
    ...prefilledData
  });

  const [storeTaxIncluded, setStoreTaxIncluded] = useState(true);
  useEffect(() => {
    if (!isOpen || isSupplierMode) return undefined;
    let active = true;
    (async () => {
      const supermarketId = await inventoryService.getCurrentSupermarketId().catch(() => null);
      if (!supermarketId) return;
      const { data } = await supabase.from('supermarkets').select('tax_included').eq('id', supermarketId).maybeSingle();
      if (active && data) setStoreTaxIncluded(data.tax_included !== false);
    })();
    return () => { active = false; };
  }, [isOpen, isSupplierMode]);

  // A service has no stock, barcode, supplier or cost to track, so the form shows only what a service needs.
  // The Add Service page opens it already fixed to a service (no mode picker to flip it back).
  const isServiceForm = !isSupplierMode && formData.inventory_mode === 'service_item';
  const serviceLocked = isServiceForm && prefilledData?.inventory_mode === 'service_item';

  // Let admins and suppliers find active catalog products by either name or
  // barcode. Reuse only the product name and barcode; store pricing and stock
  // must be entered independently.
  useEffect(() => {
    const searchValue = String(catalogLookupMode === 'barcode' ? formData.barcode : formData.name || '').trim();
    const enoughInput = catalogLookupMode === 'barcode' ? searchValue.length >= 4 : searchValue.length >= 2;
    if (!canSuggestCatalogProducts || !isOpen || isEditMode || isServiceForm || !catalogLookupMode || !enoughInput) {
      setBarcodeMatches([]);
      setSearchingBarcodeMatches(false);
      return undefined;
    }

    let active = true;
    const timeout = setTimeout(async () => {
      setSearchingBarcodeMatches(true);
      try {
        const supermarketId = isSupplierMode ? null : await inventoryService.getCurrentSupermarketId().catch(() => null);
        let query = supabase
          .from('products')
          .select('id, name, barcode, brand, images, supermarket_id')
          .eq('is_active', true)
          .order('name', { ascending: true })
          .limit(100);

        if (catalogLookupMode === 'barcode') {
          query = query.in('barcode', barcodeVariants(searchValue));
        } else {
          query = query.ilike('name', `%${searchValue}%`);
        }

        if (!isSupplierMode && supermarketId) query = query.neq('supermarket_id', supermarketId);

        const { data, error } = await query;
        if (error) throw error;

        if (active) {
          const seenNames = new Set();
          const matches = (data || []).filter((product) => {
            if (!product.name?.trim()) return false;
            if (!isSupplierMode && (!product.supermarket_id || product.supermarket_id === supermarketId)) return false;
            const key = `${product.name.trim().toLocaleLowerCase()}\u0000${String(product.barcode || '').trim()}`;
            if (seenNames.has(key)) return false;
            seenNames.add(key);
            return true;
          });
          setBarcodeMatches(matches.slice(0, 6));
        }
      } catch (error) {
        console.warn('Could not find matching products in other stores:', error);
        if (active) setBarcodeMatches([]);
      } finally {
        if (active) setSearchingBarcodeMatches(false);
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [formData.name, formData.barcode, catalogLookupMode, isOpen, isSupplierMode, isServiceForm, isEditMode, canSuggestCatalogProducts]);

  // Give admins a visible way to find products that another store has already
  // entered, like the supplier catalog's "Find a store product" picker.
  useEffect(() => {
    const search = catalogSearch.trim();
    if (!canSuggestCatalogProducts || isSupplierMode || !isOpen || isEditMode || isServiceForm || search.length < 2) {
      if (!isOpen) setCatalogSearch('');
      setCatalogSearchResults([]);
      setSearchingCatalog(false);
      setCatalogSearchError('');
      return undefined;
    }

    let active = true;
    const timeout = setTimeout(async () => {
      setSearchingCatalog(true);
      setCatalogSearchError('');
      try {
        const supermarketId = await inventoryService.getCurrentSupermarketId().catch(() => null);
        const [nameResult, barcodeResult] = await Promise.all([
          supabase.from('products').select('id, name, barcode, brand, images, supermarket_id')
            .eq('is_active', true).ilike('name', `%${search}%`).order('name', { ascending: true }).limit(30),
          supabase.from('products').select('id, name, barcode, brand, images, supermarket_id')
            .eq('is_active', true).ilike('barcode', `%${search}%`).order('name', { ascending: true }).limit(30),
        ]);
        if (nameResult.error) throw nameResult.error;
        if (barcodeResult.error) throw barcodeResult.error;

        if (active) {
          const unique = new Map();
          [...(nameResult.data || []), ...(barcodeResult.data || [])].forEach((product) => {
            if (!product.name?.trim() || !product.supermarket_id || product.supermarket_id === supermarketId) return;
            const key = `${product.name.trim().toLocaleLowerCase()}\u0000${String(product.barcode || '').trim()}`;
            if (!unique.has(key)) unique.set(key, product);
          });
          setCatalogSearchResults([...unique.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 20));
        }
      } catch (error) {
        if (active) {
          console.warn('Could not search existing products:', error);
          setCatalogSearchResults([]);
          setCatalogSearchError(error.message || 'Could not search existing products.');
        }
      } finally {
        if (active) setSearchingCatalog(false);
      }
    }, 250);

    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [catalogSearch, canSuggestCatalogProducts, isSupplierMode, isOpen, isEditMode, isServiceForm]);

  const useBarcodeMatch = (product) => {
    setFormData((prev) => ({ ...prev, name: product.name, barcode: product.barcode || '', ...(product.brand ? { brand: product.brand } : {}) }));
    const imageUrl = firstProductImage(product);
    setImageFile(null);
    setSelectedImageUrl(imageUrl);
    setImagePreview(imageUrl);
    setErrors((prev) => ({ ...prev, name: '' }));
    setCatalogLookupMode(null);
    setBarcodeMatches([]);
    setCatalogSearch('');
    setCatalogSearchResults([]);
  };

  // Products and services have their own category lists (categories.kind, ADD_CATEGORY_KINDS.sql).
  // A database that has not had that migration yet has no kind on any row: show the whole list then.
  const categoriesHaveKinds = categories.some((c) => c.kind);
  const visibleCategories = categoriesHaveKinds
    ? categories.filter((c) => c.kind === (isServiceForm ? 'service' : 'product'))
    : categories;

  // Flipping between product and service must not leave behind a category from the other list.
  useEffect(() => {
    const chosen = categories.find((c) => c.id === formData.category_id);
    if (chosen && !visibleCategories.includes(chosen)) {
      setFormData(prev => ({ ...prev, category_id: '' }));
    }
  }, [isServiceForm, categories, formData.category_id]);

  // Common Uganda supermarket products for quick selection
  const commonProducts = [
    { name: 'Sugar - 1kg', category: 'Groceries', brand: 'Kakira', typical_price: 3500 },
    { name: 'Rice - 1kg', category: 'Groceries', brand: 'Tilda', typical_price: 4500 },
    { name: 'Cooking Oil - 1L', category: 'Groceries', brand: 'Fresh Fri', typical_price: 8500 },
    { name: 'Maize Flour (Posho) - 1kg', category: 'Groceries', brand: 'Nile', typical_price: 2800 },
    { name: 'Salt - 1kg', category: 'Groceries', brand: 'Kensalt', typical_price: 1500 },
    { name: 'Tea Leaves - 250g', category: 'Beverages', brand: 'Lipton', typical_price: 3200 },
    { name: 'Milk - 500ml', category: 'Dairy', brand: 'Lato', typical_price: 2500 },
    { name: 'Bread - 800g', category: 'Bakery', brand: 'Hot Loaf', typical_price: 3500 },
    { name: 'Soap Bar - 800g', category: 'Household', brand: 'Geisha', typical_price: 5000 },
    { name: 'Tissue Paper - 10 Rolls', category: 'Household', brand: 'Rosy', typical_price: 8000 },
  ];

  const [errors, setErrors] = useState({});
  const [calculatedMarkup, setCalculatedMarkup] = useState(0);
  const [calculatedProfit, setCalculatedProfit] = useState(0);

  // Stable-coin pricing: the price can be fixed in ICEC-S (worth one US dollar,
  // floored by Uganda's inflation) instead of shillings, so it keeps its real
  // value. selling_price stays the cached shilling figure everything else reads;
  // in ICEC-S mode it is derived from the ICEC-S price at today's value.
  const wasStablePriced = prefilledData.price_unit === PRICE_UNIT_STABLE && Number(prefilledData.stable_price) > 0;
  const [priceUnit, setPriceUnit] = useState(wasStablePriced ? PRICE_UNIT_STABLE : PRICE_UNIT_LOCAL);
  const [stablePrice, setStablePrice] = useState(wasStablePriced ? String(Number(prefilledData.stable_price)) : '');
  const [stableQuote, setStableQuote] = useState(null); // see getStableQuote; null while loading
  const stableReady = stableQuote?.status === 'ok';
  const stableMode = priceUnit === PRICE_UNIT_STABLE;

  // A service is priced as one price, a range ("from X to Y") or on request. Products always have one price.
  const [priceMode, setPriceMode] = useState(() => (editingProductId ? priceModeOf(prefilledData) : 'fixed'));

  // Business-type-driven extras: wholesale quantity-tier pricing and
  // boutique-style variants (see ADD_PRODUCT_PRICE_TIERS_AND_VARIANTS.sql).
  const [businessType, setBusinessType] = useState(null);
  const [priceTiers, setPriceTiers] = useState([]); // [{ min_quantity, unit_price }]
  const [variants, setVariants] = useState([]); // [{ variant_name, variant_value, price_adjustment, stock_quantity }]

  // Load categories and suppliers
  useEffect(() => {
    if (isOpen) {
      loadFormData();
    }
  }, [isOpen]);

  // What one ICEC-S is worth today (the form only offers ICEC-S pricing once it's known).
  useEffect(() => {
    if (!isOpen) return undefined;
    let live = true;
    getStableQuote().then((q) => { if (live) setStableQuote(q); }).catch(() => { if (live) setStableQuote({ status: 'error' }); });
    return () => { live = false; };
  }, [isOpen]);

  // In ICEC-S mode the shilling selling price follows the ICEC-S price at today's value.
  useEffect(() => {
    if (!stableMode || !stableReady) return;
    const local = stableToLocal(stablePrice, stableQuote.rate);
    setFormData((prev) => (prev.selling_price === (local ? String(local) : '') ? prev : { ...prev, selling_price: local ? String(local) : '' }));
  }, [stableMode, stableReady, stablePrice, stableQuote]);

  // A range or a quote is always in shillings (ICEC-S pricing is for one fixed price).
  const choosePriceMode = (mode) => {
    setPriceMode(mode);
    setErrors(prev => ({ ...prev, selling_price: '', price_max: '', stable_price: '' }));
    if (mode !== 'fixed' && stableMode) {
      setPriceUnit(PRICE_UNIT_LOCAL);
      setStablePrice('');
    }
  };

  const choosePriceUnit = (unit) => {
    if (unit === priceUnit) return;
    if (unit === PRICE_UNIT_STABLE) {
      if (!stableReady) return;
      // Start from what the shilling price is worth in ICEC-S today, so switching doesn't move the price.
      const start = localToStable(formData.selling_price, stableQuote.rate);
      setStablePrice((prev) => prev || (start ? String(Number(start.toFixed(4))) : ''));
    }
    setPriceUnit(unit);
  };

  const loadFormData = async () => {
    try {
      setLoadingData(true);

      if (isSupplierMode) {
        // Nothing here touches a store: no default categories/suppliers get
        // created, and wholesale tier pricing is always on for a supplier.
        setBusinessType('wholesale');
        setCategories(SUPPLIER_CATALOG_CATEGORIES.map((name) => ({ id: name, name })));
        setSuppliers([]);
        setPriceTiers(Array.isArray(prefilledData.price_tiers) ? prefilledData.price_tiers : []);
        setVariants([]);
        return;
      }

      const supermarketId = await inventoryService.getCurrentSupermarketId();
      if (supermarketId) {
        const { data: store } = await supabase
          .from('supermarkets')
          .select('business_type')
          .eq('id', supermarketId)
          .maybeSingle();
        const resolvedBusinessType = store?.business_type || null;
        setBusinessType(resolvedBusinessType);

        // New products should default to the inventory mode their store's
        // business type actually uses (mirrors inventorySupabaseService.js's
        // createProduct fallback) — otherwise every laundry item is created
        // as 'stock_controlled' and the cashier's bill-later/invoice prompt
        // (which only shows for inventoryMode === 'service_item') never
        // appears, so a service business's checkout looks like a plain sale.
        if (!isEditMode && !prefilledData.inventory_mode) {
          const defaultInventoryMode =
            resolvedBusinessType === 'restaurant_cafe' ? 'listing_only' :
            resolvedBusinessType === 'laundry' ? 'service_item' :
            'stock_controlled';
          setFormData(prev => ({ ...prev, inventory_mode: defaultInventoryMode }));
        }
      }

      if (editingProductId) {
        const [existingTiers, existingVariants] = await Promise.all([
          inventoryService.getProductPriceTiers(editingProductId),
          inventoryService.getProductVariants(editingProductId)
        ]);
        setPriceTiers(existingTiers.map(t => ({ min_quantity: t.min_quantity, unit_price: t.unit_price })));
        setVariants(existingVariants.map(v => ({
          variant_name: v.variant_name,
          variant_value: v.variant_value,
          price_adjustment: v.price_adjustment,
          stock_quantity: v.stock_quantity
        })));
      } else {
        setPriceTiers([]);
        setVariants([]);
      }

      const [categoriesData, suppliersData] = await Promise.all([
        inventoryService.getCategories(),
        inventoryService.getSuppliers(supermarketId)
      ]);
      
      setCategories(categoriesData);
      setSuppliers(suppliersData);
      
      // Set default supplier if only one exists
      if (suppliersData.length === 1 && !formData.supplier_id) {
        setFormData(prev => ({ ...prev, supplier_id: suppliersData[0].id }));
      }
    } catch (error) {
      console.error('Error loading form data:', error);
      toast.error('Failed to load categories and suppliers');
    } finally {
      setLoadingData(false);
    }
  };

  // Calculate markup and profit when prices change
  useEffect(() => {
    const cost = parseFloat(formData.cost_price) || 0;
    const selling = parseFloat(formData.selling_price) || 0;
    
    if (cost > 0) {
      const markup = ((selling - cost) / cost * 100).toFixed(2);
      const profit = selling - cost;
      setCalculatedMarkup(markup);
      setCalculatedProfit(profit);
    } else {
      setCalculatedMarkup(0);
      setCalculatedProfit(0);
    }
  }, [formData.cost_price, formData.selling_price, formData.tax_rate]);

  const sellingPrice = Number(formData.selling_price) || 0;
  const taxRate = Number(formData.tax_rate) || 0;
  const sellingPriceTaxIncluded = isSupplierMode
    ? true
    : formData.tax_included == null || formData.tax_included === ''
      ? storeTaxIncluded
      : formData.tax_included === true || formData.tax_included === 'true';
  const includedTax = taxRate > 0
    ? sellingPrice - (sellingPrice / (1 + taxRate / 100))
    : 0;

  // Generate SKU automatically
  const generateSKU = () => {
    const prefix = formData.name ? formData.name.substring(0, 3).toUpperCase() : 'PRD';
    const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
    const sku = `${prefix}-${random}`;
    setFormData(prev => ({ ...prev, sku }));
  };

  // Quick select common product
  const quickSelectProduct = (product) => {
    const sku = `${product.brand.substring(0, 3).toUpperCase()}-${Math.floor(Math.random() * 10000).toString().padStart(4, '0')}`;
    const categoryMatch = categories.find(c => c.name.toLowerCase().includes(product.category.toLowerCase()));
    
    setFormData(prev => ({
      ...prev,
      name: product.name,
      brand: product.brand,
      sku: sku,
      category_id: categoryMatch?.id || prev.category_id,
      cost_price: Math.round(product.typical_price * 0.75).toString(), // 25% markup
      selling_price: product.typical_price.toString(),
      initial_stock: '50'
    }));
    
    toast.success(`Quick filled: ${product.name}`);
  };

  // Handle form input changes
  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));

    if (name === 'barcode' || name === 'name') {
      setCatalogLookupMode(name);
      setBarcodeMatches([]);
      setSearchingBarcodeMatches(false);
    }
    
    // Clear error for this field
    if (errors[name]) {
      setErrors(prev => ({ ...prev, [name]: '' }));
    }
  };

  // Handle barcode scanned from scanner
  const handleBarcodeScanned = async (barcode) => {
    setShowBarcodeScanner(false);
    setBarcodeMatches([]);
    setSearchingBarcodeMatches(false);

    if (isSupplierMode) {
      setCatalogLookupMode('barcode');
      setFormData(prev => ({ ...prev, barcode }));
      toast.success(`✅ Barcode scanned: ${barcode}`);
      return;
    }
    
    try {
      // Check if product with this barcode already exists
      // Own store only, and any UPC-A / EAN-13 form of the code counts as the same product
      const supermarketId = await inventoryService.getCurrentSupermarketId();
      let existingQuery = supabase
        .from('products')
        .select('id, name, barcode, sku, cost_price, selling_price, tax_rate, category_id')
        .in('barcode', barcodeVariants(barcode))
        .limit(1);
      if (supermarketId) existingQuery = existingQuery.eq('supermarket_id', supermarketId);
      const { data: existingRows, error: searchError } = await existingQuery;
      const existingProduct = existingRows?.[0] || null;

      if (searchError && searchError.code !== 'PGRST116') {
        console.error('Error searching for product:', searchError);
        toast.error('Error checking for existing product');
        return;
      }

      if (existingProduct) {
        // Product already exists - show details and ask if user wants to edit
        toast.warning(`⚠️ Product already exists: ${existingProduct.name}`);
        toast.info(`SKU: ${existingProduct.sku || 'N/A'} | Price: UGX ${existingProduct.selling_price}`);
        setShowBarcodeScanner(false);
        return;
      }

      // Product doesn't exist - auto-fill the barcode
      setCatalogLookupMode('barcode');
      setFormData(prev => ({
        ...prev,
        barcode: barcode,
        sku: `SKU-${barcode}`
      }));
      
      toast.success(`✅ Barcode scanned & registered: ${barcode}`);
      toast.info('Please fill in the product details to complete registration');
      
    } catch (error) {
      console.error('Error handling barcode:', error);
      toast.error('Error processing barcode');
    }
  };

  // Validate form
  const validateForm = () => {
    const newErrors = {};

    if (!isSupplierMode && !isServiceForm && !formData.sku?.trim()) newErrors.sku = 'SKU is required';
    if (!formData.name?.trim()) newErrors.name = isServiceForm ? 'Service name is required' : 'Product name is required';
    // Category and supplier are now optional
    
    const costPrice = parseFloat(formData.cost_price);
    const sellingPrice = parseFloat(formData.selling_price);
    
    // A supplier may not track cost; blank counts as 0 there.
    if ((isNaN(costPrice) && !isSupplierMode && !isServiceForm) || costPrice < 0) {
      newErrors.cost_price = 'Valid cost price is required';
    }
    if (isServiceForm) {
      // One price, a range or on request: the shared rules say what is wrong with it.
      const pricing = buildServicePricing({ mode: priceMode, from: formData.selling_price, to: formData.price_max });
      if (pricing.error && !(stableMode && priceMode === 'fixed')) newErrors[pricing.field || 'selling_price'] = pricing.error;
    } else {
      if (isNaN(sellingPrice) || sellingPrice < 0) {
        newErrors.selling_price = 'Valid selling price is required';
      }
      if (sellingPrice < (costPrice || 0)) {
        newErrors.selling_price = 'Selling price should be greater than cost price';
      }
    }
    if (stableMode) {
      if (!stableReady) newErrors.stable_price = 'ICEC-S has no live price right now — switch back to shillings or try again shortly';
      else if (!(Number(stablePrice) > 0)) newErrors.stable_price = 'Enter the price in ICEC-S';
    }

    const stock = parseInt(formData.initial_stock);
    if (!isServiceForm && (isNaN(stock) || stock < 0)) {
      newErrors.initial_stock = 'Valid stock quantity is required';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  // Uploads the selected photo to the shared product-photos bucket (same
  // Supabase project MyBodaGuy uses) and points products.images at it.
  const uploadProductPhoto = async (productId) => {
    if (!imageFile) return;
    setUploadingImage(true);
    try {
      const compressed = await compressImageFile(imageFile, 1280, 0.8);
      const ext = compressed.name.split('.').pop() || 'jpg';
      const path = `${productId}/${Date.now()}.${ext}`;

      const { error: uploadError } = await supabase.storage
        .from(PRODUCT_IMAGE_BUCKET)
        .upload(path, compressed, { upsert: true, cacheControl: '31536000' });
      if (uploadError) throw uploadError;

      const { data } = supabase.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(path);

      const { error: updateError } = await supabase
        .from('products')
        .update({ images: [data.publicUrl] })
        .eq('id', productId);
      if (updateError) throw updateError;
    } finally {
      setUploadingImage(false);
    }
  };

  // Remembers on the saved row that it is priced in ICEC-S (or back in shillings). Skipped
  // entirely for an item that was never ICEC-S priced and still isn't, so databases without
  // ADD_STABLECOIN_PRICING.sql are never touched. Never blocks the save that already succeeded.
  const savePriceUnit = async (kind, id) => {
    if (!stableMode && !wasStablePriced) return;
    try {
      const res = await savePricingMode(kind, id, { priceUnit, stablePrice });
      if (!res.saved && res.missingMigration) {
        toast.warn('Saved in shillings. Remembering ICEC-S prices needs ADD_STABLECOIN_PRICING.sql to be run first.', { autoClose: 8000 });
      }
    } catch (error) {
      console.error('Could not save the ICEC-S price:', error);
      toast.warn(`Saved, but the ICEC-S price was not kept: ${error.message || 'unknown error'}`, { autoClose: 8000 });
    }
  };

  // Handle form submission
  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!validateForm()) {
      toast.error('Please fix all errors before submitting');
      return;
    }

    setLoading(true);

    try {
      if (isSupplierMode) {
        const itemId = editingProductId || createOfflineUuid();
        const catalogSave = {
          supplierUserId,
          authUserId: supplierAuthId,
          itemId,
          editingId: editingProductId,
          form: formData,
          priceTiers,
          imageFile,
          existingImageUrl: selectedImageUrl || (Array.isArray(prefilledData.images) ? prefilledData.images[0] || null : null)
        };
        let saved;
        if (!navigator.onLine) {
          saved = await queueSupplierCatalogItem(catalogSave);
        } else {
          try {
            saved = await saveSupplierCatalogItem(catalogSave);
          } catch (saveError) {
            if (!isNetworkFailure(saveError)) throw saveError;
            saved = await queueSupplierCatalogItem(catalogSave);
          }
        }
        const { id, extrasSaved, offlinePendingSync = false } = saved;
        await savePriceUnit('catalog', id);
        if (offlinePendingSync) toast.info(`Saved "${formData.name.trim()}" on this device. It will sync when you are back online.`, { autoClose: 6000 });
        else toast.success(isEditMode
          ? `✅ "${formData.name.trim()}" updated`
          : `✅ "${formData.name.trim()}" added to your catalog`);
        if (!offlinePendingSync && !extrasSaved) {
          toast.info('Saved. VAT mode and other listing details need the supplier catalog fields migrations to be kept.', { autoClose: 8000 });
        }
        if (onProductAdded) onProductAdded({ id, name: formData.name.trim(), offlinePendingSync });
        resetForm();
        onClose();
        return;
      }

      // A service is priced as one price, a range or on request (validated above)
      const servicePricing = isServiceForm
        ? buildServicePricing({ mode: priceMode, from: formData.selling_price, to: formData.price_max })
        : null;

      // Prepare data for submission
      const productData = {
        sku: formData.sku.trim() || null,
        barcode: formData.barcode?.trim() || null,
        name: formData.name.trim(),
        description: formData.description?.trim() || null,
        category_id: formData.category_id || null,
        supplier_id: formData.supplier_id || null,
        brand: formData.brand?.trim() || null,
        cost_price: parseFloat(formData.cost_price) || 0,
        selling_price: servicePricing ? servicePricing.selling_price : (parseFloat(formData.selling_price) || 0),
        price_max: servicePricing ? servicePricing.price_max : null,
        tax_rate: parseFloat(formData.tax_rate) || 18,
        tax_included: formData.tax_included === '' || formData.tax_included == null ? null : formData.tax_included === true || formData.tax_included === 'true',
        inventory_mode: formData.inventory_mode || 'stock_controlled',
        generic_name: formData.generic_name?.trim() || null,
        medicine_category: formData.medicine_category?.trim() || null,
        strength: formData.strength?.trim() || null,
        dosage_form: formData.dosage_form?.trim() || null,
        manufacturer: formData.manufacturer?.trim() || null,
        prescription_required: Boolean(formData.prescription_required),
        controlled_medicine: Boolean(formData.controlled_medicine),
        is_bookable: formData.inventory_mode === 'service_item' ? Boolean(formData.is_bookable) : false,
        booking_type: formData.inventory_mode === 'service_item' && formData.is_bookable ? (formData.booking_type || 'slot') : 'slot',
        expiry_date: formData.expiry_date || null,
        batch_number: formData.batch_number?.trim() || null,
        initial_stock: parseInt(formData.initial_stock) || 0,
        minimum_stock: parseInt(formData.minimum_stock) || 10,
        maximum_stock: parseInt(formData.maximum_stock) || 1000,
        reorder_point: parseInt(formData.reorder_point) || 20,
        location: formData.location || 'Main Storage',
        warehouse: formData.warehouse || 'Main Warehouse'
      };

      let productId;

      if (isEditMode) {
        // products table only has these columns — stock fields live on
        // inventory and are updated separately below.
        const productFields = {
          sku: productData.sku,
          barcode: productData.barcode,
          name: productData.name,
          description: productData.description,
          category_id: productData.category_id,
          supplier_id: productData.supplier_id,
          brand: productData.brand,
          cost_price: productData.cost_price,
          selling_price: productData.selling_price,
          ...(isServiceForm ? { price_max: productData.price_max } : {}),
          tax_rate: productData.tax_rate,
          tax_included: productData.tax_included,
          inventory_mode: productData.inventory_mode,
          // Kept in step with the mode: the business website lists services by this flag
          is_service: productData.inventory_mode === 'service_item',
          track_inventory: !['listing_only', 'service_item'].includes(productData.inventory_mode),
          generic_name: productData.generic_name,
          medicine_category: productData.medicine_category,
          strength: productData.strength,
          dosage_form: productData.dosage_form,
          manufacturer: productData.manufacturer,
          prescription_required: productData.prescription_required,
          controlled_medicine: productData.controlled_medicine,
          is_bookable: productData.is_bookable,
          booking_type: productData.booking_type,
          expiry_date: productData.expiry_date,
        };
        // The dropdown stores suppliers.id (resolved from the supplier account),
        // which is the key products.supplier_id references.
        if (productFields.supplier_id) {
          const { data: supplierRow } = await supabase
            .from('suppliers')
            .select('id')
            .eq('id', productFields.supplier_id)
            .maybeSingle();
          if (!supplierRow) delete productFields.supplier_id;
        }
        const updated = await inventoryService.updateProduct(editingProductId, productFields);
        productId = updated.id;

        if (!isServiceForm) {
          const { error: invError } = await supabase
            .from('inventory')
            .update({
              current_stock: productData.initial_stock,
              minimum_stock: productData.minimum_stock,
              reorder_point: productData.reorder_point,
            })
            .eq('product_id', productId);
          if (invError) console.warn('⚠️ Inventory update failed:', invError);
        }
      } else {
        const newProduct = await inventoryService.createProduct(productData);
        productId = newProduct.id;
        toast.success(`✅ ${isServiceForm ? 'Service' : 'Product'} "${productData.name}" added successfully!`);
      }

      await savePriceUnit('product', productId);

      if (imageFile) {
        await uploadProductPhoto(productId);
      } else if (selectedImageUrl) {
        await attachExistingProductImage(productId, selectedImageUrl);
      }

      if (businessType === 'wholesale') {
        await inventoryService.saveProductPriceTiers(productId, priceTiers);
      }
      if (businessType === 'boutique') {
        await inventoryService.saveProductVariants(productId, variants);
      }

      if (onProductAdded) {
        onProductAdded({ id: productId, ...productData });
      }

      resetForm();
      onClose();
    } catch (error) {
      console.error('Error saving product:', error);
      toast.error(`Failed to ${isEditMode ? 'update' : 'add'} product: ` + (error.message || 'Unknown error'));
    } finally {
      setLoading(false);
    }
  };

  // Reset form
  const resetForm = () => {
    setFormData({
      sku: '',
      barcode: '',
      name: '',
      description: '',
      category_id: '',
      supplier_id: '',
      brand: '',
      cost_price: '',
      selling_price: '',
      price_max: '',
      tax_rate: '18',
      tax_included: null,
      inventory_mode: prefilledData?.inventory_mode || 'stock_controlled',
      generic_name: '',
      medicine_category: '',
      strength: '',
      dosage_form: '',
      manufacturer: '',
      prescription_required: false,
      controlled_medicine: false,
      is_bookable: false,
      booking_type: 'slot',
      expiry_date: '',
      batch_number: '',
      initial_stock: '0',
      minimum_stock: '10',
      maximum_stock: '1000',
      reorder_point: '20',
      location: 'Main Storage',
      warehouse: 'Main Warehouse',
      unit: 'kg',
      min_order_qty: '1'
    });
    setErrors({});
    setCalculatedMarkup(0);
    setCalculatedProfit(0);
    setImageFile(null);
    setSelectedImageUrl(null);
    setImagePreview(null);
    setPriceTiers([]);
    setVariants([]);
    setPriceUnit(PRICE_UNIT_LOCAL);
    setStablePrice('');
  };

  if (!isOpen) return null;

  return (
    <>
      {/* z-[120]: above the floating chat widget (z-[999]) and "Install app" button, which otherwise cover the footer buttons on phones */}
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[1000] p-0 sm:p-4">
      <div className="bg-white rounded-none sm:rounded-xl shadow-2xl max-w-4xl w-full h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[90vh] overflow-y-auto overflow-x-hidden">
        {/* Header */}
        <div className="bg-gradient-to-r from-blue-600 to-purple-600 text-white p-3 sm:p-6 rounded-t-none sm:rounded-t-xl flex items-center justify-between sticky top-0 z-10">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <FiPackage className="h-6 w-6 sm:h-8 sm:w-8 flex-shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base sm:text-2xl font-bold truncate">
                {isSupplierMode
                  ? (isEditMode ? 'Edit Catalog Item' : 'Add to Supply Catalog')
                  : isServiceForm
                    ? (isEditMode ? 'Edit Service' : 'Add New Service')
                    : (isEditMode ? 'Edit Product' : 'Add New Product')}
              </h2>
              <p className="text-blue-100 text-[11px] sm:text-sm leading-tight line-clamp-2 sm:truncate">
                {isSupplierMode
                  ? 'Supermarkets see this when they order from you'
                  : isServiceForm
                    ? (isEditMode ? 'Update what you offer, its price and booking options' : 'Describe what you offer — no stock or barcode needed')
                    : (isEditMode ? 'Update product details and photo' : 'Add product to inventory with real-time sync')}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-white hover:bg-white hover:bg-opacity-20 p-1.5 sm:p-2 rounded-lg transition-colors flex-shrink-0"
          >
            <FiX className="h-5 w-5 sm:h-6 sm:w-6" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-3 sm:p-6">
          {loadingData ? (
            <div className="text-center py-8">
              <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
              <p className="text-gray-500 mt-2">Loading form data...</p>
            </div>
          ) : (
            <div className="space-y-4 sm:space-y-6">
              {/* Product Photo */}
              <div className="flex items-center gap-3 sm:gap-4 p-3 sm:p-4 bg-gray-50 rounded-lg border border-gray-200">
                <button
                  type="button"
                  onClick={() => setShowImagePicker(true)}
                  className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg bg-white border-2 border-dashed border-gray-300 flex items-center justify-center overflow-hidden flex-shrink-0"
                >
                  {imagePreview ? (
                    <img src={imagePreview} alt="Product preview" className="w-full h-full object-cover" />
                  ) : (
                    <FiImage className="h-6 w-6 text-gray-400" />
                  )}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => handleImageSelect(e.target.files?.[0])}
                />
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => setShowImagePicker(true)}
                    disabled={uploadingImage}
                    className="text-xs sm:text-sm font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50"
                  >
                    {uploadingImage ? 'Uploading…' : imagePreview ? 'Change photo' : 'Add photo (optional)'}
                  </button>
                  <p className="text-[11px] sm:text-xs text-gray-500 mt-0.5">{isSupplierMode ? 'Shown to supermarkets browsing your catalog' : isServiceForm ? 'Shown to customers browsing this service' : 'Shown to customers browsing this product'}</p>
                </div>
              </div>

              {/* Service starters: just a name to begin from */}
              {!isEditMode && isServiceForm && !formData.name && (
                <div>
                  <p className="text-xs font-medium text-gray-500 mb-2">Quick start — tap one, or type your own below</p>
                  <div className="flex flex-wrap gap-2">
                    {SERVICE_SUGGESTIONS.map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, name: suggestion }))}
                        className="px-3 py-1.5 rounded-full border border-blue-200 bg-blue-50 text-blue-700 text-xs sm:text-sm font-medium hover:bg-blue-100 active:scale-95"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Search existing database products before creating a new store listing */}
              {canSuggestCatalogProducts && !isSupplierMode && !isServiceForm && !isEditMode && (
                <section className="rounded-lg border border-blue-200 bg-blue-50 p-3 sm:p-4" aria-labelledby="existing-product-search-title">
                  <div>
                    <h4 id="existing-product-search-title" className="font-semibold text-gray-900 text-sm sm:text-base">Find an existing product</h4>
                    <p className="mt-1 text-[11px] sm:text-xs text-gray-600">Search products already listed by other stores by name or barcode, then use one to fill this form.</p>
                  </div>
                  <label htmlFor="existing-product-search" className="sr-only">Search existing products by name or barcode</label>
                  <input
                    id="existing-product-search"
                    type="search"
                    value={catalogSearch}
                    onChange={(event) => {
                      setCatalogSearch(event.target.value);
                      setCatalogSearchResults([]);
                      setCatalogSearchError('');
                    }}
                    placeholder="Type a product name or barcode"
                    className="mt-3 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                  />
                  {catalogSearch.trim().length < 2 ? (
                    <p className="mt-2 text-xs text-gray-500">Enter at least 2 characters to search.</p>
                  ) : searchingCatalog ? (
                    <p className="mt-2 text-xs text-gray-500" role="status">Searching existing products…</p>
                  ) : catalogSearchError ? (
                    <p className="mt-2 text-xs text-red-600" role="status">{catalogSearchError}</p>
                  ) : catalogSearchResults.length === 0 ? (
                    <p className="mt-2 text-xs text-gray-500">No matching products found. You can continue entering a new product below.</p>
                  ) : (
                    <div className="mt-2 overflow-hidden rounded-lg border border-blue-100 bg-white" role="group" aria-label="Matching existing products">
                      {catalogSearchResults.map((product) => (
                        <button
                          key={product.id}
                          type="button"
                          onClick={() => useBarcodeMatch(product)}
                          className="flex w-full items-center justify-between gap-3 border-b border-gray-100 px-3 py-2 text-left last:border-b-0 hover:bg-blue-50 focus:bg-blue-50 focus:outline-none"
                        >
                          <span className="min-w-0">
                            <span className="flex min-w-0 items-center gap-2">
                              {firstProductImage(product) ? (
                                <img src={firstProductImage(product)} alt="" className="h-9 w-9 shrink-0 rounded object-cover" loading="lazy" />
                              ) : (
                                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-gray-100 text-gray-400" aria-hidden="true">
                                  <FiImage className="h-4 w-4" />
                                </span>
                              )}
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-medium text-gray-900">{product.name}</span>
                                <span className="block truncate text-xs text-gray-500">
                                  {[product.brand, product.barcode ? `Barcode: ${product.barcode}` : null].filter(Boolean).join(' · ') || 'No barcode'}
                                </span>
                              </span>
                            </span>
                          </span>
                          <span className="flex-shrink-0 text-xs font-medium text-blue-700">Use product</span>
                        </button>
                      ))}
                      {catalogSearchResults.length === 20 && (
                        <p className="bg-gray-50 px-3 py-2 text-xs text-gray-500">Showing up to 20 matches. Refine your search to find more.</p>
                      )}
                    </div>
                  )}
                </section>
              )}

              {/* Quick Add Mode Toggle — not relevant when editing an existing product */}
              {!isEditMode && !isServiceForm && (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between p-3 sm:p-4 bg-gradient-to-r from-green-50 to-blue-50 rounded-lg border border-green-200">
                    <div className="flex items-center gap-2 sm:gap-3">
                      <FiZap className="h-5 w-5 text-green-600 flex-shrink-0" />
                      <div>
                        <h4 className="font-semibold text-gray-900 text-sm sm:text-base">Quick Add Mode</h4>
                        <p className="text-[11px] sm:text-xs text-gray-600">Select from common Uganda products or enter manually</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setQuickAddMode(!quickAddMode)}
                      className={`px-4 py-2 rounded-lg font-medium transition-colors text-sm self-start sm:self-auto ${
                        quickAddMode
                          ? 'bg-green-600 text-white'
                          : 'bg-gray-200 text-gray-700'
                      }`}
                    >
                      {quickAddMode ? 'Quick Add ON' : 'Manual Entry'}
                    </button>
                  </div>

                  {/* Quick Select Common Products */}
                  {quickAddMode && (
                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 sm:p-4">
                      <h4 className="font-semibold text-gray-900 mb-3 flex items-center text-sm sm:text-base">
                        <FiPackage className="mr-2 h-5 w-5 text-blue-600 flex-shrink-0" />
                        Common Uganda Supermarket Products
                      </h4>
                      <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                        {commonProducts.map((product, index) => (
                          <button
                            key={index}
                            type="button"
                            onClick={() => quickSelectProduct(product)}
                            className="text-left p-2 sm:p-3 bg-white border border-gray-200 rounded-lg hover:border-green-500 hover:shadow-md transition-all group"
                          >
                            <div className="flex items-start justify-between gap-1">
                              <div className="flex-1 min-w-0">
                                <p className="font-medium text-xs sm:text-sm text-gray-900 group-hover:text-green-600 truncate">{product.name}</p>
                                <p className="text-[11px] sm:text-xs text-gray-500 truncate">{product.brand}</p>
                              </div>
                              <div className="text-right flex-shrink-0">
                                <p className="text-[11px] sm:text-xs font-semibold text-blue-600">UGX {product.typical_price.toLocaleString()}</p>
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                      <p className="text-[11px] sm:text-xs text-gray-600 mt-3 text-center">
                        💡 Click any product to auto-fill the form with typical prices
                      </p>
                    </div>
                  )}
                </>
              )}

              {/* Basic Information */}
              <div>
                <h3 className="text-base sm:text-lg font-bold text-gray-900 mb-3 sm:mb-4 flex items-center">
                  <FiTag className="mr-2" />
                  {isServiceForm ? 'Service Details' : 'Product Details'} {quickAddMode && !isServiceForm && <span className="ml-2 text-sm text-green-600">(Auto-filled or customize)</span>}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* SKU */}
                  {!isServiceForm && (<>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      SKU * <span className="text-xs text-gray-500">(Product Code)</span>
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        name="sku"
                        value={formData.sku}
                        onChange={handleChange}
                        className={`min-w-0 flex-1 px-3 sm:px-4 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 ${
                          errors.sku ? 'border-red-500' : 'border-gray-300'
                        }`}
                        placeholder="e.g., PROD-0001"
                      />
                      <button
                        type="button"
                        onClick={generateSKU}
                        className="flex-shrink-0 whitespace-nowrap px-3 sm:px-4 py-2 bg-gray-600 text-white rounded-lg hover:bg-gray-700 active:scale-95"
                        title="Generate SKU"
                      >
                        Auto
                      </button>
                    </div>
                    {errors.sku && <p className="text-red-500 text-xs mt-1">{errors.sku}</p>}
                  </div>

                  {/* Barcode */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      <FiHash className="inline mr-1" />
                      Barcode <span className="text-xs text-gray-500">(Optional)</span>
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        name="barcode"
                        value={formData.barcode}
                        onChange={handleChange}
                        className="min-w-0 flex-1 px-3 sm:px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                        placeholder="e.g., 1234567890123"
                      />
                      <button
                        type="button"
                        onClick={() => setShowBarcodeScanner(true)}
                        className="flex-shrink-0 whitespace-nowrap px-3 sm:px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors flex items-center gap-1.5 active:scale-95"
                        title="Scan barcode with camera or barcode gun"
                      >
                        <FiCamera className="h-4 w-4" />
                        <span className="text-xs sm:text-sm">Scan</span>
                      </button>
                    </div>
                    {canSuggestCatalogProducts && catalogLookupMode === 'barcode' && searchingBarcodeMatches && (
                      <p className="sr-only" role="status">Checking product names from other stores…</p>
                    )}
                    {canSuggestCatalogProducts && catalogLookupMode === 'barcode' && barcodeMatches.length > 0 && (
                      <div className="mt-2 overflow-hidden rounded-lg border border-blue-200 bg-white shadow-sm" role="group" aria-label="Matching products from other stores">
                        <p className="border-b border-blue-100 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-800">
                          Choose a match to fill its name and exact barcode. You can edit both:
                        </p>
                        {barcodeMatches.map((product) => (
                          <button
                            key={product.id}
                            type="button"
                            onClick={() => useBarcodeMatch(product)}
                            className="flex w-full items-center justify-between gap-3 border-b border-gray-100 px-3 py-2 text-left last:border-b-0 hover:bg-blue-50 focus:bg-blue-50 focus:outline-none"
                          >
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-medium text-gray-900">{product.name}</span>
                              <span className="block truncate text-xs text-gray-500">
                                {[product.brand, product.barcode ? `Barcode: ${product.barcode}` : null].filter(Boolean).join(' · ') || 'No barcode'}
                              </span>
                            </span>
                            <span className="flex-shrink-0 text-xs text-blue-700">Use product</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  </>)}

                  {/* Product Name */}
                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      {isServiceForm ? 'Service Name *' : 'Product Name *'}
                    </label>
                    <input
                      type="text"
                      name="name"
                      value={formData.name}
                      onChange={handleChange}
                      className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 ${
                        errors.name ? 'border-red-500' : 'border-gray-300'
                      }`}
                      placeholder={isServiceForm ? 'e.g., Wash & fold laundry (per kg)' : 'e.g., iPhone 15 Pro Max 256GB'}
                    />
                    {errors.name && <p className="text-red-500 text-xs mt-1">{errors.name}</p>}
                    {canSuggestCatalogProducts && catalogLookupMode === 'name' && searchingBarcodeMatches && (
                      <p className="sr-only" role="status">Searching matching products…</p>
                    )}
                    {canSuggestCatalogProducts && catalogLookupMode === 'name' && barcodeMatches.length > 0 && (
                      <div className="mt-2 overflow-hidden rounded-lg border border-blue-200 bg-white shadow-sm" role="group" aria-label="Matching catalog products">
                        <p className="border-b border-blue-100 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-800">
                          Select a match to fill its name and exact barcode. You can edit both:
                        </p>
                        {barcodeMatches.map((product) => (
                          <button
                            key={product.id}
                            type="button"
                            onClick={() => useBarcodeMatch(product)}
                            className="flex w-full items-center justify-between gap-3 border-b border-gray-100 px-3 py-2 text-left last:border-b-0 hover:bg-blue-50 focus:bg-blue-50 focus:outline-none"
                          >
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-medium text-gray-900">{product.name}</span>
                              <span className="block truncate text-xs text-gray-500">
                                {[product.brand, product.barcode ? `Barcode: ${product.barcode}` : null].filter(Boolean).join(' · ') || 'No barcode'}
                              </span>
                            </span>
                            <span className="flex-shrink-0 text-xs text-blue-700">Use product</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Brand */}
                  {!isServiceForm && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Brand
                    </label>
                    <input
                      type="text"
                      name="brand"
                      value={formData.brand}
                      onChange={handleChange}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                      placeholder="e.g., Apple"
                    />
                  </div>

                  )}

                  {/* Category */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      {isServiceForm ? 'Service category' : 'Category'} <span className="text-xs text-gray-500">(Optional)</span>
                    </label>
                    <select
                      name="category_id"
                      value={formData.category_id}
                      onChange={handleChange}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">{isServiceForm ? 'Select service category' : 'Select Category'}</option>
                      {visibleCategories.map(cat => (
                        <option key={cat.id} value={cat.id}>{cat.name}</option>
                      ))}
                    </select>
                  </div>

                  {isSupplierMode ? (
                    <>
                  {/* Supply terms: replaces the store-only POS mode in supplier mode */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">Sold by (unit)</label>
                    <select
                      name="unit"
                      value={formData.unit}
                      onChange={handleChange}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    >
                      {SUPPLIER_CATALOG_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                    </select>
                    <label className="block text-sm font-medium text-gray-700 mt-3 mb-2">Minimum order</label>
                    <input
                      type="number"
                      min="1"
                      name="min_order_qty"
                      value={formData.min_order_qty}
                      onChange={handleChange}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    />
                    <p className="text-xs text-gray-500 mt-1">
                      Buyers order in {formData.unit || 'units'}, at least {formData.min_order_qty || 1} at a time.
                    </p>
                  </div>
                    </>
                  ) : (
                    <>
                  {/* POS inventory behavior */}
                  <div className={isServiceForm ? 'md:col-span-2' : undefined}>
                    {!serviceLocked && (
                      <>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      POS inventory mode
                    </label>
                    <select
                      name="inventory_mode"
                      value={formData.inventory_mode}
                      onChange={handleChange}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="stock_controlled">Stock controlled</option>
                      <option value="listing_only">Listing only (restaurant/café)</option>
                      <option value="batch_controlled">Batch controlled (pharmacy)</option>
                      <option value="service_item">Service item</option>
                    </select>
                    <p className="text-xs text-gray-500 mt-1">
                      Listing-only products remain sellable without fixed quantities.
                    </p>
                      </>
                    )}
                    {formData.inventory_mode === 'service_item' && (
                      <>
                        <label className={`flex items-center gap-2 ${serviceLocked ? '' : 'mt-3'} text-sm text-gray-700`}>
                          <input
                            type="checkbox"
                            name="is_bookable"
                            checked={formData.is_bookable}
                            onChange={e => setFormData(prev => ({ ...prev, is_bookable: e.target.checked }))}
                          />
                          📅 Customers can book this (shows up under the store's Bookings tab)
                        </label>
                        {formData.is_bookable && (
                          <div className="mt-2">
                            <label className="block text-xs font-medium text-gray-500 mb-2">How do customers book this?</label>
                            <BookingTypePicker
                              value={formData.booking_type}
                              onChange={(id) => setFormData(prev => ({ ...prev, booking_type: id }))}
                            />
                          </div>
                        )}
                      </>
                    )}
                  </div>
                    </>
                  )}

                  {/* Wholesale quantity-tier pricing */}
                  {businessType === 'wholesale' && !isServiceForm && (
                    <div className="md:col-span-2 border border-blue-200 bg-blue-50 rounded-lg p-4">
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        📦 Quantity price tiers <span className="text-xs text-gray-500">{isSupplierMode ? '(optional — buyers see these bulk prices when they order more)' : '(optional — bulk pricing applied automatically in POS)'}</span>
                      </label>
                      <div className="space-y-2">
                        {priceTiers.map((tier, index) => (
                          <div key={index} className="flex items-center gap-2">
                            <input
                              type="number"
                              min="1"
                              placeholder="Min qty"
                              value={tier.min_quantity}
                              onChange={(e) => setPriceTiers(prev => prev.map((t, i) => i === index ? { ...t, min_quantity: e.target.value } : t))}
                              className="w-20 sm:w-28 min-w-0 px-2 sm:px-3 py-2 border border-gray-300 rounded-lg text-sm"
                            />
                            <span className="text-sm text-gray-500 whitespace-nowrap">units @</span>
                            <input
                              type="number"
                              min="0"
                              placeholder="Unit price"
                              value={tier.unit_price}
                              onChange={(e) => setPriceTiers(prev => prev.map((t, i) => i === index ? { ...t, unit_price: e.target.value } : t))}
                              className="min-w-0 flex-1 px-2 sm:px-3 py-2 border border-gray-300 rounded-lg text-sm"
                            />
                            <button
                              type="button"
                              onClick={() => setPriceTiers(prev => prev.filter((_, i) => i !== index))}
                              className="text-red-500 hover:text-red-700 px-2 flex-shrink-0"
                            >
                              <FiX />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => setPriceTiers(prev => [...prev, { min_quantity: '', unit_price: '' }])}
                          className="text-sm text-blue-600 hover:text-blue-800 font-medium"
                        >
                          + Add price tier
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Boutique-style variants (size/color) */}
                  {businessType === 'boutique' && !isServiceForm && (
                    <div className="md:col-span-2 border border-pink-200 bg-pink-50 rounded-lg p-4">
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        👗 Variants <span className="text-xs text-gray-500">(optional — e.g. Size: M, Color: Red — each with its own stock)</span>
                      </label>
                      <div className="space-y-2">
                        {variants.map((variant, index) => (
                          <div key={index} className="flex items-center gap-2 flex-wrap">
                            <input
                              type="text"
                              placeholder="Name (e.g. Size)"
                              value={variant.variant_name}
                              onChange={(e) => setVariants(prev => prev.map((v, i) => i === index ? { ...v, variant_name: e.target.value } : v))}
                              className="w-28 px-3 py-2 border border-gray-300 rounded-lg text-sm"
                            />
                            <input
                              type="text"
                              placeholder="Value (e.g. M)"
                              value={variant.variant_value}
                              onChange={(e) => setVariants(prev => prev.map((v, i) => i === index ? { ...v, variant_value: e.target.value } : v))}
                              className="w-24 px-3 py-2 border border-gray-300 rounded-lg text-sm"
                            />
                            <input
                              type="number"
                              placeholder="Price +/-"
                              value={variant.price_adjustment}
                              onChange={(e) => setVariants(prev => prev.map((v, i) => i === index ? { ...v, price_adjustment: e.target.value } : v))}
                              className="w-24 px-3 py-2 border border-gray-300 rounded-lg text-sm"
                            />
                            <input
                              type="number"
                              min="0"
                              placeholder="Stock"
                              value={variant.stock_quantity}
                              onChange={(e) => setVariants(prev => prev.map((v, i) => i === index ? { ...v, stock_quantity: e.target.value } : v))}
                              className="w-20 px-3 py-2 border border-gray-300 rounded-lg text-sm"
                            />
                            <button
                              type="button"
                              onClick={() => setVariants(prev => prev.filter((_, i) => i !== index))}
                              className="text-red-500 hover:text-red-700 px-2"
                            >
                              <FiX />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => setVariants(prev => [...prev, { variant_name: '', variant_value: '', price_adjustment: '', stock_quantity: '' }])}
                          className="text-sm text-pink-600 hover:text-pink-800 font-medium"
                        >
                          + Add variant
                        </button>
                      </div>
                    </div>
                  )}

                  {!isSupplierMode && !isServiceForm && (
                    <>
                  {/* Supplier */}
                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      <FiTruck className="inline mr-1" />
                      Supplier <span className="text-xs text-gray-500">(Optional)</span>
                    </label>
                    <select
                      name="supplier_id"
                      value={formData.supplier_id}
                      onChange={handleChange}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">Select Supplier</option>
                      {suppliers.map(sup => (
                        <option key={sup.id} value={sup.id}>
                          {sup.company_name} {sup.contact_person && `(${sup.contact_person})`}
                        </option>
                      ))}
                    </select>
                  </div>
                    </>
                  )}

                  {/* Description */}
                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      {isServiceForm ? 'What\'s included' : 'Description'}
                    </label>
                    <textarea
                      name="description"
                      value={formData.description}
                      onChange={handleChange}
                      rows="3"
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                      placeholder={isServiceForm ? 'e.g., Wash, dry and fold up to 5 kg. Ready in 24 hours.' : 'Product description...'}
                    />
                  </div>

                  {!isSupplierMode && !isServiceForm && (
                    <>
                  {/* Optional pharmacy fields. The database applies these only
                      to pharmacy products and keeps other business types safe. */}
                  <div className="md:col-span-2 border-t pt-4">
                    <h3 className="text-sm font-bold text-gray-800 mb-3">Pharmacy details (optional)</h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <input className="w-full px-3 py-2 border border-gray-300 rounded-lg" name="generic_name" value={formData.generic_name} onChange={handleChange} placeholder="Generic name" />
                      <input className="w-full px-3 py-2 border border-gray-300 rounded-lg" name="medicine_category" value={formData.medicine_category} onChange={handleChange} placeholder="Medicine category" />
                      <input className="w-full px-3 py-2 border border-gray-300 rounded-lg" name="strength" value={formData.strength} onChange={handleChange} placeholder="Strength (e.g. 500mg)" />
                      <input className="w-full px-3 py-2 border border-gray-300 rounded-lg" name="dosage_form" value={formData.dosage_form} onChange={handleChange} placeholder="Dosage form" />
                      <input className="w-full px-3 py-2 border border-gray-300 rounded-lg" name="manufacturer" value={formData.manufacturer} onChange={handleChange} placeholder="Manufacturer" />
                      <input className="w-full px-3 py-2 border border-gray-300 rounded-lg" type="date" name="expiry_date" value={formData.expiry_date} onChange={handleChange} />
                      <input className="w-full px-3 py-2 border border-gray-300 rounded-lg" name="batch_number" value={formData.batch_number} onChange={handleChange} placeholder="Batch / lot number" />
                      <label className="flex items-center gap-2 text-sm text-gray-700">
                        <input type="checkbox" name="prescription_required" checked={formData.prescription_required} onChange={e => setFormData(prev => ({ ...prev, prescription_required: e.target.checked }))} />
                        Prescription required
                      </label>
                      <label className="flex items-center gap-2 text-sm text-gray-700">
                        <input type="checkbox" name="controlled_medicine" checked={formData.controlled_medicine} onChange={e => setFormData(prev => ({ ...prev, controlled_medicine: e.target.checked }))} />
                        Controlled medicine
                      </label>
                    </div>
                  </div>
                    </>
                  )}
                </div>
              </div>

              {/* Pricing */}
              <div>
                <h3 className="text-base sm:text-lg font-bold text-gray-900 mb-3 sm:mb-4 flex items-center">
                  <FiDollarSign className="mr-2" />
                  Pricing (UGX)
                </h3>

                {/* A service can have one price, a range, or none until the customer asks */}
                {isServiceForm && (
                  <div className="mb-4" data-testid="service-price-mode">
                    <p className="text-sm font-medium text-gray-700 mb-2">How do you price this service?</p>
                    <div className="grid grid-cols-3 gap-2" role="group" aria-label="Service price type">
                      {[
                        { id: 'fixed', label: 'One price', hint: 'e.g. UGX 20,000' },
                        { id: 'range', label: 'Price range', hint: 'e.g. 20,000 – 50,000' },
                        { id: 'quote', label: 'Ask for a quote', hint: 'Price agreed first' },
                      ].map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => choosePriceMode(option.id)}
                          aria-pressed={priceMode === option.id}
                          className={`rounded-lg border px-2 py-2 sm:py-2.5 text-center transition ${
                            priceMode === option.id
                              ? 'border-blue-600 bg-blue-50 text-blue-700 ring-1 ring-blue-600'
                              : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                          }`}
                        >
                          <span className="block text-xs sm:text-sm font-semibold leading-tight">{option.label}</span>
                          <span className="block text-[10px] sm:text-xs text-gray-500 leading-tight mt-0.5">{option.hint}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Price in shillings, or fix it in ICEC-S (the stable coin) so inflation can't eat it.
                    A range or a quote is always in shillings. */}
                {!(isServiceForm && priceMode !== 'fixed') && (
                <div className={`sc-scope sc-flat mb-4 p-3 ${isSupplierMode ? 'sc-supplier' : ''}`} data-testid="price-unit-picker">
                  <StableCoinStyles />
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="sc-text text-sm font-medium">Set my price in</span>
                    <div className="flex gap-1" role="group" aria-label="Price currency">
                      <button
                        type="button"
                        onClick={() => choosePriceUnit(PRICE_UNIT_LOCAL)}
                        aria-pressed={!stableMode}
                        className={`sc-btn ${!stableMode ? 'sc-btn-on' : ''}`}
                      >
                        UGX
                      </button>
                      <button
                        type="button"
                        onClick={() => choosePriceUnit(PRICE_UNIT_STABLE)}
                        disabled={!stableReady && !stableMode}
                        aria-pressed={stableMode}
                        className={`sc-btn ${stableMode ? 'sc-btn-on' : ''}`}
                      >
                        ICEC-S (stable coin)
                      </button>
                    </div>
                  </div>
                  <p className="sc-muted mt-2 text-xs">
                    {stableQuote === null && 'Checking the ICEC-S price…'}
                    {stableQuote?.status === 'missing' && 'ICEC-S stable pricing is not installed on this system yet, so prices are in UGX.'}
                    {(stableQuote?.status === 'unavailable' || stableQuote?.status === 'error') && 'ICEC-S has no live price right now, so prices stay in UGX. Try again shortly.'}
                    {stableReady && (stableMode
                      ? 'The shilling price below follows ICEC-S automatically, so it keeps its value as the shilling weakens.'
                      : 'One ICEC-S is worth one US dollar and never less than its start value grown by Uganda’s inflation. Price in it and this item keeps its real value as the shilling weakens.')}
                    {stableReady && <> Today 1 ICEC-S = <b className="sc-title">UGX {Number(stableQuote.rate).toLocaleString(undefined, { maximumFractionDigits: 2 })}</b>.</>}
                  </p>
                  {stableReady && stableQuote.stale && (
                    <p className="sc-pill sc-pill-warn mt-1">The live exchange rates are a few hours old, so this price may move slightly when they refresh</p>
                  )}
                </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Cost Price */}
                  {!isServiceForm && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Cost Price * <span className="text-xs text-gray-500">(Buying)</span>
                    </label>
                    <input
                      type="number"
                      name="cost_price"
                      value={formData.cost_price}
                      onChange={handleChange}
                      min="0"
                      step="0.01"
                      className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 ${
                        errors.cost_price ? 'border-red-500' : 'border-gray-300'
                      }`}
                      placeholder="0.00"
                    />
                    {errors.cost_price && <p className="text-red-500 text-xs mt-1">{errors.cost_price}</p>}
                  </div>

                  )}

                  {/* Selling Price */}
                  {isServiceForm && priceMode === 'quote' ? (
                    <div className="md:col-span-3 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">
                      Customers will see <b>Ask for a quote</b> instead of a price, and can still message or book you. Nothing to enter here.
                    </div>
                  ) : (
                  <>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      {isServiceForm ? (priceMode === 'range' ? 'From (lowest price) *' : 'Price *') : 'Selling Price *'} <span className="text-xs text-gray-500">({sellingPriceTaxIncluded ? 'tax included' : 'tax added at checkout'})</span>
                    </label>
                    {stableMode ? (
                      <>
                        <input
                          type="number"
                          name="stable_price"
                          value={stablePrice}
                          onChange={(e) => setStablePrice(e.target.value)}
                          min="0"
                          step="0.0001"
                          className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-emerald-500 ${
                            errors.stable_price || errors.selling_price ? 'border-red-500' : 'border-emerald-300'
                          }`}
                          placeholder="0.0000"
                        />
                        {errors.stable_price && <p className="text-red-500 text-xs mt-1">{errors.stable_price}</p>}
                        {stableReady && (
                          <p className="sc-scope sc-good mt-1 text-xs font-medium">
                            = UGX {Number(formData.selling_price || 0).toLocaleString()} today · updates as ICEC-S moves
                          </p>
                        )}
                      </>
                    ) : (
                      <input
                        type="number"
                        name="selling_price"
                        value={formData.selling_price}
                        onChange={handleChange}
                        min="0"
                        step="0.01"
                        className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 ${
                          errors.selling_price ? 'border-red-500' : 'border-gray-300'
                        }`}
                        placeholder="0.00"
                      />
                    )}
                    {errors.selling_price && <p className="text-red-500 text-xs mt-1">{errors.selling_price}</p>}
                    <p className="text-xs text-green-700 mt-1">
                      {isSupplierMode
                        ? sellingPriceTaxIncluded ? 'VAT within your listed price' : 'VAT added for the buyer'
                        : sellingPriceTaxIncluded ? 'Tax within this price' : 'Tax added at checkout'}
                      ({formData.tax_rate || 0}%): UGX {(sellingPriceTaxIncluded ? includedTax : sellingPrice * taxRate / 100).toLocaleString(undefined, { maximumFractionDigits: 0 })}
                      {isSupplierMode && !sellingPriceTaxIncluded && ` · Buyer total: UGX ${(sellingPrice + sellingPrice * taxRate / 100).toLocaleString(undefined, { maximumFractionDigits: 0 })}`}
                    </p>
                  </div>

                  {/* Top of the range */}
                  {isServiceForm && priceMode === 'range' && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        To (highest price) * <span className="text-xs text-gray-500">({sellingPriceTaxIncluded ? 'tax included' : 'tax added at checkout'})</span>
                      </label>
                      <input
                        type="number"
                        name="price_max"
                        value={formData.price_max}
                        onChange={handleChange}
                        min="0"
                        step="0.01"
                        className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 ${
                          errors.price_max ? 'border-red-500' : 'border-gray-300'
                        }`}
                        placeholder="0.00"
                      />
                      {errors.price_max && <p className="text-red-500 text-xs mt-1">{errors.price_max}</p>}
                      <p className="text-xs text-gray-500 mt-1">Customers see "UGX {Number(formData.selling_price || 0).toLocaleString()} - {Number(formData.price_max || 0).toLocaleString()}".</p>
                    </div>
                  )}
                  </>
                  )}

                  {/* Tax Rate */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      VAT Rate (%)
                    </label>
                    <input
                      type="number"
                      name="tax_rate"
                      value={formData.tax_rate}
                      onChange={handleChange}
                      min="0"
                      max="100"
                      step="0.01"
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor="product-tax-mode">
                      {isSupplierMode ? 'Supply price VAT mode' : 'Selling price tax mode'}
                    </label>
                    {isSupplierMode ? (
                      <div id="product-tax-mode" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm font-medium text-green-800">
                        VAT is included in the supplier price
                      </div>
                    ) : (
                      <select
                        id="product-tax-mode"
                        name="tax_included"
                        value={formData.tax_included == null ? '' : String(formData.tax_included)}
                        onChange={handleChange}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="">Use store default ({storeTaxIncluded ? 'tax included' : 'tax added'})</option>
                        <option value="true">Tax included in this product price</option>
                        <option value="false">Add tax to this product price</option>
                      </select>
                    )}
                    <p className="mt-1 text-xs text-gray-500">
                      {isSupplierMode
                        ? 'The amount you enter is the final amount buyers pay; VAT is not added again.'
                        : 'Choose a product-specific rule, or inherit the general setting from Store Settings.'}
                    </p>
                  </div>
                </div>

                {/* Profit & Markup Display */}
                {!isServiceForm && (formData.cost_price && formData.selling_price) && (
                  <div className="mt-4 p-4 bg-green-50 border border-green-200 rounded-lg">
                    <div className="grid grid-cols-2 gap-4 text-sm">
                      <div>
                        <span className="text-gray-600">Markup:</span>
                        <span className="ml-2 font-bold text-green-700">{calculatedMarkup}%</span>
                      </div>
                      <div>
                        <span className="text-gray-600">Profit per Unit:</span>
                        <span className="ml-2 font-bold text-green-700">
                          UGX {calculatedProfit.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Inventory Settings: a service has no stock to track */}
              {!isServiceForm && (
              <div>
                <h3 className="text-base sm:text-lg font-bold text-gray-900 mb-3 sm:mb-4 flex items-center">
                  <FiBox className="mr-2" />
                  {isSupplierMode ? 'Stock on hand' : 'Inventory Settings'}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Initial Stock */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Initial Stock *
                    </label>
                    <input
                      type="number"
                      name="initial_stock"
                      value={formData.initial_stock}
                      onChange={handleChange}
                      min="0"
                      className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 ${
                        errors.initial_stock ? 'border-red-500' : 'border-gray-300'
                      }`}
                      placeholder="0"
                    />
                    {errors.initial_stock && <p className="text-red-500 text-xs mt-1">{errors.initial_stock}</p>}
                  </div>

                  {/* Minimum Stock */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Minimum Stock <span className="text-xs text-gray-500">(Alert Level)</span>
                    </label>
                    <input
                      type="number"
                      name="minimum_stock"
                      value={formData.minimum_stock}
                      onChange={handleChange}
                      min="0"
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  {!isSupplierMode && (
                    <>
                  {/* Maximum Stock */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Maximum Stock
                    </label>
                    <input
                      type="number"
                      name="maximum_stock"
                      value={formData.maximum_stock}
                      onChange={handleChange}
                      min="0"
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  {/* Reorder Point */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Reorder Point <span className="text-xs text-gray-500">(Auto-reorder)</span>
                    </label>
                    <input
                      type="number"
                      name="reorder_point"
                      value={formData.reorder_point}
                      onChange={handleChange}
                      min="0"
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  {/* Location */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      <FiMapPin className="inline mr-1" />
                      Storage Location
                    </label>
                    <input
                      type="text"
                      name="location"
                      value={formData.location}
                      onChange={handleChange}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                      placeholder="e.g., A1-B2-S3"
                    />
                  </div>

                  {/* Warehouse */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Warehouse
                    </label>
                    <select
                      name="warehouse"
                      value={formData.warehouse}
                      onChange={handleChange}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="Main Warehouse">Main Warehouse</option>
                      <option value="Kampala Branch">Kampala Branch</option>
                      <option value="Entebbe Branch">Entebbe Branch</option>
                      <option value="Jinja Branch">Jinja Branch</option>
                    </select>
                  </div>
                    </>
                  )}
                </div>
              </div>
              )}
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3 mt-6 sm:mt-8 pt-3 sm:pt-6 border-t sticky bottom-0 bg-white pb-[max(0.25rem,env(safe-area-inset-bottom))]">
            <div className="text-[11px] sm:text-sm text-gray-500 order-2 sm:order-1">
              <FiAlertCircle className="inline mr-1" />
              Fields marked with * are required
            </div>
            <div className="flex gap-2 sm:gap-3 order-1 sm:order-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 sm:flex-initial min-w-0 whitespace-nowrap px-3 sm:px-6 py-3 sm:py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors text-sm sm:text-base active:scale-95"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading || loadingData || uploadingImage}
                className="flex-[2] sm:flex-initial min-w-0 whitespace-nowrap px-3 sm:px-6 py-3 sm:py-2 bg-gradient-to-r from-blue-600 to-purple-600 text-white rounded-lg hover:from-blue-700 hover:to-purple-700 transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed text-sm sm:text-base"
              >
                {loading || uploadingImage ? (
                  <>
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                    <span>{isEditMode ? 'Saving…' : (isSupplierMode ? 'Adding to Catalog…' : isServiceForm ? 'Adding Service…' : 'Adding Product…')}</span>
                  </>
                ) : (
                  <>
                    <FiSave className="h-4 w-4" />
                    <span>{isEditMode ? 'Save Changes' : (isSupplierMode ? 'Add to Catalog' : isServiceForm ? 'Add Service' : 'Add Product')}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
      </div>
      
      {/* Barcode Scanner Modal */}
      {showBarcodeScanner && (
        <DualScannerInterface
          onBarcodeScanned={handleBarcodeScanned}
          onClose={() => setShowBarcodeScanner(false)}
          context="admin"
        />
      )}

      {showImagePicker && (
        <ProductPhotoSource
          initialQuery={formData.name || ''}
          onClose={() => setShowImagePicker(false)}
          onSelect={handleExistingImageSelect}
          onUploadNew={() => {
            setShowImagePicker(false);
            fileInputRef.current?.click();
          }}
        />
      )}
    </>
  );
};

export default AddProductModal;

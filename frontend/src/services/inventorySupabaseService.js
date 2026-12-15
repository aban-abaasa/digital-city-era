/**
 * SUPERMARTKERA Inventory Service - Supabase Integration
 * 
 * Centralized inventory management service that connects all portals:
 * - Manager Portal: Full inventory control and analytics
 * - Employee/Cashier Portal: View products, check stock, update after sales
 * - Supplier Portal: View products they supply, update delivery status
 * - Customer Portal: View available products and stock status
 * 
 * This service ensures all portals work with the same real-time inventory data
 */

import { supabase, supabaseConfig, utils } from './supabase';
import { generateStoreBarcode } from '../utils/storeBarcodes';
import { toast } from 'react-toastify';

/**
 * Record a stock purchase (new product's initial stock, or a restock) in the
 * shared ICAN ledger so it reaches the owner's Financial Summary report —
 * a supermarket/pharmacy/store is a business like any CMMS-tracked one, it
 * just wasn't feeding the report before. Catalog items are goods held for
 * resale by definition, so this tags them as current-asset stock (COGS)
 * directly rather than running each one through an AI classifier the way
 * CMMS's mixed spare-parts/tools/equipment inventory needs.
 * Best-effort: never blocks or fails the product/stock write it's called from.
 */
export const recordSupermarketStockLedgerEntry = async (supermarketId, { productName, category, amount, note }) => {
  if (!amount || amount <= 0 || !supermarketId) return;
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data: store } = await supabase
      .from('supermarkets')
      .select('pichin_business_profile_id')
      .eq('id', supermarketId)
      .maybeSingle();

    const description = `${productName || 'Stock item'}${category ? ` (${category})` : ''} — supermarket inventory${note ? `: ${note}` : ''}`;

    const { error } = await supabase.from('ican_transactions').insert([{
      user_id: user.id,
      transaction_type: 'expense',
      amount,
      currency: 'UGX',
      description,
      status: 'completed',
      business_profile_id: store?.pichin_business_profile_id || null,
      metadata: {
        category: 'supermarket_inventory',
        source_app: 'digital-city-era',
        record_category: 'business',
        accounting_type: 'cogs',
        product_name: productName,
        supermarket_id: supermarketId
      }
    }]);
    if (error) console.warn('⚠️ Could not record supermarket stock ledger entry:', error.message);
  } catch (err) {
    console.warn('⚠️ Supermarket stock ledger entry failed:', err.message);
  }
};

/**
 * products.supermarket_id is a real foreign key. When an account is still linked to a store
 * that has since been deleted, Postgres answers with a raw constraint message that tells the
 * admin nothing; say what is actually wrong and how to fix it.
 */
const explainProductSaveError = (error) => {
  const text = `${error?.message || ''} ${error?.details || ''}`;
  if (error?.code === '23503' && /supermarket_id/.test(text)) {
    return 'This account is linked to a store that no longer exists, so the item could not be saved. Sign out and back in; if it persists, ask support to re-link your account to your business.';
  }
  return error?.message || 'Unknown error';
};

class InventorySupabaseService {
  constructor() {
    this.cache = new Map();
    this.cacheTimeout = 5000; // 5 seconds cache
    this.subscribers = new Set();
    this._supermarketIdPromise = null;
  }

  /**
   * Resolves the signed-in user's supermarket_id — it lives directly on the
   * users row. Rows created by different signup paths over time link to
   * auth either via auth_id (older trigger) or by using auth.users.id as
   * users.id directly (newer trigger), so match either. Each supermarket's
   * products/inventory are isolated from every other supermarket's — this
   * is what scopes writes (and should scope reads) to the right one.
   * Memoized per signed-in user since bulk imports call this once per row. The memo
   * must not outlive the account: an admin who switches to another account or role
   * portal in the same tab would otherwise keep writing to the previous account's
   * store (or to a store that no longer exists, which fails the products FK).
   */
  async getCurrentSupermarketId() {
    const { data: { session } } = await supabase.auth.getSession();
    const sessionUserId = session?.user?.id || null;
    if (this._supermarketIdUserId !== sessionUserId) {
      this._supermarketIdPromise = null;
      this._supermarketIdUserId = sessionUserId;
    }
    if (this._supermarketIdPromise) return this._supermarketIdPromise;

    this._supermarketIdPromise = (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return null;

      const { data: userRow } = await supabase
        .from('users')
        .select('id, supermarket_id')
        .or(`auth_id.eq.${user.id},id.eq.${user.id}`)
        .maybeSingle();

      // An admin's owned store is the canonical context when that admin opens
      // another role portal.
      // limit(1) rather than maybeSingle(): an owner with two stores makes maybeSingle() error
      // out and fall through to a possibly stale users.supermarket_id.
      const { data: ownedRows } = await supabase
        .from('supermarkets')
        .select('id')
        .eq('owner_user_id', user.id)
        .order('created_at', { ascending: true })
        .limit(1);
      if (ownedRows?.[0]?.id) return ownedRows[0].id;

      // Staff assignment is authoritative for cashiers/managers. Support both
      // user ID conventions used by older and newer signup flows.
      const staffUserIds = [user.id, userRow?.id].filter(Boolean);
      if (staffUserIds.length) {
        const { data: staffRows } = await supabase
          .from('supermarket_staff')
          .select('supermarket_id, status')
          .in('user_id', staffUserIds)
          .eq('status', 'active')
          .limit(1);
        if (staffRows?.[0]?.supermarket_id) return staffRows[0].supermarket_id;
      }

      return userRow?.supermarket_id || null;
    })();

    // Only a real answer is worth memoizing. A lookup that came back empty or
    // threw (no connection, backend down) must be retried next call —
    // otherwise one failed attempt while offline pins "no supermarket" for
    // the rest of the page's life, even after the connection returns.
    const pending = this._supermarketIdPromise;
    pending.then(
      (id) => { if (!id && this._supermarketIdPromise === pending) this._supermarketIdPromise = null; },
      () => { if (this._supermarketIdPromise === pending) this._supermarketIdPromise = null; }
    );

    return pending;
  }

  // ============================================================================
  // PRODUCTS MANAGEMENT
  // ============================================================================

  /**
   * Get all products with inventory information
   * @param {Object} options - Filter and pagination options
   * @returns {Promise<Array>} Array of products with inventory data
   */
  async getAllProducts(options = {}) {
    try {
      const {
        search = '',
        category = '',
        sortBy = 'name',
        sortOrder = 'asc',
        limit = 100,
        offset = 0,
        includeInactive = false
      } = options;

      if (supabaseConfig.localBusinessServer) {
        if (supabaseConfig.businessType !== 'supermarket' || !supabaseConfig.businessId) return [];

        let localQuery = supabase
          .from('business_local_catalog')
          .select('product_id, name, sku, barcode, price, selling_price, tax_rate, category_id, inventory_mode, is_active, current_stock, reserved_stock, minimum_stock, reorder_point')
          .eq('business_id', supabaseConfig.businessId);

        if (!includeInactive) localQuery = localQuery.eq('is_active', true);
        if (category) localQuery = localQuery.eq('category_id', category);
        if (search) localQuery = localQuery.or(`name.ilike.%${search}%,sku.ilike.%${search}%,barcode.ilike.%${search}%`);

        const localSort = ['name', 'price', 'selling_price', 'sku'].includes(sortBy) ? sortBy : 'name';
        const { data, error } = await localQuery
          .order(localSort, { ascending: sortOrder === 'asc' })
          .range(offset, offset + limit - 1);
        if (error) throw error;

        return (data || []).map((product) => ({
          ...product,
          id: product.product_id,
          stock: Number(product.current_stock) || 0,
          available_stock: (Number(product.current_stock) || 0) - (Number(product.reserved_stock) || 0),
          reserved_stock: Number(product.reserved_stock) || 0,
          minStock: Number(product.minimum_stock) || 0,
          reorderPoint: Number(product.reorder_point) || 0,
          categoryName: 'General',
          supplierName: 'No Supplier',
          inventoryMode: product.inventory_mode || 'stock_controlled',
        }));
      }

      let query = supabase
        .from('products')
        .select(`
          *,
          category:categories(id, name),
          supplier:suppliers(id, company_name, contact_person),
          inventory(
            id,
            product_id,
            current_stock,
            reserved_stock,
            minimum_stock,
            reorder_point,
            reorder_quantity,
            last_stocktake_date,
            last_restock_date
          )
        `);

      // Apply filters
      if (!includeInactive) {
        query = query.eq('is_active', true);
      }

      if (search) {
        query = query.or(`name.ilike.%${search}%,sku.ilike.%${search}%,barcode.ilike.%${search}%`);
      }

      if (category) {
        query = query.eq('category_id', category);
      }

      // Skip supplier filter as products table doesn't have supplier_id column
      // if (supplier) {
      //   query = query.eq('supplier_id', supplier);
      // }

      // Apply sorting
      query = query.order(sortBy, { ascending: sortOrder === 'asc' });

      // Apply pagination
      query = query.range(offset, offset + limit - 1);

      const { data, error } = await query;

      if (error) throw error;

      console.log('🔍 Raw data from Supabase:', data);
      console.log('📦 First product raw data:', data?.[0]);
      
      // Check inventory data
      if (data?.[0]) {
        console.log('📦 First product inventory array:', data[0].inventory);
        console.log('📦 Books inventory details:', {
          name: data[0].name,
          hasInventory: !!data[0].inventory,
          inventoryLength: data[0].inventory?.length || 0,
          inventoryData: data[0].inventory
        });
      }

      // Transform data to match expected format
      const products = data.map(product => {
        const stock = product.inventory?.[0]?.current_stock || 0;
        return {
          ...product,
          stock: stock,
          available_stock: stock - (product.inventory?.[0]?.reserved_stock || 0),
          reserved_stock: product.inventory?.[0]?.reserved_stock || 0,
          minStock: product.inventory?.[0]?.minimum_stock || 0,
          reorderPoint: product.inventory?.[0]?.reorder_point || 0,
          reorderQuantity: product.inventory?.[0]?.reorder_quantity || 100,
          lastStocktakeDate: product.inventory?.[0]?.last_stocktake_date,
          lastRestockDate: product.inventory?.[0]?.last_restock_date,
          categoryName: product.category?.name || 'Uncategorized',
          supplierName: product.supplier?.company_name || 'No Supplier'
        };
      });

      console.log(`✅ Loaded ${products.length} products from Supabase`);
      console.log('📊 Processed products:', products.map(p => ({ name: p.name, sku: p.sku, stock: p.stock })));
      return products;

    } catch (error) {
      console.error('❌ Error fetching products:', error);
      toast.error('Failed to load products: ' + utils.handleError(error));
      return [];
    }
  }

  /**
   * Get a single product by ID
   * @param {string} productId - Product UUID
   * @returns {Promise<Object>} Product with full details
   */
  async getProductById(productId) {
    try {
      const { data, error } = await supabase
        .from('products')
        .select(`
          *,
          category:categories(id, name, description),
          supplier:suppliers(id, company_name, contact_person, phone, email),
          inventory(*)
        `)
        .eq('id', productId)
        .single();

      if (error) throw error;

      return {
        ...data,
        stock: data.inventory?.[0]?.current_stock || 0,
        available_stock: data.inventory?.[0]?.available_stock || 0,
        stockStatus: data.inventory?.[0]?.status || 'unknown'
      };

    } catch (error) {
      console.error('❌ Error fetching product:', error);
      toast.error('Failed to load product details');
      return null;
    }
  }

  /**
   * Get product by SKU or Barcode (for POS scanning)
   * @param {string} code - SKU or Barcode
   * @returns {Promise<Object>} Product details
   */
  async getProductByCode(code) {
    try {
      const { data, error } = await supabase
        .from('products')
        .select(`
          *,
          inventory(current_stock, available_stock, status)
        `)
        .or(`sku.eq.${code},barcode.eq.${code}`)
        .eq('is_active', true)
        .single();

      if (error) throw error;

      return {
        ...data,
        stock: data.inventory?.[0]?.current_stock || 0,
        available_stock: data.inventory?.[0]?.available_stock || 0,
        stockStatus: data.inventory?.[0]?.status || 'unknown'
      };

    } catch (error) {
      console.error('❌ Product not found:', code);
      console.error(error);
      return null;
    }
  }

  /**
   * Create a new product
   * @param {Object} productData - Product information
   * @param {{quiet?: boolean}} options - quiet: skip the success toast (a caller adding many products shows one summary)
   * @returns {Promise<Object>} Created product
   */
  async createProduct(productData, { quiet = false } = {}) {
    try {
      const {
        sku,
        barcode,
        name,
        description,
        category_id,
        supplier_id,
        brand,
        cost_price = 0,
        wholesale_price = 0,
        selling_price = 0,
        tax_rate = 18, // Uganda VAT
        tax_included = null,
        initial_stock = 0,
        minimum_stock = 10,
        reorder_point = 20,
        location = 'Main Storage',
        warehouse = 'Main Warehouse',
        inventory_mode,
        generic_name,
        medicine_category,
        strength,
        dosage_form,
        manufacturer,
        prescription_required = false,
        controlled_medicine = false,
        is_bookable = false,
        booking_type = 'slot',
        expiry_date,
        batch_number,
        price_max
      } = productData;

      // Ensure selling_price is a valid number
      let finalSellingPrice = parseFloat(selling_price);
      let finalCostPrice = parseFloat(cost_price);
      
      // Handle NaN values
      if (isNaN(finalSellingPrice)) finalSellingPrice = 0;
      if (isNaN(finalCostPrice)) finalCostPrice = 0;
      
      // If no selling price, use cost price
      if (finalSellingPrice === 0 && finalCostPrice > 0) {
        finalSellingPrice = finalCostPrice * 1.3; // 30% markup as default
      }
      
      // No price data at all (e.g. a bulk-imported stock/quantity report
      // that doesn't carry pricing) — leave it at 0 rather than fabricating
      // a placeholder price that could be mistaken for a real one and
      // accidentally sold at that amount. Zero is allowed by the schema;
      // the product just needs pricing set later (e.g. via bulk price update).
      if (finalSellingPrice === 0 && finalCostPrice === 0) {
        console.warn('⚠️ No price provided — importing with price left at 0 (needs pricing)');
      }

      console.log(`💰 Product pricing: cost=${finalCostPrice}, selling=${finalSellingPrice}`);

      // Calculate markup percentage
      const markup_percentage = finalCostPrice > 0 
        ? ((finalSellingPrice - finalCostPrice) / finalCostPrice * 100).toFixed(2)
        : 0;

      // Generate guaranteed unique identifiers
      const generateUniqueId = () => {
        const timestamp = Date.now();
        const random1 = Math.random().toString(36).substring(2, 9);
        const random2 = Math.random().toString(36).substring(2, 6);
        return `${timestamp}-${random1}-${random2}`.toUpperCase();
      };
      
      let uniqueBarcode;
      if (barcode && String(barcode).trim()) {
        uniqueBarcode = String(barcode).trim();
      } else {
        uniqueBarcode = `BC-${generateUniqueId()}`;
      }
      
      let uniqueSku;
      if (sku && String(sku).trim()) {
        uniqueSku = String(sku).trim();
      } else {
        uniqueSku = `SKU-${generateUniqueId()}`;
      }
      
      // Each supermarket's catalog is isolated from every other supermarket's
      // (see FIX_SUPERMARKET_ISOLATION_V2.sql) — inventory INSERTs are
      // rejected by RLS unless supermarket_id matches the signed-in user's.
      const supermarketId = await this.getCurrentSupermarketId();

      // No barcode given: make a real one the scanner can read (it can be printed from the Barcodes
      // window) rather than a placeholder nobody can scan. Without a store, the placeholder stays.
      const hadBarcode = Boolean(barcode && String(barcode).trim());
      if (!hadBarcode && supermarketId) uniqueBarcode = generateStoreBarcode({ supermarketId });

      let businessType = 'supermarket';
      if (supermarketId) {
        const { data: store } = await supabase
          .from('supermarkets')
          .select('business_type')
          .eq('id', supermarketId)
          .maybeSingle();
        businessType = store?.business_type || businessType;
      }

      const effectiveInventoryMode = inventory_mode || (
        businessType === 'restaurant_cafe' ? 'listing_only' :
        businessType === 'laundry' ? 'service_item' :
        businessType === 'pharmacy' ? 'stock_controlled' : 'stock_controlled'
      );

      // Insert product with required fields - price/selling_price default to 0
      // (never null) rather than a fabricated placeholder amount.
      const productInsert = {
        name: name || 'Unnamed Product',
        sku: uniqueSku,
        barcode: uniqueBarcode,
        price: finalSellingPrice,
        selling_price: finalSellingPrice,
        wholesale_price: parseFloat(wholesale_price) || 0,
        cost_price: finalCostPrice > 0 ? finalCostPrice : undefined,
        supermarket_id: supermarketId || undefined,
        inventory_mode: effectiveInventoryMode,
        track_inventory: !['listing_only', 'service_item'].includes(effectiveInventoryMode),
        is_service: effectiveInventoryMode === 'service_item'
      };
      console.log('📦 Inserting product:', productInsert);

      // Add optional fields
      if (description && String(description).trim()) productInsert.description = String(description).trim();
      if (category_id) productInsert.category_id = category_id;
      if (brand && String(brand).trim()) productInsert.brand = String(brand).trim();
      if (tax_rate) productInsert.tax_rate = parseFloat(tax_rate) || 18;
      productInsert.tax_included = tax_included == null ? null : Boolean(tax_included);
      if (markup_percentage) productInsert.markup_percentage = parseFloat(markup_percentage);
      if (generic_name) productInsert.generic_name = generic_name;
      if (medicine_category) productInsert.medicine_category = medicine_category;
      if (strength) productInsert.strength = strength;
      if (dosage_form) productInsert.dosage_form = dosage_form;
      if (manufacturer) productInsert.manufacturer = manufacturer;
      productInsert.prescription_required = Boolean(prescription_required);
      productInsert.controlled_medicine = Boolean(controlled_medicine);
      productInsert.is_bookable = effectiveInventoryMode === 'service_item' ? Boolean(is_bookable) : false;
      productInsert.booking_type = productInsert.is_bookable ? (booking_type || 'slot') : 'slot';
      if (expiry_date) productInsert.expiry_date = expiry_date;
      // Top of a service price range (selling_price is the lowest price); only sent when there is one
      if (effectiveInventoryMode === 'service_item' && Number(price_max) > finalSellingPrice) productInsert.price_max = Number(price_max);

      // A barcode made here can, very rarely, match one the page can't see: draw another and retry
      let product;
      for (let attempt = 0; ; attempt += 1) {
        const { data, error: productError } = await supabase
          .from('products')
          .insert(productInsert)
          .select()
          .single();
        if (productError?.code === '23505' && !hadBarcode && supermarketId && attempt < 3) {
          productInsert.barcode = generateStoreBarcode({ supermarketId });
          continue;
        }
        if (productError) {
          if (productError.code === '23503') throw new Error(explainProductSaveError(productError));
          throw productError;
        }
        product = data;
        break;
      }

      // Listing-only and service products deliberately have no POS inventory
      // row. Their availability is controlled by products.is_active.
      let inventory = null;
      if (!['listing_only', 'service_item'].includes(effectiveInventoryMode)) try {
        const { data: inv, error: inventoryError } = await supabase
          .from('inventory')
          .insert({
            product_id: product.id,
            supermarket_id: supermarketId || undefined,
            current_stock: initial_stock || 0,
            minimum_stock: minimum_stock || 0,
            reorder_point: reorder_point || 0,
            storage_location: location,
            warehouse
          })
          .select()
          .single();

        if (!inventoryError) {
          inventory = inv;
        } else {
          console.error('❌ Inventory row creation failed for product', product.id, ':', inventoryError);
        }
      } catch (inventoryCreationError) {
        // Inventory creation failed, continue anyway
        console.error('❌ Inventory row creation failed:', inventoryCreationError);
      }

      if (effectiveInventoryMode === 'batch_controlled' && batch_number && expiry_date) {
        const { error: batchError } = await supabase
          .from('product_inventory_batches')
          .insert({
            product_id: product.id,
            supermarket_id: supermarketId,
            batch_number,
            expiry_date,
            current_stock: initial_stock || 0,
            purchase_price: finalCostPrice,
            selling_price: finalSellingPrice,
            supplier_id: supplier_id || null
          });
        if (batchError) console.error('Pharmacy batch creation failed:', batchError);
      }

      // Initial stock is a real purchase cost — record it in the shared
      // ledger so it reaches the Financial Summary report for this business.
      if (inventory && initial_stock > 0 && finalCostPrice > 0) {
        recordSupermarketStockLedgerEntry(supermarketId, {
          productName: name,
          category: undefined,
          amount: finalCostPrice * initial_stock
        });
      }

      if (!quiet) toast.success(`✅ Product "${name}" created successfully!`);
      return { ...product, inventory };

    } catch (error) {
      console.error('❌ Error creating product:', error);
      toast.error('Failed to create product: ' + utils.handleError(error));
      throw error;
    }
  }

  /**
   * Update product information
   * @param {string} productId - Product UUID
   * @param {Object} updates - Fields to update
   * @returns {Promise<Object>} Updated product
   */
  async updateProduct(productId, updates) {
    try {
      // Recalculate markup if prices changed
      if (updates.cost_price || updates.selling_price) {
        const product = await this.getProductById(productId);
        const costPrice = updates.cost_price || product.cost_price;
        const sellingPrice = updates.selling_price || product.selling_price;
        updates.markup_percentage = costPrice > 0 
          ? ((sellingPrice - costPrice) / costPrice * 100).toFixed(2)
          : 0;
      }

      const { data, error } = await supabase
        .from('products')
        .update(updates)
        .eq('id', productId)
        .select()
        .single();

      if (error) throw error;

      toast.success('✅ Product updated successfully!');
      return data;

    } catch (error) {
      console.error('❌ Error updating product:', error);
      toast.error('Failed to update product');
      throw error;
    }
  }

  /**
   * Delete (deactivate) a product
   * @param {string} productId - Product UUID
   * @returns {Promise<boolean>} Success status
   */
  async deleteProduct(productId) {
    try {
      // Soft delete by setting is_active to false
      const { error } = await supabase
        .from('products')
        .update({ is_active: false })
        .eq('id', productId);

      if (error) throw error;

      toast.success('✅ Product deactivated successfully!');
      return true;

    } catch (error) {
      console.error('❌ Error deleting product:', error);
      toast.error('Failed to delete product');
      return false;
    }
  }

  // ============================================================================
  // INVENTORY MANAGEMENT
  // ============================================================================

  /**
   * Update stock quantity
   * @param {string} productId - Product UUID
   * @param {number} quantity - New quantity
   * @param {string} reason - Reason for update
   * @returns {Promise<Object>} Updated inventory
   */
  async updateStock(productId, quantity, reason = 'Manual adjustment') {
    try {
      // Get current inventory
      const { data: currentInventory, error: fetchError } = await supabase
        .from('inventory')
        .select('*')
        .eq('product_id', productId)
        .single();

      if (fetchError) throw fetchError;

      const previousStock = currentInventory.current_stock;
      const quantityChange = quantity - previousStock;

      // Update inventory
      const { data: updatedInventory, error: updateError } = await supabase
        .from('inventory')
        .update({
          current_stock: quantity,
          last_restocked_at: quantity > previousStock ? new Date().toISOString() : currentInventory.last_restocked_at
        })
        .eq('product_id', productId)
        .select()
        .single();

      if (updateError) throw updateError;

      // Log the movement
      await this.logInventoryMovement({
        product_id: productId,
        movement_type: 'adjustment',
        quantity: quantityChange,
        previous_stock: previousStock,
        new_stock: quantity,
        reference_type: 'manual_adjustment',
        notes: reason
      });

      // A quantity increase is a restock purchase — record it in the shared
      // ledger. Decreases (shrinkage/correction) aren't a new purchase.
      if (quantityChange > 0 && currentInventory.supermarket_id) {
        const { data: product } = await supabase
          .from('products')
          .select('name, cost_price')
          .eq('id', productId)
          .maybeSingle();
        if (product?.cost_price > 0) {
          recordSupermarketStockLedgerEntry(currentInventory.supermarket_id, {
            productName: product.name,
            amount: quantityChange * product.cost_price,
            note: 'restock'
          });
        }
      }

      toast.success(`✅ Stock updated to ${quantity} units`);
      return updatedInventory;

    } catch (error) {
      console.error('❌ Error updating stock:', error);
      toast.error('Failed to update stock');
      throw error;
    }
  }

  /**
   * Adjust stock after sale (for POS/Cashier portal)
   * @param {Array} items - Array of sold items [{product_id, quantity}]
   * @param {string} saleId - Sale reference ID
   * @returns {Promise<boolean>} Success status
   */
  async adjustStockAfterSale(items, saleId, supermarketId = null) {
    try {
      const exactSupermarketId = supermarketId || await this.getCurrentSupermarketId();
      if (!exactSupermarketId) throw new Error('Cannot adjust stock without the cashier supermarket ID');

      const inventoryRows = [];
      for (const item of items) {
        const product_id = item.product_id || item.id;
        const quantity = Number(item.quantity);
        if (!product_id || !(quantity > 0)) throw new Error('Invalid product or quantity in sale');

        // Get current inventory. Rows created before inventory isolation may
        // have a NULL supermarket_id; use one only when this product belongs
        // to the cashier's store, and prefer the exact store row if both exist.
        const { data: inventoryRowsForProduct, error: fetchError } = await supabase
          .from('inventory')
          .select('id, current_stock, supermarket_id')
          .eq('product_id', product_id)
          .or(`supermarket_id.eq.${exactSupermarketId},supermarket_id.is.null`);

        if (fetchError) throw fetchError;

        const inventory = (inventoryRowsForProduct || []).find(row => row.supermarket_id === exactSupermarketId)
          || (inventoryRowsForProduct || []).find(row => !row.supermarket_id);
        if (!inventory) throw new Error(`Inventory record not found for product ${product_id}`);

        const newStock = inventory.current_stock - quantity;

        if (newStock < 0) {
          toast.error(`⚠️ Insufficient stock for product ${product_id}`);
          throw new Error(`Insufficient stock for product ${product_id}`);
        }

        inventoryRows.push({ product_id, quantity, inventory, newStock });
      }

      // Only mutate stock after every line has passed validation. This is
      // important when stock is deducted before an IcanEra PIN is accepted.
      for (const { product_id, quantity, inventory, newStock } of inventoryRows) {
        // Update the row used during validation. This is the exact store row
        // for current data, or the legacy NULL-scoped row for old data.
        const scopedUpdate = supabase
          .from('inventory')
          .update({ current_stock: newStock })
          .eq('id', inventory.id);
        const { error: scopedUpdateError } = await scopedUpdate;

        if (scopedUpdateError) throw scopedUpdateError;

        // Log the movement
        await this.logInventoryMovement({
          product_id,
          supermarket_id: exactSupermarketId,
          movement_type: 'sale',
          quantity: -quantity,
          previous_stock: inventory.current_stock,
          new_stock: newStock,
          reference_type: 'sale',
          reference_id: saleId,
          reference_number: `SALE-${saleId}`,
          notes: `Stock reduced after sale`
        });
      }

      console.log(`✅ Stock adjusted for ${items.length} items`);

      // Sales that picked a specific batch also take the units off that batch.
      await this.recordBatchSale(items);
      return true;

    } catch (error) {
      console.error('❌ Error adjusting stock after sale:', error);
      toast.error('Failed to adjust stock after sale');
      return false;
    }
  }

  /**
   * Reserve stock (for pending orders)
   * @param {string} productId - Product UUID
   * @param {number} quantity - Quantity to reserve
   * @returns {Promise<boolean>} Success status
   */
  async reserveStock(productId, quantity) {
    try {
      const { data: inventory, error: fetchError } = await supabase
        .from('inventory')
        .select('current_stock, reserved_stock')
        .eq('product_id', productId)
        .single();

      if (fetchError) throw fetchError;

      const availableStock = inventory.current_stock - inventory.reserved_stock;

      if (availableStock < quantity) {
        toast.error('⚠️ Insufficient available stock to reserve');
        return false;
      }

      const { error: updateError } = await supabase
        .from('inventory')
        .update({
          reserved_stock: inventory.reserved_stock + quantity
        })
        .eq('product_id', productId);

      if (updateError) throw updateError;

      return true;

    } catch (error) {
      console.error('❌ Error reserving stock:', error);
      return false;
    }
  }

  /**
   * Release reserved stock
   * @param {string} productId - Product UUID
   * @param {number} quantity - Quantity to release
   * @returns {Promise<boolean>} Success status
   */
  async releaseReservedStock(productId, quantity) {
    try {
      const { data: inventory, error: fetchError } = await supabase
        .from('inventory')
        .select('reserved_stock')
        .eq('product_id', productId)
        .single();

      if (fetchError) throw fetchError;

      const newReserved = Math.max(0, inventory.reserved_stock - quantity);

      const { error: updateError } = await supabase
        .from('inventory')
        .update({ reserved_stock: newReserved })
        .eq('product_id', productId);

      if (updateError) throw updateError;

      return true;

    } catch (error) {
      console.error('❌ Error releasing reserved stock:', error);
      return false;
    }
  }

  /**
   * Get low stock products
   * @returns {Promise<Array>} Array of low stock products
   */
  async getLowStockProducts() {
    try {
      const { data, error } = await supabase
        .from('inventory')
        .select(`
          *,
          product:products(id, name, sku, selling_price, category:categories(name))
        `)
        .lte('current_stock', supabase.raw('minimum_stock'))
        .order('current_stock', { ascending: true });

      if (error) throw error;

      return data.map(item => ({
        ...item.product,
        stock: item.current_stock,
        minStock: item.minimum_stock,
        status: item.status
      }));

    } catch (error) {
      console.error('❌ Error fetching low stock products:', error);
      return [];
    }
  }

  /**
   * Get out of stock products
   * @returns {Promise<Array>} Array of out of stock products
   */
  async getOutOfStockProducts() {
    try {
      const { data, error } = await supabase
        .from('inventory')
        .select(`
          *,
          product:products(id, name, sku, selling_price, category:categories(name))
        `)
        .eq('current_stock', 0)
        .order('updated_at', { ascending: false });

      if (error) throw error;

      return data.map(item => ({
        ...item.product,
        stock: 0,
        status: 'out_of_stock'
      }));

    } catch (error) {
      console.error('❌ Error fetching out of stock products:', error);
      return [];
    }
  }

  /**
   * Get inventory statistics
   * @returns {Promise<Object>} Inventory stats
   */
  async getInventoryStats() {
    try {
      // Get total products count
      const { count: totalProducts, error: countError } = await supabase
        .from('products')
        .select('*', { count: 'exact', head: true })
        .eq('is_active', true);

      if (countError) throw countError;

      // Get low stock count
      const { data: lowStockData, error: lowStockError } = await supabase
        .from('inventory')
        .select('id')
        .lte('current_stock', supabase.raw('minimum_stock'));

      if (lowStockError) throw lowStockError;

      // Get out of stock count
      const { count: outOfStock, error: outStockError } = await supabase
        .from('inventory')
        .select('*', { count: 'exact', head: true })
        .eq('current_stock', 0);

      if (outStockError) throw outStockError;

      // Get total inventory value
      const { data: productsData, error: productsError } = await supabase
        .from('products')
        .select('id, cost_price, inventory(current_stock)')
        .eq('is_active', true);

      if (productsError) throw productsError;

      const totalValue = productsData.reduce((sum, product) => {
        const stock = product.inventory?.[0]?.current_stock || 0;
        return sum + (product.cost_price * stock);
      }, 0);

      return {
        totalProducts: totalProducts || 0,
        lowStockItems: lowStockData?.length || 0,
        outOfStockItems: outOfStock || 0,
        totalValue: Math.round(totalValue),
        lastUpdated: new Date().toISOString()
      };

    } catch (error) {
      console.error('❌ Error fetching inventory stats:', error);
      return {
        totalProducts: 0,
        lowStockItems: 0,
        outOfStockItems: 0,
        totalValue: 0,
        lastUpdated: new Date().toISOString()
      };
    }
  }

  // ============================================================================
  // INVENTORY MOVEMENTS & LOGGING
  // ============================================================================

  /**
   * Log inventory movement
   * @param {Object} movementData - Movement details
   * @returns {Promise<Object>} Created movement record
   */
  // Per-batch expiry, quality, price and units left (ADD_BATCH_SELLING_PRICE.sql).
  // Resolves to [] when batch tracking isn't installed so selling carries on as before.
  async getBatchOverview(supermarketId = null) {
    try {
      const id = supermarketId || await this.getCurrentSupermarketId();
      if (!id) return [];
      const { data, error } = await supabase.rpc('product_batch_overview', { p_supermarket_id: id });
      return error ? [] : (data || []);
    } catch {
      return [];
    }
  }

  // Takes sold units off the batches a sale named. Best effort, like the stock
  // update: a failure here never undoes a sale that is already paid for.
  async recordBatchSale(items) {
    const batchItems = (items || [])
      .filter(item => item.batch_id && Number(item.quantity) > 0)
      .map(item => ({ batch_id: item.batch_id, quantity: Number(item.quantity) }));
    if (batchItems.length === 0) return;
    try {
      const { error } = await supabase.rpc('record_batch_sale', { p_items: batchItems });
      if (error) console.warn('Batch stock update failed:', error.message);
    } catch (err) {
      console.warn('Batch stock update failed:', err.message);
    }
  }

  async logInventoryMovement(movementData) {
    try {
      const { data, error } = await supabase
        .from('inventory_movements')
        .insert({
          ...movementData,
          created_at: new Date().toISOString()
        })
        .select()
        .single();

      if (error) {
        // If table doesn't exist, log warning but don't crash
        if (error.code === '404' || error.message?.includes('not found')) {
          console.warn('⚠️ inventory_movements table not found - movement logging skipped');
          return { success: false, warning: 'Table not found' };
        }
        throw error;
      }

      console.log('✅ Inventory movement logged:', data);
      return data;

    } catch (error) {
      console.warn('⚠️ Warning logging inventory movement (non-critical):', error.message);
      // Return success anyway - this is non-critical for transactions
      return { success: true, warning: 'Movement not logged' };
    }
  }

  /**
   * Get inventory movement history
   * @param {string} productId - Product UUID (optional)
   * @param {number} limit - Number of records to fetch
   * @returns {Promise<Array>} Movement history
   */
  async getMovementHistory(productId = null, limit = 50) {
    try {
      let query = supabase
        .from('inventory_movements')
        .select(`
          *,
          product:products(id, name, sku)
        `)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (productId) {
        query = query.eq('product_id', productId);
      }

      const { data, error } = await query;

      if (error) {
        // If table doesn't exist, return empty array
        if (error.code === '404' || error.message?.includes('not found')) {
          console.warn('⚠️ inventory_movements table not found');
          return [];
        }
        throw error;
      }

      return data;

    } catch (error) {
      console.warn('⚠️ Warning fetching movement history:', error.message);
      return [];
    }
  }

  // ============================================================================
  // CATEGORIES MANAGEMENT
  // ============================================================================

  /**
   * Get all categories
   * @returns {Promise<Array>} Array of categories
   */
  async getCategories() {
    try {
      const { data, error } = await supabase
        .from('categories')
        .select('*')
        .eq('is_active', true)
        .order('name', { ascending: true });

      if (error) throw error;

      return data;

    } catch (error) {
      console.error('❌ Error fetching categories:', error);
      return [];
    }
  }

  /**
   * Create a new category
   * @param {Object} categoryData - Category information
   * @returns {Promise<Object>} Created category
   */
  async createCategory(categoryData, { silent = false } = {}) {
    try {
      const { data, error } = await supabase
        .from('categories')
        .insert(categoryData)
        .select()
        .single();

      if (error) throw error;

      if (!silent) toast.success('✅ Category created successfully!');
      return data;

    } catch (error) {
      console.error('❌ Error creating category:', error);
      if (!silent) toast.error('Failed to create category');
      throw error;
    }
  }

  // ============================================================================
  // SUPPLIERS MANAGEMENT
  // ============================================================================

  /**
   * Get all suppliers
   * @returns {Promise<Array>} Array of suppliers
   */
  async getSuppliers(supermarketId = null) {
    try {
      const storeId = supermarketId || await this.getCurrentSupermarketId();
      if (!storeId) return [];

      // Listed suppliers are available directly; product setup does not need
      // a separate application or store-admin approval.
      const { data: supplierRows, error: supplierError } = await supabase
        .from('suppliers')
        .select('id, user_id, company_name, contact_email, contact_phone, is_active')
        .or('is_active.eq.true,is_active.is.null');
      if (supplierError) throw supplierError;

      const supplierUserIds = [...new Set((supplierRows || []).map((supplier) => supplier.user_id).filter(Boolean))];
      if (!supplierUserIds.length) return [];

      const [usersById, usersByAuthId] = await Promise.all([
        supabase.from('users').select('id, auth_id, full_name, phone, email, is_active').in('id', supplierUserIds),
        supabase.from('users').select('id, auth_id, full_name, phone, email, is_active').in('auth_id', supplierUserIds),
      ]);
      if (usersById.error) throw usersById.error;
      if (usersByAuthId.error) throw usersByAuthId.error;

      const userByIdentity = new Map();
      [...(usersById.data || []), ...(usersByAuthId.data || [])].forEach((user) => {
        userByIdentity.set(user.id, user);
        if (user.auth_id) userByIdentity.set(user.auth_id, user);
      });

      const suppliers = (supplierRows || []).flatMap((supplier) => {
        const user = userByIdentity.get(supplier.user_id);
        if (!user || user.is_active === false || supplier.is_active === false) return [];
        return [{
          id: supplier.id,
          user_id: user.id,
          company_name: supplier.company_name || user.full_name || 'Unknown Supplier',
          full_name: user.full_name,
          phone: supplier.contact_phone || user.phone,
          email: supplier.contact_email || user.email,
          business_license: null,
          category: null,
          is_active: supplier.is_active ?? user.is_active,
          rating: null
        }];
      });

      return suppliers.sort((x, y) => x.company_name.localeCompare(y.company_name));

    } catch (error) {
      console.error('❌ Error fetching suppliers:', error);
      return [];
    }
  }

  /**
   * Create a new supplier
   * @param {Object} supplierData - Supplier information
   * @returns {Promise<Object>} Created supplier
   */
  async createSupplier(supplierData, { silent = false } = {}) {
    try {
      const { data, error } = await supabase
        .from('suppliers')
        .insert(supplierData)
        .select()
        .single();

      if (error) throw error;

      if (!silent) toast.success('✅ Supplier created successfully!');
      return data;

    } catch (error) {
      console.error('❌ Error creating supplier:', error);
      if (!silent) toast.error('Failed to create supplier');
      throw error;
    }
  }

  // ============================================================================
  // REAL-TIME SUBSCRIPTIONS
  // ============================================================================

  /**
   * Subscribe to inventory changes
   * @param {Function} callback - Function to call on changes
   * @returns {Object} Subscription channel
   */
  subscribeToInventoryChanges(callback) {
    const channel = supabase
      .channel('inventory_changes')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'inventory'
        },
        (payload) => {
          console.log('📡 Inventory change detected:', payload);
          callback(payload);
        }
      )
      .subscribe();

    this.subscribers.add(channel);
    return channel;
  }

  /**
   * Subscribe to product changes
   * @param {Function} callback - Function to call on changes
   * @returns {Object} Subscription channel
   */
  subscribeToProductChanges(callback) {
    const channel = supabase
      .channel('product_changes')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'products'
        },
        (payload) => {
          console.log('📡 Product change detected:', payload);
          callback(payload);
        }
      )
      .subscribe();

    this.subscribers.add(channel);
    return channel;
  }

  /**
   * Unsubscribe from all channels
   */
  unsubscribeAll() {
    this.subscribers.forEach(channel => {
      supabase.removeChannel(channel);
    });
    this.subscribers.clear();
  }

  // ============================================================================
  // UTILITY FUNCTIONS
  // ============================================================================

  /**
   * Search products (for POS and other portals)
   * @param {string} searchTerm - Search term
   * @param {number} limit - Maximum results
   * @returns {Promise<Array>} Matching products
   */
  async searchProducts(searchTerm, limit = 20) {
    if (!searchTerm || searchTerm.length < 2) {
      return [];
    }

    try {
      const { data, error } = await supabase
        .from('products')
        .select(`
          *,
          inventory(current_stock, available_stock, status)
        `)
        .or(`name.ilike.%${searchTerm}%,sku.ilike.%${searchTerm}%,barcode.ilike.%${searchTerm}%`)
        .eq('is_active', true)
        .limit(limit);

      if (error) throw error;

      return data.map(product => ({
        ...product,
        stock: product.inventory?.[0]?.current_stock || 0,
        available_stock: product.inventory?.[0]?.available_stock || 0,
        stockStatus: product.inventory?.[0]?.status || 'unknown'
      }));

    } catch (error) {
      console.error('❌ Error searching products:', error);
      return [];
    }
  }

  /**
   * Clear cache
   */
  clearCache() {
    this.cache.clear();
  }

  /**
   * Get cached data
   * @param {string} key - Cache key
   * @returns {any} Cached data or null
   */
  getCached(key) {
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.timestamp < this.cacheTimeout) {
      return cached.data;
    }
    return null;
  }

  /**
   * Set cached data
   * @param {string} key - Cache key
   * @param {any} data - Data to cache
   */
  setCached(key, data) {
    this.cache.set(key, {
      data,
      timestamp: Date.now()
    });
  }

  // ===================================================
  // WHOLESALE QUANTITY-TIER PRICING
  // (see ADD_PRODUCT_PRICE_TIERS_AND_VARIANTS.sql)
  // ===================================================

  async getProductPriceTiers(productId) {
    if (!productId) return [];
    const { data, error } = await supabase
      .from('product_price_tiers')
      .select('id, min_quantity, unit_price')
      .eq('product_id', productId)
      .order('min_quantity', { ascending: true });
    if (error) {
      console.error('Error loading price tiers:', error);
      return [];
    }
    return data || [];
  }

  // Replace all of a product's tiers with the given list — simplest correct
  // behavior for a small admin-managed list edited as a whole in one modal.
  async saveProductPriceTiers(productId, tiers) {
    const supermarketId = await this.getCurrentSupermarketId();
    if (!productId || !supermarketId) return { success: false, error: 'Missing product or supermarket' };

    const { error: deleteError } = await supabase
      .from('product_price_tiers')
      .delete()
      .eq('product_id', productId);
    if (deleteError) {
      console.error('Error clearing old price tiers:', deleteError);
      return { success: false, error: deleteError.message };
    }

    const rows = (tiers || [])
      .filter(t => t.min_quantity > 0 && t.unit_price >= 0)
      .map(t => ({
        product_id: productId,
        supermarket_id: supermarketId,
        min_quantity: parseFloat(t.min_quantity),
        unit_price: parseFloat(t.unit_price)
      }));

    if (rows.length === 0) return { success: true };

    const { error: insertError } = await supabase.from('product_price_tiers').insert(rows);
    if (insertError) {
      console.error('Error saving price tiers:', insertError);
      return { success: false, error: insertError.message };
    }
    return { success: true };
  }

  // Highest tier whose min_quantity is at or below the given quantity.
  async getApplicableUnitPrice(productId, quantity, fallbackPrice) {
    const tiers = await this.getProductPriceTiers(productId);
    const applicable = tiers
      .filter(t => quantity >= t.min_quantity)
      .sort((a, b) => b.min_quantity - a.min_quantity)[0];
    return applicable ? applicable.unit_price : fallbackPrice;
  }

  // ===================================================
  // BOUTIQUE-STYLE PRODUCT VARIANTS (size/color)
  // (see ADD_PRODUCT_PRICE_TIERS_AND_VARIANTS.sql)
  // ===================================================

  async getProductVariants(productId) {
    if (!productId) return [];
    const { data, error } = await supabase
      .from('product_variants')
      .select('id, variant_name, variant_value, sku, price_adjustment, stock_quantity, is_active')
      .eq('product_id', productId)
      .eq('is_active', true)
      .order('variant_name', { ascending: true });
    if (error) {
      console.error('Error loading product variants:', error);
      return [];
    }
    return data || [];
  }

  // Replace all of a product's variants with the given list, same
  // whole-list-replace approach as saveProductPriceTiers above.
  async saveProductVariants(productId, variants) {
    const supermarketId = await this.getCurrentSupermarketId();
    if (!productId || !supermarketId) return { success: false, error: 'Missing product or supermarket' };

    const { error: deleteError } = await supabase
      .from('product_variants')
      .delete()
      .eq('product_id', productId);
    if (deleteError) {
      console.error('Error clearing old variants:', deleteError);
      return { success: false, error: deleteError.message };
    }

    const rows = (variants || [])
      .filter(v => v.variant_name && v.variant_value)
      .map(v => ({
        product_id: productId,
        supermarket_id: supermarketId,
        variant_name: String(v.variant_name).trim(),
        variant_value: String(v.variant_value).trim(),
        sku: v.sku || null,
        price_adjustment: parseFloat(v.price_adjustment) || 0,
        stock_quantity: parseFloat(v.stock_quantity) || 0,
        is_active: true
      }));

    if (rows.length === 0) return { success: true };

    const { error: insertError } = await supabase.from('product_variants').insert(rows);
    if (insertError) {
      console.error('Error saving product variants:', insertError);
      return { success: false, error: insertError.message };
    }
    return { success: true };
  }
}

// Create and export a singleton instance
const inventoryService = new InventorySupabaseService();

export default inventoryService;

// Named exports for specific functions
export {
  inventoryService,
  InventorySupabaseService,
  explainProductSaveError
};

// ===================================================
// 🧾 TRANSACTION SERVICE
// Handle sales transactions, receipts, and reports
// ===================================================

import { supabase } from './supabase';

/**
 * POS cart lines and saved receipt lines use slightly different column names.
 * Keep one shape for the transaction JSON, receipt UI, and PDF/email exports.
 */
export const normalizeTransactionItems = (items) => (Array.isArray(items) ? items : []).map((item = {}) => {
  const name = item.name || item.product_name || item.productName || item.item_name || item.title || item.product?.name || 'Item';
  const rawPrice = item.selling_price || item.unit_price || item.price || item.unitPrice || 0;
  const parsedPrice = Number(rawPrice);
  const rawQuantity = item.quantity ?? item.qty ?? 1;
  const parsedQuantity = Number(rawQuantity);
  const price = Number.isFinite(parsedPrice) ? parsedPrice : 0;

  return {
    ...item,
    id: item.id ?? item.product_id ?? null,
    name,
    product_name: item.product_name || name,
    price,
    selling_price: price,
    quantity: Number.isFinite(parsedQuantity) ? parsedQuantity : 1
  };
});

const transactionItemsWithFallback = (transaction, savedItems) => {
  const cartItems = normalizeTransactionItems(transaction?.items);
  if (!Array.isArray(savedItems) || savedItems.length === 0) return cartItems;

  return savedItems.map((savedItem, index) => {
    const fallback = cartItems.find((item) => item.id != null && item.id === savedItem.product_id)
      || cartItems[index]
      || {};
    return normalizeTransactionItems([{
      ...fallback,
      ...savedItem,
      name: savedItem.name || savedItem.product_name || fallback.name || fallback.product_name
    }])[0];
  });
};

class TransactionService {

  // ===================================================
  // RESOLVE A MANAGER'S OWN CASHIER IDS
  // Used to scope transaction reads to only the cashiers a given manager
  // owns (users.manager_id), without adding a manager_id column to
  // transactions itself.
  // ===================================================
  async _resolveManagerCashierIds(managerId) {
    if (!managerId) return null;
    const { data, error } = await supabase
      .from('users')
      .select('id')
      .eq('manager_id', managerId);
    if (error) {
      console.error('Error resolving manager cashier ids:', error);
      return [];
    }
    return (data || []).map(u => u.id);
  }


  // ===================================================
  // SAVE TRANSACTION
  // ===================================================
  async saveTransaction(transactionData) {
    try {
      const {
        items: rawItems,
        subtotal,
        tax,
        total,
        paymentMethod,
        paymentReference,
        paymentFee,
        amountPaid,
        changeGiven,
        customer,
        cashier,
        register,
        location,
        supermarket_id,  // Add supermarket_id
        currencyCode = 'UGX',  // Local currency
        icanAmount = 0,  // Amount in ICAN
        exchangeRate = 1000,  // ICAN to local currency rate
        merchantName = null,  // Store/business name
        merchantType = 'supermarket',  // Type of merchant
        walletTransactionId = null,  // Link to wallet transaction
        customerWalletAddress = null,  // Customer's wallet address
        expenditureType = null,  // business or personal
        expenditureCategory = null,  // Category classification
        jobStatus = null,  // Service-ticket progress (e.g. laundry): pending/in_progress/ready_for_collection/collected
        taxIncluded = true,
        vatEnabled = false,
        vatRate = 18,
        dueDate = null,  // Optional invoice due date when the sale is not fully paid
        clientTransactionId = null,  // Set by the offline queue (posOfflineQueue.js) so a replay can't double-insert
        soldAt = null  // Original sale time when replaying a sale recorded offline
      } = transactionData;
      const items = normalizeTransactionItems(rawItems);

      // Generate transaction ID and receipt number
      const transactionId = clientTransactionId || `TXN_${Date.now()}_${Math.random().toString(36).substring(7).toUpperCase()}`;

      // A queued sale may have already reached the database on an earlier
      // attempt whose response never made it back (connection dropped after
      // the insert committed). Recognize it instead of recording it twice.
      if (clientTransactionId) {
        const { data: existing } = await supabase
          .from('transactions')
          .select('*')
          .eq('transaction_id', clientTransactionId)
          .maybeSingle();
        if (existing) {
          return {
            success: true,
            transaction: existing,
            receiptNumber: existing.receipt_number,
            transactionId: existing.transaction_id,
            paymentStatus: existing.payment_status,
            balanceDue: existing.balance_due_ugx ?? 0
          };
        }
      }

      const receiptNumber = await this.generateReceiptNumber();

      // Get current user ID (cashier)
      const { data: { user } } = await supabase.auth.getUser();
      const cashierId = user?.id || cashier?.id || null;

      // Get merchant name from supermarket data if available
      let resolvedMerchantName = merchantName;
      if (!resolvedMerchantName && (supermarket_id || cashier?.supermarket_id)) {
        const { data: supermarket } = await supabase
          .from('supermarkets')
          .select('name')
          .eq('id', supermarket_id || cashier?.supermarket_id)
          .single();
        resolvedMerchantName = supermarket?.name || location || 'Supermarket';
      }

      // Auto-classify expenditure based on purchase details
      const classification = this.classifyExpenditure(items, parseFloat(total), customer?.name);

      // Invoice vs. receipt: amountPaid is what the customer actually paid
      // right now (defaults to the full total for ordinary paid-in-full
      // sales, preserving today's behavior). Anything less than the total
      // leaves a balance due and the sale is recorded as an invoice.
      const totalAmountNum = parseFloat(total) || 0;
      const amountPaidNum = amountPaid !== undefined && amountPaid !== null
        ? parseFloat(amountPaid)
        : totalAmountNum;
      const balanceDueUgx = Math.max(0, totalAmountNum - amountPaidNum);
      const paymentStatus = balanceDueUgx <= 0 ? 'paid' : (amountPaidNum > 0 ? 'partial' : 'unpaid');

      // Prepare transaction record
      const transactionRecord = {
        transaction_id: transactionId,
        receipt_number: receiptNumber,
        
        // Supermarket isolation
        supermarket_id: supermarket_id || cashier?.supermarket_id || null,
        
        // Cashier info
        cashier_id: cashierId,
        cashier_name: cashier?.name || 'Cashier',
        register_number: register || 'POS-001',
        store_location: location || 'Kampala Main Branch',
        
        // Financial
        subtotal: parseFloat(subtotal),
        tax_amount: parseFloat(tax),
        tax_rate: vatEnabled ? (Number(vatRate) || 0) : 0,
        total_amount: parseFloat(total),
        
        // Payment
        payment_method: paymentMethod?.id || 'cash',
        payment_provider: paymentMethod?.name || 'Cash',
        payment_reference: paymentReference || transactionId,
        change_given: parseFloat(changeGiven || 0),
        payment_fee: parseFloat(paymentFee || 0),
        
        // Customer
        customer_name: customer?.name || 'Walk-in Customer',
        customer_phone: customer?.phone || null,
        customer_wallet_address: customerWalletAddress,
        
        // Currency & Amount tracking
        currency_code: currencyCode,
        amount_in_local_currency: parseFloat(total),
        ican_amount: parseFloat(icanAmount) || (parseFloat(total) / exchangeRate),
        exchange_rate: parseFloat(exchangeRate),
        
        // Merchant details
        merchant_name: resolvedMerchantName || location || 'Supermarket',
        merchant_type: merchantType,
        
        // Expenditure classification
        expenditure_type: expenditureType || classification.type,
        expenditure_category: expenditureCategory || classification.category,
        
        // Wallet integration
        wallet_transaction_id: walletTransactionId,

        // Items
        items_count: items.length,
        items: items, // Store items as JSON for reference

        // Status
        status: 'completed',
        created_at: soldAt || new Date().toISOString(),

        // Invoice vs. receipt (see comment above) and service job progress
        payment_status: paymentStatus,
        amount_paid_ugx: amountPaidNum,
        balance_due_ugx: balanceDueUgx,
        due_date: dueDate || null,
        job_status: jobStatus || null,
      };

      // Insert transaction
      const { data: transaction, error: transactionError } = await supabase
        .from('transactions')
        .insert(transactionRecord)
        .select()
        .single();

      if (transactionError) {
        // Handle duplicate receipt number
        if (transactionError.message?.includes('duplicate') && transactionError.message?.includes('receipt_number')) {
          console.warn('⚠️ Duplicate receipt number detected, retrying with new number...');
          // Retry with a new unique receipt number
          transactionRecord.receipt_number = `RCP-${Date.now()}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`;
          
          const { data: retryTransaction, error: retryError } = await supabase
            .from('transactions')
            .insert(transactionRecord)
            .select()
            .single();
          
          if (retryError) {
            console.error('❌ Transaction insert error (retry failed):', retryError);
            throw new Error(`Failed to save transaction: ${retryError.message}`);
          }
          
          return await this.handleSuccessfulTransaction(retryTransaction, items);
        }
        
        console.error('❌ Transaction insert error:', transactionError);
        throw new Error(transactionError.message || 'Failed to save transaction');
      }

      console.log('✅ Transaction saved:', transaction);

      // Insert transaction items
      const transactionItems = items.map(item => ({
        transaction_id: transaction.id,
        product_id: item.id || item.product_id || null,
        product_name: item.name,
        product_sku: item.sku || null,
        product_barcode: item.barcode || null,
        category_name: item.categoryName || item.category || 'General',
        unit_price: parseFloat(item.selling_price || item.price),
        quantity: parseInt(item.quantity),
        line_total: parseFloat(item.selling_price || item.price) * parseInt(item.quantity),
        tax_included: item.tax_included ?? taxIncluded,
        // For inclusive prices this is the VAT portion inside the line total;
        // otherwise it is the tax added to the pre-tax line total.
        tax_amount: (() => {
          const lineTotal = parseFloat(item.selling_price || item.price) * parseInt(item.quantity);
          const rate = vatEnabled
            ? (Number(item.tax_rate ?? vatRate) || 0) / 100
            : 0;
          const lineTaxIncluded = item.tax_included ?? taxIncluded;
          return lineTaxIncluded ? lineTotal - (lineTotal / (1 + rate)) : lineTotal * rate;
        })()
      }));

      const { error: itemsError } = await supabase
        .from('sales_transaction_items')
        .insert(transactionItems);

      if (itemsError) {
        console.error('❌ Transaction items insert error:', itemsError);
        // Don't throw - transaction is saved, items can be manually added
      } else {
        console.log('✅ Transaction items saved:', transactionItems.length);
      }

      return {
        success: true,
        transaction,
        receiptNumber: transaction.receipt_number || receiptNumber,
        transactionId: transaction.transaction_id || transactionId,
        paymentStatus: transaction.payment_status || paymentStatus,
        balanceDue: transaction.balance_due_ugx ?? balanceDueUgx
      };

    } catch (error) {
      console.error('❌ Error saving transaction:', error);
      return {
        success: false,
        error: error.message,
        receiptNumber: null,
        transactionId: null
      };
    }
  }

  // ===================================================
  // COLLECT PAYMENT ON AN OPEN INVOICE
  // A "bill later" sale (e.g. a laundry drop-off) is saved with
  // payment_status 'unpaid'/'partial' and a balance_due_ugx > 0. This is how
  // a cashier/manager records the customer actually paying that balance —
  // on collection, or whenever they come back with the money — without
  // which those invoices just sat there with no way to ever mark them paid.
  //
  // Goes through the collect_invoice_payment() RPC rather than a plain
  // .update(): transactions has no UPDATE RLS policy at all (SELECT/INSERT
  // only — see FIX_TRANSACTIONS_MANAGER_ISOLATION_RLS.sql), and this same
  // action is also reachable from the public /invoice/:id page a QR code
  // opens, where a client-side-only check could be bypassed. The RPC
  // enforces server-side that only the sale's own cashier, or that store's
  // admin/manager, can ever apply a payment (see ADD_PUBLIC_INVOICE_QR_ACCESS.sql).
  // ===================================================
  async collectInvoicePayment(transactionId, amountReceived) {
    try {
      const amount = parseFloat(amountReceived) || 0;
      const { data, error } = await supabase.rpc('collect_invoice_payment', {
        p_transaction_id: transactionId,
        p_amount: amount
      });

      if (error) {
        return { success: false, error: error.message };
      }
      if (!data?.success) {
        return { success: false, error: data?.error || 'Failed to record payment' };
      }

      return {
        success: true,
        amountApplied: data.amountApplied,
        paymentStatus: data.paymentStatus,
        balanceDue: data.balanceDue
      };
    } catch (error) {
      console.error('❌ Error collecting invoice payment:', error);
      return { success: false, error: error.message };
    }
  }

  // ===================================================
  // GET A PUBLIC, SHAREABLE VIEW OF AN INVOICE/RECEIPT
  // Backs the /invoice/:id page a scanned QR code opens — readable by
  // anyone with the link (no login required), but only the safe fields a
  // printed receipt would show. See get_invoice_public() in
  // ADD_PUBLIC_INVOICE_QR_ACCESS.sql.
  // ===================================================
  async getPublicInvoice(transactionId) {
    try {
      const { data, error } = await supabase.rpc('get_invoice_public', {
        p_transaction_id: transactionId
      });

      if (error) {
        return { success: false, error: error.message };
      }
      if (!data?.success) {
        return { success: false, error: data?.error || 'Invoice not found' };
      }

      return { success: true, invoice: data };
    } catch (error) {
      console.error('❌ Error loading public invoice:', error);
      return { success: false, error: error.message };
    }
  }

  // Company verification is deliberately separate from the public invoice
  // preview/payment lookup: only an authenticated active store member can
  // attest that the receipt belongs to the issuing company.
  async verifyInvoiceCompanyMember(transactionId) {
    try {
      const { data, error } = await supabase.rpc('verify_invoice_company_member', {
        p_transaction_id: transactionId
      });
      if (error) return { success: false, error: error.message };
      return {
        success: Boolean(data?.success && data?.verified),
        companyName: data?.companyName || null,
        verifiedAt: data?.verifiedAt || null,
        error: data?.error || null
      };
    } catch (error) {
      console.error('Error verifying invoice company membership:', error);
      return { success: false, error: error.message };
    }
  }

  // ===================================================
  // ADVANCE A SERVICE JOB'S STATUS FROM THE PUBLIC PAGE
  // A service sale (e.g. laundry) can be paid in full while the job is
  // still pending — this is how the cashier scans the receipt's QR code
  // later to move it along (in_progress -> ready_for_collection ->
  // collected), independent of payment status. Same server-side
  // cashier/admin/manager gate as collectInvoicePayment. See
  // update_job_status() in ADD_JOB_STATUS_UPDATE_RPC.sql.
  // ===================================================
  async updateJobStatus(transactionId, newStatus) {
    try {
      const { data, error } = await supabase.rpc('update_job_status', {
        p_transaction_id: transactionId,
        p_new_status: newStatus
      });

      if (error) {
        return { success: false, error: error.message };
      }
      if (!data?.success) {
        return { success: false, error: data?.error || 'Failed to update job status' };
      }

      return { success: true, jobStatus: data.jobStatus };
    } catch (error) {
      console.error('❌ Error updating job status:', error);
      return { success: false, error: error.message };
    }
  }

  // ===================================================
  // GENERATE RECEIPT NUMBER
  // ===================================================
  async generateReceiptNumber() {
    try {
      const today = new Date();
      const dateStr = today.toISOString().split('T')[0].replace(/-/g, '');
      const startOfDay = new Date(today);
      startOfDay.setHours(0, 0, 0, 0);
      const endOfDay = new Date(today);
      endOfDay.setHours(23, 59, 59, 999);
      
      // Get today's transaction count using proper ISO format
      const { count, error } = await supabase
        .from('transactions')
        .select('*', { count: 'exact', head: true })
        .gte('created_at', startOfDay.toISOString())
        .lt('created_at', endOfDay.toISOString());

      if (error) {
        console.warn('⚠️ Error counting transactions, using timestamp fallback:', error);
        // Use timestamp-based fallback
        return `RCP-${dateStr}-${String(Math.floor(Math.random() * 9999)).padStart(4, '0')}-${Date.now().toString(36).toUpperCase()}`;
      }

      const counter = (count || 0) + 1;
      const receiptNumber = `RCP-${dateStr}-${String(counter).padStart(4, '0')}`;
      
      console.log(`✅ Generated receipt number: ${receiptNumber} (${counter} today)`);
      return receiptNumber;
    } catch (error) {
      console.error('❌ Error generating receipt number:', error);
      // Fallback to timestamp-based - guaranteed unique
      const timestamp = Date.now().toString(36).toUpperCase();
      const random = Math.random().toString(36).substring(2, 5).toUpperCase();
      return `RCP-${timestamp}-${random}`;
    }
  }

  // ===================================================
  // GET TRANSACTION BY ID
  // ===================================================
  async getTransaction(transactionId, supermarketId = null, managerId = null) {
    try {
      let transactionQuery = supabase
        .from('transactions')
        .select('*')
        .eq('id', transactionId);

      // Tenant isolation: never let one supermarket view another's transaction
      if (supermarketId) {
        transactionQuery = transactionQuery.eq('supermarket_id', supermarketId);
      }

      // Manager isolation: only this manager's own cashiers' transactions
      if (managerId) {
        const cashierIds = await this._resolveManagerCashierIds(managerId);
        if (cashierIds.length === 0) {
          return { success: false, error: 'No cashiers assigned to this manager' };
        }
        transactionQuery = transactionQuery.in('cashier_id', cashierIds);
      }

      const { data: transaction, error: transactionError } = await transactionQuery.single();

      if (transactionError) throw transactionError;

      const { data: savedItems, error: itemsError } = await supabase
        .from('sales_transaction_items')
        .select('*')
        .eq('transaction_id', transactionId);

      if (itemsError) {
        // Older deployments may not have the child table yet. The main
        // transaction stores its items as JSON, so keep receipts viewable
        // while the database migration is being applied.
        console.warn('Transaction items table unavailable; using transaction JSON items:', itemsError.message);
        return {
          success: true,
          transaction: {
            ...transaction,
            items: normalizeTransactionItems(transaction.items)
          }
        };
      }

      return {
        success: true,
        transaction: {
          ...transaction,
          items: transactionItemsWithFallback(transaction, savedItems)
        }
      };
    } catch (error) {
      console.error('Error fetching transaction:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  // ===================================================
  // GET TRANSACTION BY RECEIPT NUMBER
  // ===================================================
  async getTransactionByReceipt(receiptNumber, supermarketId = null, managerId = null) {
    try {
      let receiptQuery = supabase
        .from('transactions')
        .select('*')
        .eq('receipt_number', receiptNumber);

      // Tenant isolation: never let one supermarket view another's transaction
      if (supermarketId) {
        receiptQuery = receiptQuery.eq('supermarket_id', supermarketId);
      }

      // Manager isolation: only this manager's own cashiers' transactions
      if (managerId) {
        const cashierIds = await this._resolveManagerCashierIds(managerId);
        if (cashierIds.length === 0) {
          return { success: false, error: 'No cashiers assigned to this manager' };
        }
        receiptQuery = receiptQuery.in('cashier_id', cashierIds);
      }

      const { data: transaction, error: transactionError } = await receiptQuery.single();

      if (transactionError) throw transactionError;

      const { data: savedItems, error: itemsError } = await supabase
        .from('sales_transaction_items')
        .select('*')
        .eq('transaction_id', transaction.id);

      if (itemsError) {
        console.warn('Transaction items table unavailable; using transaction JSON items:', itemsError.message);
        return {
          success: true,
          transaction: {
            ...transaction,
            items: normalizeTransactionItems(transaction.items)
          }
        };
      }

      return {
        success: true,
        transaction: {
          ...transaction,
          items: transactionItemsWithFallback(transaction, savedItems)
        }
      };
    } catch (error) {
      console.error('Error fetching transaction by receipt:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  // ===================================================
  // GET TODAY'S TRANSACTIONS
  // ===================================================
  async getTodaysTransactions(cashierId = null, supermarketId = null, managerId = null) {
    try {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      const startOfTomorrow = new Date(startOfDay);
      startOfTomorrow.setDate(startOfTomorrow.getDate() + 1);

      // Keep the default receipt view scoped to the cashier's local calendar day.
      let query = supabase
        .from('transactions')
        .select('*')
        .gte('created_at', startOfDay.toISOString())
        .lt('created_at', startOfTomorrow.toISOString())
        .is('deleted_at', null)
        .neq('status', 'deleted')
        .order('created_at', { ascending: false });

      // Only filter by cashier if specifically provided
      if (cashierId) {
        query = query.eq('cashier_id', cashierId);
      }

      // Tenant isolation: never let one supermarket see another's transactions
      if (supermarketId) {
        query = query.eq('supermarket_id', supermarketId);
      }

      // Manager isolation: only this manager's own cashiers' transactions
      if (managerId) {
        const cashierIds = await this._resolveManagerCashierIds(managerId);
        if (cashierIds.length === 0) {
          return { success: true, transactions: [], count: 0, totalSales: 0 };
        }
        query = query.in('cashier_id', cashierIds);
      }

      const { data, error } = await query;

      if (error) {
        console.error('❌ Error fetching transactions:', error);
        return {
          success: false,
          transactions: [],
          count: 0,
          totalSales: 0,
          error: error.message
        };
      }

      const transactions = data || [];
      const totalSales = transactions.reduce((sum, t) => sum + parseFloat(t.total_amount || 0), 0);

      return {
        success: true,
        transactions: transactions,
        count: transactions.length,
        totalSales: totalSales
      };
    } catch (error) {
      console.error('Error fetching today\'s transactions:', error);
      return {
        success: false,
        transactions: [],
        count: 0,
        totalSales: 0,
        error: error.message
      };
    }
  }

  // ===================================================
  // GET TRANSACTIONS BY DATE RANGE
  // ===================================================
  async getTransactionsByDateRange(startDate, endDate, cashierId = null, supermarketId = null, managerId = null) {
    try {
      let query = supabase
        .from('transactions')
        .select('*')
        .gte('created_at', startDate)
        .lt('created_at', endDate)
        .is('deleted_at', null)
        .neq('status', 'deleted')
        .order('created_at', { ascending: false });

      if (cashierId) {
        query = query.eq('cashier_id', cashierId);
      }

      // Tenant isolation: never let one supermarket see another's transactions
      if (supermarketId) {
        query = query.eq('supermarket_id', supermarketId);
      }

      // Manager isolation: only this manager's own cashiers' transactions
      if (managerId) {
        const cashierIds = await this._resolveManagerCashierIds(managerId);
        if (cashierIds.length === 0) {
          return { success: true, transactions: [], count: 0, totalSales: 0, totalTax: 0 };
        }
        query = query.in('cashier_id', cashierIds);
      }

      const { data, error } = await query;

      if (error) throw error;

      return {
        success: true,
        transactions: data,
        count: data.length,
        totalSales: data.reduce((sum, t) => sum + parseFloat(t.total_amount || 0), 0),
        totalTax: data.reduce((sum, t) => sum + parseFloat(t.tax_amount || 0), 0)
      };
    } catch (error) {
      console.error('Error fetching transactions by date range:', error);
      return {
        success: false,
        error: error.message,
        transactions: [],
        count: 0,
        totalSales: 0
      };
    }
  }

  // ===================================================
  // CLOSE A CASHIER DAY
  // ===================================================
  async getDayClosure(closureDate) {
    try {
      let query = supabase
        .from('cashier_day_closures')
        .select('*')
        .eq('closure_date', closureDate);

      // RLS scopes this date lookup to the signed-in cashier. Do not apply a
      // client-side cashier_id filter because some deployments store the auth
      // UUID on transactions while the closure FK stores public.users.id.
      query = query.maybeSingle();

      const { data, error } = await query;
      if (error) return { success: false, error: error.message, closure: null };
      return { success: true, closure: data || null };
    } catch (error) {
      return { success: false, error: error.message, closure: null };
    }
  }

  async closeDay({ closureDate, countedCash, notes } = {}) {
    try {
      const { data, error } = await supabase.rpc('close_cashier_day', {
        p_closure_date: closureDate,
        p_counted_cash: countedCash === '' || countedCash === undefined ? null : Number(countedCash),
        p_notes: notes || null,
        p_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Kampala'
      });

      if (error) return { success: false, error: error.message };
      if (!data?.success) return { success: false, error: data?.error || 'Could not close this day' };
      return { success: true, closure: data.closure || data };
    } catch (error) {
      console.error('Error closing cashier day:', error);
      return { success: false, error: error.message };
    }
  }

  // ===================================================
  // ADMIN SOFT DELETE
  // ===================================================
  async adminDeleteTransaction(transactionId, reason = null) {
    try {
      const { data, error } = await supabase.rpc('admin_delete_transaction', {
        p_transaction_id: transactionId,
        p_reason: reason || 'Deleted from transaction history'
      });

      if (error) return { success: false, error: error.message };
      if (!data?.success) return { success: false, error: data?.error || 'Could not delete transaction' };
      return { success: true, transaction: data.transaction || null };
    } catch (error) {
      console.error('Error deleting transaction as admin:', error);
      return { success: false, error: error.message };
    }
  }

  // ===================================================
  // GET DAILY REPORT
  // ===================================================
  async getDailyReport(date = new Date(), supermarketId = null, managerId = null) {
    try {
      // NOTE: daily_sales_reports table doesn't exist
      // Generate report on-the-fly from transactions
      return await this.generateDailyReport(date, supermarketId, managerId);
    } catch (error) {
      console.error('Error generating daily report:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  // ===================================================
  // GENERATE DAILY REPORT
  // ===================================================
  async generateDailyReport(date = new Date(), supermarketId = null, managerId = null) {
    try {
      const startOfDay = new Date(date);
      startOfDay.setHours(0, 0, 0, 0);

      const endOfDay = new Date(date);
      endOfDay.setHours(23, 59, 59, 999);

      // Get all transactions for the day
      let reportQuery = supabase
        .from('transactions')
        .select('*')
        .gte('created_at', startOfDay.toISOString())
        .lte('created_at', endOfDay.toISOString())
        .is('deleted_at', null)
        .eq('status', 'completed');

      // Tenant isolation: never let one supermarket see another's transactions
      if (supermarketId) {
        reportQuery = reportQuery.eq('supermarket_id', supermarketId);
      }

      // Manager isolation: only this manager's own cashiers' transactions
      let managerHasNoCashiers = false;
      if (managerId) {
        const cashierIds = await this._resolveManagerCashierIds(managerId);
        if (cashierIds.length === 0) {
          managerHasNoCashiers = true;
        } else {
          reportQuery = reportQuery.in('cashier_id', cashierIds);
        }
      }

      const { data: transactionsRaw, error: transError } = managerHasNoCashiers
        ? { data: [], error: null }
        : await reportQuery;
      const transactions = transactionsRaw || [];

      if (transError) throw transError;

      // Calculate report metrics
      const report = {
        report_date: new Date(date).toISOString().split('T')[0],
        total_transactions: transactions.length,
        total_sales_ugx: transactions.reduce((sum, t) => sum + parseFloat(t.total_amount || 0), 0),
        total_tax_collected: transactions.reduce((sum, t) => sum + parseFloat(t.tax_amount || 0), 0),
        total_discounts_given: transactions.reduce((sum, t) => sum + parseFloat(t.discount_amount || 0), 0),
        
        // Payment methods - Fixed: using payment_provider instead of payment_method
        cash_transactions: transactions.filter(t => t.payment_provider?.toLowerCase() === 'cash').length,
        cash_amount: transactions.filter(t => t.payment_provider?.toLowerCase() === 'cash').reduce((sum, t) => sum + parseFloat(t.total_amount || 0), 0),
        momo_transactions: transactions.filter(t => t.payment_provider?.toLowerCase().includes('mtn') || t.payment_provider?.toLowerCase().includes('momo')).length,
        momo_amount: transactions.filter(t => t.payment_provider?.toLowerCase().includes('mtn') || t.payment_provider?.toLowerCase().includes('momo')).reduce((sum, t) => sum + parseFloat(t.total_amount || 0), 0),
        airtel_transactions: transactions.filter(t => t.payment_provider?.toLowerCase().includes('airtel')).length,
        airtel_amount: transactions.filter(t => t.payment_provider?.toLowerCase().includes('airtel')).reduce((sum, t) => sum + parseFloat(t.total_amount || 0), 0),
        card_transactions: transactions.filter(t => t.payment_provider?.toLowerCase().includes('card') || t.payment_provider?.toLowerCase().includes('visa') || t.payment_provider?.toLowerCase().includes('mastercard')).length,
        card_amount: transactions.filter(t => t.payment_provider?.toLowerCase().includes('card') || t.payment_provider?.toLowerCase().includes('visa') || t.payment_provider?.toLowerCase().includes('mastercard')).reduce((sum, t) => sum + parseFloat(t.total_amount || 0), 0),
        
        // Performance
        average_basket_size: transactions.length > 0 ? transactions.reduce((sum, t) => sum + parseFloat(t.total_amount || 0), 0) / transactions.length : 0,
        largest_transaction: Math.max(...transactions.map(t => parseFloat(t.total_amount || 0)), 0),
        smallest_transaction: transactions.length > 0 ? Math.min(...transactions.filter(t => parseFloat(t.total_amount || 0) > 0).map(t => parseFloat(t.total_amount || 0))) : 0,
        total_items_sold: transactions.reduce((sum, t) => sum + parseInt(t.items_count || 0), 0),
      };

      return {
        success: true,
        report
      };
    } catch (error) {
      console.error('Error generating daily report:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  // ===================================================
  // LOG RECEIPT PRINT
  // ===================================================
  async logReceiptPrint(transactionId, receiptNumber, printType = 'original', format = 'thermal') {
    try {
      const { error } = await supabase
        .from('receipt_print_log')
        .insert({
          transaction_id: transactionId,
          receipt_number: receiptNumber,
          print_type: printType,
          print_format: format
        });

      if (error) throw error;

      // Update transaction
      await supabase
        .from('transactions')
        .update({ receipt_printed: true })
        .eq('id', transactionId);

      return { success: true };
    } catch (error) {
      console.error('Error logging receipt print:', error);
      return { success: false, error: error.message };
    }
  }

  // ===================================================
  // SEARCH TRANSACTIONS
  // ===================================================
  async searchTransactions(searchTerm, supermarketId = null, managerId = null) {
    try {
      let searchQuery = supabase
        .from('transactions')
        .select('*')
        .or(`receipt_number.ilike.%${searchTerm}%,transaction_id.ilike.%${searchTerm}%,customer_name.ilike.%${searchTerm}%,customer_phone.ilike.%${searchTerm}%`)
        .order('created_at', { ascending: false })
        .limit(50);

      // Tenant isolation: never let one supermarket search another's transactions
      if (supermarketId) {
        searchQuery = searchQuery.eq('supermarket_id', supermarketId);
      }

      // Manager isolation: only this manager's own cashiers' transactions
      if (managerId) {
        const cashierIds = await this._resolveManagerCashierIds(managerId);
        if (cashierIds.length === 0) {
          return { success: true, transactions: [], count: 0 };
        }
        searchQuery = searchQuery.in('cashier_id', cashierIds);
      }

      const { data, error } = await searchQuery;

      if (error) throw error;

      return {
        success: true,
        transactions: data,
        count: data.length
      };
    } catch (error) {
      console.error('Error searching transactions:', error);
      return {
        success: false,
        error: error.message,
        transactions: [],
        count: 0
      };
    }
  }

  // ===================================================
  // CLASSIFY EXPENDITURE TYPE
  // Smart classification of business vs personal purchases
  // ===================================================
  classifyExpenditure(items, totalAmount, customerName = '') {
    // Business indicators
    const businessKeywords = ['company', 'ltd', 'limited', 'business', 'enterprise', 'corp', 'inc'];
    const hasBusinessKeyword = businessKeywords.some(keyword => 
      customerName.toLowerCase().includes(keyword)
    );
    
    // Large bulk purchase indicator (> 500,000 UGX)
    const isLargePurchase = totalAmount > 500000;
    
    // Many items indicator (> 20 items suggests bulk/inventory purchase)
    const isBulkPurchase = items.length > 20;
    
    // Business item categories
    const businessCategories = ['office', 'supplies', 'equipment', 'wholesale'];
    const hasBusinessItems = items.some(item => 
      businessCategories.some(cat => 
        (item.category || item.categoryName || '').toLowerCase().includes(cat)
      )
    );
    
    // Classification logic
    if (hasBusinessKeyword) {
      return {
        type: 'business',
        category: 'business_supplies',
        isBusiness: true
      };
    } else if (isLargePurchase && isBulkPurchase) {
      return {
        type: 'business',
        category: 'bulk_purchase',
        isBusiness: true
      };
    } else if (isBulkPurchase) {
      return {
        type: 'business',
        category: 'inventory',
        isBusiness: true
      };
    } else if (hasBusinessItems) {
      return {
        type: 'business',
        category: 'office_supplies',
        isBusiness: true
      };
    } else {
      return {
        type: 'personal',
        category: 'groceries',
        isBusiness: false
      };
    }
  }

  // ===================================================
  // VOID TRANSACTION
  // ===================================================
  async voidTransaction(transactionId, reason, voidedBy) {
    try {
      const { data, error } = await supabase
        .from('transactions')
        .update({
          status: 'voided',
          voided_at: new Date().toISOString(),
          voided_by: voidedBy,
          void_reason: reason
        })
        .eq('id', transactionId)
        .select()
        .single();

      if (error) throw error;

      return {
        success: true,
        transaction: data
      };
    } catch (error) {
      console.error('Error voiding transaction:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  // ===================================================
  // SETTLE AN INVOICE PAID VIA THE ICAN WALLET
  // Called after a real ICAN transfer to the store's own wallet completes
  // (see payInvoiceWithIcan() in icanPaymentRequestService.js). Unlike
  // collectInvoicePayment (staff-only), this is callable by the paying
  // customer themselves — authorization instead comes from the transfer
  // itself being verified server-side. See
  // settle_invoice_via_ican_transfer() in ADD_SETTLE_INVOICE_VIA_ICAN.sql.
  // ===================================================
  async settleInvoiceViaIcanTransfer(transactionId, icanTransactionId) {
    try {
      const { data, error } = await supabase.rpc('settle_invoice_via_ican_transfer', {
        p_transaction_id: transactionId,
        p_ican_tx_id: icanTransactionId
      });

      if (error) {
        return { success: false, error: error.message };
      }
      if (!data?.success) {
        return { success: false, error: data?.error || 'Failed to settle invoice' };
      }

      return {
        success: true,
        amountApplied: data.amountApplied,
        paymentStatus: data.paymentStatus,
        balanceDue: data.balanceDue
      };
    } catch (error) {
      console.error('❌ Error settling invoice via ICAN transfer:', error);
      return { success: false, error: error.message };
    }
  }
}

/**
 * Parses a scanned QR value / shared link; returns the transaction id if it
 * points at a public invoice page (/invoice/:id), or null otherwise. Lets
 * the IcanEra Wallet's Pay scanner recognize a POS invoice/receipt QR code
 * alongside its own ICAN payment-request codes (see parseIcanPayCode in
 * icanPaymentRequestService.js).
 */
export function parseInvoiceTransactionId(scannedText) {
  const value = (scannedText || '').trim();
  const match = /\/invoice\/([0-9a-f-]{36})\/?(?:[?#].*)?$/i.exec(value);
  return match ? match[1] : null;
}

export default new TransactionService();

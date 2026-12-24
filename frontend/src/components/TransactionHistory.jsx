// ===================================================
// 📊 TRANSACTION HISTORY & REPORTS
// View past transactions, daily/weekly/monthly reports
// Works for Employee, Manager, and Admin portals
// ===================================================

import React, { useState, useEffect, useCallback } from 'react';
import { FiSearch, FiCalendar, FiDownload, FiEye, FiPrinter, FiFilter, FiRefreshCw, FiDollarSign, FiTrendingUp, FiShoppingCart, FiUser, FiLock, FiTrash2 } from 'react-icons/fi';
import { toast } from 'react-toastify';
import transactionService from '../services/transactionService';
import receiptGeneratorService from '../services/receiptGeneratorService';
import Receipt from './Receipt';
import useSupermarketBranding from '../hooks/useSupermarketBranding';
import { formatPaymentMethod, paymentMethodKind } from '../utils/paymentMethod';
import { useBackLayer } from '../hooks/useBackLayer';
import { supabaseConfig } from '../services/supabase';
import { getLocalCashSales } from '../services/localCashSaleService';
import { useAuth } from '../contexts/AuthContext';
import { loadPortalSnapshot, savePortalSnapshot } from '../services/posOfflineCache';

const PAYMENT_BADGE = {
  cash: 'bg-green-100 text-green-800',
  mtn: 'bg-yellow-100 text-yellow-800',
  airtel: 'bg-red-100 text-red-800'
};

const localSyncCopy = (status) => status === 'synced'
  ? 'Cloud synced'
  : status === 'error'
    ? 'Sync needs attention'
    : 'Waiting to sync';

const localDateInputValue = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const localMonthInputValue = (date = new Date()) => localDateInputValue(date).slice(0, 7);

const localDateFromInput = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
};

const firstPositiveNumber = (...values) => {
  for (const value of values) {
    const number = Number(value);
    if (Number.isFinite(number) && number > 0) return number;
  }
  return null;
};

// Profit is calculated from the price/cost snapshot saved on each receipt
// line. A missing cost is deliberately not treated as zero: that would make
// the close-day profit look better than it really is.
const getTransactionProfit = (transaction) => {
  const items = Array.isArray(transaction?.items) ? transaction.items : [];
  return items.reduce((summary, item = {}) => {
    const quantity = Number(item.quantity ?? item.qty ?? 1);
    const units = Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
    const sellingPrice = firstPositiveNumber(item.selling_price, item.unit_price, item.price, item.unitPrice);
    const costPrice = firstPositiveNumber(item.cost_price, item.unit_cost, item.purchase_price, item.buying_price, item.cost);

    summary.totalUnits += units;
    if (sellingPrice === null || costPrice === null || units <= 0) return summary;

    summary.costedUnits += units;
    summary.costedRevenue += sellingPrice * units;
    summary.grossProfit += (sellingPrice - costPrice) * units;
    return summary;
  }, { grossProfit: 0, costedRevenue: 0, costedUnits: 0, totalUnits: 0 });
};

const TransactionHistory = ({ cashierId = null, supermarketId = null, managerId = null, viewMode = 'cashier', savedReceipts = [], classicLayout = false, allowCloseDay = viewMode === 'cashier' }) => {
  const { user } = useAuth();
  const branding = useSupermarketBranding();
  const storeName = branding?.name || 'Your Supermarket';
  // viewMode: 'cashier' (own transactions), 'manager' (all transactions), 'admin' (all + analytics)
  const [transactions, setTransactions] = useState([]);
  const [filteredTransactions, setFilteredTransactions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  // A local server's receipt ledger is durable across power loss. Show the
  // complete saved ledger by default so older days are immediately visible;
  // cloud portals keep the familiar daily view.
  const [dateFilter, setDateFilter] = useState(supabaseConfig.localBusinessServer ? 'all' : 'today');
  const [specificDate, setSpecificDate] = useState(localDateInputValue());
  const [specificMonth, setSpecificMonth] = useState(localMonthInputValue());
  const [specificYear, setSpecificYear] = useState(String(new Date().getFullYear()));
  const [paymentFilter, setPaymentFilter] = useState('all');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState('all'); // all | unpaid | partial | paid — "customers who owe"
  const [selectedTransaction, setSelectedTransaction] = useState(null);
  const [showReceipt, setShowReceipt] = useState(false);
  const [dailyReport, setDailyReport] = useState(null);
  const [statsData, setStatsData] = useState({
    totalTransactions: 0,
    totalSales: 0,
    averageBasket: 0,
    totalItems: 0
  });
  const [localReceiptsOnly, setLocalReceiptsOnly] = useState(false);
  // Self-checkout and delivery sales store only the payment_method id, so read
  // the display name first and fall back to the id (as the PDF download does).
  const paymentOf = (item) => (localReceiptsOnly ? item.paymentMethod : item.payment_provider || item.payment_method);
  const paymentFamilyOf = (item) => {
    const value = [item?.paymentMethod, item?.payment_provider, item?.payment_method]
      .filter(Boolean).join(' ').toLowerCase();
    if (value.includes('cash') || value.includes('cod')) return 'cash';
    if (value.includes('mtn') || value.includes('momo') || value.includes('mobile money')) return 'momo';
    if (value.includes('airtel')) return 'airtel';
    if (value.includes('card') || value.includes('visa') || value.includes('mastercard')) return 'card';
    if (value.includes('icanera') || value.includes('ican wallet') || value.includes('ican_wallet')) return 'icanera_wallet';
    return 'other';
  };
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [collectingFor, setCollectingFor] = useState(null); // transaction being paid off
  useBackLayer(!!collectingFor, () => setCollectingFor(null));
  const [collectAmount, setCollectAmount] = useState('');
  const [collecting, setCollecting] = useState(false);
  const [dayClosure, setDayClosure] = useState(null);
  const [showCloseDayModal, setShowCloseDayModal] = useState(false);
  const [countedCash, setCountedCash] = useState('');
  const [closeDayNotes, setCloseDayNotes] = useState('');
  const [closingDay, setClosingDay] = useState(false);
  const [deletingTransactionId, setDeletingTransactionId] = useState(null);

  const getDateRange = () => {
    const now = new Date();
    let start;
    let end;
    let label;
    let isSingleDay = false;

    if (dateFilter === 'specific-day') {
      start = localDateFromInput(specificDate);
      if (!start) return null;
      end = new Date(start);
      end.setDate(end.getDate() + 1);
      label = start.toLocaleDateString('en-UG', { year: 'numeric', month: 'short', day: 'numeric' });
      isSingleDay = true;
    } else if (dateFilter === 'specific-month') {
      if (!/^\d{4}-\d{2}$/.test(specificMonth)) return null;
      const [year, month] = specificMonth.split('-').map(Number);
      start = new Date(year, month - 1, 1);
      end = new Date(year, month, 1);
      label = start.toLocaleDateString('en-UG', { year: 'numeric', month: 'long' });
    } else if (dateFilter === 'specific-year') {
      const year = Number(specificYear);
      if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
      start = new Date(year, 0, 1);
      end = new Date(year + 1, 0, 1);
      label = String(year);
    } else if (dateFilter === 'today') {
      start = new Date(now);
      start.setHours(0, 0, 0, 0);
      end = new Date(start);
      end.setDate(end.getDate() + 1);
      label = 'Today';
      isSingleDay = true;
    } else if (dateFilter === 'week') {
      start = new Date(now);
      start.setHours(0, 0, 0, 0);
      start.setDate(start.getDate() - 6);
      end = new Date(now);
      end.setHours(0, 0, 0, 0);
      end.setDate(end.getDate() + 1);
      label = 'Last 7 days';
    } else if (dateFilter === 'month') {
      start = new Date(now.getFullYear(), now.getMonth(), 1);
      end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      label = 'This month';
    } else if (dateFilter === 'year') {
      start = new Date(now.getFullYear(), 0, 1);
      end = new Date(now.getFullYear() + 1, 0, 1);
      label = 'This year';
    } else {
      return { start: null, end: null, label: 'All time', isSingleDay: false, dateKey: null };
    }

    return {
      start,
      end,
      label,
      isSingleDay,
      dateKey: isSingleDay ? localDateInputValue(start) : null
    };
  };

  const dateRange = getDateRange();
  const periodLabel = dateRange?.label || 'Choose a valid date';
  const closableDate = dateRange?.isSingleDay ? dateRange.dateKey : null;

  useEffect(() => {
    loadTransactions();
    loadDailyReport();
  }, [dateFilter, specificDate, specificMonth, specificYear, viewMode, supermarketId, managerId]);

  useEffect(() => {
    filterTransactions();
  }, [transactions, searchTerm, paymentFilter, invoiceStatusFilter]);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const formatCurrency = (amount) => {
    return new Intl.NumberFormat('en-UG', {
      style: 'currency',
      currency: 'UGX',
      minimumFractionDigits: 0
    }).format(amount);
  };

  const getTransactionDate = (transaction) => {
    const candidates = [
      transaction?.transaction_date,
      transaction?.created_at,
      transaction?.timestamp,
      transaction?.date,
      transaction?.sale_date,
    ];

    for (const value of candidates) {
      if (value === null || value === undefined || value === '') continue;
      const date = value instanceof Date ? value : new Date(value);
      if (!Number.isNaN(date.getTime())) return date;
    }

    return null;
  };

  const formatTransactionDate = (transaction, options) => {
    const date = getTransactionDate(transaction);
    return date ? date.toLocaleDateString('en-UG', options) : '—';
  };

  const formatTransactionTime = (transaction, options) => {
    const date = getTransactionDate(transaction);
    return date ? date.toLocaleTimeString('en-UG', options) : '—';
  };

  const loadTransactions = async () => {
    setLoading(true);
    const cacheUserId = viewMode === 'cashier' ? (cashierId || user?.id) : null;
    const dateCacheKey = [dateFilter, specificDate, specificMonth, specificYear].join(':');
    let hasCachedTransactions = false;
    try {
      if (!dateRange) {
        setTransactions([]);
        setFilteredTransactions([]);
        setStatsData({ totalTransactions: 0, totalSales: 0, averageBasket: 0, totalItems: 0 });
        setLoading(false);
        return;
      }

      // Paint the account's local copy first, then refresh it from the cloud.
      if (cacheUserId && !supabaseConfig.localBusinessServer) {
        const cached = await loadPortalSnapshot('cashier', cacheUserId, `transactions:${dateCacheKey}`);
        const cachedTransactions = cached?.value?.transactions;
        if (Array.isArray(cachedTransactions)) {
          hasCachedTransactions = true;
          setTransactions(cachedTransactions);
          setFilteredTransactions(cachedTransactions);
          const totalAmount = cachedTransactions.reduce((sum, transaction) => sum + (parseFloat(transaction.total_amount) || 0), 0);
          setStatsData({
            totalTransactions: cachedTransactions.length,
            totalSales: totalAmount,
            averageBasket: cachedTransactions.length ? totalAmount / cachedTransactions.length : 0,
            totalItems: cachedTransactions.reduce((sum, transaction) => sum + (parseInt(transaction.items_count, 10) || 0), 0)
          });
        }
      }

      if (supabaseConfig.localBusinessServer) {
        const localSales = await getLocalCashSales({
          from: dateRange.start?.toISOString(),
          to: dateRange.end?.toISOString(),
          cashierId: viewMode === 'cashier' && user?.localRole === 'cashier' ? cashierId : null,
        });
        const rows = localSales.map((sale) => ({
          ...sale,
          id: sale.id,
          receipt_number: sale.receipt_number,
          transaction_id: sale.client_transaction_id,
          transaction_date: sale.created_at,
          payment_method: sale.payment_method || 'cash',
          payment_provider: 'Cash (UGX)',
          total_amount: Number(sale.total_amount) || 0,
          tax_amount: Number(sale.tax_amount) || 0,
          amount_paid_ugx: Number(sale.amount_paid_ugx) || Number(sale.total_amount) || 0,
          balance_due_ugx: 0,
          payment_status: 'paid',
          items_count: Number(sale.items_count) || sale.items?.length || 0,
          receiptNumber: sale.receipt_number,
          transactionId: sale.client_transaction_id,
          timestamp: sale.created_at,
          total: Number(sale.total_amount) || 0,
          tax: Number(sale.tax_amount) || 0,
          subtotal: Number(sale.subtotal) || 0,
          paymentMethod: 'Cash (UGX)',
          cashier: sale.cashier_name,
          register: sale.register_number,
          localServerSyncStatus: sale.synced_at ? 'synced' : sale.sync_error ? 'error' : 'pending',
        }));
        setTransactions(rows);
        setFilteredTransactions(rows);
        const totalAmount = rows.reduce((sum, sale) => sum + sale.total_amount, 0);
        setStatsData({
          totalTransactions: rows.length,
          totalSales: totalAmount,
          averageBasket: rows.length ? totalAmount / rows.length : 0,
          totalItems: rows.reduce((sum, sale) => sum + sale.items_count, 0),
        });
        if (cacheUserId) savePortalSnapshot('cashier', cacheUserId, `transactions:${dateCacheKey}`, { transactions: rows });
        setLoading(false);
        return;
      }

      let result;
      
      // Only filter by cashier in cashier view mode; only filter by manager
      // in manager view mode (a manager sees only their own cashiers' sales,
      // never the whole supermarket's).
      const filterCashierId = viewMode === 'cashier' ? cashierId : null;
      const filterManagerId = viewMode === 'manager' ? managerId : null;

      result = dateRange.start && dateRange.end
        ? await transactionService.getTransactionsByDateRange(
          dateRange.start.toISOString(),
          dateRange.end.toISOString(),
          filterCashierId,
          supermarketId,
          filterManagerId
        )
        : await transactionService.getTodaysTransactions(filterCashierId, supermarketId, filterManagerId);

      if (result.success) {
        const txns = result.transactions || [];
        setTransactions(txns);
        setFilteredTransactions(txns);
        
        // Calculate stats from real data
        const totalAmount = txns.reduce((sum, t) => sum + (parseFloat(t.total_amount) || 0), 0);
        const itemCount = txns.reduce((sum, t) => sum + (parseInt(t.items_count) || 0), 0);
        
        setStatsData({
          totalTransactions: txns.length,
          totalSales: totalAmount,
          averageBasket: txns.length > 0 ? totalAmount / txns.length : 0,
          totalItems: itemCount
        });
        if (cacheUserId) savePortalSnapshot('cashier', cacheUserId, `transactions:${dateCacheKey}`, { transactions: txns });
        
        if (txns.length > 0) {
          toast.success(`✅ Loaded ${txns.length} transaction${txns.length !== 1 ? 's' : ''}`);
        } else {
          console.log('ℹ️ No transactions found for selected period');
        }
      } else {
        console.error('Failed to load transactions:', result.error);
        if (hasCachedTransactions) return;
        toast.error('❌ Failed to load transactions');
        setTransactions([]);
        setFilteredTransactions([]);
        setStatsData({
          totalTransactions: 0,
          totalSales: 0,
          averageBasket: 0,
          totalItems: 0
        });
      }
    } catch (error) {
      console.error('Error loading transactions:', error);
      if (hasCachedTransactions) return;
      toast.error('❌ Error loading transactions: ' + error.message);
      setTransactions([]);
      setFilteredTransactions([]);
      setStatsData({
        totalTransactions: 0,
        totalSales: 0,
        averageBasket: 0,
        totalItems: 0
      });
    } finally {
      setLoading(false);
    }
  };

  const loadDailyReport = async () => {
    try {
      // The detailed payment breakdown is meaningful for one day only. For a
      // month/year view the header cards are calculated from the selected
      // range instead of showing a misleading report for today.
      if (!dateRange?.isSingleDay || !dateRange.start) {
        setDailyReport(null);
        return;
      }
      const filterManagerId = viewMode === 'manager' ? managerId : null;
      const result = await transactionService.getDailyReport(dateRange.start, supermarketId, filterManagerId);
      if (result.success) {
        setDailyReport(result.report);
      }
    } catch (error) {
      console.error('Error loading daily report:', error);
    }
  };

  const getDaySummary = () => {
    const totals = transactions.reduce((summary, transaction) => {
      const amount = Number(transaction.total_amount ?? transaction.total ?? 0) || 0;
      const method = String(paymentOf(transaction) || transaction.payment_method || '').toLowerCase();
      summary.total += amount;
      summary.count += 1;
      if (method.includes('cash')) summary.cash += amount;
      else if (method.includes('mtn') || method.includes('momo')) summary.mobileMoney += amount;
      else if (method.includes('airtel')) summary.airtel += amount;
      else if (method.includes('card') || method.includes('visa') || method.includes('mastercard')) summary.card += amount;

      const profit = getTransactionProfit(transaction);
      summary.grossProfit += profit.grossProfit;
      summary.costedRevenue += profit.costedRevenue;
      summary.costedUnits += profit.costedUnits;
      summary.totalUnits += profit.totalUnits;
      return summary;
    }, {
      count: 0,
      total: 0,
      cash: 0,
      mobileMoney: 0,
      airtel: 0,
      card: 0,
      grossProfit: 0,
      costedRevenue: 0,
      costedUnits: 0,
      totalUnits: 0
    });
    totals.profitMargin = totals.costedRevenue > 0 ? (totals.grossProfit / totals.costedRevenue) * 100 : null;
    totals.profitCoverage = totals.totalUnits > 0 ? (totals.costedUnits / totals.totalUnits) * 100 : 0;
    return totals;
  };

  const loadDayClosure = useCallback(async () => {
    if (!allowCloseDay || !closableDate) {
      setDayClosure(null);
      return;
    }

    const closureCashierId = cashierId || user?.id || 'local-cashier';
    if (supabaseConfig.localBusinessServer) {
      try {
        const stored = localStorage.getItem(`cashier-day-closure:${closureCashierId}:${closableDate}`);
        setDayClosure(stored ? JSON.parse(stored) : null);
      } catch {
        setDayClosure(null);
      }
      return;
    }

    const result = await transactionService.getDayClosure(closableDate);
    setDayClosure(result.success ? result.closure : null);
  }, [allowCloseDay, closableDate, cashierId, user?.id]);

  useEffect(() => {
    loadDayClosure();
  }, [loadDayClosure]);

  const openCloseDayModal = () => {
    const summary = getDaySummary();
    setCountedCash(String(Math.round(summary.cash)));
    setCloseDayNotes('');
    setShowCloseDayModal(true);
  };

  const handleCloseDay = async () => {
    if (!closableDate || dayClosure) return;
    const summary = getDaySummary();
    setClosingDay(true);
    try {
      const closure = {
        closure_date: closableDate,
        transaction_count: summary.count,
        sales_total: summary.total,
        cash_total: summary.cash,
        mobile_money_total: summary.mobileMoney,
        airtel_total: summary.airtel,
        card_total: summary.card,
        gross_profit: summary.costedUnits > 0 ? summary.grossProfit : null,
        gross_margin_pct: summary.profitMargin,
        costed_item_units: summary.costedUnits,
        total_item_units: summary.totalUnits,
        counted_cash: countedCash === '' ? null : Number(countedCash),
        expected_cash: summary.cash,
        cash_difference: countedCash === '' ? null : Number(countedCash) - summary.cash,
        notes: closeDayNotes.trim() || null,
        closed_at: new Date().toISOString()
      };

      if (supabaseConfig.localBusinessServer) {
        const closureCashierId = cashierId || user?.id || 'local-cashier';
        localStorage.setItem(`cashier-day-closure:${closureCashierId}:${closableDate}`, JSON.stringify(closure));
        setDayClosure(closure);
      } else {
        const result = await transactionService.closeDay({
          closureDate: closableDate,
          countedCash,
          notes: closeDayNotes
        });
        if (!result.success) {
          toast.error(result.error || 'Could not close this day');
          return;
        }
        setDayClosure({
          ...closure,
          ...(result.closure || {}),
          // Older deployments return a closure without profit columns. Keep
          // the visible close result useful while the new migration rolls out.
          gross_profit: result.closure?.gross_profit ?? closure.gross_profit,
          gross_margin_pct: result.closure?.gross_margin_pct ?? closure.gross_margin_pct,
          costed_item_units: result.closure?.costed_item_units ?? closure.costed_item_units,
          total_item_units: result.closure?.total_item_units ?? closure.total_item_units
        });
      }

      setShowCloseDayModal(false);
      toast.success(`Day closed for ${closableDate}.`);
    } catch (error) {
      toast.error(error.message || 'Could not close this day');
    } finally {
      setClosingDay(false);
    }
  };

  const handleDeleteTransaction = async (transaction) => {
    if (viewMode !== 'admin' || !transaction?.id || deletingTransactionId) return;
    const receipt = transaction.receipt_number || transaction.transaction_id || 'this transaction';
    if (!window.confirm(`Delete ${receipt}? It will be removed from normal history and retained in the audit trail.`)) return;

    setDeletingTransactionId(transaction.id);
    const result = await transactionService.adminDeleteTransaction(
      transaction.id,
      `Deleted by admin from transaction history (${receipt})`
    );
    if (!result.success) {
      toast.error(result.error || 'Could not delete transaction');
    } else {
      toast.success(`${receipt} deleted.`);
      setTransactions((current) => current.filter((item) => item.id !== transaction.id));
      setFilteredTransactions((current) => current.filter((item) => item.id !== transaction.id));
      await loadTransactions();
    }
    setDeletingTransactionId(null);
  };

  const openCollectPayment = (item) => {
    setCollectingFor(item);
    setCollectAmount(String(Math.round(parseFloat(item.balance_due_ugx) || 0)));
  };

  const handleCollectPayment = async () => {
    if (!collectingFor) return;
    setCollecting(true);
    try {
      const result = await transactionService.collectInvoicePayment(collectingFor.id, collectAmount);
      if (result.success) {
        toast.success(
          result.paymentStatus === 'paid'
            ? `✅ Invoice ${collectingFor.receipt_number} fully paid`
            : `✅ Payment recorded — balance due ${formatCurrency(result.balanceDue)}`
        );
        setCollectingFor(null);
        setCollectAmount('');
        await loadTransactions();
      } else {
        toast.error(result.error || 'Failed to record payment');
      }
    } catch (error) {
      toast.error('Failed to record payment: ' + error.message);
    } finally {
      setCollecting(false);
    }
  };

  const filterTransactions = () => {
    let filtered = [...transactions];

    // Search filter
    if (searchTerm) {
      filtered = filtered.filter(t =>
        t.receipt_number?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        t.transaction_id?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        t.customer_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        t.customer_phone?.includes(searchTerm)
      );
    }

    // Payment method filter
    if (paymentFilter !== 'all') {
      filtered = filtered.filter(t => {
        return paymentFamilyOf(t) === paymentFilter;
      });
    }

    // Invoice status filter — "customers who owe" (unpaid/partial sales are
    // invoices; see ADD_TRANSACTION_PAYMENT_STATUS_AND_JOB_STATUS.sql).
    // Rows saved before this feature existed have no payment_status yet, so
    // treat a missing value as 'paid' rather than hiding them from "All".
    if (invoiceStatusFilter !== 'all') {
      filtered = filtered.filter(t => (t.payment_status || 'paid') === invoiceStatusFilter);
    }

    setFilteredTransactions(filtered);
  };

  const handleViewReceipt = async (transaction) => {
    try {
      if (supabaseConfig.localBusinessServer) {
        setSelectedTransaction({
          id: null,
          receiptNumber: transaction.receipt_number,
          transactionId: transaction.transaction_id,
          timestamp: transaction.created_at,
          amount: transaction.total_amount,
          paymentMethod: transaction.payment_provider,
          paymentStatus: 'paid',
          amountPaid: transaction.amount_paid_ugx,
          balanceDue: 0,
          taxIncluded: transaction.tax_included,
          localServerSale: true,
          receipt: {
            items: transaction.items || [],
            subtotal: transaction.subtotal,
            tax: transaction.tax_amount,
            total: transaction.total_amount,
            cashier: transaction.cashier_name || 'Local cashier',
            register: transaction.register_number || 'Local Till',
            location: 'Business LAN',
          },
        });
        setShowReceipt(true);
        return;
      }

      // Get full transaction with items
      const filterManagerId = viewMode === 'manager' ? managerId : null;
      const result = await transactionService.getTransaction(transaction.id, supermarketId, filterManagerId);
      
      if (result.success) {
        const receiptData = {
          id: transaction.id,
          receiptNumber: transaction.receipt_number,
          transactionId: transaction.transaction_id,
          timestamp: transaction.transaction_date || transaction.created_at,
          amount: transaction.total_amount,
          paymentMethod: transaction.payment_provider || transaction.payment_method,
          // Invoice vs. receipt — see Receipt.jsx's isInvoice. Without these
          // every past bill-later sale re-opened here rendered as a plain
          // paid receipt, hiding that money is still owed.
          paymentStatus: transaction.payment_status,
          amountPaid: transaction.amount_paid_ugx,
          balanceDue: transaction.balance_due_ugx,
          dueDate: transaction.due_date,
          jobStatus: transaction.job_status,
          receipt: {
            items: result.transaction.items,
            subtotal: transaction.subtotal,
            tax: transaction.tax_amount,
            total: transaction.total_amount,
            cashier: transaction.cashier_name,
            register: transaction.register_number
          }
        };

        setSelectedTransaction(receiptData);
        setShowReceipt(true);
      }
    } catch (error) {
      console.error('Error loading receipt:', error);
      toast.error('❌ Failed to load receipt');
    }
  };

  const handleDownloadReceipt = async (item) => {
    try {
      let receipt = item;
      const isBusinessLocalSale = supabaseConfig.localBusinessServer;
      if (!localReceiptsOnly && !isBusinessLocalSale && !Array.isArray(item.items)) {
        const result = await transactionService.getTransaction(
          item.id,
          supermarketId,
          viewMode === 'manager' ? managerId : null
        );
        if (!result.success) throw new Error(result.error || 'Could not load receipt items');
        receipt = { ...item, items: result.transaction?.items || [] };
      }

      const isLocal = localReceiptsOnly || isBusinessLocalSale;
      const sourceItems = receipt.items || [];
      await receiptGeneratorService.downloadPDFReceipt({
        id: receipt.id,
        saleNumber: isLocal ? receipt.receiptNumber : receipt.receipt_number,
        transactionId: receipt.transactionId || receipt.transaction_id,
        websiteUrl: branding?.publicWebsiteUrl || window.location.origin,
        createdAt: isLocal ? receipt.timestamp : receipt.transaction_date || receipt.created_at,
        items: sourceItems.map((line) => ({
          name: line.name || line.product_name || 'Item',
          quantity: Number(line.quantity) || 0,
          price: Number(line.selling_price || line.price || line.unit_price) || 0
        })),
        subtotal: isLocal ? receipt.subtotal : receipt.subtotal,
        tax: 0,
        total: isLocal ? receipt.total : receipt.total_amount,
        paymentMethod: formatPaymentMethod(isLocal ? receipt.paymentMethod : receipt.payment_provider || receipt.payment_method) || 'Not recorded',
        cashier: isLocal ? receipt.cashier : receipt.cashier_name,
        paymentStatus: isLocal ? 'paid' : receipt.payment_status,
        amountPaid: isLocal ? receipt.total : receipt.amount_paid_ugx,
        balanceDue: isLocal ? 0 : receipt.balance_due_ugx,
        dueDate: isLocal ? null : receipt.due_date,
        jobStatus: isLocal ? null : receipt.job_status
      });
      toast.success('Classic PDF receipt downloaded');
    } catch (error) {
      console.error('Receipt download error:', error);
      toast.error(error.message || 'Failed to download receipt');
    }
  };

  const handleDownloadReport = () => {
    if (!dailyReport) {
      toast.error('❌ No report data available');
      return;
    }

    const reportText = `
${storeName.toUpperCase()} - DAILY SALES REPORT
=====================================

Date: ${dailyReport.report_date}
Generated: ${new Date().toLocaleString('en-UG')}

SUMMARY
-------
Total Transactions: ${dailyReport.total_transactions}
Total Sales: ${formatCurrency(dailyReport.total_sales_ugx)}
Average Basket: ${formatCurrency(dailyReport.average_basket_size)}

PAYMENT METHODS
---------------
Cash: ${dailyReport.cash_transactions} transactions - ${formatCurrency(dailyReport.cash_amount)}
Mobile Money: ${dailyReport.momo_transactions} transactions - ${formatCurrency(dailyReport.momo_amount)}
Airtel Money: ${dailyReport.airtel_transactions} transactions - ${formatCurrency(dailyReport.airtel_amount)}
Card: ${dailyReport.card_transactions} transactions - ${formatCurrency(dailyReport.card_amount)}

PERFORMANCE
-----------
Largest Transaction: ${formatCurrency(dailyReport.largest_transaction)}
Smallest Transaction: ${formatCurrency(dailyReport.smallest_transaction)}
Total Items Sold: ${dailyReport.total_items_sold}

Generated by ${storeName} POS System
${branding?.publicWebsiteUrl || ''}
    `.trim();

    const blob = new Blob([reportText], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Daily-Report-${dailyReport.report_date}.txt`;
    link.click();
    URL.revokeObjectURL(url);
    
    toast.success('📥 Report downloaded!');
  };

  const handlePrintReport = () => {
    if (!dailyReport) {
      toast.error('❌ No report data available');
      return;
    }

    const printWindow = window.open('', '_blank', 'width=800,height=600');
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Daily Report - ${dailyReport.report_date}</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 20px; max-width: 800px; margin: 0 auto; }
          h1 { text-align: center; color: #1e40af; border-bottom: 3px solid #1e40af; padding-bottom: 10px; }
          h2 { color: #059669; border-bottom: 2px solid #059669; padding-bottom: 5px; margin-top: 30px; }
          table { width: 100%; border-collapse: collapse; margin: 15px 0; }
          th, td { padding: 10px; text-align: left; border-bottom: 1px solid #ddd; }
          th { background-color: #f3f4f6; font-weight: bold; }
          .total-row { font-weight: bold; background-color: #e5e7eb; }
          .header-info { text-align: center; margin-bottom: 20px; color: #6b7280; }
          @media print { button { display: none; } }
        </style>
      </head>
      <body>
        <h1>🏪 ${storeName.toUpperCase()} - DAILY SALES REPORT</h1>
        <div class="header-info">
          <p><strong>Report Date:</strong> ${dailyReport.report_date}</p>
          <p><strong>Generated:</strong> ${new Date().toLocaleString('en-UG')}</p>
        </div>

        <h2>📊 Sales Summary</h2>
        <table>
          <tr><th>Metric</th><th>Value</th></tr>
          <tr><td>Total Transactions</td><td>${dailyReport.total_transactions}</td></tr>
          <tr><td>Total Sales</td><td>${formatCurrency(dailyReport.total_sales_ugx)}</td></tr>
          <tr><td>Average Basket Size</td><td>${formatCurrency(dailyReport.average_basket_size)}</td></tr>
          <tr><td>Total Items Sold</td><td>${dailyReport.total_items_sold}</td></tr>
        </table>

        <h2>💳 Payment Methods Breakdown</h2>
        <table>
          <tr><th>Method</th><th>Transactions</th><th>Amount</th></tr>
          <tr><td>💵 Cash</td><td>${dailyReport.cash_transactions}</td><td>${formatCurrency(dailyReport.cash_amount)}</td></tr>
          <tr><td>📱 Mobile Money (MTN)</td><td>${dailyReport.momo_transactions}</td><td>${formatCurrency(dailyReport.momo_amount)}</td></tr>
          <tr><td>📱 Airtel Money</td><td>${dailyReport.airtel_transactions}</td><td>${formatCurrency(dailyReport.airtel_amount)}</td></tr>
          <tr><td>💳 Card</td><td>${dailyReport.card_transactions}</td><td>${formatCurrency(dailyReport.card_amount)}</td></tr>
        </table>

        <h2>📈 Performance Metrics</h2>
        <table>
          <tr><th>Metric</th><th>Value</th></tr>
          <tr><td>Largest Transaction</td><td>${formatCurrency(dailyReport.largest_transaction)}</td></tr>
          <tr><td>Smallest Transaction</td><td>${formatCurrency(dailyReport.smallest_transaction)}</td></tr>
        </table>

        <div style="margin-top: 40px; text-align: center; color: #6b7280; font-size: 12px;">
          <p>Generated by ${storeName} POS System${branding?.publicWebsiteUrl ? ` | ${branding.publicWebsiteUrl}` : ''}</p>
          <p>🇺🇬 Uganda's Leading Supermarket Management System</p>
        </div>

        <script>
          window.onload = function() { window.print(); }
        </script>
      </body>
      </html>
    `);
    printWindow.document.close();
  };

  return (
    <div className={classicLayout ? 'classic-receipt-history' : 'space-y-4 md:space-y-6'}>
      {/* Mobile Header - Compact */}
      {isMobile && !classicLayout && (
        <div className="bg-gradient-to-r from-blue-600 to-blue-700 text-white rounded-lg p-3 shadow-lg">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <FiShoppingCart className="h-5 w-5" />
            Transaction History
          </h2>
          <p className="text-xs text-blue-100 mt-1">View and reprint your receipts</p>
        </div>
      )}

      {/* Header Stats - Responsive Grid */}
      {classicLayout ? (
        <div className="classic-receipt-summary" aria-label="Receipt summary">
          <div><span>Transactions</span><strong>{statsData.totalTransactions}</strong><small>{periodLabel}</small></div>
          <div><span>Total sales</span><strong>{formatCurrency(statsData.totalSales)}</strong><small>Revenue</small></div>
          <div><span>Average basket</span><strong>{formatCurrency(statsData.averageBasket)}</strong><small>Per transaction</small></div>
          <div><span>Items sold</span><strong>{statsData.totalItems}</strong><small>Total products</small></div>
        </div>
      ) : (
      <div className={`grid gap-3 md:gap-4 ${isMobile ? 'grid-cols-2' : 'grid-cols-1 md:grid-cols-4'}`}>
        <div className="bg-gradient-to-br from-blue-500 to-blue-600 rounded-lg md:rounded-xl p-3 md:p-4 text-white shadow-md hover:shadow-lg transition-shadow">
          <FiShoppingCart className={`${isMobile ? 'h-5 w-5' : 'h-8 w-8'} mb-2 opacity-80`} />
          <p className={`opacity-80 ${isMobile ? 'text-xs' : 'text-sm'}`}>Transactions</p>
          <p className={`font-bold ${isMobile ? 'text-lg' : 'text-3xl'}`}>{statsData.totalTransactions}</p>
          <p className={`opacity-60 mt-1 ${isMobile ? 'text-xs' : 'text-xs'}`}>{periodLabel}</p>
        </div>
        <div className="bg-gradient-to-br from-green-500 to-green-600 rounded-lg md:rounded-xl p-3 md:p-4 text-white shadow-md hover:shadow-lg transition-shadow">
          <FiDollarSign className={`${isMobile ? 'h-5 w-5' : 'h-8 w-8'} mb-2 opacity-80`} />
          <p className={`opacity-80 ${isMobile ? 'text-xs' : 'text-sm'}`}>Total Sales</p>
          <p className={`font-bold ${isMobile ? 'text-base' : 'text-2xl'}`}>{formatCurrency(statsData.totalSales)}</p>
          <p className={`opacity-60 mt-1 ${isMobile ? 'text-xs' : 'text-xs'}`}>Revenue</p>
        </div>
        {!isMobile && (
          <>
            <div className="bg-gradient-to-br from-purple-500 to-purple-600 rounded-lg md:rounded-xl p-3 md:p-4 text-white shadow-md hover:shadow-lg transition-shadow">
              <FiTrendingUp className={`h-8 w-8 mb-2 opacity-80`} />
              <p className={`opacity-80 text-sm`}>Avg Basket</p>
              <p className={`font-bold text-2xl`}>{formatCurrency(statsData.averageBasket)}</p>
              <p className={`opacity-60 mt-1 text-xs`}>Per Tx</p>
            </div>
            <div className="bg-gradient-to-br from-orange-500 to-orange-600 rounded-lg md:rounded-xl p-3 md:p-4 text-white shadow-md hover:shadow-lg transition-shadow">
              <FiShoppingCart className={`h-8 w-8 mb-2 opacity-80`} />
              <p className={`opacity-80 text-sm`}>Items Sold</p>
              <p className={`font-bold text-3xl`}>{statsData.totalItems}</p>
              <p className={`opacity-60 mt-1 text-xs`}>Total Products</p>
            </div>
          </>
        )}
        {isMobile && (
          <div className="bg-gradient-to-br from-purple-500 to-purple-600 rounded-lg p-3 text-white shadow-md hover:shadow-lg transition-shadow">
            <FiTrendingUp className="h-5 w-5 mb-2 opacity-80" />
            <p className="opacity-80 text-xs">Avg Basket</p>
            <p className="font-bold text-base">{formatCurrency(statsData.averageBasket)}</p>
          </div>
        )}
        {isMobile && (
          <div className="bg-gradient-to-br from-orange-500 to-orange-600 rounded-lg p-3 text-white shadow-md hover:shadow-lg transition-shadow">
            <FiShoppingCart className="h-5 w-5 mb-2 opacity-80" />
            <p className="opacity-80 text-xs">Items Sold</p>
            <p className="font-bold text-lg">{statsData.totalItems}</p>
          </div>
        )}
      </div>
      )}

      {/* Daily Report Insights - Stacked for Mobile */}
      {dailyReport && !classicLayout && (
        <div className={`grid gap-3 md:gap-4 ${isMobile ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
          {/* Tax Collected */}
          <div className="hidden bg-gradient-to-br from-indigo-500 to-indigo-600 rounded-lg md:rounded-xl p-3 md:p-4 text-white shadow-md">
            <p className={`opacity-80 ${isMobile ? 'text-xs' : 'text-sm'}`}>💰 Tax Collected</p>
            <p className={`font-bold ${isMobile ? 'text-lg' : 'text-2xl'}`}>{formatCurrency(dailyReport.total_tax_collected || 0)}</p>
            <p className={`opacity-60 mt-1 ${isMobile ? 'text-xs' : 'text-xs'}`}>18% VAT</p>
          </div>

          {/* Payment Methods Summary */}
          <div className="bg-gradient-to-br from-cyan-500 to-cyan-600 rounded-lg md:rounded-xl p-3 md:p-4 text-white shadow-md">
            <p className={`opacity-80 ${isMobile ? 'text-xs' : 'text-sm'}`}>📊 Payment Methods</p>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:text-sm">
              {[
                { filter: 'cash', label: 'Cash (UGX)', count: dailyReport.cash_transactions, amount: dailyReport.cash_amount },
                { filter: 'momo', label: 'MTN Money', count: dailyReport.momo_transactions, amount: dailyReport.momo_amount },
                { filter: 'airtel', label: 'Airtel Money', count: dailyReport.airtel_transactions, amount: dailyReport.airtel_amount },
                { filter: 'card', label: 'Card', count: dailyReport.card_transactions, amount: dailyReport.card_amount },
              ].map((method) => (
                <button
                  key={method.filter}
                  type="button"
                  onClick={() => setPaymentFilter(method.filter)}
                  aria-pressed={paymentFilter === method.filter}
                  className={`rounded-lg px-2 py-1.5 text-left transition-colors ${paymentFilter === method.filter ? 'bg-white/30 ring-2 ring-white' : 'bg-black/10 hover:bg-white/20'}`}
                >
                  <span className="block font-semibold">{method.label}</span>
                  <span className="block opacity-90">{method.count || 0} · {formatCurrency(method.amount || 0)}</span>
                </button>
              ))}
            </div>
            <div className={`${isMobile ? 'text-xs' : 'text-sm'} mt-2 hidden space-y-1`}>
              {dailyReport.cash_transactions > 0 && <p>💵 Cash: {dailyReport.cash_transactions}</p>}
              {dailyReport.momo_transactions > 0 && <p>📱 MTN: {dailyReport.momo_transactions}</p>}
              {dailyReport.airtel_transactions > 0 && <p>📱 Airtel: {dailyReport.airtel_transactions}</p>}
              {dailyReport.card_transactions > 0 && <p>💳 Card: {dailyReport.card_transactions}</p>}
            </div>
          </div>

          {/* Performance Metrics */}
          <div className="bg-gradient-to-br from-rose-500 to-rose-600 rounded-lg md:rounded-xl p-3 md:p-4 text-white shadow-md">
            <p className={`opacity-80 ${isMobile ? 'text-xs' : 'text-sm'}`}>📈 Performance</p>
            <div className={`${isMobile ? 'text-xs' : 'text-sm'} mt-2 space-y-1`}>
              <p>🏆 {formatCurrency(dailyReport.largest_transaction || 0)}</p>
              <p>🔻 {formatCurrency(dailyReport.smallest_transaction || 0)}</p>
              <p>📦 {dailyReport.total_items_sold} items</p>
            </div>
          </div>
        </div>
      )}

      {/* Filters & Actions - Mobile Optimized */}
      <div className={`bg-white rounded-lg md:rounded-xl shadow-md ${isMobile ? 'p-3' : 'p-6'}${classicLayout ? ' classic-receipt-controls' : ''}`}>
        <div className={`flex flex-col ${isMobile ? 'space-y-2' : 'md:flex-row md:items-center md:justify-between space-y-4 md:space-y-0'} gap-2 ${!isMobile && 'md:gap-4'}${classicLayout ? ' classic-receipt-filter-row' : ''}`}>
          {/* Search */}
          <div className={`${isMobile ? 'w-full' : 'flex-1 max-w-md'}`}>
            <div className="relative">
              <FiSearch className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={isMobile ? "Search..." : "Search receipt, customer..."}
                className={`w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${isMobile ? 'text-sm' : ''}`}
              />
            </div>
          </div>

          {/* Filters Row */}
          <div className={`flex flex-wrap items-center ${isMobile ? 'gap-2 w-full' : 'space-x-3'}`}>
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className={`px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white flex-1 ${isMobile ? 'text-xs' : ''}`}
            >
              <option value="today">Today</option>
              <option value="week">Week</option>
              <option value="month">Month</option>
              <option value="year">Year</option>
              <option value="specific-day">Specific day</option>
              <option value="specific-month">Specific month</option>
              <option value="specific-year">Specific year</option>
              {supabaseConfig.localBusinessServer && <option value="all">All time</option>}
            </select>

            {dateFilter === 'specific-day' && (
              <label className="flex items-center gap-1 flex-1 min-w-[8.5rem]">
                <FiCalendar className="h-4 w-4 text-gray-400 shrink-0" />
                <input
                  type="date"
                  value={specificDate}
                  onChange={(e) => setSpecificDate(e.target.value)}
                  className={`w-full px-2 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 ${isMobile ? 'text-xs' : 'text-sm'}`}
                  aria-label="Choose a specific day"
                />
              </label>
            )}

            {dateFilter === 'specific-month' && (
              <label className="flex items-center gap-1 flex-1 min-w-[8.5rem]">
                <FiCalendar className="h-4 w-4 text-gray-400 shrink-0" />
                <input
                  type="month"
                  value={specificMonth}
                  onChange={(e) => setSpecificMonth(e.target.value)}
                  className={`w-full px-2 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 ${isMobile ? 'text-xs' : 'text-sm'}`}
                  aria-label="Choose a specific month"
                />
              </label>
            )}

            {dateFilter === 'specific-year' && (
              <label className="flex items-center gap-1 flex-1 min-w-[7rem]">
                <FiCalendar className="h-4 w-4 text-gray-400 shrink-0" />
                <input
                  type="number"
                  min="2000"
                  max="2100"
                  value={specificYear}
                  onChange={(e) => setSpecificYear(e.target.value)}
                  className={`w-full px-2 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 ${isMobile ? 'text-xs' : 'text-sm'}`}
                  aria-label="Choose a specific year"
                />
              </label>
            )}

            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              className={`px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 flex-1 ${isMobile ? 'text-xs' : ''}`}
            >
              <option value="all">All Payments</option>
              <option value="cash">Cash</option>
              <option value="icanera_wallet">IcanEra Wallet</option>
              <option value="momo">MTN Mobile Money</option>
              <option value="airtel">Airtel Money</option>
              <option value="card">Card</option>
            </select>

            <select
              value={invoiceStatusFilter}
              onChange={(e) => setInvoiceStatusFilter(e.target.value)}
              title="Filter by whether the customer has paid"
              className={`px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 flex-1 ${isMobile ? 'text-xs' : ''}`}
            >
              <option value="all">All (Paid & Owing)</option>
              <option value="unpaid">🧾 Unpaid</option>
              <option value="partial">🧾 Partially Paid</option>
              <option value="paid">✅ Paid</option>
            </select>

            <button
              onClick={loadTransactions}
              disabled={loading}
              className={`bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors flex items-center space-x-2 ${isMobile ? 'px-3 py-2 text-sm' : 'px-4 py-2'}`}
            >
              <FiRefreshCw className={`${isMobile ? 'h-3 w-3' : 'h-4 w-4'} ${loading ? 'animate-spin' : ''}`} />
              <span>{isMobile ? 'Refresh' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {/* Report Actions & Toggle */}
        <div className={`mt-4 flex flex-col ${isMobile ? 'space-y-2' : 'md:flex-row md:items-center md:justify-between space-y-3 md:space-y-0'} gap-2 ${!isMobile && 'md:gap-3'}${classicLayout ? ' classic-receipt-actions' : ''}`}>
          <div className={`flex items-center ${isMobile ? 'gap-2 w-full' : 'space-x-3'}`}>
            <button
              onClick={handleDownloadReport}
              className={`flex items-center space-x-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors flex-1 justify-center ${isMobile ? 'px-2 py-2 text-xs' : 'px-4 py-2'}`}
            >
              <FiDownload className={isMobile ? 'h-3 w-3' : 'h-4 w-4'} />
              <span>{isMobile ? 'Download' : 'Download Report'}</span>
            </button>
            
            <button
              onClick={handlePrintReport}
              className={`flex items-center space-x-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors flex-1 justify-center ${isMobile ? 'px-2 py-2 text-xs' : 'px-4 py-2'}`}
            >
              <FiPrinter className={isMobile ? 'h-3 w-3' : 'h-4 w-4'} />
              <span>{isMobile ? 'Print' : 'Print Report'}</span>
            </button>
          </div>

          {allowCloseDay && closableDate && (
            <div className={`flex items-center gap-2 ${isMobile ? 'w-full' : ''}`}>
              {dayClosure ? (
                <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
                  <FiLock className="h-4 w-4 shrink-0" />
                  <span>
                    Day closed
                    {dayClosure.gross_profit !== null && dayClosure.gross_profit !== undefined && (
                      <small className="ml-1 font-normal">· Profit {formatCurrency(dayClosure.gross_profit)}</small>
                    )}
                  </span>
                </div>
              ) : (
                <button
                  onClick={openCloseDayModal}
                  disabled={loading || closingDay}
                  className={`flex items-center justify-center gap-2 rounded-lg bg-amber-600 px-4 py-2 font-semibold text-white transition-colors hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50 ${isMobile ? 'w-full text-xs' : ''}`}
                >
                  <FiLock className="h-4 w-4" />
                  <span>Close day</span>
                </button>
              )}
            </div>
          )}

          {/* Show Local Receipts Toggle */}
          {savedReceipts && savedReceipts.length > 0 && (
            <button
              onClick={() => setLocalReceiptsOnly(!localReceiptsOnly)}
              className={`flex items-center space-x-2 px-4 py-2 rounded-lg transition-colors font-medium ${
                localReceiptsOnly
                  ? 'bg-orange-600 text-white hover:bg-orange-700'
                  : 'bg-gray-200 text-gray-800 hover:bg-gray-300'
              }`}
            >
              <span>⚠️ Unsaved Receipts</span>
              <span className="bg-white text-orange-600 px-2 py-1 rounded font-bold text-sm">{savedReceipts.length}</span>
            </button>
          )}
        </div>
      </div>

      {/* Transactions Table */}
      <div className={`bg-white rounded-xl shadow-lg overflow-hidden${classicLayout ? ' classic-receipt-table' : ''}`}>
        {/* Show indicator when viewing unsaved receipts */}
        {localReceiptsOnly && (
          <div className={`bg-orange-50 border-b-2 border-orange-200 ${isMobile ? 'px-3 py-2' : 'px-6 py-3'}`}>
            <p className={`text-orange-800 flex items-start ${isMobile ? 'text-xs' : 'text-sm'} space-x-2`}>
              <span>⚠️</span>
              <span><strong>Viewing {savedReceipts.length} unsaved</strong> {isMobile ? 'receipt(s)' : 'receipt(s) - These are stored locally and may not be synced to the system yet'}</span>
            </p>
          </div>
        )}
        
        {/* Mobile Card View */}
        {isMobile ? (
          <div className={`p-3 space-y-2${classicLayout ? ' classic-receipt-list' : ''}`}>
            {(localReceiptsOnly ? savedReceipts : filteredTransactions).length === 0 ? (
              <div className="text-center py-8 text-gray-500">
                <FiShoppingCart className="h-12 w-12 mx-auto mb-2 text-gray-300" />
                {localReceiptsOnly ? 'No unsaved receipts' : 'No transactions found'}
              </div>
            ) : (
              (localReceiptsOnly ? savedReceipts : filteredTransactions).map((item) => (
                <div key={localReceiptsOnly ? item.receiptNumber : item.id} className={`bg-white rounded-lg p-3 border-l-4 border-blue-500 shadow-sm hover:shadow-md transition-shadow active:bg-gray-50${classicLayout ? ' classic-receipt-row' : ''}`}>
                  {/* Receipt Header */}
                  <div className="flex justify-between items-start mb-3">
                    <div className="flex-1">
                      <p className={`font-bold text-sm ${localReceiptsOnly ? 'text-orange-600' : 'text-blue-600'}`}>
                        {localReceiptsOnly ? item.receiptNumber : item.receipt_number}
                      </p>
                      <p className="text-xs text-gray-500 mt-1">
                        {formatTransactionDate(item, { month: 'short', day: 'numeric' })}
                        {' at '}
                        {formatTransactionTime(item, { hour: '2-digit', minute: '2-digit' })}
                      </p>
                      {supabaseConfig.localBusinessServer && (
                        <span
                          className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            item.localServerSyncStatus === 'synced'
                              ? 'bg-emerald-50 text-emerald-800'
                              : item.localServerSyncStatus === 'error'
                                ? 'bg-rose-50 text-rose-800'
                                : 'bg-amber-50 text-amber-800'
                          }`}
                          title={item.sync_error || undefined}
                        >
                          {localSyncCopy(item.localServerSyncStatus)}
                        </span>
                      )}
                    </div>
                    <button
                      onClick={() => {
                        if (localReceiptsOnly) {
                          setSelectedTransaction({
                            receiptNumber: item.receiptNumber,
                            transactionId: item.transactionId,
                            timestamp: item.timestamp,
                            amount: item.total,
                            paymentMethod: item.paymentMethod,
                            receipt: {
                              items: item.items || [],
                              subtotal: item.subtotal,
                              tax: item.tax,
                              total: item.total,
                              cashier: item.cashier || 'Unknown',
                              register: item.register || 'N/A'
                            }
                          });
                        } else {
                          handleViewReceipt(item);
                        }
                        setShowReceipt(true);
                      }}
                      className="px-3 py-1 bg-blue-100 text-blue-600 hover:bg-blue-200 text-xs font-bold rounded"
                    >
                      View
                    </button>
                  </div>

                  {/* Details Grid */}
                  <div className="grid grid-cols-3 gap-2 text-xs mb-3 pb-3 border-b border-gray-200">
                    <div>
                      <p className="text-gray-500">Payment</p>
                      <p className="font-semibold text-gray-900 text-xs truncate">{formatPaymentMethod(paymentOf(item)) || '—'}</p>
                    </div>
                    <div>
                      <p className="text-gray-500">Items</p>
                      <p className="font-semibold text-gray-900">{localReceiptsOnly ? item.items?.length || 0 : item.items_count}</p>
                    </div>
                    <div>
                      <p className="text-gray-500">Status</p>
                      <p className={`font-semibold text-xs ${item.status === 'completed' ? 'text-green-600' : 'text-gray-600'}`}>
                        {item.status === 'completed' ? '✓ Done' : item.status || 'Done'}
                      </p>
                    </div>
                  </div>

                  {/* Amount & Actions */}
                  <div className="flex justify-between items-center">
                    <div>
                      <p className="text-xs text-gray-600">Total Amount</p>
                      <p className="font-bold text-green-600 text-lg">{formatCurrency(localReceiptsOnly ? item.total : item.total_amount)}</p>
                      {!localReceiptsOnly && item.payment_status && item.payment_status !== 'paid' && (
                        <p className="text-xs font-bold text-amber-700 mt-0.5">
                          🧾 {item.payment_status === 'partial' ? 'Partial' : 'Unpaid'} — owes {formatCurrency(item.balance_due_ugx || 0)}
                        </p>
                      )}
                    </div>
                    <div className="flex gap-2">
                      {!localReceiptsOnly && item.payment_status && item.payment_status !== 'paid' && (
                        <button
                          onClick={() => openCollectPayment(item)}
                          className="flex items-center gap-1 px-2 py-1 text-xs bg-amber-100 text-amber-700 hover:bg-amber-200 rounded font-semibold"
                          title="Collect Payment"
                        >
                          <FiDollarSign className="h-3 w-3" />
                          <span>Collect</span>
                        </button>
                      )}
                      {!localReceiptsOnly && (
                        <button
                          onClick={() => handleViewReceipt(item)}
                          className="flex items-center gap-1 px-2 py-1 text-xs bg-blue-100 text-blue-600 hover:bg-blue-200 rounded font-semibold"
                          title="View Receipt"
                        >
                          <FiEye className="h-3 w-3" />
                          <span>View</span>
                        </button>
                      )}
                      <button
                        onClick={() => handleDownloadReceipt(item)}
                        className="flex items-center gap-1 px-2 py-1 text-xs bg-purple-100 text-purple-600 hover:bg-purple-200 rounded font-semibold"
                        title="Download"
                      >
                        <FiDownload className="h-3 w-3" />
                        <span>Download</span>
                      </button>
                      <button
                        onClick={() => {
                          setSelectedTransaction(localReceiptsOnly ? {
                            receiptNumber: item.receiptNumber,
                            transactionId: item.transactionId,
                            timestamp: item.timestamp,
                            amount: item.total,
                            paymentMethod: item.paymentMethod,
                            receipt: {
                              items: item.items || [],
                              subtotal: item.subtotal,
                              tax: item.tax,
                              total: item.total,
                              cashier: item.cashier || 'Unknown',
                              register: item.register || 'N/A'
                            }
                          } : item);
                          setShowReceipt(true);
                        }}
                        className="flex items-center gap-1 px-2 py-1 text-xs bg-green-100 text-green-600 hover:bg-green-200 rounded font-semibold"
                        title="Print"
                      >
                        <FiPrinter className="h-3 w-3" />
                        <span>Print</span>
                      </button>
                      {viewMode === 'admin' && !localReceiptsOnly && (
                        <button
                          onClick={() => handleDeleteTransaction(item)}
                          disabled={deletingTransactionId === item.id}
                          className="flex items-center gap-1 px-2 py-1 text-xs bg-red-100 text-red-700 hover:bg-red-200 rounded font-semibold disabled:opacity-50"
                          title="Delete transaction"
                        >
                          <FiTrash2 className="h-3 w-3" />
                          <span>{deletingTransactionId === item.id ? 'Deleting...' : 'Delete'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Sync Status Badge */}
                  {localReceiptsOnly && (
                    <div className="mt-2 pt-2 border-t border-gray-200">
                      <span className={`px-2 py-1 text-xs font-semibold rounded inline-block ${
                        item.syncStatus === 'synced'
                          ? 'bg-green-100 text-green-800'
                          : item.syncStatus === 'pending'
                          ? 'bg-yellow-100 text-yellow-800'
                          : 'bg-red-100 text-red-800'
                      }`}>
                        {item.syncStatus === 'synced' ? '✓ Synced' : item.syncStatus === 'pending' ? '⏳ Pending' : '✗ Failed'}
                      </span>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        ) : (
          /* Desktop Table View */
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Receipt #
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Date & Time
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Payment Method
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Items
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Total
                  </th>
                  {localReceiptsOnly && (
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Status
                    </th>
                  )}
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {loading ? (
                <tr>
                  <td colSpan={localReceiptsOnly ? "7" : "7"} className="px-6 py-8 text-center">
                    <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
                    <p className="text-gray-500 mt-2">Loading {localReceiptsOnly ? 'local receipts' : 'transactions'}...</p>
                  </td>
                </tr>
              ) : (localReceiptsOnly ? savedReceipts : filteredTransactions).length === 0 ? (
                <tr>
                  <td colSpan={localReceiptsOnly ? "7" : "7"} className="px-6 py-8 text-center text-gray-500">
                    {localReceiptsOnly ? 'No unsaved receipts' : 'No transactions found'}
                  </td>
                </tr>
              ) : (
                (localReceiptsOnly ? savedReceipts : filteredTransactions).map((item) => (
                  <tr key={localReceiptsOnly ? item.receiptNumber : item.id} className="hover:bg-gray-50">
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className={`text-sm font-medium ${localReceiptsOnly ? 'text-orange-600' : 'text-gray-900'}`}>
                        {localReceiptsOnly ? item.receiptNumber : item.receipt_number}
                      </span>
                      {supabaseConfig.localBusinessServer && (
                        <div
                          className={`mt-1 text-[10px] font-semibold ${
                            item.localServerSyncStatus === 'synced'
                              ? 'text-emerald-700'
                              : item.localServerSyncStatus === 'error'
                                ? 'text-rose-700'
                                : 'text-amber-700'
                          }`}
                          title={item.sync_error || undefined}
                        >
                          {localSyncCopy(item.localServerSyncStatus)}
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="text-sm text-gray-900">
                        {formatTransactionDate(item)}
                      </div>
                      <div className="text-xs text-gray-500">
                        {formatTransactionTime(item)}
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className={`px-2 py-1 inline-flex text-xs leading-5 font-semibold rounded-full ${
                        PAYMENT_BADGE[paymentMethodKind(paymentOf(item))] || 'bg-blue-100 text-blue-800'
                      }`}>
                        {formatPaymentMethod(paymentOf(item)) || '—'}
                      </span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                      {localReceiptsOnly ? item.items?.length || 0 : item.items_count}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className="text-sm font-bold text-gray-900">
                        {formatCurrency(localReceiptsOnly ? item.total : item.total_amount)}
                      </span>
                      {!localReceiptsOnly && item.payment_status && item.payment_status !== 'paid' && (
                        <div className="mt-1">
                          <span className="px-2 py-0.5 inline-flex text-xs font-semibold rounded-full bg-amber-100 text-amber-800">
                            🧾 {item.payment_status === 'partial' ? 'Partial' : 'Unpaid'} · owes {formatCurrency(item.balance_due_ugx || 0)}
                          </span>
                        </div>
                      )}
                    </td>
                    {localReceiptsOnly && (
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className={`px-3 py-1 inline-flex text-xs leading-5 font-semibold rounded-full ${
                          item.syncStatus === 'synced'
                            ? 'bg-green-100 text-green-800'
                            : item.syncStatus === 'pending'
                            ? 'bg-yellow-100 text-yellow-800'
                            : 'bg-red-100 text-red-800'
                        }`}>
                          {item.syncStatus === 'synced' ? '✓ Synced' : item.syncStatus === 'pending' ? '⏳ Pending' : '✗ Failed'}
                        </span>
                      </td>
                    )}
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      <div className="flex items-center gap-3">
                        {!localReceiptsOnly && item.payment_status && item.payment_status !== 'paid' && (
                          <button
                            onClick={() => openCollectPayment(item)}
                            className="text-amber-700 hover:text-amber-900 flex items-center space-x-1"
                            title="Collect Payment"
                          >
                            <FiDollarSign className="h-4 w-4" />
                            <span>Collect</span>
                          </button>
                        )}
                        <button
                          onClick={() => {
                            if (localReceiptsOnly) {
                              setSelectedTransaction({
                                receiptNumber: item.receiptNumber,
                                transactionId: item.transactionId,
                                timestamp: item.timestamp,
                                amount: item.total,
                                paymentMethod: item.paymentMethod,
                                receipt: {
                                  items: item.items || [],
                                  subtotal: item.subtotal,
                                  tax: item.tax,
                                  total: item.total,
                                  cashier: item.cashier || 'Unknown',
                                  register: item.register || 'N/A'
                                }
                              });
                            } else {
                              handleViewReceipt(item);
                            }
                            setShowReceipt(true);
                          }}
                          className="text-blue-600 hover:text-blue-900 flex items-center space-x-1"
                        >
                          <FiEye className="h-4 w-4" />
                          <span>View</span>
                        </button>
                        {viewMode === 'admin' && !localReceiptsOnly && (
                          <button
                            onClick={() => handleDeleteTransaction(item)}
                            disabled={deletingTransactionId === item.id}
                            className="text-red-600 hover:text-red-900 flex items-center space-x-1 disabled:opacity-50"
                            title="Delete transaction"
                          >
                            <FiTrash2 className="h-4 w-4" />
                            <span>{deletingTransactionId === item.id ? 'Deleting...' : 'Delete'}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          </div>
        )}
      </div>

      {/* Receipt Modal */}
      {showReceipt && selectedTransaction && (
        <Receipt
          transaction={{}}
          receiptData={selectedTransaction}
          supermarketBranding={branding}
          onClose={() => setShowReceipt(false)}
        />
      )}

      {/* Collect Payment Modal — settle an open invoice's balance due */}
      {showCloseDayModal && closableDate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-2xl">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 text-lg font-bold text-gray-900">
                  <FiLock className="h-5 w-5 text-amber-600" />
                  Close day
                </h3>
                <p className="mt-1 text-sm text-gray-500">Reconcile {closableDate} before ending your till day.</p>
              </div>
              <button
                onClick={() => setShowCloseDayModal(false)}
                disabled={closingDay}
                className="text-gray-400 hover:text-gray-700"
                aria-label="Cancel close day"
              >
                ×
              </button>
            </div>

            {(() => {
              const summary = getDaySummary();
              const counted = countedCash === '' ? null : Number(countedCash);
              const difference = counted === null || !Number.isFinite(counted) ? null : counted - summary.cash;
              return (
                <>
                  <div className="mb-4 grid grid-cols-2 gap-2 rounded-lg bg-gray-50 p-3 text-sm">
                    <div><span className="block text-gray-500">Transactions</span><strong>{summary.count}</strong></div>
                    <div><span className="block text-gray-500">Total sales</span><strong>{formatCurrency(summary.total)}</strong></div>
                    <div><span className="block text-gray-500">Cash sales</span><strong>{formatCurrency(summary.cash)}</strong></div>
                    <div><span className="block text-gray-500">Other payments</span><strong>{formatCurrency(summary.total - summary.cash)}</strong></div>
                    <div className={`col-span-2 rounded-lg border p-2.5 ${summary.costedUnits > 0 ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <span className="block font-semibold text-gray-700">
                            {summary.profitCoverage >= 100 ? 'Gross profit' : 'Estimated gross profit'}
                          </span>
                          <span className="block text-xs font-normal text-gray-500">
                            {summary.costedUnits > 0
                              ? `${summary.costedUnits}/${summary.totalUnits} item units have a cost price${summary.profitMargin === null ? '' : ` · ${summary.profitMargin.toFixed(1)}% margin`}`
                              : 'Add cost prices to products to calculate profit'}
                          </span>
                        </div>
                        <strong className={`whitespace-nowrap ${summary.costedUnits > 0 ? 'text-emerald-800' : 'text-amber-800'}`}>
                          {summary.costedUnits > 0 ? formatCurrency(summary.grossProfit) : '—'}
                        </strong>
                      </div>
                      {summary.costedUnits > 0 && summary.profitCoverage < 100 && (
                        <span className="mt-1 block text-[11px] font-normal text-amber-800">
                          Partial result — complete the missing cost prices for an exact close.
                        </span>
                      )}
                    </div>
                  </div>

                  <label className="mb-3 block text-sm font-semibold text-gray-700">
                    Counted cash (UGX)
                    <input
                      type="number"
                      min="0"
                      value={countedCash}
                      onChange={(e) => setCountedCash(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-normal focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-200"
                      placeholder="Optional"
                    />
                    <span className="mt-1 block text-xs font-normal text-gray-500">
                      Expected cash sales: {formatCurrency(summary.cash)}
                      {difference !== null && ` · Difference: ${formatCurrency(difference)}`}
                    </span>
                  </label>

                  <label className="mb-4 block text-sm font-semibold text-gray-700">
                    Note (optional)
                    <textarea
                      value={closeDayNotes}
                      onChange={(e) => setCloseDayNotes(e.target.value)}
                      rows="2"
                      maxLength="500"
                      className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-normal focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-200"
                      placeholder="Explain any difference or leave a note"
                    />
                  </label>
                </>
              );
            })()}

            <div className="flex gap-2">
              <button
                onClick={() => setShowCloseDayModal(false)}
                disabled={closingDay}
                className="flex-1 rounded-lg border border-gray-300 px-4 py-2 font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleCloseDay}
                disabled={closingDay}
                className="flex-1 rounded-lg bg-amber-600 px-4 py-2 font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {closingDay ? 'Closing...' : 'Confirm close day'}
              </button>
            </div>
          </div>
        </div>
      )}

      {collectingFor && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm p-5">
            <h3 className="text-lg font-bold text-gray-900 mb-1">Collect Payment</h3>
            <p className="text-sm text-gray-500 mb-4">
              Receipt {collectingFor.receipt_number} · balance due{' '}
              <span className="font-semibold text-amber-700">
                {formatCurrency(collectingFor.balance_due_ugx || 0)}
              </span>
            </p>
            <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
              Amount received now (UGX)
            </label>
            <input
              type="number"
              min="0"
              max={collectingFor.balance_due_ugx || undefined}
              value={collectAmount}
              onChange={(e) => setCollectAmount(e.target.value)}
              className="w-full mt-1 mb-4 px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              autoFocus
            />
            <div className="flex gap-2">
              <button
                onClick={() => { setCollectingFor(null); setCollectAmount(''); }}
                disabled={collecting}
                className="flex-1 px-4 py-2 rounded-lg border border-gray-300 text-gray-700 font-semibold hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleCollectPayment}
                disabled={collecting || !collectAmount || parseFloat(collectAmount) <= 0}
                className="flex-1 px-4 py-2 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 disabled:opacity-50"
              >
                {collecting ? 'Recording...' : 'Record Payment'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TransactionHistory;

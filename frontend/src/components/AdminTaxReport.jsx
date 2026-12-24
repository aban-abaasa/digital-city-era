import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FiAlertCircle, FiDownload, FiFileText, FiRefreshCw } from 'react-icons/fi';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import { supabase } from '../services/supabase';
import transactionService from '../services/transactionService';
import { splitSupplierCost, supplierCostTaxRateFor } from '../utils/costPricing';
import { calculateSupplierOrderTotals } from '../utils/supplierOrderPricing';

const inputDate = (date) => {
  const value = date instanceof Date ? date : new Date();
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const firstDayOfMonth = () => {
  const date = new Date();
  date.setDate(1);
  return inputDate(date);
};

const money = (value) => `UGX ${Math.round(Number(value) || 0).toLocaleString('en-UG')}`;

const numberOrNull = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const dateLabel = (value) => new Date(`${value}T00:00:00`).toLocaleDateString('en-UG', {
  day: '2-digit',
  month: 'short',
  year: 'numeric'
});

const transactionDateKey = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return date.toISOString().slice(0, 10);
};

const VAT_EXEMPT_CATEGORY_HINTS = [
  'fresh fruits', 'fresh vegetables', 'fresh produce', 'fruits & vegetables',
  'farm produce', 'unprocessed produce', 'raw milk', 'farm eggs', 'fresh eggs'
];

const firstNumber = (...values) => {
  for (const value of values) {
    const number = numberOrNull(value);
    if (number !== null) return number;
  }
  return null;
};

const isVatExemptItem = (item) => {
  if (item?.vat_exempt === true || item?.is_vat_exempt === true) return true;
  if (String(item?.vat_treatment || '').toLowerCase() === 'exempt') return true;
  const category = String(item?.categoryName || item?.category_name || item?.category || '').toLowerCase();
  return VAT_EXEMPT_CATEGORY_HINTS.some((hint) => category.includes(hint));
};

const purchaseItems = (purchase) => {
  if (Array.isArray(purchase?.items)) return purchase.items;
  if (typeof purchase?.items === 'string') {
    try {
      const parsed = JSON.parse(purchase.items);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

const supplierPurchaseVat = (purchase, defaultRate) => {
  const storedTax = numberOrNull(purchase?.tax_amount);
  if (storedTax !== null && storedTax > 0) return storedTax;

  const items = purchaseItems(purchase);
  if (items.length > 0) {
    const rate = supplierCostTaxRateFor(purchase, defaultRate);
    return calculateSupplierOrderTotals(items, rate).tax;
  }

  const total = firstNumber(purchase?.total_amount, purchase?.total_amount_ugx) ?? 0;
  return splitSupplierCost(total, purchase, defaultRate).inputVat;
};

const calculateTransactionVat = (transaction, storeTaxIncluded, defaultRate, checkoutVatEnabled) => {
  const items = Array.isArray(transaction?.items) ? transaction.items : [];
  const storedTax = Math.max(0, numberOrNull(transaction?.tax_amount) ?? 0);
  const gross = Math.max(0, firstNumber(transaction?.total_amount, transaction?.amount) ?? 0);

  if (items.length === 0) {
    const rate = Math.max(0, Number(defaultRate) || 0);
    const uraOutputVat = checkoutVatEnabled
      ? storedTax
      : (storeTaxIncluded && rate > 0 ? gross - (gross / (1 + rate / 100)) : gross * rate / 100);
    return {
      taxableSales: Math.max(0, gross - uraOutputVat),
      exemptSales: 0,
      uraOutputVat: Math.max(0, uraOutputVat),
      inputVat: 0,
      checkoutVat: checkoutVatEnabled ? storedTax : 0,
      netSales: Math.max(0, gross - uraOutputVat),
      grossStockCost: 0,
      netStockCost: 0,
      costedLines: 0
    };
  }

  const summary = items.reduce((totals, item = {}) => {
    const quantity = Math.max(0, firstNumber(item.quantity, item.qty, 1) ?? 1);
    const unitPrice = Math.max(0, firstNumber(item.selling_price, item.unit_price, item.price, item.unitPrice) ?? 0);
    const lineTotal = unitPrice * quantity;
    const exempt = isVatExemptItem(item);
    const itemRate = firstNumber(item.tax_rate);
    const rate = exempt ? 0 : Math.max(0, (itemRate !== null && itemRate > 0 ? itemRate : Number(defaultRate) || 0));
    const taxIncluded = item.tax_included ?? storeTaxIncluded;
    const outputVat = taxIncluded
      ? (rate > 0 ? lineTotal - (lineTotal / (1 + rate / 100)) : 0)
      : lineTotal * rate / 100;
    const taxableSales = exempt ? 0 : (taxIncluded ? lineTotal - outputVat : lineTotal);

    // Supplier prices in the purchasing flow are VAT-inclusive. If a supplier
    // VAT amount was recorded explicitly, use it; otherwise extract it from
    // the saved cost snapshot so the report can work even when checkout VAT is off.
    const costUnit = Math.max(0, firstNumber(
      item.cost_price, item.unit_cost, item.purchase_price, item.buying_price, item.cost
    ) ?? 0);
    const explicitInputVat = firstNumber(
      item.input_vat_amount, item.input_vat, item.supplier_vat_amount,
      item.supplier_tax_amount, item.purchase_vat_amount, item.cost_vat_amount
    );
    const costBreakdown = splitSupplierCost(costUnit * quantity, item, defaultRate);
    const inputVat = exempt
      ? 0
      : (explicitInputVat !== null
        ? Math.max(0, explicitInputVat)
        : costBreakdown.inputVat);

    totals.taxableSales += taxableSales;
    totals.exemptSales += exempt ? lineTotal : 0;
    totals.uraOutputVat += Math.max(0, outputVat);
    totals.inputVat += Math.max(0, inputVat);
    totals.grossStockCost += costUnit * quantity;
    totals.netStockCost += Math.max(0, (costUnit * quantity) - inputVat);
    if (costUnit > 0) totals.costedLines += 1;
    return totals;
  }, { taxableSales: 0, exemptSales: 0, uraOutputVat: 0, inputVat: 0, grossStockCost: 0, netStockCost: 0, costedLines: 0 });

  // Old receipts may contain an incomplete items JSON. Keep the report useful
  // by falling back to the transaction total when no line has a sale amount.
  if (summary.taxableSales === 0 && summary.exemptSales === 0 && gross > 0) {
    const fallback = calculateTransactionVat({ ...transaction, items: [] }, storeTaxIncluded, defaultRate, checkoutVatEnabled);
    return fallback;
  }

  return {
    ...summary,
    checkoutVat: checkoutVatEnabled ? storedTax : 0,
    netSales: Math.max(0, gross - summary.uraOutputVat),
    grossProfit: summary.costedLines > 0
      ? Math.max(0, gross - summary.uraOutputVat) - summary.netStockCost
      : null
  };
};

const emptyReport = {
  transactionCount: 0,
  grossSales: 0,
  taxableSales: 0,
  exemptSales: 0,
  checkoutVat: 0,
  uraOutputVat: 0,
  inputVat: 0,
  inputVatSource: 'No supplier invoices found; using sold-item cost snapshots.',
  supplierPurchaseCount: 0,
  netVat: 0,
  netSales: 0,
  grossStockCost: 0,
  netStockCost: 0,
  grossProfit: null,
  costedLines: 0,
  daily: []
};

const AdminTaxReport = ({ supermarketId }) => {
  const [startDate, setStartDate] = useState(firstDayOfMonth);
  const [endDate, setEndDate] = useState(() => inputDate(new Date()));
  const [vatEnabled, setVatEnabled] = useState(false);
  const [vatRate, setVatRate] = useState(18);
  const [storeTaxIncluded, setStoreTaxIncluded] = useState(true);
  const [report, setReport] = useState(emptyReport);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadReport = useCallback(async () => {
    if (!supermarketId) {
      setReport(emptyReport);
      setVatEnabled(false);
      setError('Select a supermarket before loading its tax report.');
      return;
    }

    const start = new Date(`${startDate}T00:00:00`);
    const end = new Date(`${endDate}T00:00:00`);
    end.setDate(end.getDate() + 1);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      setError('Choose a valid date range.');
      return;
    }

    setLoading(true);
    setError('');
    try {
      const [{ data: store, error: storeError }, transactionsResult, purchasesResult] = await Promise.all([
        supabase.from('supermarkets').select('vat_enabled, vat_rate, tax_included').eq('id', supermarketId).maybeSingle(),
        transactionService.getTransactionsByDateRange(
          start.toISOString(),
          end.toISOString(),
          null,
          supermarketId,
          null
        ),
        // Supplier prices are stored VAT-inclusive. A missing/blocked purchase
        // order table is non-fatal; older installs fall back to sold-item costs.
        supabase.from('purchase_orders')
          .select('status, ordered_at, created_at, subtotal, tax_amount, total_amount, tax_rate')
          .eq('supermarket_id', supermarketId)
          .gte('created_at', start.toISOString())
          .lt('created_at', end.toISOString())
      ]);

      if (storeError) throw storeError;
      if (!transactionsResult?.success) throw new Error(transactionsResult?.error || 'Could not load transactions');

      const enabled = store?.vat_enabled === true;
      const rate = Number(store?.vat_rate);
      const taxIncluded = store?.tax_included !== false;
      const transactions = Array.isArray(transactionsResult.transactions) ? transactionsResult.transactions : [];
      const excludedPurchaseStatuses = new Set(['cancelled', 'canceled', 'rejected', 'deleted', 'draft', 'pending_approval', 'sent_to_supplier']);
      const supplierPurchases = purchasesResult?.error
        ? []
        : (purchasesResult.data || []).filter((purchase) => !excludedPurchaseStatuses.has(String(purchase.status || '').toLowerCase()));
      const byDay = new Map();
      const invoiceVatByDay = new Map();
      let grossSales = 0;
      let taxableSales = 0;
      let exemptSales = 0;
      let checkoutVat = 0;
      let uraOutputVat = 0;
      let inputVat = 0;
      let netSales = 0;
      let grossStockCost = 0;
      let netStockCost = 0;
      let grossProfit = 0;
      let costedLines = 0;
      let supplierInvoiceVat = 0;

      transactions.forEach((transaction) => {
        const gross = Math.max(0, numberOrNull(transaction.total_amount) ?? numberOrNull(transaction.amount) ?? 0);
        const taxSummary = calculateTransactionVat(transaction, taxIncluded, Number.isFinite(rate) && rate >= 0 ? rate : 18, enabled);
        const key = transactionDateKey(transaction.created_at);
        const day = byDay.get(key) || {
          date: key, transactions: 0, grossSales: 0, taxableSales: 0,
          exemptSales: 0, checkoutVat: 0, uraOutputVat: 0, inputVat: 0, netVat: 0,
          netSales: 0, grossStockCost: 0, netStockCost: 0, grossProfit: 0, costedLines: 0
        };

        grossSales += gross;
        taxableSales += taxSummary.taxableSales;
        exemptSales += taxSummary.exemptSales;
        checkoutVat += taxSummary.checkoutVat;
        uraOutputVat += taxSummary.uraOutputVat;
        inputVat += taxSummary.inputVat;
        netSales += taxSummary.netSales;
        grossStockCost += taxSummary.grossStockCost;
        netStockCost += taxSummary.netStockCost;
        costedLines += taxSummary.costedLines;
        if (taxSummary.grossProfit !== null && taxSummary.grossProfit !== undefined) grossProfit += taxSummary.grossProfit;
        day.transactions += 1;
        day.grossSales += gross;
        day.taxableSales += taxSummary.taxableSales;
        day.exemptSales += taxSummary.exemptSales;
        day.checkoutVat += taxSummary.checkoutVat;
        day.uraOutputVat += taxSummary.uraOutputVat;
        day.inputVat += taxSummary.inputVat;
        day.netVat = day.uraOutputVat - day.inputVat;
        day.netSales += taxSummary.netSales;
        day.grossStockCost += taxSummary.grossStockCost;
        day.netStockCost += taxSummary.netStockCost;
        day.costedLines += taxSummary.costedLines;
        day.grossProfit = day.costedLines > 0 ? day.netSales - day.netStockCost : null;
        byDay.set(key, day);
      });

      supplierPurchases.forEach((purchase) => {
        const tax = Math.max(0, supplierPurchaseVat(purchase, Number.isFinite(rate) && rate >= 0 ? rate : 18));
        supplierInvoiceVat += tax;
        const key = transactionDateKey(purchase.ordered_at || purchase.created_at);
        invoiceVatByDay.set(key, (invoiceVatByDay.get(key) || 0) + tax);
      });

      // A manually entered/updated product still has a useful supplier cost
      // snapshot on the receipt. Prefer that calculation so every sold line
      // can extract VAT from its inclusive cost_price. Purchase-order VAT is a
      // fallback only when this period has no costed inventory lines.
      const usingCostSnapshots = costedLines > 0;
      const usingSupplierInvoices = !usingCostSnapshots && supplierInvoiceVat > 0;
      const resolvedInputVat = usingCostSnapshots ? inputVat : supplierInvoiceVat;
      if (!usingCostSnapshots && usingSupplierInvoices) {
        // No sold item had a usable cost snapshot, so show the actual supplier
        // invoice VAT by purchase date instead.
        for (const day of byDay.values()) {
          day.inputVat = invoiceVatByDay.get(day.date) || 0;
          day.netVat = day.uraOutputVat - day.inputVat;
        }
        for (const [date, tax] of invoiceVatByDay.entries()) {
          if (byDay.has(date)) continue;
          byDay.set(date, {
            date,
            transactions: 0,
            grossSales: 0,
            taxableSales: 0,
            exemptSales: 0,
            checkoutVat: 0,
            uraOutputVat: 0,
            inputVat: tax,
            netVat: -tax,
            netSales: 0,
            grossStockCost: 0,
            netStockCost: 0,
            grossProfit: null,
            costedLines: 0
          });
        }
      }

      setVatEnabled(enabled);
      setVatRate(Number.isFinite(rate) && rate >= 0 ? rate : 18);
      setStoreTaxIncluded(taxIncluded);
      setReport({
        transactionCount: transactions.length,
        grossSales,
        taxableSales,
        exemptSales,
        checkoutVat,
        uraOutputVat,
        inputVat: resolvedInputVat,
        inputVatSource: usingCostSnapshots
          ? 'Sold-item cost snapshots, including manually updated inventory costs; VAT is extracted from inclusive cost prices.'
          : (usingSupplierInvoices
            ? 'Approved supplier purchase orders in this period; no sold-item cost snapshot was available.'
            : 'No supplier invoice or cost snapshot was available for this period.'),
        supplierPurchaseCount: supplierPurchases.length,
        netVat: uraOutputVat - resolvedInputVat,
        netSales,
        grossStockCost,
        netStockCost,
        grossProfit: costedLines > 0 ? netSales - netStockCost : null,
        costedLines,
        daily: [...byDay.values()].sort((a, b) => b.date.localeCompare(a.date))
      });
    } catch (loadError) {
      console.error('Could not load admin tax report:', loadError);
      setReport(emptyReport);
      setVatEnabled(false);
      setError(loadError?.message || 'Could not load the tax report.');
    } finally {
      setLoading(false);
    }
  }, [endDate, startDate, supermarketId]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const reportRows = useMemo(() => report.daily.map((day) => ({
    ...day,
    label: day.date === 'Unknown date' ? day.date : dateLabel(day.date)
  })), [report.daily]);

  const exportHeaders = ['Date', 'Transactions', 'Gross sales (UGX)', 'Net sales ex-VAT (UGX)', 'Taxable sales (UGX)', 'VAT-exempt sales (UGX)', 'Checkout VAT (UGX)', 'URA output VAT (UGX)', 'Supplier input VAT (UGX)', 'VAT difference (UGX)', 'Net stock cost ex-VAT (UGX)', 'Gross profit (UGX)'];
  const exportRows = reportRows.map((day) => [
      day.date,
      day.transactions,
      Math.round(day.grossSales),
      Math.round(day.netSales),
      Math.round(day.taxableSales),
      Math.round(day.exemptSales),
      Math.round(day.checkoutVat),
      Math.round(day.uraOutputVat),
      Math.round(day.inputVat),
      Math.round(day.netVat),
      Math.round(day.netStockCost),
      day.grossProfit === null ? '' : Math.round(day.grossProfit)
  ]);
  const totalExportRow = [
      'TOTAL',
      report.transactionCount,
      Math.round(report.grossSales),
      Math.round(report.netSales),
      Math.round(report.taxableSales),
      Math.round(report.exemptSales),
      Math.round(report.checkoutVat),
      Math.round(report.uraOutputVat),
      Math.round(report.inputVat),
      Math.round(report.netVat),
      Math.round(report.netStockCost),
      report.grossProfit === null ? '' : Math.round(report.grossProfit)
  ];

  const downloadCsv = () => {
    const csv = [exportHeaders, ...exportRows, totalExportRow]
      .map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(','))
      .join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `tax-report-${startDate}-to-${endDate}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const downloadExcel = () => {
    const workbook = XLSX.utils.book_new();
    const summaryRows = [
      ['SUPERMARKET VAT REPORT', ''],
      ['Period', `${startDate} to ${endDate}`],
      ['Checkout VAT', vatEnabled ? `Enabled (${vatRate}%)` : 'Disabled'],
      ['Selling-price treatment', storeTaxIncluded ? 'VAT-inclusive' : 'Before VAT'],
      [],
      ['Metric', 'Amount (UGX)'],
      ['Transactions', report.transactionCount],
      ['Gross sales', Math.round(report.grossSales)],
      ['Net sales ex-VAT', Math.round(report.netSales)],
      ['Taxable sales', Math.round(report.taxableSales)],
      ['VAT-exempt sales', Math.round(report.exemptSales)],
      ['Checkout VAT', Math.round(report.checkoutVat)],
      ['URA output VAT estimate', Math.round(report.uraOutputVat)],
      ['Supplier/input VAT', Math.round(report.inputVat)],
      ['VAT difference', Math.round(report.netVat)],
      ['Net stock cost ex-VAT', Math.round(report.netStockCost)],
      ['Gross profit', report.grossProfit === null ? '' : Math.round(report.grossProfit)],
      ['Input VAT source', report.inputVatSource]
    ];
    const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
    summarySheet['!cols'] = [{ wch: 30 }, { wch: 34 }];
    summarySheet['!freeze'] = { xSplit: 0, ySplit: 6 };
    XLSX.utils.book_append_sheet(workbook, summarySheet, 'Summary');

    const dailySheet = XLSX.utils.aoa_to_sheet([exportHeaders, ...exportRows, totalExportRow]);
    dailySheet['!cols'] = [
      { wch: 14 }, { wch: 13 }, { wch: 18 }, { wch: 21 }, { wch: 18 }, { wch: 20 },
      { wch: 18 }, { wch: 20 }, { wch: 22 }, { wch: 19 }, { wch: 24 }, { wch: 18 }
    ];
    dailySheet['!freeze'] = { xSplit: 0, ySplit: 1 };
    XLSX.utils.book_append_sheet(workbook, dailySheet, 'Daily Detail');

    XLSX.writeFile(workbook, `vat-report-${startDate}-to-${endDate}.xlsx`);
  };

  const downloadPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const title = 'SUPERMARKET VAT REPORT';
    const formatAmount = (value) => `UGX ${Math.round(Number(value) || 0).toLocaleString('en-UG')}`;

    doc.setFillColor(20, 33, 61);
    doc.rect(0, 0, pageWidth, 28, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(17);
    doc.text(title, 14, 12);
    doc.setFontSize(9);
    doc.text(`Period: ${startDate} to ${endDate}`, 14, 20);
    doc.text(vatEnabled ? `Checkout VAT: enabled (${vatRate}%)` : 'Checkout VAT: disabled', pageWidth - 14, 20, { align: 'right' });

    doc.setTextColor(31, 41, 55);
    doc.setFontSize(11);
    doc.text('Summary', 14, 38);
    autoTable(doc, {
      startY: 42,
      margin: { left: 14, right: 14 },
      theme: 'grid',
      head: [['Transactions', 'Gross sales', 'Net sales ex-VAT', 'Output VAT', 'Input VAT', 'VAT difference', 'Net stock cost', 'Gross profit']],
      body: [[
        report.transactionCount.toLocaleString(),
        formatAmount(report.grossSales),
        formatAmount(report.netSales),
        formatAmount(report.uraOutputVat),
        formatAmount(report.inputVat),
        formatAmount(report.netVat),
        formatAmount(report.netStockCost),
        report.grossProfit === null ? 'Not available' : formatAmount(report.grossProfit)
      ]],
      styles: { fontSize: 8, cellPadding: 2.5, halign: 'center' },
      headStyles: { fillColor: [31, 111, 74], textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [245, 247, 250] }
    });

    const detailStart = (doc.lastAutoTable?.finalY || 70) + 10;
    doc.setFontSize(11);
    doc.text('Daily detail', 14, detailStart - 3);
    autoTable(doc, {
      startY: detailStart,
      margin: { left: 10, right: 10, bottom: 15 },
      theme: 'grid',
      head: [exportHeaders],
      body: [...exportRows, totalExportRow],
      styles: { fontSize: 6.2, cellPadding: 1.6, overflow: 'linebreak', halign: 'right' },
      columnStyles: { 0: { halign: 'left' }, 1: { halign: 'center' } },
      headStyles: { fillColor: [20, 33, 61], textColor: [255, 255, 255], fontSize: 6.2 },
      footStyles: { fillColor: [226, 232, 240], textColor: [15, 23, 42], fontStyle: 'bold' },
      didDrawPage: () => {
        doc.setFontSize(7);
        doc.setTextColor(100, 116, 139);
        doc.text(`Page ${doc.internal.getNumberOfPages()} · VAT report · ${startDate} to ${endDate}`, pageWidth / 2, pageHeight - 6, { align: 'center' });
      }
    });
    doc.save(`vat-report-${startDate}-to-${endDate}.pdf`);
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6" aria-label="Tax report">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">Admin · Tax report</p>
          <h3 className="mt-1 text-2xl font-bold text-slate-900">VAT overview</h3>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            This report keeps checkout separate from URA reporting: it compares VAT in selling prices with recoverable VAT in supplier costs, then calculates net sales, net stock cost and gross profit after VAT is stripped out.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={loadReport} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
            <FiRefreshCw className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
          <button type="button" onClick={downloadCsv} disabled={loading || report.daily.length === 0} className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50">
            <FiDownload /> Export CSV
          </button>
          <button type="button" onClick={downloadExcel} disabled={loading || report.daily.length === 0} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50">
            <FiFileText /> Excel
          </button>
          <button type="button" onClick={downloadPdf} disabled={loading || report.daily.length === 0} className="inline-flex items-center gap-2 rounded-lg bg-rose-700 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-50">
            <FiFileText /> PDF
          </button>
        </div>
      </div>

      <div className="mt-5 grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-[repeat(2,minmax(0,1fr))_auto] sm:items-end">
        <label className="text-sm font-semibold text-slate-700">
          From
          <input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal text-slate-900" />
        </label>
        <label className="text-sm font-semibold text-slate-700">
          To
          <input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal text-slate-900" />
        </label>
        <div className={`rounded-lg px-3 py-2 text-sm ${vatEnabled ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
          <span className="block font-bold">{vatEnabled ? `Checkout VAT enabled · ${vatRate}%` : 'Checkout VAT disabled'}</span>
          <span className="block text-xs">{storeTaxIncluded ? 'Selling prices treated as VAT-inclusive.' : 'Selling prices treated as before-VAT.'}</span>
        </div>
      </div>

      {error && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">
          <FiAlertCircle className="mt-0.5 flex-none" />
          <span>{error}</span>
        </div>
      )}

      {!error && !vatEnabled && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <b>Checkout VAT is off for this store.</b> Customer receipts and recorded checkout VAT remain at UGX 0. The URA reference cards below still estimate selling-price VAT and supplier/input VAT, including the difference, so the admin can review exposure safely before enabling checkout VAT.
        </div>
      )}

      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 p-4"><p className="text-xs font-semibold uppercase text-slate-500">Transactions</p><p className="mt-1 text-2xl font-bold text-slate-900">{report.transactionCount.toLocaleString()}</p></div>
        <div className="rounded-xl border border-slate-200 p-4"><p className="text-xs font-semibold uppercase text-slate-500">Gross sales</p><p className="mt-1 text-2xl font-bold text-slate-900">{money(report.grossSales)}</p></div>
        <div className="rounded-xl border border-slate-200 p-4"><p className="text-xs font-semibold uppercase text-slate-500">Taxable sales</p><p className="mt-1 text-2xl font-bold text-slate-900">{money(report.taxableSales)}</p></div>
        <div className="rounded-xl border border-slate-200 p-4"><p className="text-xs font-semibold uppercase text-slate-500">Net sales ex-VAT</p><p className="mt-1 text-2xl font-bold text-slate-900">{money(report.netSales)}</p></div>
        <div className="rounded-xl border border-slate-200 p-4"><p className="text-xs font-semibold uppercase text-slate-500">Net stock cost ex-VAT</p><p className="mt-1 text-2xl font-bold text-slate-900">{money(report.netStockCost)}</p></div>
        <div className="rounded-xl border border-slate-200 p-4"><p className="text-xs font-semibold uppercase text-slate-500">VAT-exempt sales</p><p className="mt-1 text-2xl font-bold text-slate-900">{money(report.exemptSales)}</p></div>
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4"><p className="text-xs font-semibold uppercase text-slate-500">URA output VAT</p><p className="mt-1 text-2xl font-bold text-slate-900">{money(report.uraOutputVat)}</p><p className="mt-1 text-xs text-slate-600">Selling-price estimate</p></div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4"><p className="text-xs font-semibold uppercase text-slate-500">Supplier/input VAT</p><p className="mt-1 text-2xl font-bold text-slate-900">{money(report.inputVat)}</p><p className="mt-1 text-xs text-slate-600">{report.inputVatSource}</p></div>
        <div className={`rounded-xl border p-4 ${report.netVat >= 0 ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}><p className="text-xs font-semibold uppercase text-slate-500">VAT difference</p><p className="mt-1 text-2xl font-bold text-slate-900">{money(report.netVat)}</p><p className="mt-1 text-xs text-slate-600">Output minus input</p></div>
        <div className="rounded-xl border border-purple-200 bg-purple-50 p-4"><p className="text-xs font-semibold uppercase text-slate-500">Gross profit</p><p className="mt-1 text-2xl font-bold text-slate-900">{report.grossProfit === null ? '—' : money(report.grossProfit)}</p><p className="mt-1 text-xs text-slate-600">Net sales minus net stock cost{report.costedLines ? ` · ${report.costedLines} costed line${report.costedLines === 1 ? '' : 's'}` : ''}</p></div>
      </div>

      <div className="mt-6 overflow-x-auto rounded-xl border border-slate-200">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-3">Date</th><th className="px-4 py-3">Transactions</th><th className="px-4 py-3">Gross sales</th><th className="px-4 py-3">Net sales</th><th className="px-4 py-3">Taxable sales</th><th className="px-4 py-3">Exempt sales</th><th className="px-4 py-3">Checkout VAT</th><th className="px-4 py-3">URA output VAT</th><th className="px-4 py-3">Supplier input VAT</th><th className="px-4 py-3">Difference</th><th className="px-4 py-3">Net stock cost</th><th className="px-4 py-3">Gross profit</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {reportRows.map((day) => (
              <tr key={day.date} className="text-slate-700">
                <td className="whitespace-nowrap px-4 py-3 font-semibold text-slate-900">{day.label}</td>
                <td className="px-4 py-3">{day.transactions.toLocaleString()}</td>
                <td className="px-4 py-3">{money(day.grossSales)}</td>
                <td className="px-4 py-3">{money(day.netSales)}</td>
                <td className="px-4 py-3">{money(day.taxableSales)}</td>
                <td className="px-4 py-3">{money(day.exemptSales)}</td>
                <td className="px-4 py-3">{money(day.checkoutVat)}</td>
                <td className="px-4 py-3">{money(day.uraOutputVat)}</td>
                <td className="px-4 py-3">{money(day.inputVat)}</td>
                <td className="px-4 py-3">{money(day.netVat)}</td>
                <td className="px-4 py-3">{money(day.netStockCost)}</td>
                <td className="px-4 py-3">{day.grossProfit === null ? '—' : money(day.grossProfit)}</td>
              </tr>
            ))}
            {reportRows.length === 0 && (
              <tr><td colSpan="12" className="px-4 py-10 text-center text-slate-500">{loading ? 'Loading report…' : 'No transactions in this period.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};

export default AdminTaxReport;

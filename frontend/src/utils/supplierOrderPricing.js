// Supplier order totals always end at the exact buyer-facing, tax-inclusive
// amount entered for the product. Supplier and admin buying prices are already
// gross amounts. VAT is extracted for reporting and never added on top.

import {
  DEFAULT_SUPPLIER_VAT_RATE,
  supplierCostTaxIncludedFor,
  supplierCostTaxRateFor
} from './costPricing';

const roundMoney = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;

// Kept as a named helper for existing callers. Purchase-order prices are
// always inclusive, regardless of legacy line metadata or price source.
export const lineTaxIncluded = (item) => supplierCostTaxIncludedFor(item);
export const lineTaxRate = (item, defaultTaxRate = DEFAULT_SUPPLIER_VAT_RATE) => (
  supplierCostTaxRateFor(item, defaultTaxRate)
);

export const calculateSupplierOrderTotals = (items = [], defaultTaxRate = 18) => {
  let subtotal = 0;
  let tax = 0;
  let total = 0;
  let totalUnits = 0;

  (items || []).forEach((item) => {
    const quantity = Number(item?.quantity ?? item?.qty ?? 0) || 0;
    const unitPrice = Number(item?.unit_price ?? item?.unitPrice ?? item?.price ?? 0) || 0;
    if (quantity <= 0 || unitPrice < 0) return;

    const linePrice = quantity * unitPrice;
    total += linePrice;
    const rate = lineTaxRate(item, defaultTaxRate);
    if (lineTaxIncluded(item)) {
      const lineTax = rate > 0 ? linePrice - (linePrice / (1 + rate / 100)) : 0;
      tax += lineTax;
      subtotal += linePrice - lineTax;
    }
    totalUnits += quantity;
  });

  const roundedSubtotal = roundMoney(subtotal);
  const roundedTax = roundMoney(tax);
  return {
    subtotal: roundedSubtotal,
    tax: roundedTax,
    total: roundMoney(total),
    itemCount: (items || []).length,
    totalUnits,
  };
};


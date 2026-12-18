// Supplier order totals always end at a buyer-facing, tax-inclusive total.
// Supplier prices are already gross amounts. VAT is extracted for reporting,
// never added on top of a supplier line. Admin/manual buying prices retain the
// legacy tax-added behavior unless their line explicitly says tax is included.

const roundMoney = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;

export const lineTaxIncluded = (item) => {
  if (item?.price_source === 'supplier') return true;
  // Older supplier lines may not have price_source, but an explicit admin
  // line linked to supplier stock must retain the admin price treatment.
  if (!item?.price_source && item?.supplier_catalog_item_id) return true;
  if (item?.tax_included !== undefined && item?.tax_included !== null) {
    return item.tax_included === true || item.tax_included === 'true';
  }
  return item?.price_source === 'supplier';
};
export const lineTaxRate = (item, defaultTaxRate = 18) => {
  const rate = Number(item?.tax_rate);
  return Number.isFinite(rate) && rate >= 0 ? rate : Number(defaultTaxRate) || 0;
};

export const calculateSupplierOrderTotals = (items = [], defaultTaxRate = 18) => {
  let subtotal = 0;
  let tax = 0;
  let totalUnits = 0;

  (items || []).forEach((item) => {
    const quantity = Number(item?.quantity ?? item?.qty ?? 0) || 0;
    const unitPrice = Number(item?.unit_price ?? item?.unitPrice ?? item?.price ?? 0) || 0;
    if (quantity <= 0 || unitPrice < 0) return;

    const linePrice = quantity * unitPrice;
    const rate = lineTaxRate(item, defaultTaxRate);
    if (lineTaxIncluded(item)) {
      const lineTax = rate > 0 ? linePrice - (linePrice / (1 + rate / 100)) : 0;
      tax += lineTax;
      subtotal += linePrice - lineTax;
    } else {
      subtotal += linePrice;
      tax += rate > 0 ? linePrice * rate / 100 : 0;
    }
    totalUnits += quantity;
  });

  const roundedSubtotal = roundMoney(subtotal);
  const roundedTax = roundMoney(tax);
  return {
    subtotal: roundedSubtotal,
    tax: roundedTax,
    total: roundMoney(roundedSubtotal + roundedTax),
    itemCount: (items || []).length,
    totalUnits,
  };
};


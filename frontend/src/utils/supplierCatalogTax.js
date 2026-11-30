// Supplier catalog prices follow the same included/excluded VAT treatment as
// store product prices. A supplier price is tax-inclusive by default.
export const supplierCatalogTaxForPrice = (price, item = {}) => {
  const amount = Number(price) || 0;
  const taxRate = Math.max(0, Number(item.tax_rate) || 0);
  const taxIncluded = item.tax_included !== false && item.tax_included !== 'false';
  const rawTax = taxRate > 0
    ? taxIncluded
      ? amount - amount / (1 + taxRate / 100)
      : amount * taxRate / 100
    : 0;
  const taxAmount = Math.round((rawTax + Number.EPSILON) * 100) / 100;
  const totalPrice = Math.round(((taxIncluded ? amount : amount + taxAmount) + Number.EPSILON) * 100) / 100;

  return { amount, taxRate, taxIncluded, taxAmount, totalPrice };
};

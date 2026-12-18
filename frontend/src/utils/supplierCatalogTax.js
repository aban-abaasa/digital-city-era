// Supplier catalog prices are always buyer-facing prices with VAT included.
// VAT is extracted for reporting; it is never added on top of the supplier's
// listed amount.
export const supplierCatalogTaxForPrice = (price, item = {}) => {
  const amount = Number(price) || 0;
  const taxRate = Math.max(0, Number(item.tax_rate) || 0);
  const taxIncluded = true;
  const rawTax = taxRate > 0 ? amount - amount / (1 + taxRate / 100) : 0;
  const taxAmount = Math.round((rawTax + Number.EPSILON) * 100) / 100;
  const totalPrice = Math.round((amount + Number.EPSILON) * 100) / 100;

  return { amount, taxRate, taxIncluded, taxAmount, totalPrice };
};

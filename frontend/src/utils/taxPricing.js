export const DEFAULT_VAT_RATE = 18;

export const taxIncludedFor = (item, storeDefault = true) => item?.tax_included ?? storeDefault;

// VAT is opt-in at store level. A product's tax_rate is only allowed to affect
// the total after an admin has enabled VAT for the store.
export const taxRateFor = (item, { vatEnabled = false, vatRate = DEFAULT_VAT_RATE } = {}) => {
  if (!vatEnabled) return 0;
  const itemRate = item?.tax_rate;
  if (itemRate === null || itemRate === undefined || itemRate === '') {
    return Math.max(0, Number(vatRate) || 0);
  }
  return Math.max(0, Number(itemRate) || 0);
};

export function getTaxTreatmentLabel(items = [], storeDefault = true) {
  const modes = new Set((Array.isArray(items) ? items : []).map((item) => Boolean(taxIncludedFor(item, storeDefault))));
  if (modes.size > 1) return 'Tax by product';
  const included = modes.size ? modes.has(true) : storeDefault !== false;
  return included ? 'Tax included' : 'Tax added';
}

export function calculateTaxTotals(items = [], storeDefault = true, taxOptions = {}) {
  return items.reduce((totals, item) => {
    const amount = (Number(item.price ?? item.selling_price) || 0) * (Number(item.quantity) || 0);
    const rate = taxRateFor(item, taxOptions) / 100;
    const included = taxIncludedFor(item, storeDefault);
    const tax = rate > 0 ? (included ? amount - amount / (1 + rate) : amount * rate) : 0;
    totals.subtotal += included ? amount - tax : amount;
    totals.tax += tax;
    totals.total += included ? amount : amount + tax;
    return totals;
  }, { subtotal: 0, tax: 0, total: 0 });
}

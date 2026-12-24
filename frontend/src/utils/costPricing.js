// Supplier cost prices are stored as the amount actually paid to the supplier.
// That amount is VAT-inclusive by default, even when checkout VAT is disabled.

export const DEFAULT_SUPPLIER_VAT_RATE = 18;

const finiteNumber = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const firstExplicit = (...values) => {
  for (const value of values) {
    const number = finiteNumber(value);
    if (number !== null) return number;
  }
  return null;
};

// Do not use item.tax_rate here. That field is the selling/checkout rate and is
// commonly zero while the store's checkout VAT switch is off.
export const supplierCostTaxRateFor = (item, defaultRate = DEFAULT_SUPPLIER_VAT_RATE) => {
  const explicitRate = firstExplicit(
    item?.supplier_tax_rate,
    item?.cost_tax_rate,
    item?.purchase_tax_rate,
    item?.supplier_vat_rate,
    item?.supplier_vat_percent
  );
  return Math.max(0, explicitRate ?? (Number(defaultRate) || DEFAULT_SUPPLIER_VAT_RATE));
};

export const supplierCostTaxIncludedFor = (item) => (
  item?.cost_tax_included
    ?? item?.supplier_tax_included
    ?? item?.supplier_price_tax_included
    ?? true
);

export const splitSupplierCost = (amount, item = {}, defaultRate = DEFAULT_SUPPLIER_VAT_RATE) => {
  const enteredCost = Math.max(0, finiteNumber(amount) ?? 0);
  const rate = supplierCostTaxRateFor(item, defaultRate);
  const taxIncluded = supplierCostTaxIncludedFor(item) !== false;

  if (rate <= 0) {
    return { grossCost: enteredCost, netCost: enteredCost, inputVat: 0, rate, taxIncluded };
  }

  if (!taxIncluded) {
    const inputVat = enteredCost * (rate / 100);
    return {
      grossCost: enteredCost + inputVat,
      netCost: enteredCost,
      inputVat,
      rate,
      taxIncluded
    };
  }

  const netCost = enteredCost / (1 + rate / 100);
  return {
    grossCost: enteredCost,
    netCost,
    inputVat: enteredCost - netCost,
    rate,
    taxIncluded
  };
};

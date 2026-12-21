// Builds barcode labels sized for common 58 mm and 80 mm thermal rolls.
// The browser print dialog is intentional: it lets the operator choose the
// installed thermal printer without requiring a vendor-specific driver or
// exposing printer credentials to the app.

import { barRuns, printableBarcode } from './barcodeSymbols.js';

const clean = (value) => String(value ?? '')
  .replace(/\xa0/g, ' ')
  .replace(/[^\x20-\xFF]/g, '?')
  .replace(/\s+/g, ' ')
  .trim();

const escapeHtml = (value) => clean(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const defaultPrice = (value) => `UGX ${Math.round(Number(value) || 0).toLocaleString('en-US')}`;

const safeRollWidth = (value) => Number(value) === 58 ? 58 : 80;

// SVG keeps the bars sharp on a thermal head. The full EAN digits are shown
// below the bars so a damaged label can still be entered manually.
const barcodeSvg = (symbol) => {
  const bars = barRuns(symbol.modules)
    .map(([start, width]) => `<rect x="${start}" y="0" width="${width}" height="54"/>`)
    .join('');
  return `<svg class="barcode-symbol" viewBox="0 0 ${symbol.modules.length} 70" role="img" aria-label="Barcode ${escapeHtml(symbol.digits)}" preserveAspectRatio="none">` +
    `<g fill="#000">${bars}</g>` +
    `<text x="${symbol.modules.length / 2}" y="68" text-anchor="middle">${escapeHtml(symbol.digits)}</text>` +
    '</svg>';
};
const printableItems = (products) => {
  const printed = [];
  const skipped = [];
  (products || []).forEach((product) => {
    const symbol = printableBarcode(product?.barcode);
    if (symbol) printed.push({ product, symbol });
    else skipped.push(product);
  });
  return { printed, skipped };
};

export const buildThermalBarcodePrint = ({
  products,
  storeName = '',
  includePrice = true,
  formatPrice = defaultPrice,
  rollWidth = 80,
  now = new Date()
} = {}) => {
  const width = safeRollWidth(rollWidth);
  const { printed, skipped } = printableItems(products);
  const labels = printed.map(({ product, symbol }) => {
    const name = escapeHtml(product?.name || 'Product');
    const price = includePrice ? `<div class="label-price">${escapeHtml(formatPrice(product?.selling_price))}</div>` : '';
    return `<article class="barcode-label">` +
      `${storeName ? `<div class="label-store">${escapeHtml(storeName)}</div>` : ''}` +
      `<div class="label-name">${name}</div>` +
      `${barcodeSvg(symbol)}` +
      `${price}` +
      `</article>`;
  }).join('');
  const generatedAt = now instanceof Date && !Number.isNaN(now.valueOf())
    ? now.toLocaleString()
    : '';

  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Thermal barcode labels</title>
<style>
  @page { size: ${width}mm 43mm; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #000; }
  body { width: ${width}mm; font-family: Arial, Helvetica, sans-serif; }
  .barcode-label {
    width: ${width}mm;
    height: 43mm;
    padding: 2.5mm 4mm 2mm;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-start;
    text-align: center;
    page-break-after: always;
    break-after: page;
    overflow: hidden;
  }
  .barcode-label:last-child { page-break-after: auto; break-after: auto; }
  .label-store { width: 100%; font-size: 8pt; font-weight: 700; margin-bottom: 1mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .label-name { width: 100%; font-size: 10pt; font-weight: 700; line-height: 1.15; max-height: 2.3em; overflow: hidden; }
  .barcode-symbol { width: 100%; max-width: ${Math.max(width - 8, 42)}mm; height: 22mm; margin: 1.5mm 0 0; overflow: visible; }
  .barcode-symbol text { font-family: Arial, Helvetica, sans-serif; font-size: 7px; letter-spacing: .35px; }
  .label-price { font-size: 11pt; font-weight: 700; margin-top: 1mm; }
  .empty { padding: 10mm 5mm; font-size: 11pt; }
  .generated-at { display: none; }
  @media screen {
    body { background: #f3f4f6; padding: 8mm 0; }
    .barcode-label { width: ${Math.min(width, 80)}mm; margin: 0 auto 5mm; background: #fff; box-shadow: 0 1mm 4mm rgba(0,0,0,.18); }
  }
</style></head><body>
${labels || '<div class="empty">No printable barcodes selected.</div>'}
<span class="generated-at">${escapeHtml(generatedAt)}</span>
</body></html>`;

  return { html, printed: printed.length, skipped };
};

// Open a print-only window. The caller can show a toast and report skipped
// values; this function only concerns itself with creating the print job.
export const openThermalBarcodePrint = (options = {}) => {
  const result = buildThermalBarcodePrint(options);
  if (typeof window === 'undefined' || typeof window.open !== 'function') {
    throw new Error('Thermal printing is only available in a browser.');
  }
  const printWindow = window.open('', '_blank', 'popup,width=420,height=720');
  if (!printWindow) throw new Error('Allow pop-ups for this site to print barcode labels.');

  let started = false;
  const print = () => {
    if (started || printWindow.closed) return;
    started = true;
    printWindow.focus();
    printWindow.print();
  };
  printWindow.addEventListener('load', print, { once: true });
  printWindow.document.open();
  printWindow.document.write(result.html);
  printWindow.document.close();
  // Some Chromium versions do not fire load for document.write popups.
  window.setTimeout(print, 350);
  return result;
};


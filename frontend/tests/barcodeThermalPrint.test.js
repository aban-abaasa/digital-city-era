import test from 'node:test';
import assert from 'node:assert/strict';
import { buildThermalBarcodePrint } from '../src/utils/barcodeThermalPrint.js';
import { generateStoreBarcode } from '../src/utils/storeBarcodes.js';

const code = generateStoreBarcode({ supermarketId: 'thermal-store', random: () => 42 });

test('thermal labels include one crisp SVG barcode per printable product', () => {
  const result = buildThermalBarcodePrint({
    products: [
      { id: 'p1', name: 'Coffee & Tea', barcode: code, selling_price: 12500 },
      { id: 'p2', name: 'Invalid code', barcode: 'ABC-123' }
    ],
    storeName: 'Test <Store>',
    rollWidth: 58,
    formatPrice: (value) => `UGX ${value}`
  });

  assert.equal(result.printed, 1);
  assert.deepEqual(result.skipped.map((product) => product.id), ['p2']);
  assert.match(result.html, /size: 58mm 43mm/);
  assert.match(result.html, /class="barcode-symbol"/);
  assert.match(result.html, new RegExp(code));
  assert.match(result.html, /Coffee &amp; Tea/);
  assert.match(result.html, /Test &lt;Store&gt;/);
});
test('thermal print markup can render a no-price 80 mm label set', () => {
  const result = buildThermalBarcodePrint({
    products: [{ name: 'A product', barcode: code, selling_price: 1000 }],
    includePrice: false,
    rollWidth: 80
  });

  assert.equal(result.printed, 1);
  assert.match(result.html, /size: 80mm 43mm/);
  assert.doesNotMatch(result.html, /<div class="label-price">/);
});


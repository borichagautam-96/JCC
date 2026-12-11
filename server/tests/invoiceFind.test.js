import test from 'node:test';
import assert from 'node:assert/strict';
import { findOnInvoice, hasText } from '../../src/utils/invoiceFind.js';

// One piece of text as the PDF reader gives it: position and size as fractions of the page.
const piece = (str, x, y, w = str.length * 0.01, h = 0.015) => ({ str, x, y, w, h });

const invoice = [[
    piece('TAX INVOICE', 0.1, 0.1),
    piece('Invoice No: INV-2291', 0.1, 0.14),
    piece('Date: 04-12-2026', 0.1, 0.16),
    piece('PO Number: 4500123', 0.1, 0.18),
    piece('Manual printing', 0.1, 0.3), piece('120', 0.55, 0.3), piece('84,000.00', 0.7, 0.3),
    piece('GST @ 18%', 0.1, 0.4), piece('28,144.00', 0.7, 0.4),
    piece('Total with GST: INR 1,84,500.00', 0.1, 0.45),
    piece('Rs.1,84,500/- only', 0.1, 0.5),
]];

const found = (kind, value, pages = invoice) => findOnInvoice(pages, kind, value);

test('an invoice number is found whatever the case or single spaces', () => {
    assert.equal(found('text', 'INV-2291').length, 1);
    assert.equal(found('text', 'inv - 2291').length, 1);
});

test('half a number is not a match', () => {
    assert.equal(found('text', 'INV-229').length, 0);
    assert.equal(found('text', '450012').length, 0);
    assert.equal(found('amount', '8400').length, 0);
});

test('the box covers the value, not the whole line', () => {
    const [box] = found('text', 'INV-2291');
    assert.ok(box.x > 0.18 && box.x + box.w <= 0.3001, `x ${box.x}, w ${box.w}`);
    assert.equal(box.page, 0);
});

test('an amount matches however it is written', () => {
    assert.equal(found('amount', '184500').length, 2);   // 1,84,500.00 and Rs.1,84,500/-
    assert.equal(found('amount', '1,84,500.00').length, 2);
    assert.equal(found('amount', '84000').length, 1);
    assert.equal(found('amount', '184501').length, 0);
});

test('a tax rate is not mistaken for an amount', () => {
    assert.equal(found('amount', '18').length, 0);
    assert.equal(found('amount', '0').length, 0);
    assert.equal(found('amount', 'abc').length, 0);
});

test('a date matches in the ways invoices write it, day first', () => {
    for (const written of ['04-12-2026', '4/12/26', '04.12.2026', '4 Dec 2026', '04-Dec-26', '4th December, 2026', 'December 4, 2026', '2026-12-04']) {
        assert.equal(found('date', '2026-12-04', [[piece(`Date: ${written}`, 0.1, 0.2)]]).length, 1, written);
    }
    assert.equal(found('date', '2026-04-12').length, 0);   // not read month first
});

test('a value split into separate pieces is still found', () => {
    const split = [[piece('INV-', 0.1, 0.2, 0.04), piece('2291', 0.14, 0.2, 0.04)]];
    assert.equal(found('text', 'INV-2291', split).length, 1);
});

test('two columns on one line are not read as one value', () => {
    const columns = [[piece('45', 0.1, 0.2, 0.02), piece('00123', 0.7, 0.2, 0.05)]];
    assert.equal(found('text', '4500123', columns).length, 0);
});

test('later pages are searched, and say which page', () => {
    const [box] = found('text', 'INV-9', [[piece('cover', 0.1, 0.1)], [piece('No INV-9', 0.1, 0.1)]]);
    assert.equal(box.page, 1);
});

test('a picture has no text to search', () => {
    assert.equal(hasText([[]]), false);
    assert.equal(hasText([]), false);
    assert.equal(hasText(invoice), true);
    assert.deepEqual(found('amount', '184500', [[]]), []);
    assert.deepEqual(found('text', '', invoice), []);
});

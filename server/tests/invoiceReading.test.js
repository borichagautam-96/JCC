// The result card after reading an invoice must only claim what the form really took from it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summariseReading, summariseUpload } from '../../src/utils/invoiceReading.js';

const full = { vendorName: 'ACME', invoiceNumber: 'INV-9', date: '2026-12-04', basicAmount: '1000', amount: '1180', poNumber: 'PO-1', lineItems: [{ amount: '1000' }, { amount: '1000', isSummary: true }] };
const window = { minDate: '2026-11-25', maxDate: '2026-12-10', poKnown: true };
const byField = (summary) => Object.fromEntries(summary.rows.map((r) => [r.field, r]));

test('everything read: six found, line items counted without the totals row', () => {
  const s = summariseReading(full, window);
  assert.deepEqual([s.readable, s.found, s.total, s.lineCount], [true, 6, 6, 1]);
});

test('nothing usable is a failure, never a success', () => {
  const scan = summariseReading({ rawText: '![image](x.png)', lineItems: [] });
  assert.equal(scan.readable, false);
  assert.match(scan.message, /scanned/);
  assert.match(summariseReading({ rawText: 'a long page of text that has no fields in it' }).message, /confidence/);
});

test('estimates and out-of-range dates are marked to check', () => {
  const r = byField(summariseReading({ ...full, date: '2026-09-01', estimated: { amount: true, basicAmount: true } }, window));
  assert.deepEqual([r.grossAmount.status, r.basicAmount.status, r.invoiceDate.status], ['check', 'check', 'check']);
});

test('a PO is only "filled" when the form will take it', () => {
  assert.equal(byField(summariseReading(full, { ...window, poKnown: false })).poNumber.status, 'missing');
  const chosen = byField(summariseReading(full, { ...window, before: { poNumber: 'PO-2' } })).poNumber;
  assert.deepEqual([chosen.status, chosen.value], ['kept', 'PO-2']);
  assert.match(chosen.note, /PO-1/);
});

test('what was not read is missing, or kept if already typed', () => {
  const s = summariseReading({ invoiceNumber: 'INV-9', date: '4/12/26' }, { before: { supplier: 'Typed Ltd' } });
  const r = byField(s);
  assert.deepEqual([r.supplier.status, r.grossAmount.status, r.invoiceDate.status], ['kept', 'missing', 'missing']);
  assert.equal(s.found, 1);
});

test('Upload Invoice: a vendor the dropdown cannot show is not ticked, and a typed PO is replaced', () => {
  const vendorOptions = ['ACME'];
  const read = byField(summariseUpload(full, { vendorOptions, before: { poNumber: 'PO-2' } }));
  assert.deepEqual([read.vendorName.status, read.poNumber.status, read.poNumber.value], ['filled', 'filled', 'PO-1']);
  const unknown = byField(summariseUpload({ ...full, vendorName: 'Acme Pvt' }, { vendorOptions }));
  assert.equal(unknown.vendorName.status, 'check');
  assert.equal(summariseUpload({ lineItems: [] }).readable, false);
});

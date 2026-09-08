// Material rows on a JCC voucher must survive the whole intake pipeline.
//
// `descriptionOfMaterial` was once silently dropped because it was added to the form
// but missed in the parser — it reached the server and vanished before the INSERT, so
// the field looked saved and printed blank. These tests pin every hop for `quantity`
// so the same gap cannot open again: the browser's nested keys, a multipart form's
// flat keys, the sanitiser, the keep-row filter, and the round trip back out.

import test from 'node:test';
import assert from 'node:assert/strict';
import db from '../database.js';
import { parseVoucherMaterials, deriveGstRate, VALID_DEPARTMENT_CODES } from '../routes/jcc.js';

const uniq = () => `vm-${process.pid}-${Number(process.hrtime.bigint() % 1000000n)}`;

test('the schema carries a quantity column', () => {
  const cols = db.prepare('PRAGMA table_info(voucher_materials)').all().map((c) => c.name);
  assert.ok(cols.includes('quantity'), 'voucher_materials.quantity must exist');
});

test('quantity survives a JSON body', () => {
  const parsed = parseVoucherMaterials({
    materials: [{ descriptionOfMaterial: 'Cable', amount: '500', quantity: '3', projectCode: 'P1', projectName: 'Alpha' }],
  });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].quantity, '3');
  assert.equal(parsed[0].descriptionOfMaterial, 'Cable');
});

test('quantity survives the flat keys a multipart form posts', () => {
  // This is the shape that dropped descriptionOfMaterial: the browser sends
  // materials[0][quantity], not a nested object.
  const parsed = parseVoucherMaterials({
    'materials[0][descriptionOfMaterial]': 'Cable',
    'materials[0][amount]': '500',
    'materials[0][quantity]': '2.5',
    'materials[0][projectCode]': 'P1',
  });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].quantity, '2.5', 'a flat quantity key must not be discarded');
});

test('a row with only a quantity is still kept', () => {
  // The keep-row filter decides what reaches the INSERT. If quantity is not one of the
  // fields it looks at, a row carrying only a quantity is dropped without a word.
  const parsed = parseVoucherMaterials({ materials: [{ quantity: '7' }] });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].quantity, '7');
});

test('a fully blank row is still discarded', () => {
  const parsed = parseVoucherMaterials({
    materials: [{ descriptionOfMaterial: '', amount: '', quantity: '', projectCode: '', projectName: '' }],
  });
  assert.equal(parsed.length, 0, 'adding a field must not make empty rows persist');
});

test('a decimal quantity is preserved, not truncated to an integer', () => {
  // Materials are claimed in units that are not always whole; the column is DECIMAL
  // for this reason, and an INTEGER column here would silently round.
  const voucherId = Number(db.prepare(
    `INSERT INTO voucher_requests (user_id, claimed_by, department, supplier, description, status)
     VALUES (1, ?, 'Eng', 'ACME', 'test', 'draft')`
  ).run(`Test ${uniq()}`).lastInsertRowid);

  db.prepare(
    `INSERT INTO voucher_materials (voucher_id, amount, project_code, project_name, description_of_material, quantity)
     VALUES (?, '500', 'P1', 'Alpha', 'Cable', ?)`
  ).run(voucherId, 2.5);

  const row = db.prepare('SELECT quantity FROM voucher_materials WHERE voucher_id = ?').get(voucherId);
  assert.equal(Number(row.quantity), 2.5);

  db.prepare('DELETE FROM voucher_materials WHERE voucher_id = ?').run(voucherId);
  db.prepare('DELETE FROM voucher_requests WHERE id = ?').run(voucherId);
});

test('a blank quantity is stored as NULL, not zero', () => {
  // "not stated" and "none claimed" are different facts, and 0 would print on the PDF
  // as though somebody had claimed zero of something.
  const voucherId = Number(db.prepare(
    `INSERT INTO voucher_requests (user_id, claimed_by, department, supplier, description, status)
     VALUES (1, ?, 'Eng', 'ACME', 'test', 'draft')`
  ).run(`Test ${uniq()}`).lastInsertRowid);

  db.prepare(
    `INSERT INTO voucher_materials (voucher_id, amount, description_of_material, quantity)
     VALUES (?, '500', 'Cable', ?)`
  ).run(voucherId, null);

  const row = db.prepare('SELECT quantity FROM voucher_materials WHERE voucher_id = ?').get(voucherId);
  assert.equal(row.quantity, null);

  db.prepare('DELETE FROM voucher_materials WHERE voucher_id = ?').run(voucherId);
  db.prepare('DELETE FROM voucher_requests WHERE id = ?').run(voucherId);
});

// ── Department code ─────────────────────────────────────────────────────────────
// Two codes exist for the same department, so it cannot be derived from the
// department name — the initiator's choice has to be recorded per voucher.

test('the schema carries a department_code column', () => {
  const cols = db.prepare('PRAGMA table_info(voucher_requests)').all().map((c) => c.name);
  assert.ok(cols.includes('department_code'), 'voucher_requests.department_code must exist');
});

test('a chosen department code is stored and read back', () => {
  const uid = db.prepare('SELECT id FROM users WHERE deleted_at IS NULL LIMIT 1').get().id;
  const voucherId = Number(db.prepare(
    `INSERT INTO voucher_requests (user_id, claimed_by, department, department_code, supplier, description, status)
     VALUES (?, ?, 'Documentation & Training', '3988', 'ACME', 'test', 'draft')`
  ).run(uid, `Test ${uniq()}`).lastInsertRowid);

  const row = db.prepare('SELECT department, department_code FROM voucher_requests WHERE id = ?').get(voucherId);
  assert.equal(row.department_code, '3988');
  // Same department, different code — which is exactly why it cannot be derived.
  assert.match(row.department, /Documentation/);

  db.prepare('DELETE FROM voucher_requests WHERE id = ?').run(voucherId);
});

test('both codes are accepted, and only those two', () => {
  // Mirrors VALID_DEPARTMENT_CODES in routes/jcc.js and DEPARTMENT_CODES on the client.
  // The real codes are 3559 and 3988. 3998 was a long-standing transposition of 3988
  // on the printing form, and must not quietly become valid again.
  const allowed = ['3559', '3988'];
  assert.deepEqual(allowed.filter((c) => VALID_DEPARTMENT_CODES.includes(c)), allowed,
    'both real codes must be accepted');
  assert.equal(VALID_DEPARTMENT_CODES.includes('3998'), false,
    '3998 is a transposition of 3988 and is not a real code');
  assert.equal(VALID_DEPARTMENT_CODES.length, 2, 'only those two codes exist');
});

// ── GST rate ────────────────────────────────────────────────────────────────────
// The rate is arithmetic over the two amounts the invoice states, never an input.
// It used to be hardcoded: typing Basic overwrote Gross with Basic × 1.18, which
// silently corrupted every invoice not taxed at 18%.

test('the rate is derived from the two amounts, whatever the vendor charged', () => {
  // 6% and 7.5% are the cases the old fixed-18% behaviour destroyed, and that a
  // statutory 0/5/12/18/28 dropdown would have rejected outright.
  assert.equal(deriveGstRate('10000', '10600'), 6);
  assert.equal(deriveGstRate('10000', '10750'), 7.5);
  assert.equal(deriveGstRate('10000', '11800'), 18);
  assert.equal(deriveGstRate('10000', '12800'), 28);
});

test('a fractional rate keeps two decimals rather than rounding to a whole number', () => {
  // 7.5 must not become 8, and 2.25 must not become 2 — both misreport the tax.
  assert.equal(deriveGstRate('400', '409'), 2.25);
  assert.equal(deriveGstRate('1000', '1075'), 7.5);
});

test('a zero-rated invoice derives 0, not null', () => {
  // Exempt purchases are real. 0 means "no tax charged"; null means "cannot tell".
  assert.equal(deriveGstRate('5000', '5000'), 0);
});

test('missing or nonsensical amounts derive null rather than a wrong number', () => {
  assert.equal(deriveGstRate('', '11800'), null);
  assert.equal(deriveGstRate('10000', ''), null);
  assert.equal(deriveGstRate('0', '11800'), null, 'dividing by a zero basic must not yield Infinity');
  assert.equal(deriveGstRate('abc', 'def'), null);
  assert.equal(deriveGstRate(null, null), null);
});

test('amounts with currency formatting still derive correctly', () => {
  // OCR and pasted values arrive with symbols and separators attached.
  assert.equal(deriveGstRate('₹10,000.00', '₹11,800.00'), 18);
});

test('a swapped pair derives a negative rate rather than pretending it is valid', () => {
  // Gross below Basic is a user error. Surfacing it as negative lets the UI warn;
  // silently clamping to 0 would hide the mistake.
  assert.ok(deriveGstRate('11800', '10000') < 0);
});

test('the derived rate is stored on the voucher', () => {
  const uid = db.prepare('SELECT id FROM users WHERE deleted_at IS NULL LIMIT 1').get().id;
  const voucherId = Number(db.prepare(
    `INSERT INTO voucher_requests (user_id, claimed_by, department, supplier, description, status,
                                   basic_amount, gross_amount, gst_rate)
     VALUES (?, ?, 'Eng', 'ACME', 'test', 'draft', '10000', '10600', ?)`
  ).run(uid, `Test ${uniq()}`, deriveGstRate('10000', '10600')).lastInsertRowid);

  const row = db.prepare('SELECT gst_rate FROM voucher_requests WHERE id = ?').get(voucherId);
  assert.equal(Number(row.gst_rate), 6);

  db.prepare('DELETE FROM voucher_requests WHERE id = ?').run(voucherId);
});

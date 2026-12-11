// Resubmit and Respond obey the PO budget, as a new claim does. They refuse only when the edit asks
// more of the PO than the claim already holds, so an unchanged claim can always go back.

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import db from '../database.js';
import jccRouter from '../routes/jcc.js';
import { JWT_SECRET } from '../middleware/auth.js';

const app = express();
app.use(express.json());
app.use('/api/jcc', jccRouter);

const ref = `pbe-${process.pid}-${Date.now()}`;

test('resubmit and respond-info are refused when they would take a PO over budget', async () => {
  const userId = Number(db.prepare(
    `INSERT INTO users (ps_number, name, email, password, role, profile_completed, profile_verified_at)
     VALUES (?, ?, ?, 'x', 'user', 1, datetime('now'))`
  ).run(ref, ref, `${ref}@example.test`).lastInsertRowid);
  const po = `PO-${ref}`.toUpperCase();
  db.prepare('INSERT INTO purchase_orders (po_number, vendor_name, total_budget) VALUES (?, ?, 1000)').run(po, 'ACME');
  const ids = [];
  const claim = (gross, status) => {
    ids.push(Number(db.prepare(
      `INSERT INTO voucher_requests (user_id, claimed_by, department, supplier, invoice_number, basic_amount, gross_amount, description, po_number, status, info_requested_level)
       VALUES (?, ?, 'Eng', 'ACME', 'INV-1', ?, ?, 'test', ?, ?, 1)`
    ).run(userId, ref, gross, gross, po, status).lastInsertRowid));
    return ids.at(-1);
  };
  const token = jwt.sign({ id: userId, name: ref, role: 'user' }, JWT_SECRET);
  const send = (id, action, body) => request(app).post(`/api/jcc/vouchers/${id}/${action}`).set('Authorization', `Bearer ${token}`).send(body);
  const row = (id) => db.prepare('SELECT status, gross_amount FROM voucher_requests WHERE id = ?').get(id);

  try {
    const other = claim(700, 'approved');
    const recalled = claim(200, 'recalled');
    const queried = claim(100, 'info_requested');
    const rejected = claim(50, 'rejected');

    // 700 + 100 used by others leaves 200 for the recalled claim
    const tooMuch = await send(recalled, 'resubmit', { description: 'x', gross_amount: '250', basic_amount: '250' });
    assert.equal(tooMuch.status, 400);
    assert.match(tooMuch.body.error, /would exceed the PO budget\. Remaining: ₹200\.00/);
    assert.deepEqual([row(recalled).status, Number(row(recalled).gross_amount)], ['recalled', 200]);

    const raised = await send(queried, 'respond-info', { gross_amount: '150', basic_amount: '150' });
    assert.equal(raised.status, 400);
    assert.equal(row(queried).status, 'info_requested');

    // others now overspend the PO: an unchanged claim still goes back, a rejected one cannot return
    db.prepare('UPDATE voucher_requests SET gross_amount = 900, basic_amount = 900 WHERE id = ?').run(other);
    assert.equal((await send(queried, 'respond-info', { responseNote: 'here', gross_amount: '90', basic_amount: '90' })).status, 200);
    // what the answer changed is kept for the approver, apart from the resubmission record
    const answer = db.prepare('SELECT info_response_changes, info_responded_by, info_responded_at, last_correction_summary FROM voucher_requests WHERE id = ?').get(queried);
    assert.deepEqual(JSON.parse(answer.info_response_changes).map((c) => c.label), ['Amount (gross)', 'Amount (basic)']);
    assert.deepEqual([answer.info_responded_by, Boolean(answer.info_responded_at), answer.last_correction_summary], [ref, true, null]);
    assert.equal((await send(recalled, 'resubmit', { description: 'x', gross_amount: '180', basic_amount: '180' })).status, 200);
    const back = await send(rejected, 'resubmit', { description: 'x' });
    assert.equal(back.status, 400);
    assert.match(back.body.error, /already exceeded/);
  } finally {
    ids.forEach((id) => db.prepare('DELETE FROM voucher_requests WHERE id = ?').run(id));
    db.prepare('DELETE FROM purchase_orders WHERE po_number = ?').run(po);
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  }
});

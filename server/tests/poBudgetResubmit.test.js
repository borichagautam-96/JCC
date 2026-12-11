// The budget figures behind the live bar in the Resubmit window. A recalled claim still counts
// against its PO, so the window asks for the figures without that claim, or it would count twice.

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import db from '../database.js';
import dashboardRouter from '../routes/dashboard.js';
import { JWT_SECRET } from '../middleware/auth.js';

const app = express();
app.use('/api/dashboard', dashboardRouter);

test('po-budget can leave out the claim being edited, and matches a typed PO in any casing', async () => {
  const ref = `pbr-${process.pid}-${Date.now()}`;
  const userId = Number(db.prepare(
    `INSERT INTO users (ps_number, name, email, password, role, profile_completed, profile_verified_at)
     VALUES (?, ?, ?, 'x', 'user', 1, datetime('now'))`
  ).run(ref, ref, `${ref}@example.test`).lastInsertRowid);
  const po = `PO-${ref}`.toUpperCase();
  db.prepare('INSERT INTO purchase_orders (po_number, vendor_name, total_budget) VALUES (?, ?, 1000)').run(po, 'ACME');
  const claim = (gross, status) => Number(db.prepare(
    `INSERT INTO voucher_requests (user_id, claimed_by, department, supplier, invoice_number, basic_amount, gross_amount, description, po_number, status)
     VALUES (?, ?, 'Eng', 'ACME', 'INV-1', ?, ?, 'test', ?, ?)`
  ).run(userId, ref, gross, gross, po, status).lastInsertRowid);
  const ids = [claim(300, 'approved'), claim(200, 'recalled')];

  const token = jwt.sign({ id: userId, name: ref, role: 'user' }, JWT_SECRET);
  const get = async (path) => (await request(app).get(`/api/dashboard/po-budget/${path}`).set('Authorization', `Bearer ${token}`)).body;

  try {
    assert.equal((await get(po)).usedAmount, 500);
    const without = await get(`${po}?excludeClaim=${ids[1]}`);
    assert.equal(without.usedAmount, 300);
    assert.equal(without.remainingAmount, 700);
    const typed = await get(`${po.toLowerCase()}?excludeClaim=${ids[1]}`);
    assert.deepEqual([typed.found, typed.poNumber, typed.usedAmount], [true, po, 300]);
    // a value that is not a claim id leaves nothing out
    assert.equal((await get(`${po}?excludeClaim=abc`)).usedAmount, 500);
  } finally {
    ids.forEach((id) => db.prepare('DELETE FROM voucher_requests WHERE id = ?').run(id));
    db.prepare('DELETE FROM purchase_orders WHERE po_number = ?').run(po);
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  }
});

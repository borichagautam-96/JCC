// The PO detail donut: the slices must add up to the same "used" figure PO tracking shows, and only
// the roles that can open the Purchase Orders page may read the claim list.

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import db from '../database.js';
import '../routes/jcc.js';                       // adds the jcc_number column, as it does in the app
import dashboardRouter from '../routes/dashboard.js';
import { JWT_SECRET } from '../middleware/auth.js';
import { buildPoBreakdown } from '../utils/poBreakdown.js';

const app = express();
app.use(express.json());
app.use('/api/dashboard', dashboardRouter);

const uniq = `po-bd-${process.pid}-${Number(process.hrtime.bigint() % 1000000n)}`;

const makeUser = (suffix, role) => {
  const ref = `${uniq}-${suffix}`;
  const id = Number(db.prepare(
    `INSERT INTO users (ps_number, name, email, password, role, profile_completed, profile_verified_at)
     VALUES (?, ?, ?, 'x', ?, 1, datetime('now'))`
  ).run(ref, `Test ${suffix}`, `${ref}@example.test`, role).lastInsertRowid);
  return { id, token: jwt.sign({ id, name: ref, role }, JWT_SECRET) };
};

test('claims are grouped, rejected ones are left out, and the groups add up to what is used', () => {
  const b = buildPoBreakdown(10000, [
    { id: 1, status: 'approved', gross_amount: '1180', basic_amount: '1000' },
    { id: 2, status: 'processed', gross_amount: '', basic_amount: '500' },
    { id: 3, status: 'pending_approval_2', gross_amount: '2000' },
    { id: 4, status: 'info_requested', gross_amount: '100' },
    { id: 5, status: 'recalled', gross_amount: '300' },
    { id: 6, status: 'rejected', gross_amount: '9000' },
  ]);
  assert.deepEqual(b.groups.map((g) => [g.key, g.amount, g.count]), [['approved', 1680, 2], ['awaiting', 2100, 2], ['other', 300, 1]]);
  assert.equal(b.usedAmount, 4080);
  assert.equal(b.remainingAmount, 5920);
});

test('each group keeps only its five largest claims, and an over-budget PO goes negative', () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, status: 'approved', gross_amount: String((i + 1) * 100) }));
  const b = buildPoBreakdown(1000, rows);
  assert.deepEqual(b.groups[0].claims.map((c) => c.amount), [800, 700, 600, 500, 400]);
  assert.equal(b.groups[0].count, 8);
  assert.equal(b.groups[0].claims[0].jccNumber, 'JCC0008');
  assert.equal(b.remainingAmount, -2600);
});

test('the endpoint matches PO tracking and is closed to claimants', async () => {
  const admin = makeUser('admin', 'admin');
  const claimant = makeUser('claimant', 'user');
  const poNumber = `${uniq}/A-1`;                       // PO numbers can carry slashes
  const poId = db.prepare(
    'INSERT INTO purchase_orders (po_number, vendor_name, total_budget, created_by) VALUES (?, ?, ?, ?)'
  ).run(poNumber, 'ACME', 5000, admin.id).lastInsertRowid;
  const ids = [['approved', '1000'], ['pending_approval_1', '600'], ['rejected', '999']].map(([status, gross]) => db.prepare(
    `INSERT INTO voucher_requests (user_id, claimed_by, department, supplier, description, status, po_number, gross_amount)
     VALUES (?, 'C', 'Eng', 'ACME', 'test', ?, ?, ?)`
  ).run(claimant.id, status, poNumber, gross).lastInsertRowid);

  try {
    const url = `/api/dashboard/po-budget/${encodeURIComponent(poNumber)}/breakdown`;
    const refused = await request(app).get(url).set('Authorization', `Bearer ${claimant.token}`);
    assert.equal(refused.status, 403);

    const res = await request(app).get(url).set('Authorization', `Bearer ${admin.token}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.found, true);
    assert.equal(res.body.usedAmount, 1600);
    assert.equal(res.body.remainingAmount, 3400);

    const tracking = await request(app).get('/api/dashboard/po-budget').set('Authorization', `Bearer ${admin.token}`);
    assert.equal(tracking.body.find((p) => p.poNumber === poNumber).usedAmount, res.body.usedAmount);

    const missing = await request(app).get('/api/dashboard/po-budget/nope/breakdown').set('Authorization', `Bearer ${admin.token}`);
    assert.equal(missing.body.found, false);
  } finally {
    ids.forEach((id) => db.prepare('DELETE FROM voucher_requests WHERE id = ?').run(id));
    db.prepare('DELETE FROM purchase_orders WHERE id = ?').run(poId);
    [admin, claimant].forEach((u) => db.prepare('DELETE FROM users WHERE id = ?').run(u.id));
  }
});

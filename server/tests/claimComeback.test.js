// A claim that comes back to an approver: resubmitting keeps why it had been rejected, and the email
// approval page is given that history, but only through a link that still works.

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import db from '../database.js';
import jccRouter from '../routes/jcc.js';
import { JWT_SECRET } from '../middleware/auth.js';
import { claimRound } from '../../src/utils/claimRound.js';

const app = express();
app.use(express.json());
app.use('/api/jcc', jccRouter);

const ref = `ccb-${process.pid}-${Date.now()}`;
const user = (label, role) => ({
  name: `${ref} ${label}`,
  id: Number(db.prepare(
    `INSERT INTO users (ps_number, name, email, password, role, profile_completed, profile_verified_at)
     VALUES (?, ?, ?, 'x', ?, 1, datetime('now'))`
  ).run(`${ref}-${label}`, `${ref} ${label}`, `${ref}-${label}@example.test`, role).lastInsertRowid),
});

test('a resubmission keeps the rejection reason, and a recall does not carry an old one', async () => {
  const creator = user('creator', 'user');
  const manager = user('manager', 'manager');
  const claimId = Number(db.prepare(
    `INSERT INTO voucher_requests (user_id, claimed_by, department, supplier, invoice_number, basic_amount, gross_amount, description,
       status, approver1_name, approver1_status, approver1_remark, approver1_date, approver2_status)
     VALUES (?, ?, 'Eng', 'ACME', 'INV-1', 1000, 1180, 'test', 'rejected', ?, 'rejected', 'Wrong amount', '2026-12-01 10:00:00', 'waiting')`
  ).run(creator.id, creator.name, manager.name).lastInsertRowid);
  const auth = `Bearer ${jwt.sign({ id: creator.id, name: creator.name, role: 'user' }, JWT_SECRET)}`;
  const resubmit = (body) => request(app).post(`/api/jcc/vouchers/${claimId}/resubmit`).set('Authorization', auth).send(body);
  const row = () => db.prepare('SELECT * FROM voucher_requests WHERE id = ?').get(claimId);
  const linkPage = async (nonce) => (await request(app).get(`/api/jcc/approval-link/${jwt.sign(
    { purpose: 'jcc-approve', voucherId: claimId, level: 1, approverId: manager.id, nonce }, JWT_SECRET)}`)).body;

  try {
    assert.equal((await resubmit({ description: 'test', gross_amount: '1062', basic_amount: '900' })).status, 200);
    assert.deepEqual([row().approver1_remark, row().prior_reject_note, row().prior_reject_level], [null, 'Wrong amount', 1]);

    const open = await linkPage(row().approval_nonce);
    const round = claimRound(open.history);
    assert.deepEqual([round.kind, round.rejected.note, round.changes.length], ['resubmit', 'Wrong amount', 2]);
    const stale = await linkPage(0);
    assert.deepEqual([stale.ok, stale.history], [false, null]);

    db.prepare("UPDATE voucher_requests SET status = 'recalled' WHERE id = ?").run(claimId);
    assert.equal((await resubmit({ description: 'test' })).status, 200);
    assert.deepEqual([row().prior_reject_note, row().prior_reject_level, row().prior_reject_at], [null, null, null]);
  } finally {
    db.prepare('DELETE FROM voucher_requests WHERE id = ?').run(claimId);
    [creator, manager].forEach((u) => db.prepare('DELETE FROM users WHERE id = ?').run(u.id));
  }
});

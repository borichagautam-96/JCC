// Approving from the button inside an email must do exactly what approving in the portal does.
//
// The email button used to flip the status and little else: the claimant never got the
// "approved" email, the approver never got their confirmation, the manager and the buyer were
// not told after final approval. Both routes now call the same follow-up functions, and this
// test holds them to it by approving one claim each way and comparing who was emailed.

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import nodemailer from 'nodemailer';
import db from '../database.js';
import jccRouter from '../routes/jcc.js';
import { JWT_SECRET } from '../middleware/auth.js';

process.env.APP_BASE_URL = 'https://infloai.test';

const app = express();
app.use(express.json());
app.use('/api/jcc', jccRouter);

// Capture mail instead of talking to an SMTP server.
const sent = [];
nodemailer.createTransport = () => ({ sendMail: async (opts) => { sent.push(opts); return { messageId: `test-${sent.length}` }; } });

const uniq = () => `avl-${process.pid}-${Number(process.hrtime.bigint() % 1000000n)}`;
const makeUser = (label, role) => {
  const ref = `${uniq()}-${label}`;
  const name = `AVL ${label} ${ref}`;
  const email = `${ref}@example.test`;
  const id = Number(db.prepare(
    `INSERT INTO users (ps_number, name, email, password, role, profile_completed, profile_verified_at)
     VALUES (?, ?, ?, 'x', ?, 1, datetime('now'))`
  ).run(ref, name, email, role).lastInsertRowid);
  return { id, name, email, role };
};
const makeClaim = (creator, manager, finalApprover) => Number(db.prepare(
  `INSERT INTO voucher_requests (user_id, claimed_by, department, supplier, invoice_number, basic_amount, gross_amount, description,
     status, current_approval_level, approver1_name, approver2_name, approver1_status, approver2_status)
   VALUES (?, ?, 'Eng', 'ACME Pvt Ltd', 'INV-1', 1000, 1180, 'test', 'pending_approval_1', 1, ?, ?, 'pending', 'waiting')`
).run(creator.id, creator.name, manager.name, finalApprover.name).lastInsertRowid);

const linkToken = (claimId, level, approver) => jwt.sign(
  { purpose: 'jcc-approve', voucherId: claimId, level, approverId: approver.id, nonce: 0 }, JWT_SECRET, { expiresIn: '7d' });
const portalToken = (u) => jwt.sign({ id: u.id, name: u.name, role: u.role, email: u.email }, JWT_SECRET);

// Mail is sent in the background after the response; wait for it to settle.
const settle = async (claimLabel) => {
  let last = -1;
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 50));
    const n = sent.filter((m) => m.subject.includes(claimLabel)).length;
    if (n === last && n > 0) break;
    last = n;
  }
};
const claimLabel = (id) => `JCC${String(id).padStart(4, '0')}`;
// "who got which email", with the claim number normalised so two claims can be compared.
const outbox = (id) => sent
  .filter((m) => m.subject.includes(claimLabel(id)))
  .map((m) => `${String(m.to).match(/-(creator|manager|final)@/)?.[1] || m.to} :: ${m.subject.replaceAll(claimLabel(id), 'JCC#')}`)
  .sort();

const cleanup = (claimIds, users) => {
  claimIds.forEach((id) => {
    db.prepare('DELETE FROM notifications WHERE message LIKE ?').run(`%${claimLabel(id)}%`);
    db.prepare('DELETE FROM voucher_payment_logs WHERE voucher_id = ?').run(id);
    db.prepare('DELETE FROM voucher_requests WHERE id = ?').run(id);
  });
  users.forEach((u) => {
    db.prepare('DELETE FROM notifications WHERE user_id = ?').run(u.id);
    db.prepare('DELETE FROM audit_logs WHERE user_id = ?').run(u.id);
    db.prepare('DELETE FROM user_activity_logs WHERE user_id = ?').run(u.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
  });
};

test('approving at Level 1 from the email sends the same emails as approving in the portal', async () => {
  const creator = makeUser('creator', 'user');
  const manager = makeUser('manager', 'manager');
  const final = makeUser('final', 'final_approver');
  const viaEmail = makeClaim(creator, manager, final);
  const viaPortal = makeClaim(creator, manager, final);
  try {
    const link = await request(app).post(`/api/jcc/approve-via-link/${linkToken(viaEmail, 1, manager)}`).set('Accept', 'application/json').send({});
    assert.equal(link.status, 200, JSON.stringify(link.body));
    assert.equal(link.body.ok, true);

    const portal = await request(app).post(`/api/jcc/approve-level-1/${viaPortal}`).set('Authorization', `Bearer ${portalToken(manager)}`).send({ remark: 'ok' });
    assert.equal(portal.status, 200, JSON.stringify(portal.body));

    await settle(claimLabel(viaEmail)); await settle(claimLabel(viaPortal));
    const byEmail = outbox(viaEmail);
    const byPortal = outbox(viaPortal);

    assert.equal(byEmail.length, 3, `claimant + manager confirmation + final approver, got: ${byEmail.join(' | ')}`);
    assert.deepEqual(byEmail, byPortal, 'the email button and the portal button send identical emails');
    assert.ok(byEmail.some((l) => l.startsWith('creator') && l.includes('approved at Level 1')));
    assert.ok(byEmail.some((l) => l.startsWith('manager') && l.includes('Confirmation: You have approved')));
    assert.ok(byEmail.some((l) => l.startsWith('final') && l.includes('Final Approval Pending')));

    // The final approver's email carries their own working one-click link.
    const toFinal = sent.find((m) => m.to === final.email && m.subject.includes(claimLabel(viaEmail)));
    assert.match(toFinal.html, /href="https:\/\/infloai\.test\/approve\/[\w-]+\.[\w-]+\.[\w-]+"/, 'the final approver gets their own one-click approve link');

    // And the claim really moved on.
    assert.equal(db.prepare('SELECT status FROM voucher_requests WHERE id = ?').get(viaEmail).status, 'pending_approval_2');
  } finally { cleanup([viaEmail, viaPortal], [creator, manager, final]); sent.length = 0; }
});

test('approving at Final level from the email sends the same emails as approving in the portal', async () => {
  const creator = makeUser('creator', 'user');
  const manager = makeUser('manager', 'manager');
  const final = makeUser('final', 'final_approver');
  const viaEmail = makeClaim(creator, manager, final);
  const viaPortal = makeClaim(creator, manager, final);
  for (const id of [viaEmail, viaPortal]) {
    db.prepare(`UPDATE voucher_requests SET status='pending_approval_2', current_approval_level=2, approver1_status='approved', approver2_status='pending' WHERE id=?`).run(id);
  }
  try {
    const link = await request(app).post(`/api/jcc/approve-via-link/${linkToken(viaEmail, 2, final)}`).set('Accept', 'application/json').send({});
    assert.equal(link.status, 200, JSON.stringify(link.body));

    const portal = await request(app).post(`/api/jcc/approve-level-2/${viaPortal}`).set('Authorization', `Bearer ${portalToken(final)}`).send({ remark: 'ok' });
    assert.equal(portal.status, 200, JSON.stringify(portal.body));

    await settle(claimLabel(viaEmail)); await settle(claimLabel(viaPortal));
    const byEmail = outbox(viaEmail);
    const byPortal = outbox(viaPortal);

    assert.equal(byEmail.length, 3, `claimant + manager notice + final approver confirmation, got: ${byEmail.join(' | ')}`);
    assert.deepEqual(byEmail, byPortal, 'the email button and the portal button send identical emails');
    assert.ok(byEmail.some((l) => l.startsWith('creator') && l.includes('has been successfully approved by')));
    assert.ok(byEmail.some((l) => l.startsWith('manager') && l.includes('has been successfully approved by')));
    assert.ok(byEmail.some((l) => l.startsWith('final') && l.includes('Confirmation: You have approved')));

    const row = db.prepare('SELECT status, payment_status FROM voucher_requests WHERE id = ?').get(viaEmail);
    assert.equal(row.status, 'approved');
    assert.equal(row.payment_status, 'pending_payment');
  } finally { cleanup([viaEmail, viaPortal], [creator, manager, final]); sent.length = 0; }
});

test('a used or tampered link sends nothing and approves nothing', async () => {
  const creator = makeUser('creator', 'user');
  const manager = makeUser('manager', 'manager');
  const final = makeUser('final', 'final_approver');
  const claim = makeClaim(creator, manager, final);
  try {
    const token = linkToken(claim, 1, manager);
    assert.equal((await request(app).post(`/api/jcc/approve-via-link/${token}`).set('Accept', 'application/json').send({})).status, 200);
    await settle(claimLabel(claim));
    const before = sent.length;

    const again = await request(app).post(`/api/jcc/approve-via-link/${token}`).set('Accept', 'application/json').send({});
    assert.equal(again.status, 409, 'a second click is refused');
    const forged = await request(app).post(`/api/jcc/approve-via-link/${token}x`).set('Accept', 'application/json').send({});
    assert.equal(forged.status, 400);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(sent.length, before, 'refused clicks send no email');
  } finally { cleanup([claim], [creator, manager, final]); sent.length = 0; }
});

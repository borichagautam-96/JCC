// Logistics: the stock-accounting rules that must never break.
//
// Run against real routes and a throwaway database. Each test builds its own item and
// locations, so tests never depend on each other's stock.

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import db from '../database.js';
import logisticsRouter from '../routes/logistics.js';
import { JWT_SECRET } from '../middleware/auth.js';
import { setSenders, processOutbox, emit } from '../logistics/notify.js';

const app = express();
app.use(express.json());
app.use('/api/logistics', logisticsRouter);

const uniq = () => `lg-${process.pid}-${Number(process.hrtime.bigint() % 100000000n)}`;
let seq = 0;

const makeUser = (label, { manager = 0, receiver = 0, roles = '', locationId = null, role = 'user' } = {}) => {
  const info = db.prepare(
    `INSERT INTO users (ps_number, name, email, password, role, is_logistics_manager, is_logistics_receiver, logistics_roles, location_id, profile_completed, profile_verified_at)
     VALUES (?, ?, ?, 'x', ?, ?, ?, ?, ?, 1, datetime('now'))`
  ).run(`${uniq()}-${label}`, `LG ${label}`, `${uniq()}-${label}@example.test`, role, manager, receiver, roles, locationId);
  const u = { id: Number(info.lastInsertRowid), name: `LG ${label}`, role };
  u.token = jwt.sign({ id: u.id, name: u.name, role: u.role }, JWT_SECRET);
  return u;
};

const makeLocation = (name, type = 'internal_store') => {
  seq += 1;
  const info = db.prepare('INSERT INTO locations (name, code, location_type) VALUES (?, ?, ?)').run(`${name} ${uniq()}-${seq}`, `L${seq}`, type);
  return Number(info.lastInsertRowid);
};

const makeItem = (name = 'Pens', extra = {}) => {
  seq += 1;
  const info = db.prepare('INSERT INTO logistics_items (name, unit, qty_decimals, reorder_level) VALUES (?, ?, ?, ?)')
    .run(`${name} ${uniq()}-${seq}`, extra.unit || 'pcs', extra.decimals || 0, extra.reorder || 0);
  return Number(info.lastInsertRowid);
};

const as = (u) => ({
  get: (p) => request(app).get(`/api/logistics${p}`).set('Authorization', `Bearer ${u.token}`),
  post: (p, body, key) => { const r = request(app).post(`/api/logistics${p}`).set('Authorization', `Bearer ${u.token}`); if (key) r.set('Idempotency-Key', key); return r.send(body); },
  put: (p, body) => request(app).put(`/api/logistics${p}`).set('Authorization', `Bearer ${u.token}`).send(body),
});

// A scene: warehouse + site, an admin/storekeeper, a site receiver, a requester, an approver.
const scene = () => {
  const wh = makeLocation('Central WH', 'central_warehouse');
  const site = makeLocation('Talegaon');
  return {
    wh, site,
    admin: makeUser('admin', { role: 'admin' }),
    keeper: makeUser('keeper', { manager: 1 }),
    receiver: makeUser('recv', { receiver: 1, locationId: site }),
    requester: makeUser('reqr', { roles: 'requester', locationId: site }),
    approver: makeUser('appr', { roles: 'approver' }),
    auditor: makeUser('audt', { roles: 'auditor' }),
    item: makeItem(),
  };
};

// Stock picture of one item at one location, from the API (the source of truth).
const stockOf = async (s, itemId, locationId) => {
  const rows = (await as(s.keeper).get('/stock')).body;
  const row = rows.find((r) => r.item_id === itemId);
  const loc = row?.locations.find((l) => l.location_id === locationId);
  return { usable: loc?.usable || 0, reserved: loc?.reserved || 0, quarantined: loc?.quarantined || 0, available: loc?.available || 0, in_transit: row?.in_transit || 0 };
};

const receiveStock = async (s, qty, extra = {}) => {
  const res = await as(s.keeper).post('/grn', {
    location_id: s.wh, vendor_name: 'Acme Pens Ltd', po_number: 'PO-1', invoice_no: uniq(),
    lines: [{ item_id: s.item, qty_ordered: qty, qty_received: qty, ...extra }],
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};

const dispatch = async (s, qty, body = {}, key) => as(s.keeper).post('/dispatches', {
  type: 'dispatch', from_location_id: s.wh, to_location_id: s.site, lines: [{ item_id: s.item, qty }], ...body,
}, key);

// ── 1. The whole story: GRN → request → approve → dispatch → receive ─────────────

test('1000 pens: receive, request 500, approve, dispatch, confirm — every balance is exact', async () => {
  const s = scene();
  const grn = await receiveStock(s, 1000);
  assert.match(grn.grn_no, /^GRN-\d{4}-\d{4}$/);
  assert.deepEqual(await stockOf(s, s.item, s.wh), { usable: 1000, reserved: 0, quarantined: 0, available: 1000, in_transit: 0 });

  const rq = await as(s.requester).post('/requests', { source_location_id: s.wh, purpose: 'Site stationery', lines: [{ item_id: s.item, qty: 500 }] });
  assert.equal(rq.status, 200, JSON.stringify(rq.body));
  assert.equal(rq.body.availability[0].available, 1000);

  const ap = await as(s.approver).post(`/requests/${rq.body.id}/approve`, {});
  assert.equal(ap.status, 200, JSON.stringify(ap.body));
  // Approved stock is earmarked: still on the shelf, no longer available to anyone else.
  assert.deepEqual(await stockOf(s, s.item, s.wh), { usable: 1000, reserved: 500, quarantined: 0, available: 500, in_transit: 0 });

  const d = await dispatch(s, 500, { request_id: rq.body.id, expected_delivery_date: '2030-01-01' });
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.match(d.body.transfer_no, /^TRF-\d{4}-\d{5}$/);
  assert.deepEqual(await stockOf(s, s.item, s.wh), { usable: 500, reserved: 0, quarantined: 0, available: 500, in_transit: 500 });
  assert.deepEqual(await stockOf(s, s.item, s.site), { usable: 0, reserved: 0, quarantined: 0, available: 0, in_transit: 500 });

  const det = (await as(s.receiver).get(`/dispatches/${d.body.id}`)).body;
  assert.equal(det.status, 'in_transit');
  const rc = await as(s.receiver).post(`/dispatches/${d.body.id}/receive`, { full: true });
  assert.equal(rc.status, 200, JSON.stringify(rc.body));
  assert.equal(rc.body.complete, true);

  assert.deepEqual(await stockOf(s, s.item, s.wh), { usable: 500, reserved: 0, quarantined: 0, available: 500, in_transit: 0 });
  assert.deepEqual(await stockOf(s, s.item, s.site), { usable: 500, reserved: 0, quarantined: 0, available: 500, in_transit: 0 });
  const after = (await as(s.receiver).get(`/dispatches/${d.body.id}`)).body;
  assert.equal(after.status, 'received');
  assert.equal((await as(s.requester).get(`/requests/${rq.body.id}`)).body.status, 'fulfilled');

  // The timeline is built from recorded rows and tells the whole story, in order.
  const tl = (await as(s.keeper).get(`/dispatches/${d.body.id}/timeline`)).body.map((e) => e.action);
  for (const step of ['Material requested', 'Request approved', 'Stock reserved', 'Material dispatched — in transit', 'Transfer completed']) {
    assert.ok(tl.some((a) => a.startsWith(step)), `timeline is missing "${step}" — got ${tl.join(' | ')}`);
  }
  assert.ok(tl.some((a) => a.startsWith('Receipt confirmed')));
});

test('GRN: only accepted stock becomes usable; damaged goes to quarantine; rejected never enters stock; duplicate invoice refused', async () => {
  const s = scene();
  const inv = uniq();
  const res = await as(s.keeper).post('/grn', { location_id: s.wh, vendor_name: 'Vendor X', invoice_no: inv, lines: [{ item_id: s.item, qty_received: 1000, qty_rejected: 10, qty_damaged: 5 }] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(await stockOf(s, s.item, s.wh), { usable: 985, reserved: 0, quarantined: 5, available: 985, in_transit: 0 });
  const dup = await as(s.keeper).post('/grn', { location_id: s.wh, vendor_name: 'vendor x', invoice_no: inv, lines: [{ item_id: s.item, qty_received: 1 }] });
  assert.equal(dup.status, 409);
  // The split must add up.
  const bad = await as(s.keeper).post('/grn', { location_id: s.wh, vendor_name: 'Vendor X', lines: [{ item_id: s.item, qty_received: 10, qty_accepted: 9, qty_rejected: 0 }] });
  assert.equal(bad.status, 400);
  assert.equal((await as(s.receiver).post('/grn', { location_id: s.wh, vendor_name: 'V', lines: [{ item_id: s.item, qty_received: 1 }] })).status, 403);
});

test('an expected delivery (PO) tracks ordered vs received across GRNs', async () => {
  const s = scene();
  const inc = await as(s.keeper).post('/grn/incoming', { vendor_name: 'Acme', po_number: 'PO-77', expected_date: '2030-01-01', lines: [{ item_id: s.item, qty_ordered: 1000 }] });
  assert.equal(inc.status, 200, JSON.stringify(inc.body));
  const g1 = await as(s.keeper).post('/grn', { location_id: s.wh, incoming_id: inc.body.id, vendor_name: 'Acme', lines: [{ item_id: s.item, qty_received: 600 }] });
  assert.equal(g1.status, 200, JSON.stringify(g1.body));
  assert.equal((await as(s.keeper).get(`/grn/incoming/${inc.body.id}`)).body.status, 'partial');
  const over = await as(s.keeper).post('/grn', { location_id: s.wh, incoming_id: inc.body.id, vendor_name: 'Acme', lines: [{ item_id: s.item, qty_received: 500 }] });
  assert.equal(over.status, 409);
  await as(s.keeper).post('/grn', { location_id: s.wh, incoming_id: inc.body.id, vendor_name: 'Acme', lines: [{ item_id: s.item, qty_received: 400 }] });
  assert.equal((await as(s.keeper).get(`/grn/incoming/${inc.body.id}`)).body.status, 'closed');
});

// ── 2. Partial receipt and discrepancies ─────────────────────────────────────────

test('partial receipt: 480 accepted, 10 damaged, 10 missing — nothing is silently discarded', async () => {
  const s = scene();
  await receiveStock(s, 1000);
  const d = await dispatch(s, 500);
  const rc = await as(s.receiver).post(`/dispatches/${d.body.id}/receive`, {
    remarks: 'Carton torn, two boxes short',
    lines: [{ line_id: (await as(s.keeper).get(`/dispatches/${d.body.id}`)).body.lines[0].id, accepted: 480, damaged: 10, missing: 10 }],
  });
  assert.equal(rc.status, 200, JSON.stringify(rc.body));
  assert.deepEqual(await stockOf(s, s.item, s.wh), { usable: 500, reserved: 0, quarantined: 0, available: 500, in_transit: 0 });
  assert.deepEqual(await stockOf(s, s.item, s.site), { usable: 480, reserved: 0, quarantined: 10, available: 480, in_transit: 0 });

  const open = (await as(s.keeper).get(`/discrepancies?status=open&dispatch_id=${d.body.id}`)).body;
  assert.deepEqual(open.map((x) => [x.kind, x.qty]).sort(), [['damaged', 10], ['missing', 10]]);

  // They stay open until a manager reconciles them — and only a manager can.
  assert.equal((await as(s.receiver).post(`/discrepancies/${open[0].id}/resolve`, { action: 'written_off', note: 'x' })).status, 403);
  const missing = open.find((x) => x.kind === 'missing');
  const damaged = open.find((x) => x.kind === 'damaged');
  assert.equal((await as(s.keeper).post(`/discrepancies/${missing.id}/resolve`, { action: 'recovered' })).status, 400, 'a note is required');
  assert.equal((await as(s.keeper).post(`/discrepancies/${missing.id}/resolve`, { action: 'recovered', note: 'Found at the gate' })).status, 200);
  assert.deepEqual(await stockOf(s, s.item, s.site), { usable: 490, reserved: 0, quarantined: 10, available: 490, in_transit: 0 });
  assert.equal((await as(s.keeper).post(`/discrepancies/${damaged.id}/resolve`, { action: 'written_off', note: 'Scrapped' })).status, 200);
  assert.deepEqual(await stockOf(s, s.item, s.site), { usable: 490, reserved: 0, quarantined: 0, available: 490, in_transit: 0 });
  assert.equal((await as(s.keeper).post(`/discrepancies/${damaged.id}/resolve`, { action: 'written_off', note: 'again' })).status, 409, 'already resolved');
});

test('several confirmations against one dispatch; cannot receive more than is outstanding', async () => {
  const s = scene();
  await receiveStock(s, 1000);
  const d = await dispatch(s, 500);
  const line = (await as(s.keeper).get(`/dispatches/${d.body.id}`)).body.lines[0].id;
  const first = await as(s.receiver).post(`/dispatches/${d.body.id}/receive`, { lines: [{ line_id: line, accepted: 300 }] });
  assert.equal(first.status, 200);
  assert.equal(first.body.complete, false);
  assert.equal(first.body.outstanding, 200);
  assert.deepEqual(await stockOf(s, s.item, s.wh), { usable: 500, reserved: 0, quarantined: 0, available: 500, in_transit: 200 });
  assert.equal((await as(s.keeper).get(`/dispatches/${d.body.id}`)).body.status, 'in_transit');

  assert.equal((await as(s.receiver).post(`/dispatches/${d.body.id}/receive`, { lines: [{ line_id: line, accepted: 250 }] })).status, 409);
  const second = await as(s.receiver).post(`/dispatches/${d.body.id}/receive`, { lines: [{ line_id: line, accepted: 200 }] });
  assert.equal(second.body.complete, true);
  assert.deepEqual(await stockOf(s, s.item, s.site), { usable: 500, reserved: 0, quarantined: 0, available: 500, in_transit: 0 });
  assert.equal((await as(s.keeper).get(`/dispatches/${d.body.id}/receipts`)).body.length, 2);
  // Nothing left to confirm.
  assert.equal((await as(s.receiver).post(`/dispatches/${d.body.id}/receive`, { full: true })).status, 409);
  // A shortage or damage needs an explanation.
  const d2 = await dispatch(s, 100);
  const l2 = (await as(s.keeper).get(`/dispatches/${d2.body.id}`)).body.lines[0].id;
  assert.equal((await as(s.receiver).post(`/dispatches/${d2.body.id}/receive`, { lines: [{ line_id: l2, accepted: 90, missing: 10 }] })).status, 400);
});

// ── 3. Insufficient stock ────────────────────────────────────────────────────────

test('a request for 150 when 100 are available cannot be approved in full', async () => {
  const s = scene();
  await receiveStock(s, 100);
  const rq = await as(s.requester).post('/requests', { source_location_id: s.wh, purpose: 'Big order', lines: [{ item_id: s.item, qty: 150 }] });
  const full = await as(s.approver).post(`/requests/${rq.body.id}/approve`, {});
  assert.equal(full.status, 409);
  assert.match(full.body.error, /only 100 available/);
  const limited = await as(s.approver).post(`/requests/${rq.body.id}/approve`, { lines: [{ line_id: (await as(s.approver).get(`/requests/${rq.body.id}`)).body.lines[0].id, qty_approved: 100 }] });
  assert.equal(limited.status, 200);
  // And a direct dispatch of 150 is refused too.
  assert.equal((await dispatch(s, 150)).status, 409);
  // The reserved 100 cannot be dispatched to someone else.
  assert.equal((await dispatch(s, 1)).status, 409);
});

// ── 4. Concurrency ───────────────────────────────────────────────────────────────

test('two simultaneous dispatches cannot oversell the same stock', async () => {
  const s = scene();
  await receiveStock(s, 100);
  const results = await Promise.all([dispatch(s, 80), dispatch(s, 80), dispatch(s, 80)]);
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 2);
  const st = await stockOf(s, s.item, s.wh);
  assert.equal(st.usable, 20);
  assert.ok(st.usable >= 0);
});

// ── 5. Idempotency ───────────────────────────────────────────────────────────────

test('the same dispatch or receipt posted twice changes stock once', async () => {
  const s = scene();
  await receiveStock(s, 100);
  const key = uniq();
  const a = await dispatch(s, 40, {}, key);
  const b = await dispatch(s, 40, {}, key);
  assert.equal(a.body.id, b.body.id);
  assert.equal((await stockOf(s, s.item, s.wh)).usable, 60);

  const line = (await as(s.keeper).get(`/dispatches/${a.body.id}`)).body.lines[0].id;
  const rkey = uniq();
  const r1 = await as(s.receiver).post(`/dispatches/${a.body.id}/receive`, { lines: [{ line_id: line, accepted: 40 }] }, rkey);
  const r2 = await as(s.receiver).post(`/dispatches/${a.body.id}/receive`, { lines: [{ line_id: line, accepted: 40 }] }, rkey);
  assert.equal(r1.body.confirmationNo, r2.body.confirmationNo);
  assert.equal((await stockOf(s, s.item, s.site)).usable, 40);
  // Without a key the second attempt is refused outright — there is nothing left to receive.
  assert.equal((await as(s.receiver).post(`/dispatches/${a.body.id}/receive`, { lines: [{ line_id: line, accepted: 40 }] })).status, 409);

  // GRN: same key, one posting.
  const gkey = uniq();
  const body = { location_id: s.wh, vendor_name: 'V', lines: [{ item_id: s.item, qty_received: 7 }] };
  const g1 = await as(s.keeper).post('/grn', body, gkey);
  const g2 = await as(s.keeper).post('/grn', body, gkey);
  assert.equal(g1.body.grn_no, g2.body.grn_no);
  assert.equal((await stockOf(s, s.item, s.wh)).usable, 67);
});

// ── 6. External delivery ─────────────────────────────────────────────────────────

test('delivery to a customer: acknowledgement link works once, quotes the challan, and exposes no stock', async () => {
  const s = scene();
  await receiveStock(s, 300);
  const d = await as(s.keeper).post('/dispatches', {
    type: 'dispatch', from_location_id: s.wh, dest_type: 'customer', dest_name: 'Ravi Kumar', dest_org: 'Zenith Pvt Ltd', dest_email: 'ravi@zenith.test',
    courier: 'BlueDart', transporter: 'BlueDart', transport_ref: 'BD123', expected_delivery_date: '2030-02-02', lines: [{ item_id: s.item, qty: 100 }],
  });
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.deepEqual(await stockOf(s, s.item, s.wh), { usable: 200, reserved: 0, quarantined: 0, available: 200, in_transit: 100 });
  // A courier reference alone does not mean delivered.
  assert.equal((await as(s.keeper).get(`/dispatches/${d.body.id}`)).body.status, 'in_transit');

  // Internal destinations do not get links; external ones do.
  const link = await as(s.keeper).post(`/dispatches/${d.body.id}/ack-link`, { expires_in_hours: 24 });
  assert.equal(link.status, 200, JSON.stringify(link.body));
  const token = link.body.url.split('/ack/')[1];
  assert.ok(token.length >= 40, 'token must be long and random');
  assert.equal(db.prepare('SELECT COUNT(*) c FROM logistics_ack_tokens WHERE token_hash = ?').get(token).c, 0, 'the raw token is never stored');

  const info = await request(app).get(`/api/logistics/public/ack/${token}`);
  assert.equal(info.status, 200);
  const text = JSON.stringify(info.body);
  assert.ok(!/usable|reserved|on_hand|available|Central WH/i.test(text), `leaks internal data: ${text}`);
  assert.equal(info.body.lines[0].qty_outstanding, 100);

  // Wrong reference: refused. Right reference: confirmed.
  const bad = await request(app).post(`/api/logistics/public/ack/${token}`).send({ receiver_name: 'Ravi', reference: 'WRONG', full: true });
  assert.equal(bad.status, 403);
  const challan = (await as(s.keeper).get(`/dispatches/${d.body.id}`)).body.challan_no;
  const ok = await request(app).post(`/api/logistics/public/ack/${token}`).send({ receiver_name: 'Ravi Kumar', reference: challan, full: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));

  const after = (await as(s.keeper).get(`/dispatches/${d.body.id}`)).body;
  assert.equal(after.status, 'received');
  // The goods left the company: they are in nobody's stock, and nothing is in transit.
  assert.deepEqual(await stockOf(s, s.item, s.wh), { usable: 200, reserved: 0, quarantined: 0, available: 200, in_transit: 0 });
  // The link is spent, and a garbage token is not valid either.
  assert.equal((await request(app).get(`/api/logistics/public/ack/${token}`)).status, 404);
  assert.equal((await request(app).get('/api/logistics/public/ack/not-a-token')).status, 404);
  const hist = (await as(s.keeper).get(`/dispatches/${d.body.id}/timeline`)).body;
  assert.ok(hist.some((e) => e.by && e.by.includes('Ravi Kumar')));
  // Internal destination: no link.
  const internal = await dispatch(s, 10);
  assert.equal((await as(s.keeper).post(`/dispatches/${internal.body.id}/ack-link`, {})).status, 400);
});

// ── 7. Returns ───────────────────────────────────────────────────────────────────

test('return: nothing moves until approved; stock rises only when the warehouse confirms', async () => {
  const s = scene();
  await receiveStock(s, 500);
  const d = await dispatch(s, 500);
  await as(s.receiver).post(`/dispatches/${d.body.id}/receive`, { full: true });

  const ret = await as(s.receiver).post('/dispatches', { type: 'return', from_location_id: s.site, to_location_id: s.wh, return_reason: 'excess', lines: [{ item_id: s.item, qty: 50 }] });
  assert.equal(ret.status, 200, JSON.stringify(ret.body));
  assert.equal(ret.body.status, 'requested');
  assert.deepEqual(await stockOf(s, s.item, s.site), { usable: 500, reserved: 0, quarantined: 0, available: 500, in_transit: 0 });
  // A requester cannot approve; the person who raised it cannot approve it either.
  assert.equal((await as(s.receiver).post(`/dispatches/${ret.body.id}/approve`, {})).status, 403);
  const ok = await as(s.approver).post(`/dispatches/${ret.body.id}/approve`, {});
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  // (in_transit is per item: the 50 on the road back count once, at neither end.)
  assert.deepEqual(await stockOf(s, s.item, s.site), { usable: 450, reserved: 0, quarantined: 0, available: 450, in_transit: 50 });
  assert.deepEqual(await stockOf(s, s.item, s.wh), { usable: 0, reserved: 0, quarantined: 0, available: 0, in_transit: 50 });

  // Central confirms: 45 accepted, 5 damaged (inspected) -> usable +45, quarantine +5.
  const line = (await as(s.keeper).get(`/dispatches/${ret.body.id}`)).body.lines[0].id;
  const rc = await as(s.keeper).post(`/dispatches/${ret.body.id}/receive`, { remarks: 'Five crushed', lines: [{ line_id: line, accepted: 45, damaged: 5 }] });
  assert.equal(rc.status, 200, JSON.stringify(rc.body));
  assert.deepEqual(await stockOf(s, s.item, s.wh), { usable: 45, reserved: 0, quarantined: 5, available: 45, in_transit: 0 });
  // A site can only return from its OWN location.
  assert.equal((await as(s.receiver).post('/dispatches', { type: 'return', from_location_id: s.wh, to_location_id: s.site, lines: [{ item_id: s.item, qty: 1 }] })).status, 403);
  // Rejecting a return moves nothing.
  const r2 = await as(s.receiver).post('/dispatches', { type: 'return', from_location_id: s.site, to_location_id: s.wh, lines: [{ item_id: s.item, qty: 10 }] });
  assert.equal((await as(s.approver).post(`/dispatches/${r2.body.id}/reject`, { remarks: 'Keep it' })).status, 200);
  assert.equal((await stockOf(s, s.item, s.site)).usable, 450);
});

test('cancelling a dispatch gives the stock back, and is refused once part of it was confirmed', async () => {
  const s = scene();
  await receiveStock(s, 100);
  const a = await dispatch(s, 60);
  assert.equal((await as(s.keeper).post(`/dispatches/${a.body.id}/cancel`, { reason: 'Wrong site' })).status, 200);
  assert.deepEqual(await stockOf(s, s.item, s.wh), { usable: 100, reserved: 0, quarantined: 0, available: 100, in_transit: 0 });
  const b = await dispatch(s, 60);
  const line = (await as(s.keeper).get(`/dispatches/${b.body.id}`)).body.lines[0].id;
  await as(s.receiver).post(`/dispatches/${b.body.id}/receive`, { lines: [{ line_id: line, accepted: 10 }] });
  assert.equal((await as(s.keeper).post(`/dispatches/${b.body.id}/cancel`, { reason: 'Too late' })).status, 409);
});

// ── 8. Notifications ─────────────────────────────────────────────────────────────

test('notification failures never touch stock; they are logged, retried, and never duplicated', async () => {
  const s = scene();
  const sent = [];
  let failing = true;
  setSenders({
    email: async (m) => { if (failing) throw new Error('SMTP down'); sent.push(['email', m.subject]); },
    teams: async (m) => { if (failing) throw new Error('Teams 500'); sent.push(['teams', m.subject]); },
  });
  try {
    db.prepare('UPDATE users SET email = ? WHERE id = ?').run(`${uniq()}@mail.test`, s.receiver.id);
    await receiveStock(s, 100);
    const d = await dispatch(s, 40);
    assert.equal(d.status, 200, 'the dispatch must succeed even though notifications will fail');
    assert.equal((await stockOf(s, s.item, s.wh)).usable, 60);

    const pending = db.prepare("SELECT * FROM logistics_outbox WHERE entity_type = 'dispatch' AND entity_id = ?").all(d.body.id);
    assert.ok(pending.length >= 1);
    await processOutbox({ limit: 100000 });
    const afterFail = db.prepare("SELECT status, attempts, last_error FROM logistics_outbox WHERE entity_type = 'dispatch' AND entity_id = ? AND status != 'skipped'").all(d.body.id);
    assert.ok(afterFail.every((r) => r.status === 'pending' && r.attempts === 1 && /down|500/.test(r.last_error)), JSON.stringify(afterFail));
    assert.equal((await stockOf(s, s.item, s.wh)).usable, 60, 'stock is unaffected by the failure');

    // Back online: make the rows due, and retry.
    failing = false;
    db.prepare("UPDATE logistics_outbox SET next_attempt_at = datetime('now', '-1 minute') WHERE status = 'pending'").run();
    await processOutbox({ limit: 100000 });
    const done = db.prepare("SELECT status FROM logistics_outbox WHERE entity_type = 'dispatch' AND entity_id = ? AND status != 'skipped'").all(d.body.id);
    assert.ok(done.every((r) => r.status === 'sent'), JSON.stringify(done));
    const countBefore = sent.length;
    await processOutbox({ limit: 100000 });
    assert.equal(sent.length, countBefore, 'nothing is sent twice');

    // Emitting the same event again stores nothing new.
    const rows = db.prepare('SELECT COUNT(*) c FROM logistics_outbox').get().c;
    emit('receipt_confirmed', { dedupe: 'dup-test', subject: 'Once', text: 'x', userIds: [s.receiver.id] });
    emit('receipt_confirmed', { dedupe: 'dup-test', subject: 'Once', text: 'x', userIds: [s.receiver.id] });
    assert.equal(db.prepare('SELECT COUNT(*) c FROM logistics_outbox').get().c - rows, 2, 'one email row + one Teams row, once');

    // Permanent failure after repeated attempts is recorded, and can be retried by hand.
    failing = true;
    for (let i = 0; i < 6; i += 1) {
      db.prepare("UPDATE logistics_outbox SET next_attempt_at = datetime('now', '-1 minute') WHERE dedupe_key LIKE 'receipt_confirmed:dup-test%' AND status = 'pending'").run();
      await processOutbox({ limit: 100000 });
    }
    const dead = db.prepare("SELECT id, status FROM logistics_outbox WHERE dedupe_key = 'receipt_confirmed:dup-test:email'").get();
    assert.equal(dead.status, 'failed');
    assert.equal((await as(s.keeper).post(`/notifications/${dead.id}/retry`, {})).status, 200);
    assert.equal(db.prepare('SELECT status FROM logistics_outbox WHERE id = ?').get(dead.id).status, 'pending');
  } finally {
    setSenders(null);
  }
});

// ── 9. Permissions ───────────────────────────────────────────────────────────────

test('people cannot step outside their role or their location', async () => {
  const s = scene();
  await receiveStock(s, 100);
  const other = makeLocation('Elsewhere');
  const stranger = makeUser('stranger', { receiver: 1, locationId: other });
  const d = await dispatch(s, 10);

  assert.equal((await as(s.receiver).post('/dispatches', { type: 'dispatch', from_location_id: s.wh, to_location_id: s.site, lines: [{ item_id: s.item, qty: 1 }] })).status, 403);
  assert.equal((await as(s.requester).post('/stock-in', { location_id: s.wh, lines: [{ item_id: s.item, qty: 5 }] })).status, 403);
  assert.equal((await as(s.receiver).post('/adjustments', { item_id: s.item, location_id: s.wh, qty: 5, note: 'x' })).status, 403);
  assert.equal((await as(s.auditor).post('/stock-in', { location_id: s.wh, lines: [{ item_id: s.item, qty: 5 }] })).status, 403, 'auditors are read-only');
  assert.equal((await as(s.auditor).get('/ledger')).status, 200);
  assert.equal((await as(s.auditor).get('/stock')).status, 200);
  assert.equal((await as(s.requester).get('/ledger')).status, 403);
  assert.equal((await as(s.requester).get('/audit')).status, 403);

  // Another location's receiver cannot even see, let alone confirm, this delivery.
  assert.equal((await as(stranger).get(`/dispatches/${d.body.id}`)).status, 404);
  assert.equal((await as(stranger).post(`/dispatches/${d.body.id}/receive`, { full: true })).status, 404);
  assert.equal((await as(s.requester).post(`/dispatches/${d.body.id}/receive`, { full: true })).status, 403, 'a requester is not a receiver');
  assert.equal((await as(s.receiver).get('/dispatches')).body.every((x) => x.from_location_id === s.site || x.to_location_id === s.site), true);

  // Nobody approves their own request.
  const own = await as(s.approver).post('/requests', { requesting_location_id: s.site, source_location_id: s.wh, purpose: 'Mine', lines: [{ item_id: s.item, qty: 5 }] });
  assert.equal(own.status, 403, 'an approver with no location cannot raise requests');
  const mgrReq = await as(s.keeper).post('/requests', { requesting_location_id: s.site, source_location_id: s.wh, purpose: 'Mine', lines: [{ item_id: s.item, qty: 5 }] });
  assert.equal(mgrReq.status, 200);
  assert.equal((await as(s.keeper).post(`/requests/${mgrReq.body.id}/approve`, {})).status, 403, 'self-approval is blocked');
  assert.equal((await as(s.requester).post(`/requests/${mgrReq.body.id}/approve`, {})).status, 403, 'requesters cannot approve');
  assert.equal((await as(s.approver).post(`/requests/${mgrReq.body.id}/approve`, {})).status, 200);
  // A requester sees their own site's requests only.
  assert.equal((await as(stranger).get(`/requests/${mgrReq.body.id}`)).status, 404);
});

test('the ledger cannot be edited or deleted; corrections are new, authorised entries', async () => {
  const s = scene();
  await receiveStock(s, 100);
  const adj = await as(s.keeper).post('/adjustments', { item_id: s.item, location_id: s.wh, qty: -3, note: 'Stock-take' });
  assert.equal(adj.status, 200);
  const row = db.prepare("SELECT * FROM logistics_movements WHERE item_id = ? AND movement_type = 'adjustment'").get(s.item);
  assert.throws(() => db.prepare('UPDATE logistics_movements SET qty_delta = 99 WHERE id = ?').run(row.id), /cannot be changed/);
  assert.throws(() => db.prepare('DELETE FROM logistics_movements WHERE id = ?').run(row.id), /cannot be deleted/);
  assert.throws(() => db.prepare('DELETE FROM logistics_audit WHERE 1 = 1').run(), /cannot be deleted/);

  assert.equal((await as(s.receiver).post(`/ledger/${row.id}/reverse`, { reason: 'x' })).status, 403);
  assert.equal((await as(s.keeper).post(`/ledger/${row.id}/reverse`, {})).status, 400, 'a reason is required');
  assert.equal((await as(s.keeper).post(`/ledger/${row.id}/reverse`, { reason: 'Miscounted' })).status, 200);
  assert.equal((await stockOf(s, s.item, s.wh)).usable, 100);
  assert.equal((await as(s.keeper).post(`/ledger/${row.id}/reverse`, { reason: 'Again' })).status, 409, 'only once');
  // Every row carries its running balance.
  const rows = (await as(s.keeper).get(`/ledger?item_id=${s.item}`)).body;
  assert.ok(rows.every((r) => r.new_balance !== null && r.prev_balance !== null));
  // Stock can never go negative, whatever route is tried.
  assert.equal((await as(s.keeper).post('/adjustments', { item_id: s.item, location_id: s.wh, kind: 'damage', qty: 101, note: 'x' })).status, 409);
});

test('decimal quantities follow the item, item codes are unique, reserved stock cannot be written off', async () => {
  const s = scene();
  const rice = await as(s.keeper).post('/items', { name: `Rice ${uniq()}`, item_code: `RC-${uniq()}`, unit: 'kg', qty_decimals: 2 });
  assert.equal(rice.status, 200, JSON.stringify(rice.body));
  const dupe = await as(s.keeper).post('/items', { name: `Other ${uniq()}`, item_code: db.prepare('SELECT item_code FROM logistics_items WHERE id = ?').get(rice.body.id).item_code.toLowerCase(), unit: 'kg' });
  assert.equal(dupe.status, 409);
  const g = await as(s.keeper).post('/grn', { location_id: s.wh, vendor_name: 'V', lines: [{ item_id: rice.body.id, qty_received: 12.5 }] });
  assert.equal(g.status, 200, JSON.stringify(g.body));
  const whole = await as(s.keeper).post('/grn', { location_id: s.wh, vendor_name: 'V', lines: [{ item_id: s.item, qty_received: 2.5 }] });
  assert.equal(whole.status, 400, 'pens are counted in whole units');
  assert.equal((await as(s.keeper).post('/grn', { location_id: s.wh, vendor_name: 'V', lines: [{ item_id: rice.body.id, qty_received: 0.001 }] })).status, 400, 'too many decimals');

  await receiveStock(s, 100);
  const rq = await as(s.requester).post('/requests', { source_location_id: s.wh, purpose: 'x', lines: [{ item_id: s.item, qty: 80 }] });
  await as(s.approver).post(`/requests/${rq.body.id}/approve`, {});
  assert.equal((await as(s.keeper).post('/adjustments', { item_id: s.item, location_id: s.wh, kind: 'damage', qty: 30, note: 'x' })).status, 409);
  assert.equal((await as(s.keeper).post('/adjustments', { item_id: s.item, location_id: s.wh, kind: 'damage', qty: 20, note: 'x' })).status, 200);
  // Cancelling the request frees the earmark.
  assert.equal((await as(s.requester).post(`/requests/${rq.body.id}/cancel`, {})).status, 200);
  assert.equal((await stockOf(s, s.item, s.wh)).reserved, 0);
});

test('documents: type, size and access are enforced and files are not publicly served', async () => {
  const s = scene();
  await receiveStock(s, 50);
  const d = await dispatch(s, 10);
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
  const up = await request(app).post('/api/logistics/attachments').set('Authorization', `Bearer ${s.keeper.token}`)
    .field('entity_type', 'dispatch').field('entity_id', String(d.body.id)).field('kind', 'delivery_proof').attach('file', pdf, 'proof.pdf');
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const fake = await request(app).post('/api/logistics/attachments').set('Authorization', `Bearer ${s.keeper.token}`)
    .field('entity_type', 'dispatch').field('entity_id', String(d.body.id)).attach('file', Buffer.from('not a pdf'), 'x.pdf');
  assert.equal(fake.status, 400);
  const exe = await request(app).post('/api/logistics/attachments').set('Authorization', `Bearer ${s.keeper.token}`)
    .field('entity_type', 'dispatch').field('entity_id', String(d.body.id)).attach('file', Buffer.from('MZ'), 'x.exe');
  assert.equal(exe.status, 400);
  const list = (await as(s.receiver).get(`/attachments?entity_type=dispatch&entity_id=${d.body.id}`)).body;
  assert.equal(list.length, 1);
  assert.equal(list[0].stored_name, undefined, 'the on-disk name is never exposed');
  assert.equal((await as(s.receiver).get(`/attachments/${list[0].id}/file`)).status, 200);
  const stranger = makeUser('stranger2', { receiver: 1, locationId: makeLocation('Far') });
  assert.equal((await as(stranger).get(`/attachments/${list[0].id}/file`)).status, 404);
  assert.equal((await request(app).get(`/api/logistics/attachments/${list[0].id}/file`)).status, 401);
});

test('dashboard, search, reports and QR work from real data', async () => {
  const s = scene();
  await receiveStock(s, 200);
  const d = await dispatch(s, 50, { expected_delivery_date: '2020-01-01' });
  const dash = (await as(s.keeper).get('/dashboard')).body;
  assert.ok(dash.totals.in_transit >= 50);
  assert.ok(dash.totals.overdue >= 1, 'a past expected date makes it overdue');
  assert.ok(dash.overdue_list.some((x) => x.id === d.body.id));
  const hits = (await as(s.keeper).get(`/search?q=${encodeURIComponent(d.body.transfer_no)}`)).body;
  assert.ok(hits.some((h) => h.type === 'Transfer'));
  const siteDash = (await as(s.receiver).get('/dashboard')).body;
  assert.equal(siteDash.scope, 'location');
  for (const kind of ['stock_summary', 'stock_by_location', 'grn', 'dispatches', 'transfers', 'pending_receipts', 'overdue', 'returns', 'shortages', 'damage', 'user_activity', 'low_stock']) {
    const r = await as(s.auditor).get(`/report/${kind}`);
    assert.equal(r.status, 200, `${kind}: ${JSON.stringify(r.body)}`);
    assert.ok(Array.isArray(r.body.rows) && Array.isArray(r.body.columns));
  }
  assert.equal((await as(s.auditor).get('/report/item_movement')).status, 400);
  assert.equal((await as(s.auditor).get(`/report/item_movement?item_id=${s.item}`)).status, 200);
  assert.equal((await as(s.receiver).get('/report/stock_summary')).status, 403);
  const xl = await as(s.keeper).get('/export-report/stock_summary').buffer(true).parse((res, cb) => { const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); });
  assert.equal(xl.status, 200);
  assert.equal(xl.body.subarray(0, 2).toString(), 'PK');
  const qr = await as(s.receiver).get(`/dispatches/${d.body.id}/qr.png`).buffer(true).parse((res, cb) => { const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); });
  assert.equal(qr.status, 200);
  assert.equal(qr.body.subarray(1, 4).toString(), 'PNG');
  const challan = await as(s.receiver).get(`/dispatches/${d.body.id}/challan`).buffer(true).parse((res, cb) => { const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); });
  assert.equal(challan.status, 200);
  assert.equal(challan.body.subarray(0, 4).toString(), '%PDF');
});

// ── Security hardening (from the logistics security audit) ───────────────────────

test('absurd or non-finite quantities are refused everywhere, so no balance can be poisoned', async () => {
  const s = scene();
  for (const bad of [1e308, 1e10, 'Infinity', -5, 'abc']) {
    const rq = await as(s.requester).post('/requests', { source_location_id: s.wh, purpose: 'x', lines: [{ item_id: s.item, qty: bad }] });
    assert.equal(rq.status, 400, `request qty ${bad}`);
    const sin = await as(s.keeper).post('/stock-in', { location_id: s.wh, lines: [{ item_id: s.item, qty: bad }] });
    assert.equal(sin.status, 400, `stock-in qty ${bad}`);
  }
  assert.equal((await as(s.keeper).post('/adjustments', { item_id: s.item, location_id: s.wh, qty: 1e308, note: 'x' })).status, 400);
  assert.equal((await as(s.keeper).post('/grn', { location_id: s.wh, vendor_name: 'V', lines: [{ item_id: s.item, qty_received: 1e308 }] })).status, 400);
  // A large but sane figure still works, and the ledger holds only finite numbers.
  assert.equal((await as(s.keeper).post('/stock-in', { location_id: s.wh, lines: [{ item_id: s.item, qty: 1000000 }] })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM logistics_movements WHERE qty_delta > 1e9 OR new_balance > 1e9').get().c, 0);
  assert.equal((await as(s.keeper).get('/requests')).body.every((r) => Number.isFinite(r.total_requested)), true);
});

test('an Idempotency-Key cannot be reused for a different request', async () => {
  const s = scene();
  const key = uniq();
  const a = await as(s.keeper).post('/grn', { location_id: s.wh, vendor_name: 'V', lines: [{ item_id: s.item, qty_received: 5 }] }, key);
  assert.equal(a.status, 200);
  const same = await as(s.keeper).post('/grn', { location_id: s.wh, vendor_name: 'V', lines: [{ item_id: s.item, qty_received: 5 }] }, key);
  assert.equal(same.body.grn_no, a.body.grn_no, 'an identical retry still replays');
  const other = await as(s.keeper).post('/grn', { location_id: s.wh, vendor_name: 'V', lines: [{ item_id: s.item, qty_received: 50 }] }, key);
  assert.equal(other.status, 422);
  assert.equal((await stockOf(s, s.item, s.wh)).usable, 5, 'the different request posted nothing');
});

test('links and QR codes never take their address from the Host header in production', async () => {
  const s = scene();
  await receiveStock(s, 20);
  const d = await as(s.keeper).post('/dispatches', { type: 'dispatch', from_location_id: s.wh, dest_type: 'customer', dest_name: 'Cust', lines: [{ item_id: s.item, qty: 2 }] });
  const saved = { base: process.env.APP_BASE_URL, env: process.env.NODE_ENV };
  const link = (host) => request(app).post(`/api/logistics/dispatches/${d.body.id}/ack-link`).set('Authorization', `Bearer ${s.keeper.token}`).set('Host', host).send({});
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.APP_BASE_URL;
    const refused = await link('evil.example');
    assert.equal(refused.status, 503);
    assert.ok(!JSON.stringify(refused.body).includes('evil.example'));
    assert.equal((await as(s.keeper).get(`/dispatches/${d.body.id}/qr.png`)).status, 503);
    process.env.APP_BASE_URL = 'https://logistics.example.com/';
    const ok = await link('evil.example');
    assert.equal(ok.status, 200);
    assert.ok(ok.body.url.startsWith('https://logistics.example.com/ack/'), ok.body.url);
    process.env.APP_BASE_URL = 'javascript:alert(1)';
    assert.equal((await link('evil.example')).status, 500, 'a malformed address is refused, not used');
  } finally {
    process.env.NODE_ENV = saved.env;
    if (saved.base === undefined) delete process.env.APP_BASE_URL; else process.env.APP_BASE_URL = saved.base;
  }
});

test('the unit is a label: a number cannot be saved as one, so nobody "edits stock" on the Items screen by mistake', async () => {
  const s = scene();
  const bad = await as(s.keeper).put(`/items/${s.item}`, { unit: '2000' });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /Stock In \/ Adjust/);
  assert.equal((await as(s.keeper).post('/items', { name: `X ${uniq()}`, unit: '123' })).status, 400);
  assert.equal(db.prepare('SELECT unit FROM logistics_items WHERE id = ?').get(s.item).unit, 'pcs', 'the saved unit was not touched');
  assert.equal((await as(s.keeper).put(`/items/${s.item}`, { unit: 'kg' })).status, 200);
  assert.equal((await as(s.keeper).put(`/items/${s.item}`, { unit: 'Box 12' })).status, 200);
});

test('Set stock records the difference as a ledger adjustment, and everything else reads the new balance', async () => {
  const s = scene();
  await receiveStock(s, 1000);
  const up = await as(s.keeper).post(`/items/${s.item}/set-stock`, { location_id: s.wh, new_qty: 2000, note: 'Stock-take' });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal(up.body.change, 1000);
  assert.equal((await stockOf(s, s.item, s.wh)).usable, 2000);
  assert.equal((await as(s.keeper).get('/dashboard')).body.totals.available >= 2000, true);
  const row = (await as(s.keeper).get(`/ledger?item_id=${s.item}&movement_type=adjustment`)).body[0];
  assert.equal(row.qty_delta, 1000);
  assert.match(row.note, /Set to 2000 \(was 1000\): Stock-take/);
  // Down again; the same value is refused; a reason is required; only managers.
  assert.equal((await as(s.keeper).post(`/items/${s.item}/set-stock`, { location_id: s.wh, new_qty: 1500, note: 'Recount' })).body.change, -500);
  assert.equal((await as(s.keeper).post(`/items/${s.item}/set-stock`, { location_id: s.wh, new_qty: 1500, note: 'Same' })).status, 400);
  assert.equal((await as(s.keeper).post(`/items/${s.item}/set-stock`, { location_id: s.wh, new_qty: 1 })).status, 400);
  assert.equal((await as(s.receiver).post(`/items/${s.item}/set-stock`, { location_id: s.wh, new_qty: 1, note: 'x' })).status, 403);
  assert.equal((await as(s.keeper).post(`/items/${s.item}/set-stock`, { location_id: s.wh, new_qty: 1e308, note: 'x' })).status, 400);
  assert.equal((await as(s.keeper).post(`/items/${s.item}/set-stock`, { location_id: s.wh, new_qty: 2.5, note: 'x' })).status, 400, 'whole units only');
  // Reserved stock cannot be set out from under an approved request.
  const rq = await as(s.requester).post('/requests', { source_location_id: s.wh, purpose: 'x', lines: [{ item_id: s.item, qty: 1200 }] });
  await as(s.approver).post(`/requests/${rq.body.id}/approve`, {});
  assert.equal((await as(s.keeper).post(`/items/${s.item}/set-stock`, { location_id: s.wh, new_qty: 1000, note: 'x' })).status, 409);
  // A double click with the same key changes the stock once.
  const key = uniq();
  const a = await as(s.keeper).post(`/items/${s.item}/set-stock`, { location_id: s.wh, new_qty: 1300, note: 'Recount' }, key);
  const b = await as(s.keeper).post(`/items/${s.item}/set-stock`, { location_id: s.wh, new_qty: 1300, note: 'Recount' }, key);
  assert.equal(a.status, 200); assert.equal(b.body.message, a.body.message);
  assert.equal((await stockOf(s, s.item, s.wh)).usable, 1300);
});

test('the dashboard never adds different items together: stock is listed per item and per location', async () => {
  const s = scene();
  const bags = makeItem('Bags');
  await receiveStock(s, 2000);
  await as(s.keeper).post('/grn', { location_id: s.wh, vendor_name: 'V', lines: [{ item_id: bags, qty_received: 500 }] });
  const dash = (await as(s.keeper).get('/dashboard')).body;
  const mine = dash.items.filter((i) => [s.item, bags].includes(i.item_id));
  assert.deepEqual(mine.map((i) => i.available).sort((a, b) => a - b), [500, 2000]);
  const rows = dash.locations.filter((l) => l.location_id === s.wh);
  assert.deepEqual(rows.map((r) => r.item_id).sort(), [s.item, bags].sort(), 'one row per item at the location');
  assert.ok(rows.every((r) => r.unit && r.item_name));
});

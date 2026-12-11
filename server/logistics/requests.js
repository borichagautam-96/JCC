import express from 'express';
import db from '../database.js';
import {
  HttpError, fail, cleanStr, toPosInt, isDate, q3, parseQty, nextNo, audit, runIdempotent,
  assertActiveLocation, normaliseLines, addMovement, availableAt, canApprove, homeLocation,
  managerIds, approverIds, receiverIds,
} from './core.js';
import { emit } from './notify.js';

// Material requests: a site asks the warehouse for stock; an approver approves; approval EARMARKS
// the stock (a reservation) so nobody else can promise or send it; the dispatch then consumes
// the reservation. Approval is limited to what is actually available — never more.

const router = express.Router();

const loadRequest = (id) => {
  const r = db.prepare(`
    SELECT q.*, rl.name AS requesting_location_name, sl.name AS source_location_name,
           ru.name AS requested_by_name, au.name AS approved_by_name
    FROM logistics_requests q
    JOIN locations rl ON rl.id = q.requesting_location_id
    JOIN locations sl ON sl.id = q.source_location_id
    LEFT JOIN users ru ON ru.id = q.requested_by
    LEFT JOIN users au ON au.id = q.approved_by
    WHERE q.id = ?`).get(id);
  if (!r) return null;
  const lines = db.prepare(`
    SELECT l.*, i.name AS item_name, i.unit, i.qty_decimals FROM logistics_request_lines l
    JOIN logistics_items i ON i.id = l.item_id WHERE l.request_id = ? ORDER BY l.id`).all(id);
  return {
    ...r,
    lines: lines.map((l) => ({
      ...l,
      available_now: availableAt(l.item_id, r.source_location_id),
      qty_remaining: q3(l.qty_approved - l.qty_dispatched),
    })),
  };
};

// People who may look at a request: staff, approvers, and the requester's own location.
const visible = (req, r) => (
  req.logistics.manager || req.logistics.auditor || req.logistics.approver
  || r.requested_by === req.user.id || (homeLocation(req) && r.requesting_location_id === homeLocation(req))
);

router.get('/', (req, res) => {
  try {
    const where = [];
    const params = [];
    const wide = req.logistics.manager || req.logistics.auditor || req.logistics.approver;
    if (!wide) {
      where.push('(q.requested_by = ? OR q.requesting_location_id = ?)');
      params.push(req.user.id, homeLocation(req) || 0);
    }
    if (req.query.mine === '1') { where.push('q.requested_by = ?'); params.push(req.user.id); }
    if (['submitted', 'approved', 'rejected', 'cancelled', 'partially_dispatched', 'fulfilled'].includes(req.query.status)) { where.push('q.status = ?'); params.push(req.query.status); }
    if (req.query.open === '1') where.push("q.status IN ('submitted', 'approved', 'partially_dispatched')");
    if (toPosInt(req.query.location_id)) { where.push('q.requesting_location_id = ?'); params.push(toPosInt(req.query.location_id)); }
    const text = cleanStr(req.query.q, 60);
    if (text) { where.push('(q.request_no LIKE ? OR q.purpose LIKE ? OR q.department LIKE ?)'); params.push(`%${text}%`, `%${text}%`, `%${text}%`); }
    const rows = db.prepare(`
      SELECT q.*, rl.name AS requesting_location_name, sl.name AS source_location_name, ru.name AS requested_by_name,
             (SELECT COUNT(*) FROM logistics_request_lines WHERE request_id = q.id) AS line_count,
             (SELECT COALESCE(SUM(qty_requested), 0) FROM logistics_request_lines WHERE request_id = q.id) AS total_requested,
             (SELECT COALESCE(SUM(qty_approved), 0) FROM logistics_request_lines WHERE request_id = q.id) AS total_approved,
             (SELECT COALESCE(SUM(qty_dispatched), 0) FROM logistics_request_lines WHERE request_id = q.id) AS total_dispatched
      FROM logistics_requests q
      JOIN locations rl ON rl.id = q.requesting_location_id
      JOIN locations sl ON sl.id = q.source_location_id
      LEFT JOIN users ru ON ru.id = q.requested_by
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY CASE q.status WHEN 'submitted' THEN 0 ELSE 1 END, q.id DESC LIMIT 500`).all(...params);
    res.json(rows);
  } catch (error) {
    fail(res, error, 'Failed to fetch requests');
  }
});

router.get('/:id', (req, res) => {
  try {
    const r = loadRequest(toPosInt(req.params.id));
    if (!r || !visible(req, r)) throw new HttpError(404, 'Request not found');
    r.dispatches = db.prepare('SELECT id, dispatch_no, transfer_no, status FROM logistics_dispatches WHERE request_id = ? ORDER BY id').all(r.id);
    res.json(r);
  } catch (error) {
    fail(res, error, 'Failed to fetch request');
  }
});

router.post('/', (req, res) => {
  try {
    const b = req.body || {};
    const out = runIdempotent(req, 'request.create', () => {
      const manager = req.logistics.manager;
      const home = homeLocation(req);
      const canRequest = manager || req.logistics.receiverLocationId || req.logistics.requester;
      if (!canRequest) throw new HttpError(403, 'You are not allowed to raise material requests');
      const requestingId = manager ? toPosInt(b.requesting_location_id) : home;
      if (!requestingId) throw new HttpError(400, manager ? 'Choose the requesting location' : 'Your account has no location set');
      const sourceId = toPosInt(b.source_location_id);
      if (!sourceId) throw new HttpError(400, 'Choose the warehouse to request from');
      if (sourceId === requestingId) throw new HttpError(400, 'The requesting location and the warehouse must be different');
      const requesting = assertActiveLocation(requestingId, 'Requesting');
      const source = assertActiveLocation(sourceId, 'Source');
      const lines = normaliseLines(b.lines);
      const priority = ['low', 'normal', 'high', 'urgent'].includes(b.priority) ? b.priority : 'normal';
      if (b.required_date && !isDate(b.required_date)) throw new HttpError(400, 'Required date is not valid');
      if (!cleanStr(b.purpose, 300)) throw new HttpError(400, 'Say what the material is for');

      const requestNo = nextNo('REQ');
      const id = Number(db.prepare(`
        INSERT INTO logistics_requests (request_no, requesting_location_id, source_location_id, department, requested_by, required_date, purpose, priority, remarks)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(requestNo, requestingId, sourceId, cleanStr(b.department, 120), req.user.id,
        b.required_date || null, cleanStr(b.purpose, 300), priority, cleanStr(b.remarks, 300)).lastInsertRowid);
      const ins = db.prepare('INSERT INTO logistics_request_lines (request_id, item_id, qty_requested) VALUES (?, ?, ?)');
      for (const l of lines) ins.run(id, l.item_id, l.qty);
      audit(req.user, 'request', id, 'created', { request_no: requestNo, lines });

      const summary = lines.map((l) => `${l.qty} ${db.prepare('SELECT name FROM logistics_items WHERE id = ?').get(l.item_id).name}`).join(', ');
      emit('request_created', {
        dedupe: String(id), entityType: 'request', entityId: id, subject: `Material request ${requestNo}`,
        text: `${requesting.name} has requested ${summary} from ${source.name}.\nPurpose: ${cleanStr(b.purpose, 300)}`,
        facts: [['Request', requestNo], ['Requested by', req.user.name], ['Location', requesting.name], ['Priority', priority.toUpperCase()], ['Required by', b.required_date || '—'], ['Status', 'SUBMITTED']],
        userIds: [...managerIds(), ...approverIds(), ...receiverIds(sourceId)], skipUserIds: [req.user.id],
      });
      // Show what the warehouse can actually promise right now (information only).
      const availability = lines.map((l) => ({ item_id: l.item_id, requested: l.qty, available: availableAt(l.item_id, sourceId) }));
      return { body: { id, request_no: requestNo, availability, message: `Request ${requestNo} submitted` } };
    });
    res.status(out.status).json(out.body);
  } catch (error) {
    fail(res, error, 'Failed to create request');
  }
});

// Approve: reserve the stock. Quantities may be reduced, never raised, and never above what is
// available right now.
router.post('/:id/approve', (req, res) => {
  try {
    if (!canApprove(req)) throw new HttpError(403, 'Only an approver or manager can approve requests');
    const out = runIdempotent(req, 'request.approve', () => {
      const r = loadRequest(toPosInt(req.params.id));
      if (!r) throw new HttpError(404, 'Request not found');
      if (r.status !== 'submitted') throw new HttpError(409, `This request is already ${r.status.replace('_', ' ')}`);
      if (r.requested_by === req.user.id && process.env.LOGISTICS_ALLOW_SELF_SERVICE !== 'true') {
        throw new HttpError(403, 'You cannot approve your own request');
      }
      const given = new Map((Array.isArray(req.body?.lines) ? req.body.lines : []).map((x) => [Number(x?.line_id), x?.qty_approved]));
      const approvedLines = [];
      const problems = [];
      for (const l of r.lines) {
        const item = db.prepare('SELECT * FROM logistics_items WHERE id = ?').get(l.item_id);
        const qty = given.has(l.id) ? parseQty(given.get(l.id), item, { label: 'Approved quantity', allowZero: true }) : l.qty_requested;
        if (qty > l.qty_requested) throw new HttpError(400, `"${item.name}": cannot approve more than the ${l.qty_requested} requested`);
        const avail = availableAt(l.item_id, r.source_location_id);
        if (qty > avail) problems.push(`${item.name}: ${qty} asked, only ${avail} available`);
        if (qty > 0) approvedLines.push({ line: l, qty });
      }
      if (problems.length) throw new HttpError(409, `Not enough stock at ${r.source_location_name} — ${problems.join('; ')}. Approve a smaller quantity.`);
      if (!approvedLines.length) throw new HttpError(400, 'Nothing approved — reject the request instead');

      for (const { line, qty } of approvedLines) {
        db.prepare('UPDATE logistics_request_lines SET qty_approved = ? WHERE id = ?').run(qty, line.id);
        db.prepare('INSERT INTO logistics_reservations (request_id, request_line_id, item_id, location_id, qty, qty_open, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(r.id, line.id, line.item_id, r.source_location_id, qty, qty, req.user.id);
        addMovement({ itemId: line.item_id, locationId: r.source_location_id, bucket: 'reserved', delta: qty, type: 'reserve', requestId: r.id, txnRef: r.request_no, reference: r.request_no, note: 'Reserved on approval', userId: req.user.id });
      }
      db.prepare("UPDATE logistics_requests SET status = 'approved', approved_by = ?, approved_at = datetime('now'), approver_remarks = ?, updated_at = datetime('now') WHERE id = ?")
        .run(req.user.id, cleanStr(req.body?.remarks, 300), r.id);
      audit(req.user, 'request', r.id, 'approved', { lines: approvedLines.map((a) => ({ item_id: a.line.item_id, qty: a.qty })) });
      emit('request_approved', {
        dedupe: String(r.id), entityType: 'request', entityId: r.id, type: 'success', subject: `Request approved – ${r.request_no}`,
        text: `Your request ${r.request_no} was approved and the stock is reserved for you at ${r.source_location_name}.`,
        facts: [['Request', r.request_no], ['Approved by', req.user.name], ['Status', 'APPROVED']],
        userIds: [r.requested_by, ...managerIds(), ...receiverIds(r.source_location_id)], skipUserIds: [req.user.id],
      });
      return { body: { message: 'Request approved and stock reserved' } };
    });
    res.status(out.status).json(out.body);
  } catch (error) {
    fail(res, error, 'Failed to approve request');
  }
});

router.post('/:id/reject', (req, res) => {
  try {
    if (!canApprove(req)) throw new HttpError(403, 'Only an approver or manager can reject requests');
    const reason = cleanStr(req.body?.remarks, 300);
    if (!reason) throw new HttpError(400, 'A reason is required to reject');
    db.transaction(() => {
      const r = loadRequest(toPosInt(req.params.id));
      if (!r) throw new HttpError(404, 'Request not found');
      if (r.status !== 'submitted') throw new HttpError(409, `This request is already ${r.status.replace('_', ' ')}`);
      if (r.requested_by === req.user.id && process.env.LOGISTICS_ALLOW_SELF_SERVICE !== 'true') throw new HttpError(403, 'You cannot reject your own request');
      db.prepare("UPDATE logistics_requests SET status = 'rejected', approved_by = ?, approved_at = datetime('now'), approver_remarks = ?, updated_at = datetime('now') WHERE id = ?").run(req.user.id, reason, r.id);
      audit(req.user, 'request', r.id, 'rejected', { reason });
      emit('request_rejected', {
        dedupe: String(r.id), entityType: 'request', entityId: r.id, type: 'warning', subject: `Request rejected – ${r.request_no}`,
        text: `Your request ${r.request_no} was rejected: ${reason}`, facts: [['Request', r.request_no], ['Rejected by', req.user.name], ['Status', 'REJECTED']],
        userIds: [r.requested_by], skipUserIds: [req.user.id],
      });
    }).immediate();
    res.json({ message: 'Request rejected' });
  } catch (error) {
    fail(res, error, 'Failed to reject request');
  }
});

// Cancel: the requester or a manager. Anything still earmarked is released.
router.post('/:id/cancel', (req, res) => {
  try {
    db.transaction(() => {
      const r = loadRequest(toPosInt(req.params.id));
      if (!r || !visible(req, r)) throw new HttpError(404, 'Request not found');
      if (!req.logistics.manager && r.requested_by !== req.user.id) throw new HttpError(403, 'Only the requester or a manager can cancel this request');
      if (!['submitted', 'approved', 'partially_dispatched'].includes(r.status)) throw new HttpError(409, `This request is already ${r.status.replace('_', ' ')}`);
      for (const res2 of db.prepare("SELECT * FROM logistics_reservations WHERE request_id = ? AND status = 'active'").all(r.id)) {
        addMovement({ itemId: res2.item_id, locationId: res2.location_id, bucket: 'reserved', delta: -res2.qty_open, type: 'reserve_release', requestId: r.id, txnRef: r.request_no, reference: r.request_no, note: 'Request cancelled', userId: req.user.id });
        db.prepare("UPDATE logistics_reservations SET qty_open = 0, status = 'released', closed_at = datetime('now') WHERE id = ?").run(res2.id);
      }
      db.prepare("UPDATE logistics_requests SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?").run(r.id);
      audit(req.user, 'request', r.id, 'cancelled', { reason: cleanStr(req.body?.reason, 300) });
    }).immediate();
    res.json({ message: 'Request cancelled' });
  } catch (error) {
    fail(res, error, 'Failed to cancel request');
  }
});

export default router;

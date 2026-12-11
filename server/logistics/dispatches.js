import express from 'express';
import QRCode from 'qrcode';
import db from '../database.js';
import { buildChallanPdf } from '../utils/logisticsChallan.js';
import {
  HttpError, fail, cleanStr, toPosInt, isDate, isEmail, q3, parseQty, nextNo, audit, runIdempotent,
  getLocation, assertActiveLocation, assertActiveItem, normaliseLines, addMovement, availableAt, balanceOf,
  canSeeDispatch, canApprove, homeLocation, managerIds, approverIds, receiverIds, requireManager,
} from './core.js';
import { emit } from './notify.js';

// Dispatches, returns and the receipts that close them.
//
// A dispatch and its receipt are separate events: the goods are "in transit" (counted at neither
// end) until the destination confirms what arrived. A receipt may be partial and there may be
// several of them; every quantity sent ends up classified as accepted, damaged, rejected,
// incorrect or missing — anything not yet classified is still in transit. Shortfalls are never
// discarded: they become discrepancies that stay open until a manager reconciles them.

const router = express.Router();

// The public address used in QR codes and acknowledgement links. In production it MUST come from
// configuration: falling back to the request's Host header would let anyone who can spoof that
// header put their own domain into a link we email to a customer.
export const baseUrl = (req) => {
  const configured = String(process.env.APP_BASE_URL || '').trim();
  if (configured) {
    if (!/^https?:\/\/[^\s/]+/i.test(configured)) throw new HttpError(500, 'APP_BASE_URL on the server is not a valid web address');
    return configured.replace(/\/$/, '');
  }
  if (process.env.NODE_ENV === 'production') {
    throw new HttpError(503, 'APP_BASE_URL is not configured on the server, so links and QR codes cannot be created. Ask an administrator to set it.');
  }
  return `${req.protocol}://${req.get('host')}`;
};

// ── Reads ────────────────────────────────────────────────────────────────────

const OUTSTANDING_SQL = '(ln.qty_sent - COALESCE(ln.qty_received, 0) - ln.qty_damaged - ln.qty_rejected - ln.qty_incorrect - ln.qty_missing)';

export const dispatchHeaderSql = `
  SELECT d.*, COALESCE(fl.name, d.from_name) AS from_location_name, COALESCE(tl.name, d.dest_name) AS to_location_name,
         cu.name AS created_by_name, ru.name AS received_by_name, au.name AS approved_by_name,
         (SELECT r.dispatch_no FROM logistics_dispatches r WHERE r.id = d.return_of_dispatch_id) AS return_of_dispatch_no,
         (SELECT q.request_no FROM logistics_requests q WHERE q.id = d.request_id) AS request_no,
         (SELECT COUNT(*) FROM logistics_dispatch_lines WHERE dispatch_id = d.id) AS line_count,
         (SELECT COALESCE(SUM(qty_sent), 0) FROM logistics_dispatch_lines WHERE dispatch_id = d.id) AS total_qty_sent,
         (SELECT COALESCE(SUM(qty_received), 0) FROM logistics_dispatch_lines WHERE dispatch_id = d.id) AS total_qty_received,
         (SELECT COALESCE(SUM(${OUTSTANDING_SQL}), 0) FROM logistics_dispatch_lines ln WHERE ln.dispatch_id = d.id) AS total_outstanding,
         (SELECT COUNT(*) FROM logistics_discrepancies x WHERE x.dispatch_id = d.id AND x.status = 'open') AS open_discrepancies,
         (SELECT COUNT(*) FROM logistics_receipts rc WHERE rc.dispatch_id = d.id) AS receipt_count,
         CASE WHEN d.status = 'in_transit' AND d.expected_delivery_date IS NOT NULL AND d.expected_delivery_date < date('now') THEN 1 ELSE 0 END AS is_overdue
  FROM logistics_dispatches d
  LEFT JOIN locations fl ON fl.id = d.from_location_id
  LEFT JOIN locations tl ON tl.id = d.to_location_id
  LEFT JOIN users cu ON cu.id = d.created_by
  LEFT JOIN users ru ON ru.id = d.received_by
  LEFT JOIN users au ON au.id = d.approved_by
`;

export const loadLines = (dispatchId) => db.prepare(`
  SELECT ln.id, ln.item_id, i.name AS item_name, i.unit, i.qty_decimals, ln.qty_sent, ln.qty_received,
         ln.qty_damaged, ln.qty_rejected, ln.qty_incorrect, ln.qty_missing, ${OUTSTANDING_SQL} AS qty_outstanding
  FROM logistics_dispatch_lines ln
  JOIN logistics_items i ON i.id = ln.item_id
  WHERE ln.dispatch_id = ?
  ORDER BY ln.id
`).all(dispatchId);

export const loadDispatch = (id) => {
  const header = db.prepare(`${dispatchHeaderSql} WHERE d.id = ?`).get(id);
  return header ? { ...header, lines: loadLines(id) } : null;
};

const loadVisible = (req, id) => {
  const d = loadDispatch(id);
  if (!d || !canSeeDispatch(req, d)) throw new HttpError(404, 'Dispatch not found');
  return d;
};

const queryDispatches = (req, q, limit, offset = 0) => {
  const where = [];
  const params = [];
  if (!req.logistics.manager && !req.logistics.auditor) {
    const home = homeLocation(req);
    where.push('(d.from_location_id = ? OR d.to_location_id = ?)');
    params.push(home, home);
  }
  if (['requested', 'rejected', 'in_transit', 'received', 'cancelled'].includes(q.status)) { where.push('d.status = ?'); params.push(q.status); }
  if (['dispatch', 'return'].includes(q.dispatch_type)) { where.push('d.dispatch_type = ?'); params.push(q.dispatch_type); }
  if (['location', 'customer', 'vendor', 'external'].includes(q.dest_type)) { where.push('d.dest_type = ?'); params.push(q.dest_type); }
  if (toPosInt(q.from_location_id)) { where.push('d.from_location_id = ?'); params.push(toPosInt(q.from_location_id)); }
  if (toPosInt(q.to_location_id)) { where.push('d.to_location_id = ?'); params.push(toPosInt(q.to_location_id)); }
  if (toPosInt(q.created_by)) { where.push('d.created_by = ?'); params.push(toPosInt(q.created_by)); }
  if (toPosInt(q.item_id)) {
    where.push('EXISTS (SELECT 1 FROM logistics_dispatch_lines x WHERE x.dispatch_id = d.id AND x.item_id = ?)');
    params.push(toPosInt(q.item_id));
  }
  // "Waiting for me": in transit towards my location.
  if (q.awaiting === '1') {
    where.push("d.status = 'in_transit'");
    if (!req.logistics.manager && !req.logistics.auditor) { where.push('d.to_location_id = ?'); params.push(homeLocation(req)); }
  }
  if (q.overdue === '1') where.push("d.status = 'in_transit' AND d.expected_delivery_date IS NOT NULL AND d.expected_delivery_date < date('now')");
  if (isDate(q.date_from)) { where.push('date(d.dispatched_at) >= ?'); params.push(q.date_from); }
  if (isDate(q.date_to)) { where.push('date(d.dispatched_at) <= ?'); params.push(q.date_to); }
  const text = cleanStr(q.q, 60);
  if (text) {
    where.push(`(d.dispatch_no LIKE ? OR d.transfer_no LIKE ? OR d.challan_no LIKE ? OR d.vehicle_no LIKE ? OR d.driver_name LIKE ?
                 OR d.transporter LIKE ? OR d.transport_ref LIKE ? OR d.dest_name LIKE ? OR d.dest_org LIKE ?
                 OR EXISTS (SELECT 1 FROM logistics_requests rq WHERE rq.id = d.request_id AND rq.request_no LIKE ?))`);
    for (let i = 0; i < 10; i += 1) params.push(`%${text}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) AS c FROM logistics_dispatches d ${whereSql}`).get(...params).c;
  const rows = db.prepare(`${dispatchHeaderSql} ${whereSql} ORDER BY d.id DESC LIMIT ${limit} OFFSET ${offset}`).all(...params);
  return { rows, total };
};
export { queryDispatches };

router.get('/', (req, res) => {
  try {
    const limit = Math.min(toPosInt(req.query.limit) || 500, 1000);
    const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
    const { rows, total } = queryDispatches(req, req.query, limit, offset);
    res.setHeader('X-Total-Count', String(total));
    res.json(rows);
  } catch (error) {
    fail(res, error, 'Failed to fetch dispatches');
  }
});

router.get('/:id', (req, res) => {
  try {
    res.json(loadVisible(req, req.params.id));
  } catch (error) {
    fail(res, error, 'Failed to fetch dispatch');
  }
});

// ── Challan and QR ───────────────────────────────────────────────────────────

const qrFor = (req, dispatchId) => QRCode.toBuffer(`${baseUrl(req)}/logistics/transfers/${dispatchId}`, { margin: 1, width: 240 });

router.get('/:id/challan', async (req, res) => {
  try {
    const dispatch = loadVisible(req, req.params.id);
    const pdf = await buildChallanPdf(dispatch, await qrFor(req, dispatch.id));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${dispatch.challan_no || dispatch.dispatch_no}.pdf"`);
    res.send(pdf);
  } catch (error) {
    fail(res, error, 'Failed to build challan');
  }
});

// The QR opens the AUTHENTICATED transfer screen, so scanning it grants nothing by itself.
router.get('/:id/qr.png', async (req, res) => {
  try {
    const dispatch = loadVisible(req, req.params.id);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(await qrFor(req, dispatch.id));
  } catch (error) {
    fail(res, error, 'Failed to build QR code');
  }
});

// ── Timeline (built from recorded rows, never from a hand-kept status log) ──

export const buildTimeline = (d) => {
  const ev = [];
  const name = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').get(id)?.name || null : null);
  const qtyText = (rows) => rows.map((r) => `${r.qty} ${r.unit} ${r.item_name}`).join(', ');

  if (d.request_id) {
    const rq = db.prepare('SELECT * FROM logistics_requests WHERE id = ?').get(d.request_id);
    if (rq) {
      ev.push({ at: rq.created_at, action: 'Material requested', by: name(rq.requested_by), remarks: rq.purpose, ref: rq.request_no });
      if (rq.approved_at) ev.push({ at: rq.approved_at, action: rq.status === 'rejected' ? 'Request rejected' : 'Request approved', by: name(rq.approved_by), remarks: rq.approver_remarks, ref: rq.request_no });
      const reserved = db.prepare(`SELECT m.qty_delta AS qty, m.created_at, i.name AS item_name, i.unit FROM logistics_movements m
        JOIN logistics_items i ON i.id = m.item_id WHERE m.request_id = ? AND m.bucket = 'reserved' AND m.qty_delta > 0 ORDER BY m.id`).all(rq.id);
      if (reserved.length) ev.push({ at: reserved[0].created_at, action: 'Stock reserved', by: name(rq.approved_by), quantity: qtyText(reserved), ref: rq.request_no });
    }
  }
  const lines = d.lines.map((l) => ({ qty: l.qty_sent, unit: l.unit, item_name: l.item_name }));
  if (d.dispatch_type === 'return' && d.approved_at) {
    ev.push({ at: d.created_at, action: 'Return requested', by: d.created_by_name, remarks: d.return_reason, quantity: qtyText(lines) });
    ev.push({ at: d.approved_at, action: d.status === 'rejected' ? 'Return rejected' : 'Return approved', by: d.approved_by_name, remarks: d.approver_remarks });
  } else if (d.dispatch_type === 'return' && d.status === 'requested') {
    ev.push({ at: d.created_at, action: 'Return requested — awaiting approval', by: d.created_by_name, remarks: d.return_reason, quantity: qtyText(lines) });
  } else if (d.status !== 'requested' && d.status !== 'rejected') {
    ev.push({ at: d.created_at, action: 'Dispatch prepared', by: d.created_by_name, ref: d.dispatch_no });
    ev.push({ at: d.dispatched_at, action: 'Material dispatched — in transit', by: d.created_by_name, quantity: qtyText(lines), remarks: d.remarks, ref: d.transfer_no || d.dispatch_no });
  }
  const receipts = db.prepare(`SELECT r.*, u.name AS user_name FROM logistics_receipts r LEFT JOIN users u ON u.id = r.received_by WHERE r.dispatch_id = ? ORDER BY r.id`).all(d.id);
  for (const r of receipts) {
    const rl = db.prepare(`SELECT rl.*, i.name AS item_name, i.unit FROM logistics_receipt_lines rl JOIN logistics_items i ON i.id = rl.item_id WHERE rl.receipt_id = ?`).all(r.id);
    const parts = rl.map((x) => {
      const bits = [`${x.qty_accepted} accepted`];
      if (x.qty_damaged) bits.push(`${x.qty_damaged} damaged`);
      if (x.qty_rejected) bits.push(`${x.qty_rejected} rejected`);
      if (x.qty_incorrect) bits.push(`${x.qty_incorrect} incorrect`);
      if (x.qty_missing) bits.push(`${x.qty_missing} missing`);
      return `${x.item_name}: ${bits.join(', ')}`;
    });
    ev.push({ at: r.received_at, action: `Receipt confirmed (${r.confirmation_no})`, by: r.user_name || r.receiver_name, quantity: parts.join(' · '), remarks: r.remarks, ref: r.confirmation_no });
  }
  for (const x of db.prepare(`SELECT x.*, i.name AS item_name, i.unit, u.name AS resolver FROM logistics_discrepancies x JOIN logistics_items i ON i.id = x.item_id LEFT JOIN users u ON u.id = x.resolved_by WHERE x.dispatch_id = ?`).all(d.id)) {
    if (x.status === 'resolved') ev.push({ at: x.resolved_at, action: `Discrepancy ${x.discrepancy_no} resolved: ${x.resolution.replace('_', ' ')}`, by: x.resolver, quantity: `${x.qty} ${x.unit} ${x.item_name} (${x.kind})`, remarks: x.resolution_note });
  }
  for (const a of db.prepare(`SELECT a.*, u.name AS by_name FROM logistics_attachments a LEFT JOIN users u ON u.id = a.uploaded_by
      WHERE (a.entity_type = 'dispatch' AND a.entity_id = ?) OR (a.entity_type = 'receipt' AND a.entity_id IN (SELECT id FROM logistics_receipts WHERE dispatch_id = ?))`).all(d.id, d.id)) {
    ev.push({ at: a.uploaded_at, action: `Document added: ${a.original_name}`, by: a.by_name, remarks: a.kind.replace('_', ' ') });
  }
  if (d.status === 'received') ev.push({ at: d.received_at, action: 'Transfer completed', by: d.received_by_name, remarks: d.open_discrepancies ? `${d.open_discrepancies} discrepancy(ies) still open` : null });
  if (d.status === 'cancelled') ev.push({ at: d.cancelled_at, action: 'Cancelled — stock returned to the source', by: name(d.cancelled_by), remarks: d.receive_remarks });
  return ev.filter((e) => e.at).sort((a, b) => String(a.at).localeCompare(String(b.at)));
};

router.get('/:id/timeline', (req, res) => {
  try {
    res.json(buildTimeline(loadVisible(req, req.params.id)));
  } catch (error) {
    fail(res, error, 'Failed to build the timeline');
  }
});

// ── Reservations tied to a request ──────────────────────────────────────────

const consumeReservation = (request, line, qty, userId, note) => {
  let left = qty;
  const rows = db.prepare("SELECT * FROM logistics_reservations WHERE request_line_id = ? AND status = 'active' ORDER BY id").all(line.id);
  for (const r of rows) {
    if (left <= 0) break;
    const take = Math.min(left, r.qty_open);
    addMovement({ itemId: line.item_id, locationId: r.location_id, bucket: 'reserved', delta: -take, type: 'reserve_release', requestId: request.id, reference: request.request_no, note, userId });
    const open = q3(r.qty_open - take);
    db.prepare("UPDATE logistics_reservations SET qty_open = ?, status = ?, closed_at = CASE WHEN ? = 0 THEN datetime('now') ELSE closed_at END WHERE id = ?")
      .run(open, open === 0 ? 'consumed' : 'active', open, r.id);
    left = q3(left - take);
  }
};

const refreshRequestStatus = (requestId) => {
  const lines = db.prepare('SELECT qty_approved, qty_dispatched FROM logistics_request_lines WHERE request_id = ? AND qty_approved > 0').all(requestId);
  const done = lines.length > 0 && lines.every((l) => l.qty_dispatched >= l.qty_approved);
  const any = lines.some((l) => l.qty_dispatched > 0);
  db.prepare("UPDATE logistics_requests SET status = ?, updated_at = datetime('now') WHERE id = ? AND status IN ('approved', 'partially_dispatched', 'fulfilled')")
    .run(done ? 'fulfilled' : any ? 'partially_dispatched' : 'approved', requestId);
};

// ── Create (dispatch or return) ─────────────────────────────────────────────

const EXTERNAL = ['customer', 'vendor', 'external'];

// Move the goods out of the source and into transit. Used at creation, and again when a
// requested return is approved.
const postOut = (dispatchId, dispatchNo, lines, fromId, userId, request) => {
  if (fromId) {
    const short = [];
    for (const l of lines) {
      const item = assertActiveItem(l.item_id);
      // Stock earmarked for THIS request is available to it; stock earmarked for others is not.
      const own = request ? Number(db.prepare("SELECT COALESCE(SUM(qty_open), 0) AS q FROM logistics_reservations WHERE request_id = ? AND item_id = ? AND status = 'active'").get(request.id, l.item_id).q) : 0;
      const have = q3(availableAt(l.item_id, fromId) + own);
      if (l.qty > have) short.push(`${item.name}: need ${l.qty}, only ${have} available`);
    }
    if (short.length) throw new HttpError(409, `Not enough stock — ${short.join('; ')}`);
  }
  const insertLine = db.prepare('INSERT INTO logistics_dispatch_lines (dispatch_id, item_id, qty_sent) VALUES (?, ?, ?)');
  for (const l of lines) {
    if (!db.prepare('SELECT 1 FROM logistics_dispatch_lines WHERE dispatch_id = ? AND item_id = ?').get(dispatchId, l.item_id)) insertLine.run(dispatchId, l.item_id, l.qty);
    if (request) {
      const rl = db.prepare('SELECT * FROM logistics_request_lines WHERE request_id = ? AND item_id = ?').get(request.id, l.item_id);
      consumeReservation(request, rl, l.qty, userId, `Used by ${dispatchNo}`);
    }
    if (fromId) addMovement({ itemId: l.item_id, locationId: fromId, delta: -l.qty, type: 'dispatch_out', dispatchId, txnRef: dispatchNo, reference: dispatchNo, userId });
  }
};

router.post('/', (req, res) => {
  try {
    const type = req.body?.type === 'return' ? 'return' : 'dispatch';
    const b = req.body || {};
    const manager = req.logistics.manager;
    const home = homeLocation(req);

    const out = runIdempotent(req, 'dispatch.create', () => {
      const lines = normaliseLines(b.lines);
      const fromId = toPosInt(b.from_location_id);
      const toId = toPosInt(b.to_location_id);
      const destType = EXTERNAL.includes(b.dest_type) ? b.dest_type : 'location';
      const sourceType = EXTERNAL.includes(b.source_type) ? b.source_type : 'location';

      // Who may create what.
      if (!manager) {
        if (type !== 'return') throw new HttpError(403, 'Only logistics managers can create dispatches');
        if (!home || fromId !== home) throw new HttpError(403, 'You can only send returns from your own location');
        if (destType !== 'location' || sourceType !== 'location') throw new HttpError(403, 'You can only return goods to a company location');
      }
      if (type === 'dispatch' && sourceType !== 'location') throw new HttpError(400, 'A dispatch must leave from a company location');
      if (sourceType === 'location' && !fromId) throw new HttpError(400, 'Choose where the goods are leaving from');
      if (sourceType !== 'location' && !cleanStr(b.from_name, 120)) throw new HttpError(400, 'Name the source (who the goods are coming back from)');
      if (destType === 'location' && !toId) throw new HttpError(400, 'Choose a destination');
      if (destType !== 'location' && !cleanStr(b.dest_name, 120)) throw new HttpError(400, 'Enter the recipient name');
      if (fromId && toId && fromId === toId) throw new HttpError(400, 'Source and destination must be different');
      if (sourceType !== 'location' && destType !== 'location') throw new HttpError(400, 'Either the source or the destination must be a company location');
      if (b.expected_delivery_date && !isDate(b.expected_delivery_date)) throw new HttpError(400, 'Expected delivery date is not valid');
      if (b.dest_email && !isEmail(b.dest_email)) throw new HttpError(400, 'Recipient email is not valid');

      const from = sourceType === 'location' ? assertActiveLocation(fromId, 'Source') : null;
      const to = destType === 'location' ? assertActiveLocation(toId, 'Destination') : null;

      let returnOf = null;
      if (type === 'return' && b.return_of_dispatch_id) {
        returnOf = db.prepare("SELECT id, dispatch_type FROM logistics_dispatches WHERE id = ?").get(toPosInt(b.return_of_dispatch_id));
        if (!returnOf || returnOf.dispatch_type !== 'dispatch') throw new HttpError(400, 'The dispatch you are returning against was not found');
      }

      // A dispatch raised against an approved request must match it, and uses its reservation.
      let request = null;
      if (b.request_id) {
        request = db.prepare('SELECT * FROM logistics_requests WHERE id = ?').get(toPosInt(b.request_id));
        if (!request || !['approved', 'partially_dispatched'].includes(request.status)) throw new HttpError(409, 'That request is not approved for dispatch');
        if (type !== 'dispatch') throw new HttpError(400, 'Only a dispatch can be raised against a request');
        if (fromId !== request.source_location_id || toId !== request.requesting_location_id) throw new HttpError(400, 'Source and destination must match the request');
        for (const l of lines) {
          const rl = db.prepare('SELECT * FROM logistics_request_lines WHERE request_id = ? AND item_id = ?').get(request.id, l.item_id);
          if (!rl) throw new HttpError(400, 'An item on this dispatch is not on the request');
          if (l.qty > q3(rl.qty_approved - rl.qty_dispatched)) throw new HttpError(409, `Only ${q3(rl.qty_approved - rl.qty_dispatched)} still approved for that item`);
        }
        if (request.requested_by === req.user.id && process.env.LOGISTICS_ALLOW_SELF_SERVICE !== 'true') {
          throw new HttpError(403, 'You cannot dispatch against your own request');
        }
      }

      // A return raised by a site waits for approval; nothing moves until then.
      const needsApproval = type === 'return' && !manager;
      const dispatchNo = nextNo(type === 'return' ? 'LGR' : 'LGD');
      const transferNo = nextNo('TRF', 5);
      const challanNo = cleanStr(b.challan_no, 40) || nextNo('DC');
      const status = needsApproval ? 'requested' : 'in_transit';

      const result = db.prepare(`
        INSERT INTO logistics_dispatches
          (dispatch_no, transfer_no, dispatch_type, return_of_dispatch_id, return_reason, request_id,
           from_location_id, to_location_id, source_type, from_name, dest_type, dest_name, dest_org, dest_contact, dest_phone, dest_email, dest_address,
           status, vehicle_no, driver_name, transporter, transport_ref, challan_no, expected_delivery_date, remarks, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        dispatchNo, transferNo, type, returnOf?.id ?? null, cleanStr(b.return_reason, 40), request?.id ?? null,
        fromId || null, toId || null, sourceType, cleanStr(b.from_name, 120), destType, cleanStr(b.dest_name, 120), cleanStr(b.dest_org, 120),
        cleanStr(b.dest_contact, 120), cleanStr(b.dest_phone, 40), cleanStr(b.dest_email, 120), cleanStr(b.dest_address, 300),
        status, cleanStr(b.vehicle_no, 40), cleanStr(b.driver_name, 80), cleanStr(b.transporter, 80), cleanStr(b.transport_ref, 80),
        challanNo, b.expected_delivery_date || null, cleanStr(b.remarks, 300), req.user.id,
      );
      const id = Number(result.lastInsertRowid);

      if (needsApproval) {
        const insertLine = db.prepare('INSERT INTO logistics_dispatch_lines (dispatch_id, item_id, qty_sent) VALUES (?, ?, ?)');
        for (const l of lines) {
          // Fail early if the site does not hold what it wants to send back.
          const item = assertActiveItem(l.item_id);
          if (l.qty > availableAt(l.item_id, fromId)) throw new HttpError(409, `Only ${availableAt(l.item_id, fromId)} ${item.unit} of "${item.name}" available at your location`);
          insertLine.run(id, l.item_id, l.qty);
        }
      } else {
        postOut(id, dispatchNo, lines, fromId, req.user.id, request);
        if (request) {
          for (const l of lines) db.prepare('UPDATE logistics_request_lines SET qty_dispatched = qty_dispatched + ? WHERE request_id = ? AND item_id = ?').run(l.qty, request.id, l.item_id);
          refreshRequestStatus(request.id);
        }
      }
      audit(req.user, 'dispatch', id, needsApproval ? 'return_requested' : 'created', { dispatch_no: dispatchNo, transfer_no: transferNo, type, lines });

      const totalQty = lines.reduce((s, l) => q3(s + l.qty), 0);
      const label = type === 'return' ? 'Return' : 'Dispatch';
      const destName = to?.name || cleanStr(b.dest_name, 120);
      const facts = [['Transfer ID', transferNo], ['Quantity', totalQty], ['From', from?.name || cleanStr(b.from_name, 120)], ['To', destName],
        ['Dispatch date', new Date().toISOString().slice(0, 10)], ['Expected delivery', b.expected_delivery_date || '—'], ['Status', needsApproval ? 'AWAITING APPROVAL' : 'IN TRANSIT']];
      const itemSummary = lines.map((l) => `${l.qty} ${db.prepare('SELECT name FROM logistics_items WHERE id = ?').get(l.item_id).name}`).join(', ');
      if (needsApproval) {
        emit('return_requested', {
          dedupe: String(id), entityType: 'dispatch', entityId: id, subject: `Return requested – ${transferNo}`,
          text: `${from.name} wants to return ${itemSummary} to ${destName}. Approval needed.`, facts,
          userIds: [...managerIds(), ...approverIds()], skipUserIds: [req.user.id],
        });
      } else {
        emit('dispatch_created', {
          dedupe: String(id), entityType: 'dispatch', entityId: id, subject: `Material Dispatch – ${transferNo}`,
          text: `${itemSummary} dispatched from ${from?.name || cleanStr(b.from_name, 120)} to ${destName}.\nAction required: confirm physical receipt.`, facts,
          userIds: [...receiverIds(toId), ...(request ? [request.requested_by] : []), ...(type === 'return' ? managerIds() : [])], skipUserIds: [req.user.id],
        });
      }
      return { body: { id, dispatch_no: dispatchNo, transfer_no: transferNo, challan_no: challanNo, status, message: needsApproval ? `Return ${dispatchNo} sent for approval` : `${label} ${dispatchNo} created` } };
    });
    res.status(out.status).json(out.body);
  } catch (error) {
    fail(res, error, 'Failed to create dispatch');
  }
});

// ── Approve / reject a requested return ─────────────────────────────────────

router.post('/:id/approve', (req, res) => {
  try {
    if (!canApprove(req)) throw new HttpError(403, 'Only an approver or manager can approve a return');
    const out = runIdempotent(req, 'dispatch.approve', () => {
      const d = db.prepare('SELECT * FROM logistics_dispatches WHERE id = ?').get(toPosInt(req.params.id));
      if (!d || d.dispatch_type !== 'return') throw new HttpError(404, 'Return not found');
      if (d.status !== 'requested') throw new HttpError(409, `This return is already ${d.status.replace('_', ' ')}`);
      if (d.created_by === req.user.id && process.env.LOGISTICS_ALLOW_SELF_SERVICE !== 'true') throw new HttpError(403, 'You cannot approve a return you raised yourself');
      const lines = db.prepare('SELECT item_id, qty_sent AS qty FROM logistics_dispatch_lines WHERE dispatch_id = ?').all(d.id);
      // Lines already exist (written when it was requested); only the ledger moves now.
      for (const l of lines) {
        const item = assertActiveItem(l.item_id);
        if (d.from_location_id && l.qty > availableAt(l.item_id, d.from_location_id)) throw new HttpError(409, `Not enough "${item.name}" at the source any more`);
        if (d.from_location_id) addMovement({ itemId: l.item_id, locationId: d.from_location_id, delta: -l.qty, type: 'dispatch_out', dispatchId: d.id, txnRef: d.dispatch_no, reference: d.dispatch_no, userId: req.user.id });
      }
      db.prepare("UPDATE logistics_dispatches SET status = 'in_transit', approved_by = ?, approved_at = datetime('now'), approver_remarks = ?, dispatched_at = datetime('now') WHERE id = ?")
        .run(req.user.id, cleanStr(req.body?.remarks, 300), d.id);
      audit(req.user, 'dispatch', d.id, 'return_approved');
      emit('return_approved', {
        dedupe: String(d.id), entityType: 'dispatch', entityId: d.id, subject: `Return approved – ${d.transfer_no}`,
        text: `Return ${d.dispatch_no} was approved and is now in transit.`, facts: [['Transfer ID', d.transfer_no], ['Status', 'IN TRANSIT']],
        userIds: [d.created_by, ...receiverIds(d.to_location_id)], skipUserIds: [req.user.id], type: 'success',
      });
      return { body: { message: 'Return approved and dispatched' } };
    });
    res.status(out.status).json(out.body);
  } catch (error) {
    fail(res, error, 'Failed to approve return');
  }
});

router.post('/:id/reject', (req, res) => {
  try {
    if (!canApprove(req)) throw new HttpError(403, 'Only an approver or manager can reject a return');
    const reason = cleanStr(req.body?.remarks, 300);
    if (!reason) throw new HttpError(400, 'A reason is required to reject');
    db.transaction(() => {
      const d = db.prepare('SELECT * FROM logistics_dispatches WHERE id = ?').get(toPosInt(req.params.id));
      if (!d || d.dispatch_type !== 'return') throw new HttpError(404, 'Return not found');
      if (d.status !== 'requested') throw new HttpError(409, `This return is already ${d.status.replace('_', ' ')}`);
      db.prepare("UPDATE logistics_dispatches SET status = 'rejected', approved_by = ?, approved_at = datetime('now'), approver_remarks = ? WHERE id = ?").run(req.user.id, reason, d.id);
      audit(req.user, 'dispatch', d.id, 'return_rejected', { reason });
      emit('return_approved', {
        dedupe: `rej-${d.id}`, entityType: 'dispatch', entityId: d.id, subject: `Return rejected – ${d.transfer_no}`,
        text: `Return ${d.dispatch_no} was rejected: ${reason}`, facts: [['Transfer ID', d.transfer_no], ['Status', 'REJECTED']],
        userIds: [d.created_by], skipUserIds: [req.user.id], type: 'warning',
      });
    }).immediate();
    res.json({ message: 'Return rejected' });
  } catch (error) {
    fail(res, error, 'Failed to reject return');
  }
});

// ── Receipt confirmation ────────────────────────────────────────────────────

const KINDS = ['damaged', 'rejected', 'incorrect', 'missing'];

// Posts ONE confirmation against a dispatch. Several may be posted while goods trickle in.
// Must run inside a transaction. `actor`: { userId, name, external }.
export const postReceipt = (dispatchId, body, actor) => {
  const d = db.prepare('SELECT * FROM logistics_dispatches WHERE id = ?').get(dispatchId);
  if (!d) throw new HttpError(404, 'Dispatch not found');
  if (d.status !== 'in_transit') throw new HttpError(409, `This dispatch is already ${d.status.replace('_', ' ')}`);

  const lines = db.prepare('SELECT * FROM logistics_dispatch_lines WHERE dispatch_id = ? ORDER BY id').all(d.id);
  const given = new Map((Array.isArray(body?.lines) ? body.lines : []).map((r) => [Number(r?.line_id), r]));
  for (const id of given.keys()) if (!lines.some((l) => l.id === id)) throw new HttpError(400, 'A line on the form does not belong to this dispatch');

  const remarks = cleanStr(body?.remarks, 300);
  const posted = [];
  let issues = 0;

  for (const line of lines) {
    const item = db.prepare('SELECT * FROM logistics_items WHERE id = ?').get(line.item_id);
    const outstanding = q3(line.qty_sent - (line.qty_received || 0) - line.qty_damaged - line.qty_rejected - line.qty_incorrect - line.qty_missing);
    const row = given.get(line.id) || {};
    // "Full receipt" accepts everything still outstanding on lines the form did not itemise.
    const accepted = parseQty(row.accepted ?? row.qty_received ?? (body?.full && !given.has(line.id) ? outstanding : 0), item, { label: 'Accepted quantity', allowZero: true });
    const parts = { accepted };
    for (const k of KINDS) parts[k] = parseQty(row[k], item, { label: `${k[0].toUpperCase()}${k.slice(1)} quantity`, allowZero: true });
    const total = q3(Object.values(parts).reduce((s, n) => s + n, 0));
    if (total > outstanding) {
      throw new HttpError(409, `"${item.name}": you entered ${total}, but only ${outstanding} is still outstanding on this dispatch`);
    }
    if (total > 0) {
      for (const k of KINDS) issues += parts[k];
      posted.push({ line, item, parts, total });
    }
  }
  if (!posted.length) throw new HttpError(400, 'Enter at least one quantity to confirm');
  if (issues > 0 && !remarks) throw new HttpError(400, 'Please add a remark explaining the damaged, rejected, incorrect or missing quantity');

  const confirmationNo = nextNo('CNF');
  const receipt = db.prepare('INSERT INTO logistics_receipts (confirmation_no, dispatch_id, received_by, receiver_name, source, remarks) VALUES (?, ?, ?, ?, ?, ?)')
    .run(confirmationNo, d.id, actor.userId ?? null, actor.name || null, actor.external ? 'external' : 'user', remarks);
  const receiptId = Number(receipt.lastInsertRowid);
  const at = d.to_location_id; // null when the goods left the company

  for (const { line, item, parts } of posted) {
    db.prepare(`INSERT INTO logistics_receipt_lines (receipt_id, dispatch_line_id, item_id, qty_accepted, qty_damaged, qty_rejected, qty_incorrect, qty_missing)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(receiptId, line.id, item.id, parts.accepted, parts.damaged, parts.rejected, parts.incorrect, parts.missing);
    db.prepare(`UPDATE logistics_dispatch_lines SET qty_received = COALESCE(qty_received, 0) + ?, qty_damaged = qty_damaged + ?, qty_rejected = qty_rejected + ?,
                qty_incorrect = qty_incorrect + ?, qty_missing = qty_missing + ? WHERE id = ?`)
      .run(parts.accepted, parts.damaged, parts.rejected, parts.incorrect, parts.missing, line.id);

    if (at && parts.accepted > 0) {
      addMovement({ itemId: item.id, locationId: at, delta: parts.accepted, type: 'dispatch_in', dispatchId: d.id, receiptId, txnRef: confirmationNo, reference: d.dispatch_no, userId: actor.userId });
    }
    for (const k of KINDS) {
      if (parts[k] <= 0) continue;
      const dno = nextNo('DSC');
      const dres = db.prepare(`INSERT INTO logistics_discrepancies (discrepancy_no, kind, item_id, qty, location_id, dispatch_id, dispatch_line_id, receipt_id, note, created_by)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(dno, k, item.id, parts[k], at, d.id, line.id, receiptId, remarks, actor.userId ?? null);
      // Damaged, rejected and incorrect goods ARE there, but must never be used: quarantine.
      // Missing goods are not there at all, so they only exist as a discrepancy.
      if (at && k !== 'missing') {
        addMovement({ itemId: item.id, locationId: at, bucket: 'quarantine', delta: parts[k], type: 'quarantine_in', dispatchId: d.id, receiptId,
          discrepancyId: Number(dres.lastInsertRowid), txnRef: confirmationNo, reference: d.dispatch_no, note: `${k} on receipt`, userId: actor.userId });
      }
    }
  }

  const left = Number(db.prepare(`SELECT COALESCE(SUM(${OUTSTANDING_SQL}), 0) AS q FROM logistics_dispatch_lines ln WHERE ln.dispatch_id = ?`).get(d.id).q);
  const complete = q3(left) === 0;
  if (complete) {
    db.prepare("UPDATE logistics_dispatches SET status = 'received', received_at = datetime('now'), delivered_at = datetime('now'), received_by = ?, receive_remarks = ? WHERE id = ?")
      .run(actor.userId ?? null, remarks, d.id);
  }
  audit({ id: actor.userId, name: actor.name }, 'dispatch', d.id, 'receipt_confirmed', { confirmation_no: confirmationNo, complete, issues });

  // Tell the right people, in the right words.
  const sums = posted.reduce((a, p) => ({ ok: q3(a.ok + p.parts.accepted), bad: q3(a.bad + p.total - p.parts.accepted) }), { ok: 0, bad: 0 });
  const where = db.prepare('SELECT name FROM locations WHERE id = ?').get(at)?.name || d.dest_name || 'The destination';
  const what = posted.map((p) => `${p.total} ${p.item.name}`).join(', ');
  const isReturn = d.dispatch_type === 'return';
  const eventType = isReturn && complete && !issues ? 'return_received' : issues > 0 ? 'receipt_discrepancy' : complete ? 'receipt_confirmed' : 'receipt_partial';
  const request = d.request_id ? db.prepare('SELECT requested_by FROM logistics_requests WHERE id = ?').get(d.request_id) : null;
  const subject = issues > 0 ? `Shortage / damage reported – ${d.transfer_no}` : complete ? `Material Received – ${d.transfer_no}` : `Partial receipt – ${d.transfer_no}`;
  emit(eventType, {
    dedupe: String(receiptId), entityType: 'dispatch', entityId: d.id, type: issues > 0 ? 'warning' : 'success', subject,
    text: `${where} confirmed ${complete ? 'receipt' : 'part of the delivery'} of ${what}.${issues > 0 ? ` ${sums.bad} unit(s) were damaged, rejected, incorrect or missing. ${remarks || ''}` : ''}`.trim(),
    facts: [['Transfer ID', d.transfer_no || d.dispatch_no], ['Confirmation', confirmationNo], ['Received quantity', sums.ok], ['Problem quantity', sums.bad],
      ['Outstanding', q3(left)], ['Received by', actor.name || '—'], ['Received at', new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC'], ['Status', complete ? 'COMPLETED' : 'PARTIALLY RECEIVED']],
    userIds: [d.created_by, request?.requested_by, ...(issues > 0 || isReturn ? managerIds() : [])], skipUserIds: actor.userId ? [actor.userId] : [],
  });
  return { receiptId, confirmationNo, complete, outstanding: q3(left), issues };
};

router.post('/:id/receive', (req, res) => {
  try {
    const id = toPosInt(req.params.id);
    const out = runIdempotent(req, 'dispatch.receive', () => {
      const d = db.prepare('SELECT * FROM logistics_dispatches WHERE id = ?').get(id);
      if (!d || !canSeeDispatch(req, d)) throw new HttpError(404, 'Dispatch not found');
      const home = homeLocation(req);
      const mayReceive = req.logistics.manager || (req.logistics.receiverLocationId && d.to_location_id === req.logistics.receiverLocationId && home === d.to_location_id);
      if (!mayReceive) throw new HttpError(403, 'Only the receiving location can confirm this delivery');
      const r = postReceipt(id, req.body, { userId: req.user.id, name: req.user.name });
      return {
        body: { message: r.complete ? 'Dispatch marked as received' : `Partial receipt recorded — ${r.outstanding} still outstanding`, ...r },
      };
    });
    res.status(out.status).json(out.body);
  } catch (error) {
    fail(res, error, 'Failed to receive dispatch');
  }
});

router.get('/:id/receipts', (req, res) => {
  try {
    const d = loadVisible(req, req.params.id);
    const receipts = db.prepare(`SELECT r.*, u.name AS received_by_name FROM logistics_receipts r LEFT JOIN users u ON u.id = r.received_by WHERE r.dispatch_id = ? ORDER BY r.id`).all(d.id);
    res.json(receipts.map((r) => ({
      ...r,
      lines: db.prepare('SELECT rl.*, i.name AS item_name, i.unit FROM logistics_receipt_lines rl JOIN logistics_items i ON i.id = rl.item_id WHERE rl.receipt_id = ?').all(r.id),
    })));
  } catch (error) {
    fail(res, error, 'Failed to fetch receipts');
  }
});

// ── Cancel (only while nothing has been confirmed) ──────────────────────────

router.post('/:id/cancel', (req, res) => {
  try {
    const reason = cleanStr(req.body?.reason, 300);
    if (!reason) throw new HttpError(400, 'A reason is required to cancel');
    db.transaction(() => {
      const d = db.prepare('SELECT * FROM logistics_dispatches WHERE id = ?').get(toPosInt(req.params.id));
      if (!d || !canSeeDispatch(req, d)) throw new HttpError(404, 'Dispatch not found');
      if (!req.logistics.manager && d.created_by !== req.user.id) throw new HttpError(403, 'You can only cancel a return you created');
      if (!['in_transit', 'requested'].includes(d.status)) throw new HttpError(409, `This dispatch is already ${d.status.replace('_', ' ')}`);
      const lines = db.prepare('SELECT * FROM logistics_dispatch_lines WHERE dispatch_id = ?').all(d.id);
      if (d.status === 'in_transit' && lines.some((l) => (l.qty_received || 0) + l.qty_damaged + l.qty_rejected + l.qty_incorrect + l.qty_missing > 0)) {
        throw new HttpError(409, 'Part of this delivery has already been confirmed, so it can no longer be cancelled. Return the goods instead.');
      }
      if (d.status === 'in_transit') {
        const request = d.request_id ? db.prepare('SELECT * FROM logistics_requests WHERE id = ?').get(d.request_id) : null;
        for (const l of lines) {
          if (d.from_location_id) addMovement({ itemId: l.item_id, locationId: d.from_location_id, delta: l.qty_sent, type: 'dispatch_cancel', dispatchId: d.id, txnRef: d.dispatch_no, reference: d.dispatch_no, note: reason, userId: req.user.id });
          if (request && ['approved', 'partially_dispatched', 'fulfilled'].includes(request.status)) {
            // The approved quantity is owed to the requester again: earmark it afresh.
            const rl = db.prepare('SELECT * FROM logistics_request_lines WHERE request_id = ? AND item_id = ?').get(request.id, l.item_id);
            db.prepare('UPDATE logistics_request_lines SET qty_dispatched = MAX(0, qty_dispatched - ?) WHERE id = ?').run(l.qty_sent, rl.id);
            db.prepare("INSERT INTO logistics_reservations (request_id, request_line_id, item_id, location_id, qty, qty_open, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)")
              .run(request.id, rl.id, l.item_id, request.source_location_id, l.qty_sent, l.qty_sent, req.user.id);
            addMovement({ itemId: l.item_id, locationId: request.source_location_id, bucket: 'reserved', delta: l.qty_sent, type: 'reserve', requestId: request.id, reference: request.request_no, note: `Re-reserved after ${d.dispatch_no} was cancelled`, userId: req.user.id });
          }
        }
        if (request) refreshRequestStatus(request.id);
      }
      db.prepare("UPDATE logistics_dispatches SET status = 'cancelled', cancelled_at = datetime('now'), cancelled_by = ?, receive_remarks = ? WHERE id = ?").run(req.user.id, reason, d.id);
      audit(req.user, 'dispatch', d.id, 'cancelled', { reason });
    }).immediate();
    res.json({ message: 'Cancelled and stock returned to the source' });
  } catch (error) {
    fail(res, error, 'Failed to cancel dispatch');
  }
});

export default router;

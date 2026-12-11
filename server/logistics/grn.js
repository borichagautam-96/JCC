import express from 'express';
import db from '../database.js';
import {
  HttpError, fail, cleanStr, toPosInt, isDate, q3, parseQty, nextNo, audit, runIdempotent,
  assertActiveLocation, getItem, assertActiveItem, addMovement, requireManager, requireStaffRead, managerIds,
} from './core.js';
import { emit } from './notify.js';

// Incoming material and goods receipt (GRN).
//
//   Incoming  = what we ORDERED and expect (vendor, PO, items, quantities). No stock effect.
//   GRN       = what physically ARRIVED and was checked. Only the ACCEPTED quantity becomes usable
//               stock. Damaged goods go to quarantine (and open a discrepancy); rejected goods are
//               recorded on the GRN but never enter stock.
// Vendors and purchase orders are read from the existing master tables, never duplicated.

const router = express.Router();

// ── Lookups into existing masters ───────────────────────────────────────────

router.get('/vendors', requireStaffRead, (req, res) => {
  try {
    const q = `%${cleanStr(req.query.q, 60) || ''}%`;
    res.json(db.prepare('SELECT id, vendor_code, vendor_name FROM vendors WHERE vendor_name LIKE ? OR vendor_code LIKE ? ORDER BY vendor_name LIMIT 25').all(q, q));
  } catch (error) {
    fail(res, error, 'Failed to search vendors');
  }
});

router.get('/purchase-orders', requireStaffRead, (req, res) => {
  try {
    const q = `%${cleanStr(req.query.q, 60) || ''}%`;
    res.json(db.prepare("SELECT id, po_number, vendor_name, description FROM purchase_orders WHERE po_number LIKE ? OR vendor_name LIKE ? ORDER BY id DESC LIMIT 25").all(q, q));
  } catch (error) {
    fail(res, error, 'Failed to search purchase orders');
  }
});

const resolveVendor = (b) => {
  const id = toPosInt(b.vendor_id);
  if (id) {
    const v = db.prepare('SELECT id, vendor_name FROM vendors WHERE id = ?').get(id);
    if (!v) throw new HttpError(400, 'Vendor not found');
    return { vendor_id: v.id, vendor_name: v.vendor_name };
  }
  const name = cleanStr(b.vendor_name, 120);
  if (!name) throw new HttpError(400, 'Vendor is required');
  const match = db.prepare('SELECT id, vendor_name FROM vendors WHERE vendor_name = ? COLLATE NOCASE').get(name);
  return match ? { vendor_id: match.id, vendor_name: match.vendor_name } : { vendor_id: null, vendor_name: name };
};

// ── Incoming (expected) ─────────────────────────────────────────────────────

const loadIncoming = (id) => {
  const h = db.prepare('SELECT * FROM logistics_incoming WHERE id = ?').get(id);
  if (!h) return null;
  const lines = db.prepare(`SELECT l.*, i.name AS item_name, i.unit, i.qty_decimals, (l.qty_ordered - l.qty_received) AS qty_pending
    FROM logistics_incoming_lines l JOIN logistics_items i ON i.id = l.item_id WHERE l.incoming_id = ? ORDER BY l.id`).all(id);
  return { ...h, lines };
};

router.get('/incoming', requireStaffRead, (req, res) => {
  try {
    const where = req.query.open === '1' ? "WHERE s.status IN ('open', 'partial')" : '';
    res.json(db.prepare(`
      SELECT s.*, (SELECT COALESCE(SUM(qty_ordered), 0) FROM logistics_incoming_lines WHERE incoming_id = s.id) AS total_ordered,
             (SELECT COALESCE(SUM(qty_received), 0) FROM logistics_incoming_lines WHERE incoming_id = s.id) AS total_received,
             CASE WHEN s.status IN ('open', 'partial') AND s.expected_date IS NOT NULL AND s.expected_date < date('now') THEN 1 ELSE 0 END AS is_overdue
      FROM logistics_incoming s ${where} ORDER BY s.id DESC LIMIT 300`).all());
  } catch (error) {
    fail(res, error, 'Failed to fetch incoming orders');
  }
});

router.get('/incoming/:id', requireStaffRead, (req, res) => {
  try {
    const x = loadIncoming(toPosInt(req.params.id));
    if (!x) throw new HttpError(404, 'Order not found');
    res.json(x);
  } catch (error) {
    fail(res, error, 'Failed to fetch order');
  }
});

router.post('/incoming', requireManager, (req, res) => {
  try {
    const b = req.body || {};
    const out = runIdempotent(req, 'incoming.create', () => {
      const vendor = resolveVendor(b);
      if (b.expected_date && !isDate(b.expected_date)) throw new HttpError(400, 'Expected delivery date is not valid');
      if (!Array.isArray(b.lines) || !b.lines.length) throw new HttpError(400, 'Add at least one item');
      const refNo = nextNo('INC');
      const id = Number(db.prepare('INSERT INTO logistics_incoming (ref_no, vendor_id, vendor_name, po_number, expected_date, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(refNo, vendor.vendor_id, vendor.vendor_name, cleanStr(b.po_number, 60), b.expected_date || null, cleanStr(b.notes, 300), req.user.id).lastInsertRowid);
      const seen = new Set();
      for (const l of b.lines) {
        const item = assertActiveItem(toPosInt(l?.item_id));
        if (seen.has(item.id)) throw new HttpError(400, `"${item.name}" is listed twice`);
        seen.add(item.id);
        db.prepare('INSERT INTO logistics_incoming_lines (incoming_id, item_id, qty_ordered) VALUES (?, ?, ?)').run(id, item.id, parseQty(l.qty_ordered, item, { label: 'Ordered quantity' }));
      }
      audit(req.user, 'incoming', id, 'created', { ref_no: refNo });
      return { body: { id, ref_no: refNo, message: `Expected delivery ${refNo} recorded` } };
    });
    res.status(out.status).json(out.body);
  } catch (error) {
    fail(res, error, 'Failed to record the order');
  }
});

router.post('/incoming/:id/cancel', requireManager, (req, res) => {
  try {
    const r = db.prepare("UPDATE logistics_incoming SET status = 'cancelled' WHERE id = ? AND status IN ('open', 'partial')").run(toPosInt(req.params.id));
    if (!r.changes) throw new HttpError(409, 'That order cannot be cancelled');
    audit(req.user, 'incoming', toPosInt(req.params.id), 'cancelled');
    res.json({ message: 'Order cancelled' });
  } catch (error) {
    fail(res, error, 'Failed to cancel the order');
  }
});

// ── GRN ─────────────────────────────────────────────────────────────────────

const loadGrn = (id) => {
  const h = db.prepare(`SELECT g.*, l.name AS location_name, u.name AS received_by_name, c.name AS created_by_name,
    (SELECT ref_no FROM logistics_incoming WHERE id = g.incoming_id) AS incoming_ref
    FROM logistics_grn g JOIN locations l ON l.id = g.location_id LEFT JOIN users u ON u.id = g.received_by LEFT JOIN users c ON c.id = g.created_by WHERE g.id = ?`).get(id);
  if (!h) return null;
  const lines = db.prepare(`SELECT l.*, i.name AS item_name, i.unit FROM logistics_grn_lines l JOIN logistics_items i ON i.id = l.item_id WHERE l.grn_id = ? ORDER BY l.id`).all(id);
  return { ...h, lines };
};

router.get('/', requireStaffRead, (req, res) => {
  try {
    const where = [];
    const params = [];
    if (toPosInt(req.query.location_id)) { where.push('g.location_id = ?'); params.push(toPosInt(req.query.location_id)); }
    if (isDate(req.query.date_from)) { where.push('g.received_date >= ?'); params.push(req.query.date_from); }
    if (isDate(req.query.date_to)) { where.push('g.received_date <= ?'); params.push(req.query.date_to); }
    const text = cleanStr(req.query.q, 60);
    if (text) { where.push('(g.grn_no LIKE ? OR g.vendor_name LIKE ? OR g.po_number LIKE ? OR g.invoice_no LIKE ? OR g.challan_no LIKE ?)'); for (let i = 0; i < 5; i += 1) params.push(`%${text}%`); }
    res.json(db.prepare(`
      SELECT g.*, l.name AS location_name, u.name AS received_by_name,
             (SELECT COALESCE(SUM(qty_received), 0) FROM logistics_grn_lines WHERE grn_id = g.id) AS total_received,
             (SELECT COALESCE(SUM(qty_accepted), 0) FROM logistics_grn_lines WHERE grn_id = g.id) AS total_accepted,
             (SELECT COALESCE(SUM(qty_rejected + qty_damaged), 0) FROM logistics_grn_lines WHERE grn_id = g.id) AS total_problem
      FROM logistics_grn g JOIN locations l ON l.id = g.location_id LEFT JOIN users u ON u.id = g.received_by
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY g.id DESC LIMIT 500`).all(...params));
  } catch (error) {
    fail(res, error, 'Failed to fetch goods receipts');
  }
});

router.get('/:id', requireStaffRead, (req, res) => {
  try {
    const g = loadGrn(toPosInt(req.params.id));
    if (!g) throw new HttpError(404, 'GRN not found');
    res.json(g);
  } catch (error) {
    fail(res, error, 'Failed to fetch GRN');
  }
});

router.post('/', requireManager, (req, res) => {
  try {
    const b = req.body || {};
    const out = runIdempotent(req, 'grn.create', () => {
      const loc = assertActiveLocation(toPosInt(b.location_id), 'Receiving');
      const vendor = resolveVendor(b);
      const receivedDate = isDate(b.received_date) ? b.received_date : new Date().toISOString().slice(0, 10);
      if (receivedDate > new Date().toISOString().slice(0, 10)) throw new HttpError(400, 'The received date cannot be in the future');
      const invoiceNo = cleanStr(b.invoice_no, 60);
      if (invoiceNo && db.prepare('SELECT 1 FROM logistics_grn WHERE vendor_name = ? COLLATE NOCASE AND invoice_no = ?').get(vendor.vendor_name, invoiceNo)) {
        throw new HttpError(409, `A GRN for ${vendor.vendor_name} invoice ${invoiceNo} already exists — this looks like a duplicate`);
      }
      if (!Array.isArray(b.lines) || !b.lines.length) throw new HttpError(400, 'Add at least one item');

      let incoming = null;
      if (b.incoming_id) {
        incoming = loadIncoming(toPosInt(b.incoming_id));
        if (!incoming || !['open', 'partial'].includes(incoming.status)) throw new HttpError(409, 'That expected delivery is not open');
      }

      const lines = [];
      const seen = new Set();
      for (const l of b.lines) {
        const item = assertActiveItem(toPosInt(l?.item_id));
        if (seen.has(item.id)) throw new HttpError(400, `"${item.name}" is listed twice`);
        seen.add(item.id);
        const received = parseQty(l.qty_received, item, { label: 'Received quantity' });
        const rejected = parseQty(l.qty_rejected, item, { label: 'Rejected quantity', allowZero: true });
        const damaged = parseQty(l.qty_damaged, item, { label: 'Damaged quantity', allowZero: true });
        // Accepted defaults to whatever is left after rejects and damage.
        const accepted = l.qty_accepted === undefined || l.qty_accepted === '' ? q3(received - rejected - damaged) : parseQty(l.qty_accepted, item, { label: 'Accepted quantity', allowZero: true });
        if (q3(accepted + rejected + damaged) !== received) throw new HttpError(400, `"${item.name}": accepted + rejected + damaged must equal the quantity received (${received})`);
        let ordered = null;
        if (incoming) {
          const il = incoming.lines.find((x) => x.item_id === item.id);
          if (!il) throw new HttpError(400, `"${item.name}" is not on that expected delivery`);
          ordered = il.qty_ordered;
          if (received > il.qty_pending && !b.allow_over) throw new HttpError(409, `"${item.name}": ${received} received, but only ${il.qty_pending} was still expected`);
        } else if (l.qty_ordered !== undefined && l.qty_ordered !== '') {
          ordered = parseQty(l.qty_ordered, item, { label: 'Ordered quantity' });
        }
        lines.push({ item, ordered, received, accepted, rejected, damaged });
      }

      const grnNo = nextNo('GRN');
      const id = Number(db.prepare(`
        INSERT INTO logistics_grn (grn_no, location_id, incoming_id, vendor_id, vendor_name, po_number, invoice_no, challan_no, received_date, received_by, remarks, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(grnNo, loc.id, incoming?.id ?? null, vendor.vendor_id, vendor.vendor_name,
        cleanStr(b.po_number, 60) || incoming?.po_number || null, invoiceNo, cleanStr(b.challan_no, 60), receivedDate, req.user.id, cleanStr(b.remarks, 300), req.user.id).lastInsertRowid);

      for (const l of lines) {
        db.prepare('INSERT INTO logistics_grn_lines (grn_id, item_id, qty_ordered, qty_received, qty_accepted, qty_rejected, qty_damaged) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(id, l.item.id, l.ordered, l.received, l.accepted, l.rejected, l.damaged);
        if (l.accepted > 0) addMovement({ itemId: l.item.id, locationId: loc.id, delta: l.accepted, type: 'grn_in', grnId: id, txnRef: grnNo, reference: b.po_number || grnNo, note: `${vendor.vendor_name} ${invoiceNo ? `· invoice ${invoiceNo}` : ''}`.trim(), userId: req.user.id });
        if (l.damaged > 0) {
          const dno = nextNo('DSC');
          const dres = db.prepare(`INSERT INTO logistics_discrepancies (discrepancy_no, kind, item_id, qty, location_id, grn_id, note, created_by) VALUES (?, 'damaged', ?, ?, ?, ?, ?, ?)`)
            .run(dno, l.item.id, l.damaged, loc.id, id, `Damaged on arrival from ${vendor.vendor_name}`, req.user.id);
          addMovement({ itemId: l.item.id, locationId: loc.id, bucket: 'quarantine', delta: l.damaged, type: 'quarantine_in', grnId: id, discrepancyId: Number(dres.lastInsertRowid), txnRef: grnNo, reference: grnNo, note: 'Damaged on arrival', userId: req.user.id });
        }
        if (incoming) {
          db.prepare('UPDATE logistics_incoming_lines SET qty_received = qty_received + ? WHERE incoming_id = ? AND item_id = ?').run(l.received, incoming.id, l.item.id);
        }
      }
      if (incoming) {
        const rows = db.prepare('SELECT qty_ordered, qty_received FROM logistics_incoming_lines WHERE incoming_id = ?').all(incoming.id);
        db.prepare('UPDATE logistics_incoming SET status = ? WHERE id = ?').run(rows.every((r) => r.qty_received >= r.qty_ordered) ? 'closed' : 'partial', incoming.id);
      }
      audit(req.user, 'grn', id, 'posted', { grn_no: grnNo, lines: lines.map((l) => ({ item_id: l.item.id, accepted: l.accepted, rejected: l.rejected, damaged: l.damaged })) });
      emit('grn_posted', {
        dedupe: String(id), entityType: 'grn', entityId: id, type: 'success', subject: `Goods received – ${grnNo}`,
        text: `${lines.map((l) => `${l.accepted} ${l.item.name}`).join(', ')} accepted into ${loc.name} from ${vendor.vendor_name}.`,
        facts: [['GRN', grnNo], ['Vendor', vendor.vendor_name], ['PO', cleanStr(b.po_number, 60) || '—'], ['Invoice', invoiceNo || '—'], ['Location', loc.name]],
        userIds: managerIds(), skipUserIds: [req.user.id],
      });
      return { body: { id, grn_no: grnNo, message: `GRN ${grnNo} posted` } };
    });
    res.status(out.status).json(out.body);
  } catch (error) {
    if (String(error?.message || '').includes('UNIQUE constraint failed: logistics_grn')) return fail(res, new HttpError(409, 'A GRN for that vendor invoice already exists'), '');
    return fail(res, error, 'Failed to post the GRN');
  }
});

export { getItem };
export default router;

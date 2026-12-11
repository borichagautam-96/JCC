import express from 'express';
import db from '../database.js';
import {
  HttpError, fail, cleanStr, toPosInt, audit, addMovement, requireManager, homeLocation, nextNo, managerIds,
} from './core.js';

// Discrepancies: shortages and damage found on receipt (or on a vendor delivery). They are never
// closed silently: a manager must say what happened, and the stock effect (if any) is a new
// ledger entry. The three outcomes:
//   written_off — the goods are gone. Missing: nothing to post (it already left the source).
//                 Quarantined: remove them from quarantine.
//   recovered   — missing goods turned up: add them to usable stock at the destination.
//   released    — quarantined goods passed inspection: move them to usable stock.

const router = express.Router();

router.get('/', (req, res) => {
  try {
    const where = [];
    const params = [];
    const wide = req.logistics.manager || req.logistics.auditor;
    if (!wide) {
      where.push('x.location_id = ?');
      params.push(homeLocation(req) || 0);
    }
    if (['open', 'resolved'].includes(req.query.status)) { where.push('x.status = ?'); params.push(req.query.status); }
    if (['missing', 'damaged', 'rejected', 'incorrect'].includes(req.query.kind)) { where.push('x.kind = ?'); params.push(req.query.kind); }
    if (toPosInt(req.query.location_id)) { where.push('x.location_id = ?'); params.push(toPosInt(req.query.location_id)); }
    if (toPosInt(req.query.dispatch_id)) { where.push('x.dispatch_id = ?'); params.push(toPosInt(req.query.dispatch_id)); }
    const rows = db.prepare(`
      SELECT x.*, i.name AS item_name, i.unit, l.name AS location_name, d.dispatch_no, d.transfer_no, g.grn_no,
             cu.name AS created_by_name, ru.name AS resolved_by_name
      FROM logistics_discrepancies x
      JOIN logistics_items i ON i.id = x.item_id
      LEFT JOIN locations l ON l.id = x.location_id
      LEFT JOIN logistics_dispatches d ON d.id = x.dispatch_id
      LEFT JOIN logistics_grn g ON g.id = x.grn_id
      LEFT JOIN users cu ON cu.id = x.created_by
      LEFT JOIN users ru ON ru.id = x.resolved_by
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY CASE x.status WHEN 'open' THEN 0 ELSE 1 END, x.id DESC LIMIT 500`).all(...params);
    res.json(rows);
  } catch (error) {
    fail(res, error, 'Failed to fetch discrepancies');
  }
});

router.post('/:id/resolve', requireManager, (req, res) => {
  try {
    const action = req.body?.action;
    const note = cleanStr(req.body?.note, 300);
    if (!['written_off', 'recovered', 'released'].includes(action)) throw new HttpError(400, 'Choose how this is resolved');
    if (!note) throw new HttpError(400, 'A note is required to resolve a discrepancy');
    db.transaction(() => {
      const x = db.prepare('SELECT * FROM logistics_discrepancies WHERE id = ?').get(toPosInt(req.params.id));
      if (!x) throw new HttpError(404, 'Discrepancy not found');
      if (x.status !== 'open') throw new HttpError(409, 'This discrepancy is already resolved');
      const ref = x.discrepancy_no;
      const common = { itemId: x.item_id, locationId: x.location_id, dispatchId: x.dispatch_id, grnId: x.grn_id, discrepancyId: x.id, txnRef: ref, reference: ref, note, userId: req.user.id };
      if (x.kind === 'missing') {
        if (action === 'released') throw new HttpError(400, 'Missing goods cannot be "released" — they were never received');
        if (action === 'recovered') {
          if (!x.location_id) throw new HttpError(400, 'There is no company location to add the recovered goods to');
          addMovement({ ...common, delta: x.qty, type: 'recovered' });
        }
      } else {
        if (action === 'recovered') throw new HttpError(400, 'These goods are already in quarantine — release or write them off');
        if (!x.location_id) throw new HttpError(400, 'There is no stock location for these goods');
        if (action === 'written_off') {
          addMovement({ ...common, bucket: 'quarantine', delta: -x.qty, type: 'quarantine_out' });
        } else {
          addMovement({ ...common, bucket: 'quarantine', delta: -x.qty, type: 'quarantine_release' });
          addMovement({ ...common, delta: x.qty, type: 'quarantine_release' });
        }
      }
      db.prepare("UPDATE logistics_discrepancies SET status = 'resolved', resolution = ?, resolution_note = ?, resolved_by = ?, resolved_at = datetime('now') WHERE id = ?").run(action, note, req.user.id, x.id);
      audit(req.user, 'discrepancy', x.id, `resolved:${action}`, { note });
    }).immediate();
    res.json({ message: 'Discrepancy resolved' });
  } catch (error) {
    fail(res, error, 'Failed to resolve the discrepancy');
  }
});

export { nextNo, managerIds };
export default router;

import express from 'express';
import db from '../database.js';
import { HttpError, fail, cleanStr, toPosInt, isDate, requireStaffRead } from './core.js';
import { computeStock } from './stock.js';
import { queryDispatches } from './dispatches.js';
import { reportWorkbook, XLSX_MIME } from '../services/logisticsExcel.js';

// Reports built from the ledger and the transaction tables — never from cached totals.
// Each report is { title, columns: [{ key, label, type? }], rows } so one screen and one Excel
// exporter serve them all.

const router = express.Router();

export const LEDGER_TYPES = [
  'stock_in', 'grn_in', 'dispatch_out', 'dispatch_in', 'dispatch_cancel', 'adjustment', 'damage', 'reserve', 'reserve_release',
  'quarantine_in', 'quarantine_out', 'quarantine_release', 'recovered', 'reversal',
];

export const queryLedger = (q, limit, { locationScope = null } = {}) => {
  const where = [];
  const params = [];
  if (locationScope) { where.push('m.location_id = ?'); params.push(locationScope); }
  if (toPosInt(q.item_id)) { where.push('m.item_id = ?'); params.push(toPosInt(q.item_id)); }
  if (toPosInt(q.location_id)) { where.push('m.location_id = ?'); params.push(toPosInt(q.location_id)); }
  if (toPosInt(q.user_id)) { where.push('m.created_by = ?'); params.push(toPosInt(q.user_id)); }
  if (LEDGER_TYPES.includes(q.movement_type)) { where.push('m.movement_type = ?'); params.push(q.movement_type); }
  if (['usable', 'quarantine', 'reserved'].includes(q.bucket)) { where.push('m.bucket = ?'); params.push(q.bucket); }
  if (isDate(q.date_from)) { where.push('date(m.created_at) >= ?'); params.push(q.date_from); }
  if (isDate(q.date_to)) { where.push('date(m.created_at) <= ?'); params.push(q.date_to); }
  const text = cleanStr(q.q, 60);
  if (text) { where.push('(m.txn_ref LIKE ? OR m.reference LIKE ? OR d.dispatch_no LIKE ? OR d.transfer_no LIKE ? OR m.note LIKE ?)'); for (let i = 0; i < 5; i += 1) params.push(`%${text}%`); }
  return db.prepare(`
    SELECT m.id, m.item_id, i.name AS item_name, i.unit, m.location_id, l.name AS location_name, m.bucket,
           m.qty_delta, m.movement_type, m.dispatch_id, d.dispatch_no, d.transfer_no, d.dispatch_type, m.grn_id, m.request_id,
           m.txn_ref, m.reference, m.note, m.prev_balance, m.new_balance, m.reverses_id,
           EXISTS (SELECT 1 FROM logistics_movements r WHERE r.reverses_id = m.id) AS reversed,
           m.created_at, m.created_by, u.name AS created_by_name
    FROM logistics_movements m
    JOIN logistics_items i ON i.id = m.item_id
    JOIN locations l ON l.id = m.location_id
    LEFT JOIN logistics_dispatches d ON d.id = m.dispatch_id
    LEFT JOIN users u ON u.id = m.created_by
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY m.id DESC LIMIT ${limit}`).all(...params);
};

const dateRange = (q, col, where, params) => {
  if (isDate(q.date_from)) { where.push(`date(${col}) >= ?`); params.push(q.date_from); }
  if (isDate(q.date_to)) { where.push(`date(${col}) <= ?`); params.push(q.date_to); }
};

const dispatchCols = [
  { key: 'transfer_no', label: 'Transfer ID' }, { key: 'dispatch_no', label: 'Dispatch no.' }, { key: 'challan_no', label: 'Challan' },
  { key: 'dispatched_at', label: 'Dispatched', type: 'datetime' }, { key: 'from_location_name', label: 'From' }, { key: 'to_location_name', label: 'To' },
  { key: 'status', label: 'Status' }, { key: 'total_qty_sent', label: 'Qty sent' }, { key: 'total_qty_received', label: 'Qty accepted' },
  { key: 'total_outstanding', label: 'Outstanding' }, { key: 'expected_delivery_date', label: 'Expected' }, { key: 'created_by_name', label: 'Dispatched by' },
];

const discCols = [
  { key: 'discrepancy_no', label: 'Ref' }, { key: 'kind', label: 'Kind' }, { key: 'item_name', label: 'Item' }, { key: 'qty', label: 'Qty' }, { key: 'unit', label: 'Unit' },
  { key: 'location_name', label: 'Location' }, { key: 'transfer_no', label: 'Transfer' }, { key: 'grn_no', label: 'GRN' }, { key: 'status', label: 'Status' },
  { key: 'resolution', label: 'Resolution' }, { key: 'created_at', label: 'Raised', type: 'datetime' }, { key: 'note', label: 'Note' },
];

const discRows = (kinds, q) => {
  const where = [`x.kind IN (${kinds.map(() => '?').join(',')})`];
  const params = [...kinds];
  dateRange(q, 'x.created_at', where, params);
  if (['open', 'resolved'].includes(q.status)) { where.push('x.status = ?'); params.push(q.status); }
  if (toPosInt(q.location_id)) { where.push('x.location_id = ?'); params.push(toPosInt(q.location_id)); }
  return db.prepare(`SELECT x.*, i.name AS item_name, i.unit, l.name AS location_name, d.transfer_no, g.grn_no
    FROM logistics_discrepancies x JOIN logistics_items i ON i.id = x.item_id LEFT JOIN locations l ON l.id = x.location_id
    LEFT JOIN logistics_dispatches d ON d.id = x.dispatch_id LEFT JOIN logistics_grn g ON g.id = x.grn_id
    WHERE ${where.join(' AND ')} ORDER BY x.id DESC LIMIT 5000`).all(...params);
};

export const REPORTS = {
  stock_summary: { title: 'Stock summary', run: () => ({
    columns: [{ key: 'name', label: 'Item' }, { key: 'item_code', label: 'Code' }, { key: 'category', label: 'Category' }, { key: 'unit', label: 'Unit' },
      { key: 'usable', label: 'Usable' }, { key: 'reserved', label: 'Reserved' }, { key: 'available', label: 'Available' }, { key: 'quarantined', label: 'Quarantined' },
      { key: 'in_transit', label: 'In transit' }, { key: 'reorder_level', label: 'Reorder level' }, { key: 'status', label: 'Status' }],
    rows: computeStock().map((i) => ({ ...i, status: i.low ? 'LOW' : 'OK' })),
  }) },
  stock_by_location: { title: 'Stock by location', run: (q) => {
    const rows = [];
    for (const i of computeStock()) for (const l of i.locations) {
      if (toPosInt(q.location_id) && l.location_id !== toPosInt(q.location_id)) continue;
      rows.push({ location_name: l.location_name, item_name: i.name, unit: i.unit, usable: l.usable, reserved: l.reserved, available: l.available, quarantined: l.quarantined });
    }
    rows.sort((a, b) => a.location_name.localeCompare(b.location_name) || a.item_name.localeCompare(b.item_name));
    return { columns: [{ key: 'location_name', label: 'Location' }, { key: 'item_name', label: 'Item' }, { key: 'unit', label: 'Unit' }, { key: 'usable', label: 'Usable' },
      { key: 'reserved', label: 'Reserved' }, { key: 'available', label: 'Available' }, { key: 'quarantined', label: 'Quarantined' }], rows };
  } },
  grn: { title: 'Goods receipt report', run: (q) => {
    const where = [];
    const params = [];
    dateRange(q, 'g.received_date', where, params);
    if (toPosInt(q.location_id)) { where.push('g.location_id = ?'); params.push(toPosInt(q.location_id)); }
    const text = cleanStr(q.q, 60);
    if (text) { where.push('(g.grn_no LIKE ? OR g.vendor_name LIKE ? OR g.po_number LIKE ? OR g.invoice_no LIKE ?)'); for (let i = 0; i < 4; i += 1) params.push(`%${text}%`); }
    const rows = db.prepare(`SELECT g.grn_no, g.received_date, g.vendor_name, g.po_number, g.invoice_no, g.challan_no, l.name AS location_name, i.name AS item_name, i.unit,
        gl.qty_ordered, gl.qty_received, gl.qty_accepted, gl.qty_rejected, gl.qty_damaged, u.name AS received_by_name
      FROM logistics_grn_lines gl JOIN logistics_grn g ON g.id = gl.grn_id JOIN logistics_items i ON i.id = gl.item_id JOIN locations l ON l.id = g.location_id LEFT JOIN users u ON u.id = g.received_by
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY g.id DESC, gl.id LIMIT 5000`).all(...params);
    return { columns: [{ key: 'grn_no', label: 'GRN' }, { key: 'received_date', label: 'Received' }, { key: 'vendor_name', label: 'Vendor' }, { key: 'po_number', label: 'PO' },
      { key: 'invoice_no', label: 'Invoice' }, { key: 'challan_no', label: 'Challan' }, { key: 'location_name', label: 'Location' }, { key: 'item_name', label: 'Item' }, { key: 'unit', label: 'Unit' },
      { key: 'qty_ordered', label: 'Ordered' }, { key: 'qty_received', label: 'Received' }, { key: 'qty_accepted', label: 'Accepted' }, { key: 'qty_rejected', label: 'Rejected' },
      { key: 'qty_damaged', label: 'Damaged' }, { key: 'received_by_name', label: 'Received by' }], rows };
  } },
  dispatches: { title: 'Material dispatch report', run: (q, req) => ({ columns: dispatchCols, rows: queryDispatches(req, { ...q, dispatch_type: 'dispatch' }, 5000).rows }) },
  transfers: { title: 'Transfer report', run: (q, req) => ({ columns: dispatchCols, rows: queryDispatches(req, { ...q, dest_type: q.dest_type || 'location' }, 5000).rows }) },
  pending_receipts: { title: 'Pending receipt report', run: (q, req) => ({ columns: dispatchCols, rows: queryDispatches(req, { ...q, status: 'in_transit' }, 5000).rows }) },
  overdue: { title: 'Overdue delivery report', run: (q, req) => ({ columns: dispatchCols, rows: queryDispatches(req, { ...q, overdue: '1' }, 5000).rows }) },
  returns: { title: 'Return report', run: (q, req) => ({ columns: [...dispatchCols, { key: 'return_reason', label: 'Reason' }], rows: queryDispatches(req, { ...q, dispatch_type: 'return' }, 5000).rows }) },
  shortages: { title: 'Shortage report', run: (q) => ({ columns: discCols, rows: discRows(['missing'], q) }) },
  damage: { title: 'Damage report', run: (q) => ({ columns: discCols, rows: discRows(['damaged', 'rejected', 'incorrect'], q) }) },
  item_movement: { title: 'Item movement history', run: (q) => {
    if (!toPosInt(q.item_id)) throw new HttpError(400, 'Choose an item');
    return { columns: [{ key: 'created_at', label: 'When', type: 'datetime' }, { key: 'location_name', label: 'Location' }, { key: 'movement_type', label: 'Event' }, { key: 'bucket', label: 'Stock type' },
      { key: 'qty_delta', label: 'Change' }, { key: 'new_balance', label: 'Balance after' }, { key: 'txn_ref', label: 'Reference' }, { key: 'note', label: 'Note' }, { key: 'created_by_name', label: 'By' }],
    rows: queryLedger(q, 5000) };
  } },
  user_activity: { title: 'User activity report', run: (q) => {
    const where = [];
    const params = [];
    dateRange(q, 'created_at', where, params);
    const rows = db.prepare(`SELECT COALESCE(user_name, '(external)') AS user_name, entity_type, action, COUNT(*) AS count, MAX(created_at) AS last_at
      FROM logistics_audit ${where.length ? `WHERE ${where.join(' AND ')}` : ''} GROUP BY user_name, entity_type, action ORDER BY user_name, count DESC`).all(...params);
    return { columns: [{ key: 'user_name', label: 'User' }, { key: 'entity_type', label: 'Record' }, { key: 'action', label: 'Action' }, { key: 'count', label: 'Times' }, { key: 'last_at', label: 'Last', type: 'datetime' }], rows };
  } },
  low_stock: { title: 'Low-stock report', run: () => ({
    columns: [{ key: 'name', label: 'Item' }, { key: 'item_code', label: 'Code' }, { key: 'unit', label: 'Unit' }, { key: 'usable', label: 'Usable' }, { key: 'in_transit', label: 'In transit' },
      { key: 'reorder_level', label: 'Reorder level' }, { key: 'min_stock_level', label: 'Minimum' }],
    rows: computeStock().filter((i) => i.low),
  }) },
};

router.get('/report/:kind', requireStaffRead, (req, res) => {
  try {
    const def = REPORTS[req.params.kind];
    if (!def) throw new HttpError(404, 'Unknown report');
    res.json({ kind: req.params.kind, title: def.title, ...def.run(req.query, req) });
  } catch (error) {
    fail(res, error, 'Failed to build the report');
  }
});

router.get('/export-report/:kind', requireStaffRead, async (req, res) => {
  try {
    const def = REPORTS[req.params.kind];
    if (!def) throw new HttpError(404, 'Unknown report');
    const { columns, rows } = def.run(req.query, req);
    const buffer = await reportWorkbook(def.title, columns, rows).xlsx.writeBuffer();
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.kind}-${new Date().toISOString().slice(0, 10)}.xlsx"`);
    res.send(Buffer.from(buffer));
  } catch (error) {
    fail(res, error, 'Failed to export the report');
  }
});

export default router;

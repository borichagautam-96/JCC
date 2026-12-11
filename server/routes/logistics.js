import express from 'express';
import db from '../database.js';
import { authenticateToken } from '../middleware/auth.js';
import {
  stockWorkbook, dispatchesWorkbook, ledgerWorkbook, distributionWorkbook, XLSX_MIME,
} from '../services/logisticsExcel.js';
import {
  HttpError, fail, cleanStr, toPosInt, isDate, q3, parseQty, audit, runIdempotent, parseRoles,
  getLocation, getItem, assertActiveItem, assertActiveLocation, normaliseLines, addMovement, balanceOf, reservedAt, totalOwned,
  requireManager, requireStaffRead, managerIds, receiverIds, homeLocation,
} from '../logistics/core.js';
import { computeStock } from '../logistics/stock.js';
import { emit, startLogisticsWorker } from '../logistics/notify.js';
import dispatchesRouter, { queryDispatches, loadLines } from '../logistics/dispatches.js';
import requestsRouter from '../logistics/requests.js';
import grnRouter from '../logistics/grn.js';
import discrepanciesRouter from '../logistics/discrepancies.js';
import reportsRouter, { queryLedger, LEDGER_TYPES } from '../logistics/reports.js';
import adminRouter from '../logistics/admin.js';
import { attachmentsRouter, ackAdminRouter, publicRouter } from '../logistics/external.js';

// Logistics: stock of consumables (pens, books, bags ...) and everything that moves it —
// goods receipt (GRN), material requests and reservations, dispatches, partial receipts,
// discrepancies, returns, notifications and reports.
//
// Stock is NEVER a stored number. It is the SUM of signed rows in logistics_movements for an
// (item, location, bucket); rows are append-only (the database refuses UPDATE and DELETE), so
// every figure traces back to the event that caused it. See logistics/core.js.
//
// Who may do what (resolved from the database on every request, so revoking a flag takes effect
// at once):
//   manager   — admins and users with is_logistics_manager. Everything, including adjustments.
//   approver  — logistics role "approver": approve requests and returns (never their own).
//   auditor   — logistics role "auditor": read-only view of stock, ledger, reports and audit trail.
//   receiver  — is_logistics_receiver + a location: confirms deliveries to THEIR location,
//               raises returns and requests from it.
//   requester — logistics role "requester" (a department user) + a location: raises and tracks requests.

const router = express.Router();

// Acknowledgement pages for external recipients: no login, own rate limit, own token checks.
router.use('/public', publicRouter);

const resolveAccess = (req, res, next) => {
  const isAdmin = String(req.user?.role || '').toLowerCase() === 'admin';
  const row = db.prepare(
    'SELECT is_logistics_manager, is_logistics_receiver, location_id, logistics_roles FROM users WHERE id = ? AND deleted_at IS NULL'
  ).get(req.user.id);
  const roles = parseRoles(row?.logistics_roles);
  const manager = isAdmin || Number(row?.is_logistics_manager) === 1;
  const receiverFlag = Number(row?.is_logistics_receiver) === 1;
  const userLocationId = row?.location_id ? Number(row.location_id) : null;
  const receiverLocationId = receiverFlag && userLocationId ? userLocationId : null;
  const approver = roles.has('approver');
  const auditor = roles.has('auditor');
  const requester = roles.has('requester') && !!userLocationId;

  if (!manager && receiverFlag && !receiverLocationId) {
    return res.status(403).json({ error: 'Your account has no location set. Ask an admin to assign your location.' });
  }
  if (!manager && !receiverLocationId && !approver && !auditor && !requester) {
    return res.status(403).json({ error: 'Access denied. Logistics access is required.' });
  }
  req.logistics = { manager, receiverLocationId, userLocationId, approver, auditor, requester };
  return next();
};

router.use(authenticateToken, resolveAccess);

// Low stock: warn only for items that CROSSED down through their level, and at most once a day,
// so one alert is never buried under repeats.
const snapshotTotals = (itemIds) => new Map([...new Set(itemIds)].map((id) => [id, totalOwned(id)]));
const alertLowStock = (before) => {
  try {
    for (const [itemId, was] of before) {
      const item = getItem(itemId);
      const level = Math.max(item?.reorder_level || 0, item?.min_stock_level || 0);
      if (!item || !item.active || level <= 0) continue;
      const now = totalOwned(itemId);
      if (was > level && now <= level) {
        emit('low_stock', {
          dedupe: `${itemId}:${new Date().toISOString().slice(0, 10)}`, entityType: 'item', entityId: itemId, type: 'warning',
          subject: `Low stock: ${item.name}`,
          text: `${item.name} is down to ${now} ${item.unit} usable in total (reorder level ${level}).`,
          facts: [['Item', item.name], ['Usable (incl. in transit)', now], ['Reorder level', level]],
          userIds: managerIds(),
        });
      }
    }
  } catch (error) {
    console.error('[logistics] low-stock alert failed:', error);
  }
};

// ── Items ────────────────────────────────────────────────────────────────────

router.get('/items', (req, res) => {
  try {
    // Requesters and receivers need the list to fill in forms; they get names, not valuations.
    const rows = req.query.all === '1' && (req.logistics.manager || req.logistics.auditor)
      ? db.prepare('SELECT * FROM logistics_items ORDER BY name COLLATE NOCASE').all()
      : db.prepare('SELECT * FROM logistics_items WHERE active = 1 ORDER BY name COLLATE NOCASE').all();
    res.json(rows);
  } catch (error) {
    fail(res, error, 'Failed to fetch items');
  }
});

const itemFields = (b, existing = null) => {
  const decimals = b.qty_decimals === undefined || b.qty_decimals === '' ? (existing?.qty_decimals ?? 0) : Number(b.qty_decimals);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 3) throw new HttpError(400, 'Decimal places must be between 0 and 3');
  const shell = { name: b.name || existing?.name, qty_decimals: decimals };
  const level = (key, label) => (b[key] === undefined || b[key] === '' ? (existing?.[key] ?? 0) : parseQty(b[key], shell, { label, allowZero: true }));
  return {
    decimals,
    reorder: level('reorder_level', 'Reorder level'),
    minimum: level('min_stock_level', 'Minimum stock level'),
  };
};

// The unit is a LABEL (pcs, kg, box, litre) — not a quantity. Typing a number here is the classic
// way to "change the stock" by mistake, so it is refused with a pointer to where stock is changed.
const cleanUnit = (value, fallback) => {
  if (value === undefined || String(value).trim() === '') return fallback;
  const unit = String(value).trim().slice(0, 20);
  if (!/[A-Za-zÀ-￿]/.test(unit)) {
    throw new HttpError(400, `"${unit}" is not a unit. The unit is the unit of measure, like pcs, kg or box. To change how many you hold, use Stock In / Adjust.`);
  }
  return unit;
};

const guardItemCode = (code, exceptId = 0) => {
  if (code && db.prepare('SELECT 1 FROM logistics_items WHERE item_code = ? COLLATE NOCASE AND id != ?').get(code, exceptId)) {
    throw new HttpError(409, `Item code "${code}" is already used by another item`);
  }
};

router.post('/items', requireManager, (req, res) => {
  try {
    const b = req.body || {};
    const name = cleanStr(b.name, 120);
    if (!name) throw new HttpError(400, 'Item name is required');
    const { decimals, reorder, minimum } = itemFields(b);
    const code = cleanStr(b.item_code, 40);
    guardItemCode(code);
    if (db.prepare('SELECT id FROM logistics_items WHERE name = ? COLLATE NOCASE').get(name)) throw new HttpError(409, `An item named "${name}" already exists`);
    const result = db.prepare(`
      INSERT INTO logistics_items (name, item_code, sku, category, description, unit, reorder_level, min_stock_level, manufacturer, model, qty_decimals, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(name, code, cleanStr(b.sku, 60), cleanStr(b.category, 80), cleanStr(b.description, 300), cleanUnit(b.unit, 'pcs'), reorder, minimum,
      cleanStr(b.manufacturer, 80), cleanStr(b.model, 80), decimals, req.user.id);
    audit(req.user, 'item', Number(result.lastInsertRowid), 'created', { name, item_code: code });
    res.json({ id: Number(result.lastInsertRowid), message: `Item "${name}" added` });
  } catch (error) {
    fail(res, error, 'Failed to create item');
  }
});

router.put('/items/:id', requireManager, (req, res) => {
  try {
    const item = getItem(req.params.id);
    if (!item) throw new HttpError(404, 'Item not found');
    const b = req.body || {};
    const name = cleanStr(b.name, 120) || item.name;
    if (db.prepare('SELECT id FROM logistics_items WHERE name = ? COLLATE NOCASE AND id != ?').get(name, item.id)) throw new HttpError(409, `An item named "${name}" already exists`);
    const code = b.item_code !== undefined ? cleanStr(b.item_code, 40) : item.item_code;
    guardItemCode(code, item.id);
    const { decimals, reorder, minimum } = itemFields(b, item);
    // Fewer decimals than stock already carries would hide fractions in the ledger.
    if (decimals < item.qty_decimals && db.prepare("SELECT 1 FROM logistics_movements WHERE item_id = ? AND (qty_delta * 1000) % 1000 != 0 LIMIT 1").get(item.id)) {
      throw new HttpError(409, 'This item already has fractional quantities, so decimal places cannot be reduced');
    }
    const pick = (key, max) => (b[key] !== undefined ? cleanStr(b[key], max) : item[key]);
    db.prepare(`
      UPDATE logistics_items SET name = ?, item_code = ?, sku = ?, category = ?, description = ?, unit = ?, reorder_level = ?, min_stock_level = ?,
        manufacturer = ?, model = ?, qty_decimals = ?, active = ? WHERE id = ?
    `).run(name, code, pick('sku', 60), pick('category', 80), pick('description', 300), cleanUnit(b.unit, item.unit), reorder, minimum,
      pick('manufacturer', 80), pick('model', 80), decimals, b.active !== undefined ? (b.active ? 1 : 0) : item.active, item.id);
    audit(req.user, 'item', item.id, 'updated', { name, item_code: code });
    res.json({ message: 'Item updated' });
  } catch (error) {
    fail(res, error, 'Failed to update item');
  }
});

// ── Stock ────────────────────────────────────────────────────────────────────

router.get('/stock', requireStaffRead, (req, res) => {
  try {
    res.json(computeStock());
  } catch (error) {
    fail(res, error, 'Failed to fetch stock');
  }
});

// What one location can send right now (available = usable − reserved). Staff may ask about any
// location; a site user only about their own.
router.get('/location-stock/:locationId', (req, res) => {
  try {
    const locationId = toPosInt(req.params.locationId);
    if (!locationId) throw new HttpError(400, 'Invalid location');
    const staff = req.logistics.manager || req.logistics.auditor || req.logistics.approver;
    // Requesters may look at a WAREHOUSE's availability to plan a request; sites see only their own stock.
    if (!staff && locationId !== homeLocation(req) && !req.logistics.requester && !req.logistics.receiverLocationId) {
      throw new HttpError(403, 'You can only view stock at your own location');
    }
    if (!staff && locationId !== homeLocation(req)) {
      // Another location: availability figures only, for request planning.
      const rows = computeStock({ locationId }).filter((i) => i.available > 0);
      return res.json(rows.map((i) => ({ item_id: i.item_id, name: i.name, category: i.category, unit: i.unit, qty: i.available, usable: i.usable, reserved: i.reserved })));
    }
    const rows = computeStock({ locationId }).filter((i) => i.usable > 0 || i.quarantined > 0 || i.reserved > 0);
    res.json(rows.map((i) => ({ item_id: i.item_id, name: i.name, category: i.category, unit: i.unit, qty: i.available, usable: i.usable, reserved: i.reserved, quarantined: i.quarantined })));
  } catch (error) {
    fail(res, error, 'Failed to fetch location stock');
  }
});

// Opening stock / manual receipt without a vendor document. Real purchases should go through a GRN
// (which records vendor, PO, invoice and the accepted / rejected split).
router.post('/stock-in', requireManager, (req, res) => {
  try {
    const out = runIdempotent(req, 'stock.in', () => {
      const lines = normaliseLines(req.body?.lines);
      const reference = cleanStr(req.body?.reference, 120);
      const note = cleanStr(req.body?.note, 300);
      const loc = assertActiveLocation(toPosInt(req.body?.location_id), 'Receiving');
      for (const line of lines) {
        assertActiveItem(line.item_id);
        addMovement({ itemId: line.item_id, locationId: loc.id, delta: line.qty, type: 'stock_in', reference, txnRef: reference, note, userId: req.user.id });
      }
      audit(req.user, 'stock', loc.id, 'stock_in', { reference, lines });
      return { body: { message: `Stock added at ${loc.name}` } };
    });
    res.status(out.status).json(out.body);
  } catch (error) {
    fail(res, error, 'Failed to record stock in');
  }
});

// Manual corrections — a stock-take difference, written-off goods, or goods moved to quarantine.
// A reason is mandatory: these are the rows an auditor will ask about.
router.post('/adjustments', requireManager, (req, res) => {
  try {
    const itemId = toPosInt(req.body?.item_id);
    const locationId = toPosInt(req.body?.location_id);
    const kind = ['damage', 'quarantine'].includes(req.body?.kind) ? req.body.kind : 'adjustment';
    const note = cleanStr(req.body?.note, 300);
    if (!note) throw new HttpError(400, 'A reason is required');
    const before = snapshotTotals(itemId ? [itemId] : []);
    const out = runIdempotent(req, 'stock.adjust', () => {
      if (!itemId) throw new HttpError(400, 'Choose an item');
      const item = getItem(itemId);
      if (!item) throw new HttpError(400, 'Item not found');
      const loc = getLocation(locationId);
      if (!loc) throw new HttpError(400, 'Location not found');
      const raw = Number(req.body?.qty);
      if (!Number.isFinite(raw) || raw === 0) throw new HttpError(400, 'Quantity must be a non-zero number');
      let delta = parseQty(Math.abs(raw), item, { label: 'Quantity' }) * (raw < 0 ? -1 : 1);
      if (kind !== 'adjustment') delta = -Math.abs(delta); // write-off and quarantine can only take stock away from usable
      // Stock that is promised to an approved request cannot be taken out from under it.
      if (delta < 0 && q3(balanceOf(itemId, locationId) + delta) < reservedAt(itemId, locationId)) {
        throw new HttpError(409, `${reservedAt(itemId, locationId)} of this item is reserved for approved requests, so only ${q3(balanceOf(itemId, locationId) - reservedAt(itemId, locationId))} can be removed`);
      }
      const common = { itemId, locationId, note, userId: req.user.id };
      if (kind === 'quarantine') {
        addMovement({ ...common, delta, type: 'quarantine_in' });
        addMovement({ ...common, bucket: 'quarantine', delta: -delta, type: 'quarantine_in' });
      } else {
        addMovement({ ...common, delta, type: kind });
      }
      audit(req.user, 'stock', itemId, `adjustment:${kind}`, { location_id: locationId, delta, note });
      return { body: { message: 'Stock updated' } };
    });
    alertLowStock(before);
    res.status(out.status).json(out.body);
  } catch (error) {
    fail(res, error, 'Failed to record adjustment');
  }
});

// "Set the stock of this item at this location to N." The caller says where it should END UP; the
// server works out the difference against the live balance inside the transaction (so two people
// editing at once cannot double-apply) and posts it as an ordinary ledger adjustment. Nothing is
// overwritten: the history shows "was 1000, now 2000, by whom, why".
router.post('/items/:id/set-stock', requireManager, (req, res) => {
  try {
    const itemId = toPosInt(req.params.id);
    const note = cleanStr(req.body?.note, 300);
    if (!note) throw new HttpError(400, 'A reason is required');
    const before = snapshotTotals(itemId ? [itemId] : []);
    const out = runIdempotent(req, 'stock.set', () => {
      const item = getItem(itemId);
      if (!item) throw new HttpError(404, 'Item not found');
      const loc = assertActiveLocation(toPosInt(req.body?.location_id), 'Stock');
      const target = parseQty(req.body?.new_qty, item, { label: 'New quantity', allowZero: true });
      const current = balanceOf(item.id, loc.id);
      const delta = q3(target - current);
      if (delta === 0) throw new HttpError(400, `${loc.name} already holds ${current} ${item.unit} of "${item.name}"`);
      const reserved = reservedAt(item.id, loc.id);
      if (target < reserved) {
        throw new HttpError(409, `${reserved} ${item.unit} is reserved for approved requests at ${loc.name}, so the stock cannot be set below ${reserved}.`);
      }
      addMovement({ itemId: item.id, locationId: loc.id, delta, type: 'adjustment', note: `Set to ${target} (was ${current}): ${note}`, userId: req.user.id });
      audit(req.user, 'stock', item.id, 'set_stock', { location_id: loc.id, from: current, to: target, note });
      return { body: { message: `${item.name} at ${loc.name}: ${current} → ${target} ${item.unit}`, previous: current, current: target, change: delta } };
    });
    alertLowStock(before);
    res.status(out.status).json(out.body);
  } catch (error) {
    fail(res, error, 'Failed to set the stock');
  }
});

// ── Ledger ───────────────────────────────────────────────────────────────────

router.get('/ledger', requireStaffRead, (req, res) => {
  try {
    res.json(queryLedger(req.query, Math.min(toPosInt(req.query.limit) || 200, 1000)));
  } catch (error) {
    fail(res, error, 'Failed to fetch ledger');
  }
});

// A posted entry is never edited or deleted. To undo a standalone entry, post its opposite.
// Entries that belong to a dispatch, receipt, reservation or discrepancy are undone through that
// record (cancel, return, resolve), never by hand.
router.post('/ledger/:id/reverse', requireManager, (req, res) => {
  try {
    const reason = cleanStr(req.body?.reason, 300);
    if (!reason) throw new HttpError(400, 'A reason is required to reverse an entry');
    db.transaction(() => {
      const m = db.prepare('SELECT * FROM logistics_movements WHERE id = ?').get(toPosInt(req.params.id));
      if (!m) throw new HttpError(404, 'Ledger entry not found');
      if (!['stock_in', 'grn_in', 'adjustment', 'damage'].includes(m.movement_type)) throw new HttpError(400, 'This entry belongs to a transfer, reservation or discrepancy and must be undone there');
      if (m.grn_id) throw new HttpError(400, 'A posted GRN cannot be reversed here — record an adjustment with the reason instead');
      if (db.prepare('SELECT 1 FROM logistics_movements WHERE reverses_id = ?').get(m.id)) throw new HttpError(409, 'This entry has already been reversed');
      const id = addMovement({ itemId: m.item_id, locationId: m.location_id, bucket: m.bucket, delta: -m.qty_delta, type: 'reversal', reversesId: m.id, txnRef: `REV-${m.id}`, reference: m.reference, note: reason, userId: req.user.id });
      audit(req.user, 'ledger', m.id, 'reversed', { reversal_id: id, reason });
    }).immediate();
    res.json({ message: 'Entry reversed' });
  } catch (error) {
    fail(res, error, 'Failed to reverse the entry');
  }
});

// ── Sub-modules ──────────────────────────────────────────────────────────────

router.use('/dispatches', ackAdminRouter);
router.use('/dispatches', dispatchesRouter);
router.use('/requests', requestsRouter);
router.use('/grn', grnRouter);
router.use('/discrepancies', discrepanciesRouter);
router.use('/attachments', attachmentsRouter);
router.use(reportsRouter);
router.use(adminRouter);

// ── Site-wise distribution ───────────────────────────────────────────────────

// For each location and item, what has been delivered there and what it has sent back, counting only
// goods that actually arrived and were accepted (qty_received).
const queryDistribution = (q) => {
  const where = ["d.status = 'received'"];
  const params = [];
  if (isDate(q.date_from)) { where.push('date(d.received_at) >= ?'); params.push(q.date_from); }
  if (isDate(q.date_to)) { where.push('date(d.received_at) <= ?'); params.push(q.date_to); }
  const raw = db.prepare(`
    SELECT d.dispatch_type,
           CASE WHEN d.dispatch_type = 'return' THEN d.from_location_id ELSE d.to_location_id END AS site_id,
           ln.item_id, SUM(ln.qty_received) AS qty
    FROM logistics_dispatch_lines ln
    JOIN logistics_dispatches d ON d.id = ln.dispatch_id
    WHERE ${where.join(' AND ')}
    GROUP BY d.dispatch_type, site_id, ln.item_id
  `).all(...params);

  const siteFilter = toPosInt(q.location_id);
  const itemFilter = toPosInt(q.item_id);
  const merged = new Map();
  for (const r of raw) {
    if (!r.site_id) continue;
    if (siteFilter && r.site_id !== siteFilter) continue;
    if (itemFilter && r.item_id !== itemFilter) continue;
    const key = `${r.site_id}:${r.item_id}`;
    const row = merged.get(key) || { location_id: r.site_id, item_id: r.item_id, delivered: 0, returned: 0 };
    if (r.dispatch_type === 'return') row.returned = q3(row.returned + Number(r.qty)); else row.delivered = q3(row.delivered + Number(r.qty));
    merged.set(key, row);
  }

  const locs = new Map(db.prepare('SELECT id, name FROM locations').all().map((l) => [l.id, l.name]));
  const items = new Map(db.prepare('SELECT id, name, unit FROM logistics_items').all().map((i) => [i.id, i]));
  return [...merged.values()]
    .map((r) => ({
      ...r,
      location_name: locs.get(r.location_id) || `#${r.location_id}`,
      item_name: items.get(r.item_id)?.name || `#${r.item_id}`,
      unit: items.get(r.item_id)?.unit || '',
      net: q3(r.delivered - r.returned),
    }))
    .sort((a, b) => a.location_name.localeCompare(b.location_name) || a.item_name.localeCompare(b.item_name));
};

router.get('/reports/distribution', requireStaffRead, (req, res) => {
  try {
    res.json(queryDistribution(req.query));
  } catch (error) {
    fail(res, error, 'Failed to build the distribution report');
  }
});

// ── Excel export ─────────────────────────────────────────────────────────────

const datedName = (base) => `${base}-${new Date().toISOString().slice(0, 10)}.xlsx`;

router.get('/export/:kind', async (req, res) => {
  try {
    const kind = req.params.kind;
    let workbook;
    let filename;

    if (kind === 'dispatches') {
      // Site users may export too, but queryDispatches pins them to their own location.
      const { rows } = queryDispatches(req, req.query, 5000);
      workbook = dispatchesWorkbook(rows.map((h) => ({ ...h, lines: loadLines(h.id) })));
      filename = datedName('dispatches');
    } else {
      if (!req.logistics.manager && !req.logistics.auditor) throw new HttpError(403, 'Access denied. Logistics manager or auditor access is required.');
      if (kind === 'stock') {
        workbook = stockWorkbook(computeStock());
        filename = datedName('stock');
      } else if (kind === 'ledger') {
        workbook = ledgerWorkbook(queryLedger(req.query, 50000));
        filename = datedName('ledger');
      } else if (kind === 'distribution') {
        workbook = distributionWorkbook(queryDistribution(req.query));
        filename = datedName('distribution');
      } else {
        throw new HttpError(404, 'Unknown export');
      }
    }

    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(Buffer.from(buffer));
  } catch (error) {
    fail(res, error, 'Failed to build the export');
  }
});

// Background work: send queued emails / Teams messages and flag overdue deliveries. Started once,
// by the server — never by tests.
export const startLogisticsJobs = () => startLogisticsWorker(managerIds, receiverIds);

export { LEDGER_TYPES };
export default router;

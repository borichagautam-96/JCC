import crypto from 'node:crypto';
import db from '../database.js';

// Shared building blocks for the Logistics routes.
//
// Stock is NEVER a stored number. It is the SUM of signed rows in logistics_movements for an
// (item, location, bucket). Three buckets:
//   usable     — physically there and available to use (before reservations)
//   quarantine — physically there but damaged / rejected / under inspection; never usable
//   reserved   — an EARMARK on usable stock for an approved request (not physical)
// Available = usable − reserved. On hand (physical) = usable + quarantine.
// Goods on a truck are "in transit": derived from open dispatch lines, counted at neither end.

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const fail = (res, error, fallback) => {
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
  console.error(`[logistics] ${fallback}:`, error);
  return res.status(500).json({ error: fallback });
};

export const cleanStr = (v, max = 200) => {
  const s = String(v ?? '').trim();
  return s === '' ? null : s.slice(0, max);
};

export const toPosInt = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

export const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
export const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim());

// Quantities carry at most 3 decimals internally; round away float noise from sums.
export const q3 = (n) => Math.round(Number(n) * 1000) / 1000;

// No real quantity is anywhere near this. Without a ceiling, a typo like 1e308 becomes Infinity,
// which poisons a balance for good (the ledger cannot be edited) and serialises as null.
export const MAX_QTY = 1e9;

// A quantity for an item, honouring how many decimals that item's unit allows.
export const parseQty = (raw, item, { label = 'Quantity', allowZero = false } = {}) => {
  if (raw === undefined || raw === null || raw === '') {
    if (allowZero) return 0;
    throw new HttpError(400, `${label} is required`);
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0)) {
    throw new HttpError(400, `${label} must be ${allowZero ? 'zero or more' : 'greater than zero'}`);
  }
  if (n > MAX_QTY) throw new HttpError(400, `${label} cannot be more than ${MAX_QTY.toLocaleString('en-IN')}`);
  const decimals = Math.min(3, Math.max(0, Number(item?.qty_decimals) || 0));
  const scaled = n * 10 ** decimals;
  if (Math.abs(scaled - Math.round(scaled)) > 1e-7) {
    throw new HttpError(400, decimals === 0
      ? `${label} for "${item?.name}" must be a whole number`
      : `${label} for "${item?.name}" can have at most ${decimals} decimal place(s)`);
  }
  return q3(n);
};

// ── Document numbers ────────────────────────────────────────────────────────

export const nextNo = (prefix, pad = 4) => {
  const name = `${prefix}-${new Date().getFullYear()}`;
  db.prepare('INSERT INTO doc_sequences (name, next_value) VALUES (?, 1) ON CONFLICT(name) DO NOTHING').run(name);
  const row = db.prepare('SELECT next_value FROM doc_sequences WHERE name = ?').get(name);
  db.prepare('UPDATE doc_sequences SET next_value = next_value + 1 WHERE name = ?').run(name);
  return `${name}-${String(row.next_value).padStart(pad, '0')}`;
};

// ── Masters ─────────────────────────────────────────────────────────────────

export const getLocation = (id) => db.prepare('SELECT * FROM locations WHERE id = ?').get(id);

export const assertActiveLocation = (id, label) => {
  const loc = getLocation(id);
  if (!loc) throw new HttpError(400, `${label} location not found`);
  if (!loc.active) throw new HttpError(400, `${label} location "${loc.name}" is inactive`);
  return loc;
};

export const getItem = (id) => db.prepare('SELECT * FROM logistics_items WHERE id = ?').get(id);

export const assertActiveItem = (id) => {
  const item = getItem(id);
  if (!item) throw new HttpError(400, 'Item not found');
  if (!item.active) throw new HttpError(400, `Item "${item.name}" is inactive`);
  return item;
};

// ── Ledger ──────────────────────────────────────────────────────────────────

export const balanceOf = (itemId, locationId, bucket = 'usable') =>
  q3(db.prepare(
    'SELECT COALESCE(SUM(qty_delta), 0) AS qty FROM logistics_movements WHERE item_id = ? AND location_id = ? AND bucket = ?'
  ).get(itemId, locationId, bucket).qty);

export const reservedAt = (itemId, locationId) => balanceOf(itemId, locationId, 'reserved');

// What can still be promised or sent from a location: usable stock not already earmarked.
export const availableAt = (itemId, locationId) =>
  q3(balanceOf(itemId, locationId, 'usable') - reservedAt(itemId, locationId));

export const stockAt = (itemId, locationId) => balanceOf(itemId, locationId, 'usable');

// What we can still use of an item: usable stock PLUS what is on the road. Quarantined goods are not
// counted. Low-stock judgements use this so sending a consignment out does not look like running out.
export const totalOwned = (itemId) => {
  const held = Number(db.prepare(
    "SELECT COALESCE(SUM(qty_delta), 0) AS qty FROM logistics_movements WHERE item_id = ? AND bucket = 'usable'"
  ).get(itemId).qty);
  return q3(held + inTransitQty(itemId));
};

// Sent but not yet classified at the destination (received / damaged / rejected / incorrect / missing).
export const inTransitQty = (itemId = null) => q3(db.prepare(`
  SELECT COALESCE(SUM(ln.qty_sent - COALESCE(ln.qty_received, 0) - ln.qty_damaged - ln.qty_rejected - ln.qty_incorrect - ln.qty_missing), 0) AS qty
  FROM logistics_dispatch_lines ln
  JOIN logistics_dispatches d ON d.id = ln.dispatch_id
  WHERE d.status = 'in_transit' ${itemId ? 'AND ln.item_id = ?' : ''}
`).get(...(itemId ? [itemId] : [])).qty);

// The only way stock changes. Computes the running balance, refuses to go negative, and writes
// one immutable row. Always call inside a transaction when more than one row is involved.
export const addMovement = ({
  itemId, locationId, bucket = 'usable', delta, type,
  dispatchId = null, receiptId = null, grnId = null, requestId = null, discrepancyId = null,
  txnRef = null, reference = null, note = null, reversesId = null, userId,
}) => {
  const change = q3(delta);
  if (!change) return null;
  // Belt and braces: whatever route got here, a non-finite or absurd figure never reaches the ledger.
  if (!Number.isFinite(change) || Math.abs(change) > MAX_QTY) throw new HttpError(400, 'That quantity is not valid');
  const prev = balanceOf(itemId, locationId, bucket);
  const next = q3(prev + change);
  if (next < 0) {
    const item = getItem(itemId);
    const loc = getLocation(locationId);
    throw new HttpError(409, `Not enough ${bucket === 'usable' ? 'stock' : bucket} of "${item?.name}" at ${loc?.name} (have ${prev}, need ${-change})`);
  }
  const result = db.prepare(`
    INSERT INTO logistics_movements
      (item_id, location_id, bucket, qty_delta, movement_type, dispatch_id, receipt_id, grn_id, request_id, discrepancy_id,
       txn_ref, reference, note, prev_balance, new_balance, reverses_id, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(itemId, locationId, bucket, change, type, dispatchId, receiptId, grnId, requestId, discrepancyId,
    txnRef, reference, note, prev, next, reversesId, userId ?? null);
  return Number(result.lastInsertRowid);
};

// ── Audit ───────────────────────────────────────────────────────────────────

export const audit = (user, entityType, entityId, action, details = null) => {
  db.prepare('INSERT INTO logistics_audit (user_id, user_name, entity_type, entity_id, action, details) VALUES (?, ?, ?, ?, ?, ?)')
    .run(user?.id ?? null, user?.name ?? null, entityType, entityId ?? null, action, details ? JSON.stringify(details) : null);
};

// ── Idempotency ─────────────────────────────────────────────────────────────
// A client sends the same Idempotency-Key when it retries (double click, flaky network). The
// first call does the work and stores its response; a retry gets that stored response back
// and changes nothing. The lookup, the work and the store share ONE transaction, so a retry
// can never slip between them.

// The key is bound to the request it first came with. Reusing it for a DIFFERENT request is a
// client bug (a stale key, a copied one), and silently answering with the old result would make it
// believe something was posted that was not — so that is refused outright.
export const runIdempotent = (req, endpoint, work) => {
  const key = cleanStr(req.get?.('Idempotency-Key') || req.body?.idempotency_key, 100);
  const { idempotency_key: _ignored, ...payload } = req.body || {};
  const hash = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const tx = db.transaction(() => {
    if (key) {
      const hit = db.prepare('SELECT status, response, request_hash FROM logistics_idempotency WHERE idem_key = ? AND user_id = ? AND endpoint = ?')
        .get(key, req.user.id, endpoint);
      if (hit) {
        if (hit.request_hash && hit.request_hash !== hash) {
          throw new HttpError(422, 'This Idempotency-Key was already used for a different request. Reload the page and try again.');
        }
        return { replay: true, status: hit.status, body: JSON.parse(hit.response) };
      }
    }
    const out = work();
    const status = out.status || 200;
    if (key) {
      db.prepare('INSERT INTO logistics_idempotency (idem_key, user_id, endpoint, status, response, request_hash) VALUES (?, ?, ?, ?, ?, ?)')
        .run(key, req.user.id, endpoint, status, JSON.stringify(out.body), hash);
    }
    return { replay: false, status, body: out.body, after: out.after };
  });
  const out = tx.immediate();
  if (!out.replay && typeof out.after === 'function') {
    try { out.after(); } catch (e) { console.error('[logistics] post-commit step failed:', e); }
  }
  return out;
};

// Normalised line list: merge repeats, validate each quantity against its item.
export const normaliseLines = (rawLines, { qtyKey = 'qty' } = {}) => {
  if (!Array.isArray(rawLines) || rawLines.length === 0) throw new HttpError(400, 'Add at least one item');
  const merged = new Map();
  for (const line of rawLines) {
    const itemId = toPosInt(line?.item_id);
    if (!itemId) throw new HttpError(400, 'Every line needs an item');
    const item = assertActiveItem(itemId);
    const qty = parseQty(line?.[qtyKey], item);
    merged.set(itemId, q3((merged.get(itemId) || 0) + qty));
  }
  return [...merged.entries()].map(([item_id, qty]) => ({ item_id, qty }));
};

// ── Access (set up by resolveAccess in routes/logistics.js) ─────────────────

export const requireManager = (req, res, next) => (
  req.logistics.manager ? next() : res.status(403).json({ error: 'Access denied. Logistics manager access is required.' })
);

// Read-only staff: managers and auditors.
export const requireStaffRead = (req, res, next) => (
  (req.logistics.manager || req.logistics.auditor) ? next() : res.status(403).json({ error: 'Access denied. Logistics manager or auditor access is required.' })
);

export const canApprove = (req) => req.logistics.manager || req.logistics.approver;

// The location a non-manager acts for.
export const homeLocation = (req) => req.logistics.receiverLocationId || req.logistics.userLocationId || null;

export const canSeeDispatch = (req, d) => (
  req.logistics.manager || req.logistics.auditor
  || (homeLocation(req) && (d.from_location_id === homeLocation(req) || d.to_location_id === homeLocation(req)))
);

export const managerIds = () => {
  const flagged = db.prepare('SELECT id FROM users WHERE is_logistics_manager = 1 AND deleted_at IS NULL').all().map((u) => u.id);
  if (flagged.length) return flagged;
  return db.prepare("SELECT id FROM users WHERE role = 'admin' AND deleted_at IS NULL").all().map((u) => u.id);
};

export const approverIds = () =>
  db.prepare("SELECT id FROM users WHERE deleted_at IS NULL AND (',' || COALESCE(logistics_roles, '') || ',') LIKE '%,approver,%'").all().map((u) => u.id);

export const receiverIds = (locationId) => (locationId
  ? db.prepare('SELECT id FROM users WHERE is_logistics_receiver = 1 AND location_id = ? AND deleted_at IS NULL').all(locationId).map((u) => u.id)
  : []);

export const parseRoles = (value) =>
  new Set(String(value || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));

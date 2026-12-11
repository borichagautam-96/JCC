import express from 'express';
import db from '../database.js';
import {
  HttpError, fail, cleanStr, toPosInt, isDate, isEmail, q3, audit, requireManager, requireStaffRead, homeLocation, canSeeDispatch,
} from './core.js';
import { computeStock } from './stock.js';
import {
  EVENTS, getRule, processOutbox, retryOutbox, teamsConfigured, sendTest,
} from './notify.js';

// Dashboard, global search, notification settings and history, location master data, audit trail.

const router = express.Router();

const LOCATION_TYPES = ['central_warehouse', 'regional_warehouse', 'internal_store', 'department', 'project_location', 'customer_location', 'vendor_location', 'other_external'];

// ── Dashboard ───────────────────────────────────────────────────────────────

router.get('/dashboard', (req, res) => {
  try {
    const wide = req.logistics.manager || req.logistics.auditor;
    const loc = wide ? null : (homeLocation(req) || 0);
    const stock = computeStock({ locationId: loc });
    const sum = (k) => q3(stock.reduce((s, i) => s + i[k], 0));
    const scopeD = loc === null ? '' : 'AND (d.from_location_id = ? OR d.to_location_id = ?)';
    const pD = loc === null ? [] : [loc, loc];
    const dispatchRows = (extra, limit = 6) => db.prepare(`
      SELECT d.id, d.dispatch_no, d.transfer_no, d.dispatch_type, d.status, d.expected_delivery_date, d.dispatched_at,
             COALESCE(fl.name, d.from_name) AS from_name, COALESCE(tl.name, d.dest_name) AS to_name,
             (SELECT COALESCE(SUM(qty_sent), 0) FROM logistics_dispatch_lines WHERE dispatch_id = d.id) AS qty
      FROM logistics_dispatches d LEFT JOIN locations fl ON fl.id = d.from_location_id LEFT JOIN locations tl ON tl.id = d.to_location_id
      WHERE 1 = 1 ${scopeD} ${extra} ORDER BY d.id DESC LIMIT ${limit}`).all(...pD);
    const count = (sql, ...p) => db.prepare(sql).get(...p).c;

    const pendingReceipts = loc === null
      ? count("SELECT COUNT(*) AS c FROM logistics_dispatches WHERE status = 'in_transit'")
      : count("SELECT COUNT(*) AS c FROM logistics_dispatches WHERE status = 'in_transit' AND to_location_id = ?", loc);
    const overdue = count(`SELECT COUNT(*) AS c FROM logistics_dispatches d WHERE d.status = 'in_transit' AND d.expected_delivery_date IS NOT NULL AND d.expected_delivery_date < date('now') ${scopeD}`, ...pD);
    const discrepancies = loc === null
      ? count("SELECT COUNT(*) AS c FROM logistics_discrepancies WHERE status = 'open'")
      : count("SELECT COUNT(*) AS c FROM logistics_discrepancies WHERE status = 'open' AND location_id = ?", loc);
    const wideReq = req.logistics.manager || req.logistics.auditor || req.logistics.approver;
    const reqScope = wideReq ? '' : 'AND (q.requested_by = ? OR q.requesting_location_id = ?)';
    const reqP = wideReq ? [] : [req.user.id, loc || 0];

    const movements = db.prepare(`
      SELECT m.id, m.created_at, m.movement_type, m.bucket, m.qty_delta, i.name AS item_name, i.unit, l.name AS location_name, u.name AS created_by_name, m.reference
      FROM logistics_movements m JOIN logistics_items i ON i.id = m.item_id JOIN locations l ON l.id = m.location_id LEFT JOIN users u ON u.id = m.created_by
      ${loc === null ? '' : 'WHERE m.location_id = ?'} ORDER BY m.id DESC LIMIT 8`).all(...(loc === null ? [] : [loc]));

    // Stock is never added across different items (pens + bags means nothing): one row per item, and
    // one row per item per location.
    const items = stock
      .filter((i) => i.usable || i.quarantined || i.reserved || i.in_transit)
      .map((i) => ({
        item_id: i.item_id, name: i.name, item_code: i.item_code, unit: i.unit, available: i.available, usable: i.usable,
        reserved: i.reserved, quarantined: i.quarantined, in_transit: i.in_transit, low: i.low,
      }));
    const locationRows = [];
    for (const i of stock) for (const l of i.locations) {
      locationRows.push({ location_id: l.location_id, location_name: l.location_name, item_id: i.item_id, item_name: i.name, unit: i.unit, usable: l.usable, reserved: l.reserved, available: l.available, quarantined: l.quarantined });
    }
    locationRows.sort((a, b) => a.location_name.localeCompare(b.location_name) || a.item_name.localeCompare(b.item_name));

    res.json({
      scope: loc === null ? 'all' : 'location',
      totals: {
        items: stock.length, available: sum('available'), reserved: sum('reserved'), usable: sum('usable'), quarantined: sum('quarantined'),
        in_transit: sum('in_transit'), pending_receipts: pendingReceipts, low_stock: stock.filter((i) => i.low).length, overdue, open_discrepancies: discrepancies,
        pending_requests: count(`SELECT COUNT(*) AS c FROM logistics_requests q WHERE q.status = 'submitted' ${reqScope}`, ...reqP),
        awaiting_dispatch: count(`SELECT COUNT(*) AS c FROM logistics_requests q WHERE q.status IN ('approved', 'partially_dispatched') ${reqScope}`, ...reqP),
        pending_returns: count(`SELECT COUNT(*) AS c FROM logistics_dispatches d WHERE d.status = 'requested' ${scopeD}`, ...pD),
      },
      items,
      locations: locationRows,
      recent_movements: movements,
      pending_requests: db.prepare(`SELECT q.id, q.request_no, q.priority, q.required_date, q.status, rl.name AS requesting_location_name, ru.name AS requested_by_name
        FROM logistics_requests q JOIN locations rl ON rl.id = q.requesting_location_id LEFT JOIN users ru ON ru.id = q.requested_by
        WHERE q.status IN ('submitted', 'approved') ${reqScope} ORDER BY CASE q.status WHEN 'submitted' THEN 0 ELSE 1 END, q.id DESC LIMIT 6`).all(...reqP),
      outgoing: dispatchRows(`AND d.status = 'in_transit' ${loc === null ? '' : 'AND d.from_location_id = ' + Number(loc)}`),
      incoming: dispatchRows(`AND d.status = 'in_transit' ${loc === null ? '' : 'AND d.to_location_id = ' + Number(loc)}`),
      overdue_list: dispatchRows("AND d.status = 'in_transit' AND d.expected_delivery_date IS NOT NULL AND d.expected_delivery_date < date('now')"),
      low_stock: stock.filter((i) => i.low).slice(0, 6).map((i) => ({ item_id: i.item_id, name: i.name, unit: i.unit, usable: i.usable, in_transit: i.in_transit, reorder_level: Math.max(i.reorder_level, i.min_stock_level) })),
      discrepancies: db.prepare(`SELECT x.id, x.discrepancy_no, x.kind, x.qty, i.name AS item_name, i.unit, l.name AS location_name, d.transfer_no
        FROM logistics_discrepancies x JOIN logistics_items i ON i.id = x.item_id LEFT JOIN locations l ON l.id = x.location_id LEFT JOIN logistics_dispatches d ON d.id = x.dispatch_id
        WHERE x.status = 'open' ${loc === null ? '' : 'AND x.location_id = ' + Number(loc)} ORDER BY x.id DESC LIMIT 6`).all(),
      notifications: wide ? db.prepare("SELECT id, event_type, channel, subject, status, created_at FROM logistics_outbox WHERE status != 'skipped' ORDER BY id DESC LIMIT 6").all() : [],
    });
  } catch (error) {
    fail(res, error, 'Failed to build the dashboard');
  }
});

// ── Global search ───────────────────────────────────────────────────────────

router.get('/search', (req, res) => {
  try {
    const text = cleanStr(req.query.q, 60);
    if (!text || text.length < 2) return res.json([]);
    const like = `%${text}%`;
    const hits = [];
    const wide = req.logistics.manager || req.logistics.auditor;
    if (wide) {
      for (const i of db.prepare('SELECT id, name, item_code, sku FROM logistics_items WHERE name LIKE ? OR item_code LIKE ? OR sku LIKE ? LIMIT 6').all(like, like, like)) {
        hits.push({ type: 'Item', title: i.name, subtitle: [i.item_code, i.sku].filter(Boolean).join(' · '), link: `/logistics/ledger?item_id=${i.id}` });
      }
      for (const g of db.prepare('SELECT id, grn_no, vendor_name, po_number, invoice_no FROM logistics_grn WHERE grn_no LIKE ? OR vendor_name LIKE ? OR po_number LIKE ? OR invoice_no LIKE ? OR challan_no LIKE ? LIMIT 6').all(like, like, like, like, like)) {
        hits.push({ type: 'GRN', title: g.grn_no, subtitle: [g.vendor_name, g.po_number && `PO ${g.po_number}`, g.invoice_no && `Inv ${g.invoice_no}`].filter(Boolean).join(' · '), link: `/logistics/grn?q=${encodeURIComponent(g.grn_no)}` });
      }
      for (const l of db.prepare('SELECT id, name FROM locations WHERE name LIKE ? LIMIT 4').all(like)) hits.push({ type: 'Location', title: l.name, subtitle: '', link: `/logistics/locations` });
    }
    const ds = db.prepare(`SELECT d.id, d.dispatch_no, d.transfer_no, d.challan_no, d.status, d.from_location_id, d.to_location_id, d.dest_name FROM logistics_dispatches d
      WHERE d.dispatch_no LIKE ? OR d.transfer_no LIKE ? OR d.challan_no LIKE ? OR d.dest_name LIKE ? OR d.dest_org LIKE ? OR d.dest_contact LIKE ? LIMIT 20`).all(like, like, like, like, like, like);
    for (const d of ds.filter((x) => canSeeDispatch(req, x)).slice(0, 8)) {
      hits.push({ type: 'Transfer', title: d.transfer_no || d.dispatch_no, subtitle: [d.challan_no, d.dest_name, d.status.replace('_', ' ')].filter(Boolean).join(' · '), link: `/logistics/transfers/${d.id}` });
    }
    const rq = db.prepare('SELECT q.id, q.request_no, q.status, q.requested_by, q.requesting_location_id FROM logistics_requests q WHERE q.request_no LIKE ? OR q.purpose LIKE ? LIMIT 10').all(like, like);
    const wideReq = wide || req.logistics.approver;
    for (const q of rq.filter((x) => wideReq || x.requested_by === req.user.id || x.requesting_location_id === homeLocation(req)).slice(0, 5)) {
      hits.push({ type: 'Request', title: q.request_no, subtitle: q.status.replace('_', ' '), link: `/logistics/requests?q=${encodeURIComponent(q.request_no)}` });
    }
    res.json(hits);
  } catch (error) {
    fail(res, error, 'Search failed');
  }
});

// ── Locations (logistics view of the shared master) ─────────────────────────

router.get('/locations', requireStaffRead, (req, res) => {
  try {
    res.json(db.prepare(`SELECT l.id, l.name, l.code, l.active, l.location_type, l.address, l.contact_person, l.contact_phone, l.responsible_user_id, u.name AS responsible_name
      FROM locations l LEFT JOIN users u ON u.id = l.responsible_user_id ORDER BY l.name COLLATE NOCASE`).all());
  } catch (error) {
    fail(res, error, 'Failed to fetch locations');
  }
});

router.put('/locations/:id', requireManager, (req, res) => {
  try {
    const l = db.prepare('SELECT * FROM locations WHERE id = ?').get(toPosInt(req.params.id));
    if (!l) throw new HttpError(404, 'Location not found');
    const b = req.body || {};
    const type = b.location_type === undefined ? l.location_type : b.location_type;
    if (type && !LOCATION_TYPES.includes(type)) throw new HttpError(400, 'Unknown location type');
    const responsible = b.responsible_user_id === undefined ? l.responsible_user_id : (toPosInt(b.responsible_user_id) || null);
    if (responsible && !db.prepare('SELECT 1 FROM users WHERE id = ? AND deleted_at IS NULL').get(responsible)) throw new HttpError(400, 'Responsible person not found');
    db.prepare('UPDATE locations SET location_type = ?, address = ?, contact_person = ?, contact_phone = ?, responsible_user_id = ? WHERE id = ?').run(
      type || 'internal_store', b.address === undefined ? l.address : cleanStr(b.address, 300), b.contact_person === undefined ? l.contact_person : cleanStr(b.contact_person, 120),
      b.contact_phone === undefined ? l.contact_phone : cleanStr(b.contact_phone, 40), responsible, l.id);
    audit(req.user, 'location', l.id, 'updated', { location_type: type });
    res.json({ message: 'Location updated' });
  } catch (error) {
    fail(res, error, 'Failed to update the location');
  }
});

router.get('/people', requireManager, (req, res) => {
  try {
    res.json(db.prepare("SELECT id, name, email FROM users WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE LIMIT 500").all());
  } catch (error) {
    fail(res, error, 'Failed to fetch users');
  }
});

// ── Notifications ───────────────────────────────────────────────────────────

router.get('/notifications', requireStaffRead, (req, res) => {
  try {
    const where = [];
    const params = [];
    if (['pending', 'sent', 'failed', 'skipped'].includes(req.query.status)) { where.push('status = ?'); params.push(req.query.status); }
    if (['email', 'teams'].includes(req.query.channel)) { where.push('channel = ?'); params.push(req.query.channel); }
    if (EVENTS[req.query.event_type]) { where.push('event_type = ?'); params.push(req.query.event_type); }
    const rows = db.prepare(`SELECT id, event_type, channel, subject, to_addrs, status, attempts, last_error, entity_type, entity_id, created_at, sent_at, next_attempt_at
      FROM logistics_outbox ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 300`).all(...params);
    const counts = Object.fromEntries(db.prepare('SELECT status, COUNT(*) AS c FROM logistics_outbox GROUP BY status').all().map((r) => [r.status, r.c]));
    res.json({ rows, counts });
  } catch (error) {
    fail(res, error, 'Failed to fetch notifications');
  }
});

router.get('/notifications/status', requireStaffRead, (req, res) => {
  try {
    res.json({
      teams_configured: teamsConfigured(),
      email_sender: db.prepare("SELECT value FROM logistics_settings WHERE key = 'email_sender'").get()?.value || process.env.SMTP_SENDER || '',
    });
  } catch (error) {
    fail(res, error, 'Failed to read the status');
  }
});

router.put('/notifications/sender', requireManager, (req, res) => {
  try {
    const v = cleanStr(req.body?.email_sender, 120);
    if (v && !isEmail(v)) throw new HttpError(400, 'Sender must be a valid email address');
    db.prepare('INSERT INTO logistics_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('email_sender', v || '');
    audit(req.user, 'settings', null, 'email_sender_changed', { email_sender: v });
    res.json({ message: 'Sender saved' });
  } catch (error) {
    fail(res, error, 'Failed to save the sender');
  }
});

router.post('/notifications/:id/retry', requireManager, (req, res) => {
  try {
    if (!retryOutbox(toPosInt(req.params.id))) throw new HttpError(409, 'Only failed or skipped notifications can be retried');
    res.json({ message: 'Queued for another attempt' });
  } catch (error) {
    fail(res, error, 'Failed to retry');
  }
});

router.post('/notifications/send-now', requireManager, async (req, res) => {
  try {
    res.json({ message: 'Done', ...(await processOutbox({ limit: 50 })) });
  } catch (error) {
    fail(res, error, 'Failed to send');
  }
});

router.post('/notifications/test', requireManager, async (req, res) => {
  try {
    await sendTest({ channel: req.body?.channel === 'teams' ? 'teams' : 'email', to: cleanStr(req.body?.to, 120) });
    res.json({ message: 'Test sent' });
  } catch (error) {
    res.status(502).json({ error: `Test failed: ${error.message}` });
  }
});

router.get('/notifications/rules', requireStaffRead, (req, res) => {
  try {
    res.json(Object.entries(EVENTS).map(([event_type, label]) => ({ ...getRule(event_type), event_type, label })));
  } catch (error) {
    fail(res, error, 'Failed to fetch rules');
  }
});

router.put('/notifications/rules/:event', requireManager, (req, res) => {
  try {
    const event = req.params.event;
    if (!EVENTS[event]) throw new HttpError(404, 'Unknown event');
    const list = (v) => {
      const items = String(v || '').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
      const bad = items.find((x) => !isEmail(x));
      if (bad) throw new HttpError(400, `"${bad}" is not a valid email address`);
      return items.join(', ') || null;
    };
    const channel = cleanStr(req.body?.teams_channel, 40);
    if (channel && !/^[A-Za-z0-9_-]+$/.test(channel)) throw new HttpError(400, 'Channel names use letters, numbers, - and _ only');
    db.prepare(`INSERT INTO logistics_notification_rules (event_type, email_enabled, teams_enabled, teams_channel, extra_to, extra_cc, updated_by, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
                ON CONFLICT(event_type) DO UPDATE SET email_enabled = excluded.email_enabled, teams_enabled = excluded.teams_enabled,
                  teams_channel = excluded.teams_channel, extra_to = excluded.extra_to, extra_cc = excluded.extra_cc, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(event, req.body?.email_enabled ? 1 : 0, req.body?.teams_enabled ? 1 : 0, channel, list(req.body?.extra_to), list(req.body?.extra_cc), req.user.id);
    audit(req.user, 'settings', null, 'notification_rule_changed', { event });
    res.json({ message: 'Saved' });
  } catch (error) {
    fail(res, error, 'Failed to save the rule');
  }
});

router.get('/notifications/preferences', (req, res) => {
  try {
    const off = new Set(db.prepare('SELECT event_type FROM logistics_notification_prefs WHERE user_id = ? AND email_enabled = 0').all(req.user.id).map((r) => r.event_type));
    res.json(Object.entries(EVENTS).map(([event_type, label]) => ({ event_type, label, email_enabled: off.has(event_type) ? 0 : 1 })));
  } catch (error) {
    fail(res, error, 'Failed to fetch preferences');
  }
});

router.put('/notifications/preferences', (req, res) => {
  try {
    const prefs = Array.isArray(req.body?.preferences) ? req.body.preferences : [];
    db.transaction(() => {
      for (const p of prefs) {
        if (!EVENTS[p?.event_type]) continue;
        db.prepare('INSERT INTO logistics_notification_prefs (user_id, event_type, email_enabled) VALUES (?, ?, ?) ON CONFLICT(user_id, event_type) DO UPDATE SET email_enabled = excluded.email_enabled')
          .run(req.user.id, p.event_type, p.email_enabled ? 1 : 0);
      }
    })();
    res.json({ message: 'Preferences saved' });
  } catch (error) {
    fail(res, error, 'Failed to save preferences');
  }
});

// ── Audit trail ─────────────────────────────────────────────────────────────

router.get('/audit', requireStaffRead, (req, res) => {
  try {
    const where = [];
    const params = [];
    if (cleanStr(req.query.entity_type, 30)) { where.push('entity_type = ?'); params.push(cleanStr(req.query.entity_type, 30)); }
    if (toPosInt(req.query.entity_id)) { where.push('entity_id = ?'); params.push(toPosInt(req.query.entity_id)); }
    if (toPosInt(req.query.user_id)) { where.push('user_id = ?'); params.push(toPosInt(req.query.user_id)); }
    if (isDate(req.query.date_from)) { where.push('date(created_at) >= ?'); params.push(req.query.date_from); }
    if (isDate(req.query.date_to)) { where.push('date(created_at) <= ?'); params.push(req.query.date_to); }
    res.json(db.prepare(`SELECT * FROM logistics_audit ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 500`).all(...params));
  } catch (error) {
    fail(res, error, 'Failed to fetch the audit trail');
  }
});

export default router;

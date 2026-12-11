import db from '../database.js';
import { sendMailRaw } from '../utils/emailService.js';
import { isEmail } from './core.js';
import { renderEmail, portalUrl } from '../utils/emailLayout.js';

// Logistics notifications: an OUTBOX, so a slow or failing mail server / Teams webhook can
// never undo or block a stock movement.
//
//   emit()          — called while the business transaction is open. Writes the in-app
//                     notification and the outbox rows (one per channel). That is all.
//   processOutbox() — run by a timer. Sends what is due, records success or failure, and
//                     backs off (2, 4, 8, 16 minutes) before giving up. A failed row can be
//                     retried by hand from the Notifications screen.
//
// Duplicates are impossible by construction: every row has a UNIQUE dedupe key, e.g.
// "receipt_confirmed:42", so emitting the same event twice stores it once.
//
// Secrets (SMTP, Teams webhook URLs) live in server environment variables only.

export const EVENTS = {
  request_created: 'New material request',
  request_approved: 'Request approved',
  request_rejected: 'Request rejected',
  dispatch_created: 'Material dispatched (in transit)',
  receipt_confirmed: 'Material received',
  receipt_partial: 'Partial receipt',
  receipt_discrepancy: 'Shortage or damage reported',
  delivery_overdue: 'Delivery overdue',
  return_requested: 'Return requested',
  return_approved: 'Return approved',
  return_received: 'Return received',
  low_stock: 'Low stock',
  grn_posted: 'Goods received (GRN)',
  external_ack: 'External delivery acknowledged',
};

const MAX_ATTEMPTS = 5;

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const getRule = (eventType) => {
  const row = db.prepare('SELECT * FROM logistics_notification_rules WHERE event_type = ?').get(eventType);
  return row || { event_type: eventType, email_enabled: 1, teams_enabled: 1, teams_channel: null, extra_to: null, extra_cc: null };
};

const splitEmails = (v) => String(v || '').split(/[,;\s]+/).map((s) => s.trim()).filter(isEmail);

// How each event is shown in the coloured status bar of the email.
const EVENT_STATUS = {
  request_created: ['warning', 'Approval Required'],
  request_approved: ['success', 'Request Approved'],
  request_rejected: ['danger', 'Request Rejected'],
  dispatch_created: ['info', 'Dispatched — In Transit'],
  receipt_confirmed: ['success', 'Material Received'],
  receipt_partial: ['warning', 'Partial Receipt'],
  receipt_discrepancy: ['danger', 'Shortage or Damage Reported'],
  delivery_overdue: ['danger', 'Delivery Overdue'],
  return_requested: ['warning', 'Return Requested'],
  return_approved: ['success', 'Return Approved'],
  return_received: ['success', 'Return Received'],
  low_stock: ['warning', 'Low Stock'],
  grn_posted: ['success', 'Goods Received'],
  external_ack: ['info', 'Delivery Acknowledged'],
};

export const htmlFor = (title, text, facts, eventType) => {
  const [kind, label] = EVENT_STATUS[eventType] || ['info', EVENTS[eventType] || (eventType === 'test' ? 'Test Notification' : 'Notification')];
  const link = portalUrl('/logistics');
  return renderEmail({
    module: 'Logistics',
    status: { kind, label },
    heading: title,
    intro: String(text ?? '').split(/\n+/).filter(Boolean),
    rows: (facts || []).map(([k, v]) => [k, v]),
    cta: link ? { label: 'Open Logistics', href: link } : null,
    preheader: title,
  });
};

const insertOutbox = (row) => db.prepare(`
  INSERT OR IGNORE INTO logistics_outbox
    (event_type, channel, dedupe_key, to_addrs, cc_addrs, subject, body_text, body_html, facts, entity_type, entity_id, status, last_error)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`).run(row.event_type, row.channel, row.dedupe_key, row.to ? JSON.stringify(row.to) : null, row.cc ? JSON.stringify(row.cc) : null,
  row.subject, row.text, row.html || null, JSON.stringify(row.facts || []), row.entity_type || null, row.entity_id || null,
  row.status || 'pending', row.last_error || null);

// Queue one event. `userIds` are the people who should hear about it; the rule adds any
// configured extra recipients. Never throws: a notification problem must not fail the caller.
export const emit = (eventType, {
  dedupe, subject, text, facts = [], userIds = [], entityType = null, entityId = null, type = 'info', skipUserIds = [],
}) => {
  try {
    const rule = getRule(eventType);
    const base = `${eventType}:${dedupe}`;
    const skip = new Set(skipUserIds);
    const ids = [...new Set(userIds)].filter((id) => id && !skip.has(id));

    // Email: only people who have not opted out of this event.
    const people = ids.length
      ? db.prepare(`SELECT u.id, u.email FROM users u
                    WHERE u.id IN (${ids.map(() => '?').join(',')}) AND u.deleted_at IS NULL
                      AND NOT EXISTS (SELECT 1 FROM logistics_notification_prefs p WHERE p.user_id = u.id AND p.event_type = ? AND p.email_enabled = 0)`).all(...ids, eventType)
      : [];
    const to = [...new Set([...people.map((p) => p.email).filter(isEmail), ...splitEmails(rule.extra_to)])];
    const cc = splitEmails(rule.extra_cc);

    const emailRow = {
      event_type: eventType, channel: 'email', dedupe_key: `${base}:email`, to, cc, subject, text, facts,
      html: htmlFor(subject, text, facts, eventType), entity_type: entityType, entity_id: entityId,
      status: rule.email_enabled ? (to.length ? 'pending' : 'skipped') : 'skipped',
      last_error: rule.email_enabled ? (to.length ? null : 'No recipients with an email address') : 'Email disabled for this event',
    };
    const first = insertOutbox(emailRow);
    insertOutbox({
      event_type: eventType, channel: 'teams', dedupe_key: `${base}:teams`, subject, text, facts, entity_type: entityType, entity_id: entityId,
      status: rule.teams_enabled ? 'pending' : 'skipped', last_error: rule.teams_enabled ? null : 'Teams disabled for this event',
    });

    // First time we have seen this event: tell people inside the app too.
    if (first.changes > 0 && ids.length) {
      const stmt = db.prepare('INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, ?)');
      for (const id of ids) stmt.run(id, subject, text.split('\n')[0].slice(0, 300), type);
    }
  } catch (error) {
    console.error('[logistics] could not queue notification:', error);
  }
};

// An email to an address that is not a user (an external recipient), queued like any other.
export const queueDirectEmail = ({ dedupe, to, subject, text, facts = [], entityType = null, entityId = null }) => {
  try {
    insertOutbox({
      event_type: 'external_ack', channel: 'email', dedupe_key: `direct:${dedupe}`, to: [to], cc: [], subject, text, facts,
      html: htmlFor(subject, text, facts, 'external_ack'), entity_type: entityType, entity_id: entityId, status: isEmail(to) ? 'pending' : 'skipped',
      last_error: isEmail(to) ? null : 'Invalid email address',
    });
  } catch (error) {
    console.error('[logistics] could not queue direct email:', error);
  }
};

// ── Senders (replaceable in tests) ──────────────────────────────────────────

const teamsUrl = (channel) => {
  const named = channel ? process.env[`LOGISTICS_TEAMS_WEBHOOK_URL_${String(channel).toUpperCase().replace(/[^A-Z0-9]/g, '_')}`] : null;
  return String(named || process.env.LOGISTICS_TEAMS_WEBHOOK_URL || '').trim();
};

export const teamsConfigured = () => /^https:\/\//i.test(teamsUrl());

const teamsBody = ({ subject, text, facts }) => {
  if (String(process.env.LOGISTICS_TEAMS_FORMAT || '').toLowerCase() === 'messagecard') {
    return {
      '@type': 'MessageCard', '@context': 'http://schema.org/extensions', summary: subject, title: subject, text,
      sections: [{ facts: facts.map(([name, value]) => ({ name, value: String(value ?? '') })) }],
    };
  }
  return {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4',
        body: [
          { type: 'TextBlock', size: 'Medium', weight: 'Bolder', text: subject, wrap: true },
          { type: 'TextBlock', text, wrap: true },
          ...(facts.length ? [{ type: 'FactSet', facts: facts.map(([title, value]) => ({ title, value: String(value ?? '') })) }] : []),
        ],
      },
    }],
  };
};

const defaultSenders = {
  email: async ({ to, cc, subject, html, text }) => {
    const from = db.prepare("SELECT value FROM logistics_settings WHERE key = 'email_sender'").get()?.value;
    await sendMailRaw({ to, cc, subject, html, text, from });
  },
  teams: async (message, channel) => {
    const url = teamsUrl(channel);
    if (!/^https:\/\//i.test(url)) { const e = new Error('Teams webhook not configured'); e.permanent = true; throw e; }
    const res = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(teamsBody(message)),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`Teams responded ${res.status}`);
  },
};

let senders = { ...defaultSenders };
export const setSenders = (override) => { senders = { ...defaultSenders, ...(override || {}) }; };

// Send everything that is due. Returns counts, mainly for tests and the "send now" button.
export const processOutbox = async ({ limit = 25 } = {}) => {
  const due = db.prepare(`
    SELECT * FROM logistics_outbox
    WHERE status = 'pending' AND next_attempt_at <= datetime('now')
    ORDER BY id LIMIT ?
  `).all(limit);
  const stats = { sent: 0, failed: 0, retry: 0, skipped: 0 };
  for (const row of due) {
    const facts = JSON.parse(row.facts || '[]');
    try {
      if (row.channel === 'email') {
        await senders.email({ to: JSON.parse(row.to_addrs || '[]'), cc: JSON.parse(row.cc_addrs || '[]'), subject: row.subject, html: row.body_html, text: row.body_text });
      } else {
        await senders.teams({ subject: row.subject, text: row.body_text, facts }, getRule(row.event_type).teams_channel);
      }
      db.prepare("UPDATE logistics_outbox SET status = 'sent', attempts = attempts + 1, sent_at = datetime('now'), last_error = NULL WHERE id = ?").run(row.id);
      stats.sent += 1;
    } catch (error) {
      const attempts = row.attempts + 1;
      if (error.permanent) {
        db.prepare("UPDATE logistics_outbox SET status = 'skipped', attempts = ?, last_error = ? WHERE id = ?").run(attempts, error.message, row.id);
        stats.skipped += 1;
      } else if (attempts >= MAX_ATTEMPTS) {
        db.prepare("UPDATE logistics_outbox SET status = 'failed', attempts = ?, last_error = ? WHERE id = ?").run(attempts, String(error.message).slice(0, 500), row.id);
        stats.failed += 1;
      } else {
        const minutes = 2 ** attempts; // 2, 4, 8, 16
        db.prepare(`UPDATE logistics_outbox SET attempts = ?, last_error = ?, next_attempt_at = datetime('now', ?) WHERE id = ?`)
          .run(attempts, String(error.message).slice(0, 500), `+${minutes} minutes`, row.id);
        stats.retry += 1;
      }
    }
  }
  return stats;
};

// Used by the "send a test" buttons: sends immediately and reports the result.
export const sendTest = async ({ channel, to }) => {
  const message = { subject: 'InFloAI Logistics – test notification', text: 'If you can read this, notifications are working.', facts: [['Sent at', new Date().toISOString()]] };
  if (channel === 'teams') {
    await senders.teams(message, null);
  } else {
    if (!isEmail(to)) throw new Error('Enter a valid email address');
    await senders.email({ to: [to], cc: [], subject: message.subject, text: message.text, html: htmlFor(message.subject, message.text, message.facts, 'test') });
  }
};

// Put a failed (or skipped-by-mistake) row back in the queue.
export const retryOutbox = (id) => {
  const r = db.prepare("UPDATE logistics_outbox SET status = 'pending', attempts = 0, next_attempt_at = datetime('now'), last_error = NULL WHERE id = ? AND status IN ('failed', 'skipped')").run(id);
  return r.changes > 0;
};

// Deliveries that should have arrived by now. Once per dispatch (dedupe key), so the hourly scan
// never repeats itself.
export const scanOverdue = (managerIds, receiverIds) => {
  const rows = db.prepare(`
    SELECT d.*, tl.name AS to_name, fl.name AS from_name_l
    FROM logistics_dispatches d
    LEFT JOIN locations tl ON tl.id = d.to_location_id
    LEFT JOIN locations fl ON fl.id = d.from_location_id
    WHERE d.status = 'in_transit' AND d.expected_delivery_date IS NOT NULL
      AND d.expected_delivery_date < date('now') AND d.overdue_notified_at IS NULL
  `).all();
  for (const d of rows) {
    emit('delivery_overdue', {
      dedupe: String(d.id), entityType: 'dispatch', entityId: d.id, type: 'warning',
      subject: `Delivery overdue – ${d.transfer_no || d.dispatch_no}`,
      text: `${d.transfer_no || d.dispatch_no} was expected on ${d.expected_delivery_date} and has not been fully received.`,
      facts: [['Transfer ID', d.transfer_no || d.dispatch_no], ['Destination', d.to_name || d.dest_name || '—'], ['Expected', d.expected_delivery_date], ['Status', 'IN TRANSIT']],
      userIds: [d.created_by, ...managerIds(), ...receiverIds(d.to_location_id)],
    });
    db.prepare("UPDATE logistics_dispatches SET overdue_notified_at = datetime('now') WHERE id = ?").run(d.id);
  }
  return rows.length;
};

let timers = [];
export const startLogisticsWorker = (managerIds, receiverIds) => {
  if (timers.length) return;
  const tick = () => processOutbox().catch((e) => console.error('[logistics] outbox run failed:', e));
  const sweep = () => { try { scanOverdue(managerIds, receiverIds); } catch (e) { console.error('[logistics] overdue scan failed:', e); } };
  timers = [setInterval(tick, 30 * 1000), setInterval(sweep, 60 * 60 * 1000)];
  timers.forEach((t) => t.unref?.());
  setTimeout(sweep, 15 * 1000).unref?.();
};

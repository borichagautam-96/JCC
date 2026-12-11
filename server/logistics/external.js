import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { fileURLToPath } from 'node:url';
import db from '../database.js';
import {
  HttpError, fail, cleanStr, toPosInt, isEmail, audit, canSeeDispatch, requireManager, managerIds, homeLocation,
} from './core.js';
import { postReceipt, loadLines, baseUrl } from './dispatches.js';
import { emit, queueDirectEmail } from './notify.js';

// Documents (delivery proof, challans, GRN papers) and acknowledgement links for people who have no
// JCC account.
//
// Files live OUTSIDE the publicly served /uploads folder and are only streamed through an
// authenticated route that checks the caller may see the record they belong to.
// Acknowledgement links carry a random 256-bit token (only its hash is stored), expire, work a
// limited number of times, require the recipient to quote the delivery's own reference, are
// rate limited, and reveal nothing about internal stock.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PRIVATE_DIR = path.join(__dirname, '../private/logistics');
fs.mkdirSync(PRIVATE_DIR, { recursive: true });

const MAX_BYTES = 10 * 1024 * 1024;
// Extension → [mime, magic-number check]. The extension is chosen by US, never taken from the client.
const TYPES = {
  '.pdf': ['application/pdf', (b) => b.subarray(0, 4).toString() === '%PDF'],
  '.png': ['image/png', (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  '.jpg': ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8],
  '.jpeg': ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8],
  '.webp': ['image/webp', (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP'],
};
const KINDS = ['delivery_proof', 'acknowledgement', 'photo', 'grn_document', 'challan', 'other'];

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } });

// Who may see / add documents for a record.
const entityAccess = (req, type, id) => {
  if (type === 'dispatch') {
    const d = db.prepare('SELECT * FROM logistics_dispatches WHERE id = ?').get(id);
    return !!d && canSeeDispatch(req, d);
  }
  if (type === 'receipt') {
    const d = db.prepare('SELECT d.* FROM logistics_receipts r JOIN logistics_dispatches d ON d.id = r.dispatch_id WHERE r.id = ?').get(id);
    return !!d && canSeeDispatch(req, d);
  }
  if (type === 'grn') return (req.logistics.manager || req.logistics.auditor) && !!db.prepare('SELECT 1 FROM logistics_grn WHERE id = ?').get(id);
  if (type === 'request') {
    const r = db.prepare('SELECT * FROM logistics_requests WHERE id = ?').get(id);
    return !!r && (req.logistics.manager || req.logistics.auditor || req.logistics.approver || r.requested_by === req.user.id
      || (homeLocation(req) && r.requesting_location_id === homeLocation(req)));
  }
  return false;
};
// Adding is narrower than seeing: auditors are read-only.
const mayAttach = (req, type, id) => !req.logistics.auditor || req.logistics.manager ? entityAccess(req, type, id) : false;

export const attachmentsRouter = express.Router();

attachmentsRouter.post('/', (req, res) => {
  upload.single('file')(req, res, (err) => {
    try {
      if (err) throw new HttpError(400, err.code === 'LIMIT_FILE_SIZE' ? 'That file is larger than 10 MB' : 'Upload failed');
      const type = String(req.body?.entity_type || '');
      const id = toPosInt(req.body?.entity_id);
      const kind = KINDS.includes(req.body?.kind) ? req.body.kind : 'other';
      if (!['dispatch', 'grn', 'receipt', 'request'].includes(type) || !id) throw new HttpError(400, 'Say what the document belongs to');
      if (!mayAttach(req, type, id)) throw new HttpError(404, 'Record not found');
      if (!req.file) throw new HttpError(400, 'Choose a file');
      const ext = path.extname(req.file.originalname || '').toLowerCase();
      const spec = TYPES[ext];
      if (!spec) throw new HttpError(400, 'Only PDF, PNG, JPG and WEBP files are accepted');
      if (!spec[1](req.file.buffer)) throw new HttpError(400, 'The file content does not match its type');
      const stored = `${crypto.randomUUID()}${ext}`;
      fs.writeFileSync(path.join(PRIVATE_DIR, stored), req.file.buffer);
      const row = db.prepare('INSERT INTO logistics_attachments (entity_type, entity_id, kind, original_name, stored_name, mime, size, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(type, id, kind, path.basename(req.file.originalname).slice(0, 120), stored, spec[0], req.file.size, req.user.id);
      audit(req.user, type, id, 'document_added', { name: req.file.originalname, kind });
      res.json({ id: Number(row.lastInsertRowid), message: 'Document added' });
    } catch (error) {
      fail(res, error, 'Failed to save the document');
    }
  });
});

attachmentsRouter.get('/', (req, res) => {
  try {
    const type = String(req.query.entity_type || '');
    const id = toPosInt(req.query.entity_id);
    if (!id || !entityAccess(req, type, id)) throw new HttpError(404, 'Record not found');
    // A dispatch's documents include those attached to its receipts.
    const rows = type === 'dispatch'
      ? db.prepare(`SELECT a.*, u.name AS uploaded_by_name FROM logistics_attachments a LEFT JOIN users u ON u.id = a.uploaded_by
          WHERE (a.entity_type = 'dispatch' AND a.entity_id = ?) OR (a.entity_type = 'receipt' AND a.entity_id IN (SELECT id FROM logistics_receipts WHERE dispatch_id = ?))
          ORDER BY a.id DESC`).all(id, id)
      : db.prepare(`SELECT a.*, u.name AS uploaded_by_name FROM logistics_attachments a LEFT JOIN users u ON u.id = a.uploaded_by
          WHERE a.entity_type = ? AND a.entity_id = ? ORDER BY a.id DESC`).all(type, id);
    res.json(rows.map(({ stored_name, ...rest }) => rest));
  } catch (error) {
    fail(res, error, 'Failed to list documents');
  }
});

attachmentsRouter.get('/:id/file', (req, res) => {
  try {
    const a = db.prepare('SELECT * FROM logistics_attachments WHERE id = ?').get(toPosInt(req.params.id));
    if (!a || !entityAccess(req, a.entity_type, a.entity_id)) throw new HttpError(404, 'Document not found');
    const file = path.join(PRIVATE_DIR, path.basename(a.stored_name));
    if (!fs.existsSync(file)) throw new HttpError(404, 'The file is no longer on the server');
    res.setHeader('Content-Type', a.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="${a.original_name.replace(/["\r\n]/g, '')}"`);
    res.sendFile(file);
  } catch (error) {
    fail(res, error, 'Failed to open the document');
  }
});

// ── Acknowledgement links (staff side) ──────────────────────────────────────

const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');

export const ackAdminRouter = express.Router();

ackAdminRouter.post('/:id/ack-link', requireManager, (req, res) => {
  try {
    const d = db.prepare('SELECT * FROM logistics_dispatches WHERE id = ?').get(toPosInt(req.params.id));
    if (!d) throw new HttpError(404, 'Dispatch not found');
    if (d.dest_type === 'location') throw new HttpError(400, 'Internal destinations confirm receipt inside JCC');
    if (d.status !== 'in_transit') throw new HttpError(409, 'Only a delivery that is still in transit can be acknowledged');
    const email = cleanStr(req.body?.recipient_email, 120) || d.dest_email;
    if (email && !isEmail(email)) throw new HttpError(400, 'Recipient email is not valid');
    const hours = Math.min(Math.max(Number(req.body?.expires_in_hours) || 72, 1), 24 * 14);
    const token = crypto.randomBytes(32).toString('base64url');
    // Older unused links for this delivery stop working: one live link at a time.
    db.prepare('UPDATE logistics_ack_tokens SET revoked = 1 WHERE dispatch_id = ? AND revoked = 0').run(d.id);
    db.prepare("INSERT INTO logistics_ack_tokens (dispatch_id, token_hash, recipient_email, expires_at, max_uses, created_by) VALUES (?, ?, ?, datetime('now', ?), 1, ?)")
      .run(d.id, hash(token), email || null, `+${hours} hours`, req.user.id);
    const expires = db.prepare("SELECT datetime('now', ?) AS t").get(`+${hours} hours`).t;
    const url = `${baseUrl(req)}/ack/${token}`;
    audit(req.user, 'dispatch', d.id, 'ack_link_issued', { hours, email: email || null });
    if (email) {
      queueDirectEmail({
        dedupe: `ack-${d.id}-${crypto.randomBytes(6).toString('hex')}`, to: email, entityType: 'dispatch', entityId: d.id,
        subject: `Please confirm delivery – ${d.challan_no || d.dispatch_no}`,
        text: `A delivery is on its way to ${d.dest_name}. When it arrives, please confirm what you received using the secure link below. You will need the challan reference printed on the delivery paperwork.\n\n${url}\n\nThis link works once and expires in ${hours} hours.`,
        facts: [['Challan', d.challan_no || d.dispatch_no], ['Expected', d.expected_delivery_date || '—']],
      });
    }
    // The link is shown ONCE; only its hash is kept.
    res.json({ url, expires_at: expires, emailed: !!email, message: 'Acknowledgement link created' });
  } catch (error) {
    fail(res, error, 'Failed to create the link');
  }
});

// ── Acknowledgement page (no login) ─────────────────────────────────────────

const ackLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ error: 'Too many attempts. Please try again later.' }),
});

export const publicRouter = express.Router();
publicRouter.use(ackLimiter);

const liveToken = (token) => {
  const t = db.prepare('SELECT * FROM logistics_ack_tokens WHERE token_hash = ?').get(hash(String(token || '')));
  const bad = () => { throw new HttpError(404, 'This link is not valid any more. Ask the sender for a new one.'); };
  if (!t || t.revoked || t.used_count >= t.max_uses) bad();
  if (db.prepare("SELECT 1 FROM logistics_ack_tokens WHERE id = ? AND expires_at > datetime('now')").get(t.id) === null) bad();
  const d = db.prepare('SELECT * FROM logistics_dispatches WHERE id = ?').get(t.dispatch_id);
  if (!d || d.status !== 'in_transit' || d.dest_type === 'location') bad();
  return { t, d };
};

publicRouter.get('/ack/:token', (req, res) => {
  try {
    const { d } = liveToken(req.params.token);
    // Deliberately minimal: who it is for and what to count. No stock, no internal locations.
    res.json({
      destination: d.dest_name, organisation: d.dest_org, expected_delivery_date: d.expected_delivery_date,
      lines: loadLines(d.id).filter((l) => l.qty_outstanding > 0).map((l) => ({ line_id: l.id, item_name: l.item_name, unit: l.unit, qty_outstanding: l.qty_outstanding, qty_decimals: l.qty_decimals })),
    });
  } catch (error) {
    fail(res, error, 'Failed to open the link');
  }
});

publicRouter.post('/ack/:token', (req, res) => {
  try {
    const name = cleanStr(req.body?.receiver_name, 120);
    if (!name) throw new HttpError(400, 'Please enter your name');
    const reference = String(req.body?.reference || '').trim().toLowerCase();
    // Quoting the challan reference proves the person is holding the delivery paperwork.
    // The single-use token is the duplicate guard here: a second submission finds it spent.
    const out = db.transaction(() => {
      const { t, d } = liveToken(req.params.token);
      const refs = [d.challan_no, d.dispatch_no, d.transfer_no].filter(Boolean).map((x) => x.toLowerCase());
      if (!reference || !refs.includes(reference)) throw new HttpError(403, 'That reference does not match this delivery');
      const r = postReceipt(d.id, req.body, { userId: null, name: `${name} (external)`, external: true });
      db.prepare('UPDATE logistics_ack_tokens SET used_count = used_count + 1 WHERE id = ?').run(t.id);
      audit({ id: null, name: `${name} (external)` }, 'dispatch', d.id, 'external_ack', { confirmation_no: r.confirmationNo });
      emit('external_ack', {
        dedupe: String(r.receiptId), entityType: 'dispatch', entityId: d.id, type: 'success', subject: `External delivery acknowledged – ${d.transfer_no || d.dispatch_no}`,
        text: `${name} (${d.dest_name}) confirmed the delivery.`, facts: [['Transfer ID', d.transfer_no || d.dispatch_no], ['Confirmation', r.confirmationNo], ['Outstanding', r.outstanding]],
        userIds: [d.created_by, ...managerIds()],
      });
      return { message: r.complete ? 'Thank you — delivery confirmed.' : 'Thank you — your confirmation was recorded.', confirmation_no: r.confirmationNo };
    }).immediate();
    res.json(out);
  } catch (error) {
    fail(res, error, 'Failed to record the acknowledgement');
  }
});

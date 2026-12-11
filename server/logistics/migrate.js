import fs from 'node:fs';
import path from 'node:path';

// Logistics schema v2: GRN, material requests, reservations, partial receipts, discrepancies,
// quarantine, external destinations, attachments, notification outbox, audit.
//
// Everything is ADDITIVE except two table rebuilds that SQLite forces on us because it cannot
// alter a CHECK constraint:
//   logistics_movements  — new movement types, a stock "bucket", running balances
//   logistics_dispatches — new statuses, and source/destination that may be outside the company
// Both rebuilds copy every existing row with its id unchanged, run in one transaction, and are
// preceded by a file backup of the database. Nothing is dropped until the copy has succeeded.

const MOVEMENT_TYPES = [
  'stock_in', 'grn_in', 'dispatch_out', 'dispatch_in', 'dispatch_cancel', 'adjustment', 'damage',
  'reserve', 'reserve_release', 'quarantine_in', 'quarantine_out', 'quarantine_release',
  'recovered', 'reversal',
];

const tryExec = (raw, sql) => { try { raw.exec(sql); } catch { /* already applied */ } };
const tableSql = (raw, name) => raw.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(name)?.sql || '';
const count = (raw, table) => { try { return raw.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c; } catch { return 0; } };

const backupFile = (raw, dbPath) => {
  if (!dbPath || dbPath === ':memory:' || !fs.existsSync(dbPath)) return null;
  try { raw.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* best effort */ }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  // A backups/ folder beside the database (git-ignored), not loose files next to it.
  const dir = path.join(path.dirname(dbPath), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${path.basename(dbPath)}.pre-logistics-v2-${stamp}.bak`);
  fs.copyFileSync(dbPath, target);
  return target;
};

const rebuildMovements = (raw) => {
  const types = MOVEMENT_TYPES.map((t) => `'${t}'`).join(', ');
  raw.exec('DROP TABLE IF EXISTS logistics_movements_new');
  raw.exec(`
    CREATE TABLE logistics_movements_new (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id        INTEGER NOT NULL,
      location_id    INTEGER NOT NULL,
      bucket         TEXT NOT NULL DEFAULT 'usable' CHECK(bucket IN ('usable', 'quarantine', 'reserved')),
      qty_delta      NUMERIC NOT NULL CHECK(qty_delta != 0),
      movement_type  TEXT NOT NULL CHECK(movement_type IN (${types})),
      dispatch_id    INTEGER,
      receipt_id     INTEGER,
      grn_id         INTEGER,
      request_id     INTEGER,
      discrepancy_id INTEGER,
      txn_ref        TEXT,
      reference      TEXT,
      note           TEXT,
      prev_balance   NUMERIC,
      new_balance    NUMERIC,
      reverses_id    INTEGER,
      created_by     INTEGER,
      created_at     DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  // Existing rows are all usable-stock rows. The running balance is rebuilt with a window sum
  // so old entries also show "previous → new balance".
  raw.exec(`
    INSERT INTO logistics_movements_new
      (id, item_id, location_id, bucket, qty_delta, movement_type, dispatch_id, reference, note,
       prev_balance, new_balance, created_by, created_at)
    SELECT id, item_id, location_id, 'usable', qty_delta, movement_type, dispatch_id, reference, note,
           SUM(qty_delta) OVER (PARTITION BY item_id, location_id ORDER BY id) - qty_delta,
           SUM(qty_delta) OVER (PARTITION BY item_id, location_id ORDER BY id),
           created_by, created_at
    FROM logistics_movements
  `);
  const before = count(raw, 'logistics_movements');
  const after = count(raw, 'logistics_movements_new');
  if (before !== after) throw new Error(`Ledger copy mismatch (${before} -> ${after}); migration aborted`);
  raw.exec('DROP TABLE logistics_movements');
  raw.exec('ALTER TABLE logistics_movements_new RENAME TO logistics_movements');
};

const rebuildDispatches = (raw) => {
  raw.exec('DROP TABLE IF EXISTS logistics_dispatches_new');
  raw.exec(`
    CREATE TABLE logistics_dispatches_new (
      id                   INTEGER PRIMARY KEY AUTOINCREMENT,
      dispatch_no          TEXT NOT NULL UNIQUE,
      transfer_no          TEXT,
      dispatch_type        TEXT NOT NULL DEFAULT 'dispatch',
      return_of_dispatch_id INTEGER,
      return_reason        TEXT,
      request_id           INTEGER,
      from_location_id     INTEGER,
      to_location_id       INTEGER,
      source_type          TEXT NOT NULL DEFAULT 'location',
      from_name            TEXT,
      dest_type            TEXT NOT NULL DEFAULT 'location',
      dest_name            TEXT,
      dest_org             TEXT,
      dest_contact         TEXT,
      dest_phone           TEXT,
      dest_email           TEXT,
      dest_address         TEXT,
      status               TEXT NOT NULL DEFAULT 'in_transit'
                           CHECK(status IN ('requested', 'rejected', 'in_transit', 'received', 'cancelled')),
      vehicle_no           TEXT,
      driver_name          TEXT,
      transporter          TEXT,
      transport_ref        TEXT,
      challan_no           TEXT,
      expected_delivery_date TEXT,
      remarks              TEXT,
      dispatched_at        DATETIME DEFAULT CURRENT_TIMESTAMP,
      received_at          DATETIME,
      received_by          INTEGER,
      receive_remarks      TEXT,
      delivered_at         DATETIME,
      cancelled_at         DATETIME,
      cancelled_by         INTEGER,
      approved_by          INTEGER,
      approved_at          DATETIME,
      approver_remarks     TEXT,
      overdue_notified_at  DATETIME,
      created_by           INTEGER,
      created_at           DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  raw.exec(`
    INSERT INTO logistics_dispatches_new
      (id, dispatch_no, dispatch_type, return_of_dispatch_id, from_location_id, to_location_id, status,
       vehicle_no, driver_name, transporter, remarks, dispatched_at, received_at, received_by,
       receive_remarks, delivered_at, cancelled_at, cancelled_by, created_by, created_at)
    SELECT id, dispatch_no, COALESCE(dispatch_type, 'dispatch'), return_of_dispatch_id, from_location_id, to_location_id, status,
           vehicle_no, driver_name, transporter, remarks, dispatched_at, received_at, received_by,
           receive_remarks, received_at, cancelled_at, cancelled_by, created_by, created_at
    FROM logistics_dispatches
  `);
  const before = count(raw, 'logistics_dispatches');
  const after = count(raw, 'logistics_dispatches_new');
  if (before !== after) throw new Error(`Dispatch copy mismatch (${before} -> ${after}); migration aborted`);
  raw.exec('DROP TABLE logistics_dispatches');
  raw.exec('ALTER TABLE logistics_dispatches_new RENAME TO logistics_dispatches');
};

export const migrateLogistics = (raw, { dbPath } = {}) => {
  // ── Additive columns ──────────────────────────────────────────────────────
  tryExec(raw, 'ALTER TABLE users ADD COLUMN logistics_roles TEXT');
  tryExec(raw, "ALTER TABLE locations ADD COLUMN location_type TEXT DEFAULT 'internal_store'");
  tryExec(raw, 'ALTER TABLE locations ADD COLUMN address TEXT');
  tryExec(raw, 'ALTER TABLE locations ADD COLUMN contact_person TEXT');
  tryExec(raw, 'ALTER TABLE locations ADD COLUMN contact_phone TEXT');
  tryExec(raw, 'ALTER TABLE locations ADD COLUMN responsible_user_id INTEGER');

  tryExec(raw, 'ALTER TABLE logistics_items ADD COLUMN item_code TEXT');
  tryExec(raw, 'ALTER TABLE logistics_items ADD COLUMN description TEXT');
  tryExec(raw, 'ALTER TABLE logistics_items ADD COLUMN min_stock_level NUMERIC NOT NULL DEFAULT 0');
  tryExec(raw, 'ALTER TABLE logistics_items ADD COLUMN manufacturer TEXT');
  tryExec(raw, 'ALTER TABLE logistics_items ADD COLUMN model TEXT');
  // How many decimal places a quantity of this item may have (0 = whole units only).
  tryExec(raw, 'ALTER TABLE logistics_items ADD COLUMN qty_decimals INTEGER NOT NULL DEFAULT 0');
  raw.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_logistics_items_code ON logistics_items(item_code COLLATE NOCASE) WHERE item_code IS NOT NULL');

  tryExec(raw, 'ALTER TABLE logistics_dispatch_lines ADD COLUMN qty_damaged NUMERIC NOT NULL DEFAULT 0');
  tryExec(raw, 'ALTER TABLE logistics_dispatch_lines ADD COLUMN qty_rejected NUMERIC NOT NULL DEFAULT 0');
  tryExec(raw, 'ALTER TABLE logistics_dispatch_lines ADD COLUMN qty_incorrect NUMERIC NOT NULL DEFAULT 0');
  tryExec(raw, 'ALTER TABLE logistics_dispatch_lines ADD COLUMN qty_missing NUMERIC NOT NULL DEFAULT 0');

  // ── Table rebuilds (only once) ────────────────────────────────────────────
  const needMov = !tableSql(raw, 'logistics_movements').includes('bucket');
  const needDsp = !tableSql(raw, 'logistics_dispatches').includes('transfer_no');
  if (needMov || needDsp) {
    const hasData = count(raw, 'logistics_movements') + count(raw, 'logistics_dispatches') > 0;
    if (hasData) {
      const file = backupFile(raw, dbPath);
      if (file) console.log(`[logistics] database backed up before migration: ${file}`);
    }
    raw.transaction(() => {
      if (needMov) {
        raw.exec('DROP TRIGGER IF EXISTS trg_lg_mov_no_update');
        raw.exec('DROP TRIGGER IF EXISTS trg_lg_mov_no_delete');
        rebuildMovements(raw);
      }
      if (needDsp) {
        // Receipts that were short before discrepancy tracking existed: keep the gap visible.
        rebuildDispatches(raw);
      }
    })();
  }

  raw.exec('CREATE INDEX IF NOT EXISTS idx_logistics_mov_item_loc ON logistics_movements(item_id, location_id, bucket)');
  raw.exec('CREATE INDEX IF NOT EXISTS idx_logistics_mov_dispatch ON logistics_movements(dispatch_id)');
  raw.exec('CREATE INDEX IF NOT EXISTS idx_logistics_mov_ref ON logistics_movements(txn_ref)');
  raw.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_logistics_dispatch_transfer ON logistics_dispatches(transfer_no) WHERE transfer_no IS NOT NULL');
  raw.exec('CREATE INDEX IF NOT EXISTS idx_logistics_dispatch_status ON logistics_dispatches(status)');

  // The ledger is append-only. Corrections are new rows (reversal / adjustment), never edits.
  raw.exec(`CREATE TRIGGER IF NOT EXISTS trg_lg_mov_no_update BEFORE UPDATE ON logistics_movements
            BEGIN SELECT RAISE(ABORT, 'Posted stock ledger entries cannot be changed'); END`);
  raw.exec(`CREATE TRIGGER IF NOT EXISTS trg_lg_mov_no_delete BEFORE DELETE ON logistics_movements
            BEGIN SELECT RAISE(ABORT, 'Posted stock ledger entries cannot be deleted'); END`);

  // ── New tables ────────────────────────────────────────────────────────────
  raw.exec(`
    CREATE TABLE IF NOT EXISTS logistics_incoming (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      ref_no        TEXT NOT NULL UNIQUE,
      vendor_id     INTEGER,
      vendor_name   TEXT NOT NULL,
      po_number     TEXT,
      expected_date TEXT,
      status        TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'partial', 'closed', 'cancelled')),
      notes         TEXT,
      created_by    INTEGER,
      created_at    DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS logistics_incoming_lines (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      incoming_id  INTEGER NOT NULL,
      item_id      INTEGER NOT NULL,
      qty_ordered  NUMERIC NOT NULL CHECK(qty_ordered > 0),
      qty_received NUMERIC NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_lg_incoming_lines ON logistics_incoming_lines(incoming_id);

    CREATE TABLE IF NOT EXISTS logistics_grn (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      grn_no        TEXT NOT NULL UNIQUE,
      location_id   INTEGER NOT NULL,
      incoming_id   INTEGER,
      vendor_id     INTEGER,
      vendor_name   TEXT NOT NULL,
      po_number     TEXT,
      invoice_no    TEXT,
      challan_no    TEXT,
      received_date TEXT NOT NULL,
      received_by   INTEGER,
      remarks       TEXT,
      status        TEXT NOT NULL DEFAULT 'posted',
      created_by    INTEGER,
      created_at    DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_lg_grn_invoice ON logistics_grn(vendor_name COLLATE NOCASE, invoice_no) WHERE invoice_no IS NOT NULL;
    CREATE TABLE IF NOT EXISTS logistics_grn_lines (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      grn_id        INTEGER NOT NULL,
      item_id       INTEGER NOT NULL,
      qty_ordered   NUMERIC,
      qty_received  NUMERIC NOT NULL,
      qty_accepted  NUMERIC NOT NULL,
      qty_rejected  NUMERIC NOT NULL DEFAULT 0,
      qty_damaged   NUMERIC NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_lg_grn_lines ON logistics_grn_lines(grn_id);

    CREATE TABLE IF NOT EXISTS logistics_requests (
      id                    INTEGER PRIMARY KEY AUTOINCREMENT,
      request_no            TEXT NOT NULL UNIQUE,
      requesting_location_id INTEGER NOT NULL,
      source_location_id    INTEGER NOT NULL,
      department            TEXT,
      requested_by          INTEGER NOT NULL,
      required_date         TEXT,
      purpose               TEXT,
      priority              TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low', 'normal', 'high', 'urgent')),
      remarks               TEXT,
      status                TEXT NOT NULL DEFAULT 'submitted'
                            CHECK(status IN ('submitted', 'approved', 'rejected', 'cancelled', 'partially_dispatched', 'fulfilled')),
      approved_by           INTEGER,
      approved_at           DATETIME,
      approver_remarks      TEXT,
      created_at            DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at            DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_lg_requests_status ON logistics_requests(status);
    CREATE TABLE IF NOT EXISTS logistics_request_lines (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id     INTEGER NOT NULL,
      item_id        INTEGER NOT NULL,
      qty_requested  NUMERIC NOT NULL CHECK(qty_requested > 0),
      qty_approved   NUMERIC NOT NULL DEFAULT 0,
      qty_dispatched NUMERIC NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_lg_request_lines ON logistics_request_lines(request_id);
    CREATE TABLE IF NOT EXISTS logistics_reservations (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id      INTEGER NOT NULL,
      request_line_id INTEGER NOT NULL,
      item_id         INTEGER NOT NULL,
      location_id     INTEGER NOT NULL,
      qty             NUMERIC NOT NULL,
      qty_open        NUMERIC NOT NULL,
      status          TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'consumed', 'released')),
      created_by      INTEGER,
      created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
      closed_at       DATETIME
    );
    CREATE INDEX IF NOT EXISTS idx_lg_reservations_req ON logistics_reservations(request_id);

    CREATE TABLE IF NOT EXISTS logistics_receipts (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      confirmation_no TEXT NOT NULL UNIQUE,
      dispatch_id     INTEGER NOT NULL,
      received_by     INTEGER,
      receiver_name   TEXT,
      source          TEXT NOT NULL DEFAULT 'user' CHECK(source IN ('user', 'external')),
      received_at     DATETIME DEFAULT CURRENT_TIMESTAMP,
      remarks         TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_lg_receipts_dispatch ON logistics_receipts(dispatch_id);
    CREATE TABLE IF NOT EXISTS logistics_receipt_lines (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_id       INTEGER NOT NULL,
      dispatch_line_id INTEGER NOT NULL,
      item_id          INTEGER NOT NULL,
      qty_accepted     NUMERIC NOT NULL DEFAULT 0,
      qty_damaged      NUMERIC NOT NULL DEFAULT 0,
      qty_rejected     NUMERIC NOT NULL DEFAULT 0,
      qty_incorrect    NUMERIC NOT NULL DEFAULT 0,
      qty_missing      NUMERIC NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_lg_receipt_lines ON logistics_receipt_lines(receipt_id);

    CREATE TABLE IF NOT EXISTS logistics_discrepancies (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      discrepancy_no   TEXT NOT NULL UNIQUE,
      kind             TEXT NOT NULL CHECK(kind IN ('missing', 'damaged', 'rejected', 'incorrect')),
      item_id          INTEGER NOT NULL,
      qty              NUMERIC NOT NULL CHECK(qty > 0),
      location_id      INTEGER,
      dispatch_id      INTEGER,
      dispatch_line_id INTEGER,
      receipt_id       INTEGER,
      grn_id           INTEGER,
      status           TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'resolved')),
      resolution       TEXT CHECK(resolution IN ('written_off', 'recovered', 'released')),
      resolution_note  TEXT,
      note             TEXT,
      resolved_by      INTEGER,
      resolved_at      DATETIME,
      created_by       INTEGER,
      created_at       DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_lg_disc_status ON logistics_discrepancies(status);

    CREATE TABLE IF NOT EXISTS logistics_attachments (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type   TEXT NOT NULL CHECK(entity_type IN ('dispatch', 'grn', 'receipt', 'request')),
      entity_id     INTEGER NOT NULL,
      kind          TEXT NOT NULL DEFAULT 'other',
      original_name TEXT NOT NULL,
      stored_name   TEXT NOT NULL,
      mime          TEXT NOT NULL,
      size          INTEGER NOT NULL,
      uploaded_by   INTEGER,
      uploaded_at   DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_lg_attach_entity ON logistics_attachments(entity_type, entity_id);

    CREATE TABLE IF NOT EXISTS logistics_ack_tokens (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      dispatch_id   INTEGER NOT NULL,
      token_hash    TEXT NOT NULL UNIQUE,
      recipient_email TEXT,
      expires_at    DATETIME NOT NULL,
      max_uses      INTEGER NOT NULL DEFAULT 1,
      used_count    INTEGER NOT NULL DEFAULT 0,
      revoked       INTEGER NOT NULL DEFAULT 0,
      created_by    INTEGER,
      created_at    DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS logistics_idempotency (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      idem_key    TEXT NOT NULL,
      user_id     INTEGER NOT NULL,
      endpoint    TEXT NOT NULL,
      status      INTEGER NOT NULL,
      response    TEXT NOT NULL,
      created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(idem_key, user_id, endpoint)
    );

    CREATE TABLE IF NOT EXISTS logistics_audit (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER,
      user_name   TEXT,
      entity_type TEXT NOT NULL,
      entity_id   INTEGER,
      action      TEXT NOT NULL,
      details     TEXT,
      created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_lg_audit_entity ON logistics_audit(entity_type, entity_id);
    CREATE TRIGGER IF NOT EXISTS trg_lg_audit_no_update BEFORE UPDATE ON logistics_audit
      BEGIN SELECT RAISE(ABORT, 'Audit entries cannot be changed'); END;
    CREATE TRIGGER IF NOT EXISTS trg_lg_audit_no_delete BEFORE DELETE ON logistics_audit
      BEGIN SELECT RAISE(ABORT, 'Audit entries cannot be deleted'); END;

    CREATE TABLE IF NOT EXISTS logistics_outbox (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type    TEXT NOT NULL,
      channel       TEXT NOT NULL CHECK(channel IN ('email', 'teams')),
      dedupe_key    TEXT NOT NULL UNIQUE,
      to_addrs      TEXT,
      cc_addrs      TEXT,
      subject       TEXT NOT NULL,
      body_text     TEXT NOT NULL,
      body_html     TEXT,
      facts         TEXT,
      entity_type   TEXT,
      entity_id     INTEGER,
      status        TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'sent', 'failed', 'skipped')),
      attempts      INTEGER NOT NULL DEFAULT 0,
      next_attempt_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_error    TEXT,
      created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
      sent_at       DATETIME
    );
    CREATE INDEX IF NOT EXISTS idx_lg_outbox_status ON logistics_outbox(status, next_attempt_at);

    CREATE TABLE IF NOT EXISTS logistics_notification_rules (
      event_type    TEXT PRIMARY KEY,
      email_enabled INTEGER NOT NULL DEFAULT 1,
      teams_enabled INTEGER NOT NULL DEFAULT 1,
      teams_channel TEXT,
      extra_to      TEXT,
      extra_cc      TEXT,
      updated_by    INTEGER,
      updated_at    DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS logistics_notification_prefs (
      user_id       INTEGER NOT NULL,
      event_type    TEXT NOT NULL,
      email_enabled INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (user_id, event_type)
    );
    CREATE TABLE IF NOT EXISTS logistics_settings (
      key   TEXT PRIMARY KEY,
      value TEXT
    );
  `);

  tryExec(raw, 'ALTER TABLE logistics_idempotency ADD COLUMN request_hash TEXT');

  // Shortfalls from receipts confirmed BEFORE discrepancy tracking existed were silently lost.
  // Surface each one once, as an open "missing" discrepancy, so it can be reconciled.
  const legacy = raw.prepare(`
    SELECT ln.id AS line_id, ln.dispatch_id, ln.item_id, ln.qty_sent, ln.qty_received, d.to_location_id, d.dispatch_no
    FROM logistics_dispatch_lines ln
    JOIN logistics_dispatches d ON d.id = ln.dispatch_id
    WHERE d.status = 'received' AND ln.qty_received IS NOT NULL AND ln.qty_received < ln.qty_sent
      AND ln.qty_missing = 0 AND d.transfer_no IS NULL
      AND NOT EXISTS (SELECT 1 FROM logistics_discrepancies x WHERE x.dispatch_line_id = ln.id)
  `).all();
  if (legacy.length) {
    raw.transaction(() => {
      for (const r of legacy) {
        const gap = r.qty_sent - r.qty_received;
        raw.prepare('UPDATE logistics_dispatch_lines SET qty_missing = ? WHERE id = ?').run(gap, r.line_id);
        raw.prepare(`INSERT INTO logistics_discrepancies
          (discrepancy_no, kind, item_id, qty, location_id, dispatch_id, dispatch_line_id, note)
          VALUES (?, 'missing', ?, ?, ?, ?, ?, ?)`)
          .run(`DSC-LEGACY-${r.line_id}`, r.item_id, gap, r.to_location_id, r.dispatch_id, r.line_id,
            `Short on receipt of ${r.dispatch_no}, confirmed before discrepancy tracking existed.`);
      }
    })();
  }
};

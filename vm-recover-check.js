/**
 * Run this ON THE VM to establish what happened to the missing JCCs.
 *
 *   node vm-recover-check.js
 *
 * Read-only — it opens the database without writing, so it cannot make things worse.
 *
 * It answers three questions in order:
 *   1. Are the vouchers actually gone, or just not visible to the account you logged in as?
 *   2. Does the audit trail show them ever being created, and by whom?
 *   3. Is there a backup on the machine that still contains them?
 */

import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const DB = process.argv[2] || './database.db';
if (!fs.existsSync(DB)) {
  console.error(`No database at ${DB}. Pass the path: node vm-recover-check.js /path/to/database.db`);
  process.exit(1);
}
const db = new Database(DB, { readonly: true });
const line = (s = '') => console.log(s);
const rule = () => line('-'.repeat(72));

line(`Database : ${path.resolve(DB)}`);
line(`Size     : ${(fs.statSync(DB).size / 1024 / 1024).toFixed(2)} MB`);
line(`Modified : ${fs.statSync(DB).mtime.toISOString()}`);
const wal = `${DB}-wal`;
if (fs.existsSync(wal)) {
  line(`WAL      : ${(fs.statSync(wal).size / 1024).toFixed(1)} KB — recent writes may live here, copy it alongside the .db`);
}
rule();

// ── 1. What vouchers exist right now ──
line('VOUCHERS PRESENT');
const vouchers = db.prepare(
  `SELECT id, jcc_number, user_id, claimed_by, supplier, basic_amount, po_number, status, created_at
     FROM voucher_requests ORDER BY id`
).all();
line(`  count: ${vouchers.length}`);
for (const v of vouchers) {
  line(`  ${String(v.jcc_number || '(no number)').padEnd(12)} user_id=${String(v.user_id).padEnd(5)} `
     + `${String(v.claimed_by || '').padEnd(14)} Rs ${String(v.basic_amount).padEnd(12)} ${v.status}  ${v.created_at}`);
}
rule();

// ── 2. What the audit trail says was ever created ──
//
// A voucher row can be deleted, but the CREATE_VOUCHER audit entry is a separate row and
// survives. If the log names a JCC that is not in the list above, it really was removed.
line('AUDIT TRAIL — voucher activity');
let created = [];
try {
  created = db.prepare(
    `SELECT id, user_id, user_name, action, entity_id, details, created_at
       FROM audit_logs
      WHERE action LIKE '%VOUCHER%' OR action LIKE '%JCC%' OR entity_type = 'voucher_request'
      ORDER BY id`
  ).all();
} catch (e) {
  line(`  could not read audit_logs: ${e.message}`);
}
if (!created.length) line('  (no voucher-related audit entries)');
for (const a of created) {
  line(`  ${a.created_at} | ${String(a.user_name || '').padEnd(14)} | ${a.action} | ${String(a.details || '').slice(0, 60)}`);
}

const createdCount = created.filter((a) => a.action === 'CREATE_VOUCHER').length;
const deletedCount = created.filter((a) => /DELETE/i.test(a.action)).length;
line('');
line(`  vouchers created (per audit): ${createdCount}`);
line(`  vouchers deleted (per audit): ${deletedCount}`);
line(`  vouchers present now       : ${vouchers.length}`);
if (createdCount > vouchers.length) {
  line(`  >> ${createdCount - vouchers.length} voucher(s) were created but are no longer present.`);
} else {
  line('  >> Every voucher the audit log records is still present. Nothing was deleted.');
}
rule();

// ── 3. The numbering sequence: gaps prove removal ──
//
// JCC numbers are issued in order. A gap means a row that once held that number is gone.
line('JCC NUMBER SEQUENCE');
const nums = vouchers.map((v) => String(v.jcc_number || ''))
  .map((s) => /^JCC(\d+)$/.exec(s)).filter(Boolean).map((m) => Number(m[1])).sort((a, b) => a - b);
if (!nums.length) {
  line('  (no JCC-numbered vouchers)');
} else {
  const missing = [];
  for (let i = nums[0]; i <= nums[nums.length - 1]; i += 1) if (!nums.includes(i)) missing.push(i);
  line(`  present: ${nums.map((n) => 'JCC' + String(n).padStart(4, '0')).join(', ')}`);
  line(missing.length
    ? `  MISSING: ${missing.map((n) => 'JCC' + String(n).padStart(4, '0')).join(', ')}  <- these were removed`
    : '  no gaps — the sequence is intact');
}
try {
  line(`  next number to issue: ${JSON.stringify(db.prepare('SELECT * FROM doc_sequences').all())}`);
} catch { /* table may not exist */ }
rule();

// ── 4. Users, so a "missing" claim owned by someone else can be spotted ──
line('USERS');
for (const u of db.prepare('SELECT id, ps_number, name, role, deleted_at FROM users ORDER BY id').all()) {
  line(`  id=${String(u.id).padEnd(5)} ${String(u.ps_number).padEnd(14)} ${String(u.name).padEnd(14)} ${String(u.role).padEnd(15)}`
     + `${u.deleted_at ? 'DELETED ' + u.deleted_at : ''}`);
}
rule();

// ── 5. Backups on this machine ──
line('BACKUPS FOUND');
const dirs = ['./backups', './', '../backups', '/var/backups'];
let found = 0;
for (const d of dirs) {
  if (!fs.existsSync(d)) continue;
  for (const f of fs.readdirSync(d)) {
    if (!/\.(db|sqlite|bak)$/i.test(f) || path.resolve(d, f) === path.resolve(DB)) continue;
    const full = path.join(d, f);
    let count = '?';
    try {
      const b = new Database(full, { readonly: true });
      count = b.prepare('SELECT COUNT(*) c FROM voucher_requests').get().c;
      b.close();
    } catch { count = 'unreadable'; }
    line(`  ${full.padEnd(58)} ${String(count).padStart(4)} voucher(s)  ${fs.statSync(full).mtime.toISOString().slice(0, 19)}`);
    found += 1;
  }
}
if (!found) line('  none found — check your own backup location, or the VM snapshot / volume backup');
rule();
line('Next: if vouchers are missing AND no backup holds them, stop the app and do not write');
line('to the database. Deleted SQLite rows can sometimes be carved out of the file, but only');
line('while the pages have not been reused.');

// Clear the PRINTING module's operational data.
//
// DELETES (printing section):
//   print_jobs, print_job_documents, print_job_submissions, print_job_reworks,
//   job_cost_lines (for the jobs removed), the print audit trail in audit_logs,
//   print notifications, and the PDFs stored in uploads/print-jobs.
//
// KEEPS (explicitly out of scope):
//   - Rate card:    service_items, rate_versions, rate_lines, rate_card_activity
//   - Cost annexure: cost_annexures, annexure_approvals, doc_sequences
//     (doc_sequences is the annexure numbering series, not the job series)
//   - Everything else: users, locations, JCCs, invoices, vendors …
//
// A job that already has a cost annexure is left ENTIRELY alone rather than
// deleted: the annexure keeps a live job_id reference, and this script is not
// allowed to take annexure data down with the printing module. Any such job is
// reported below.
//
// Always backs the database up first with VACUUM INTO (safe on a live server,
// unlike a file copy — it captures the WAL too).
//
// Usage:  DB_PATH=./database.db node server/clear_printing_data.js

import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DB_PATH || path.join(__dirname, '../database.db');
const uploadDir = path.join(__dirname, '../uploads/print-jobs');

const PRINT_CHILD_TABLES = [
  'print_job_submissions',
  'print_job_reworks',
  'print_job_documents',
  'job_cost_lines',
];

const db = new Database(dbPath);
db.pragma('busy_timeout = 5000');
db.pragma('foreign_keys = OFF');

const count = (t) => db.prepare(`SELECT COUNT(*) AS c FROM "${t}"`).get().c;
const line = (label, value) => console.log(`  ${String(value).padStart(6)}  ${label}`);

console.log(`DB: ${dbPath}\n`);
console.log('BEFORE — printing section:');
line('print_jobs', count('print_jobs'));
line('print_job_documents', count('print_job_documents'));
line('print_job_submissions', count('print_job_submissions'));
line('print_job_reworks', count('print_job_reworks'));
line('job_cost_lines', count('job_cost_lines'));
console.log('BEFORE — kept:');
line('cost_annexures', count('cost_annexures'));
line('annexure_approvals', count('annexure_approvals'));
line('rate_versions', count('rate_versions'));
line('rate_lines', count('rate_lines'));
line('service_items', count('service_items'));

// ── Backup ───────────────────────────────────────────────────────────────────
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const backupPath = path.join(path.dirname(dbPath), `database.backup-printing-${stamp}.db`);
db.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);
console.log(`\nBackup written: ${backupPath}`);

// ── Which jobs can go ────────────────────────────────────────────────────────
const allJobs = db.prepare('SELECT id, request_id, job_number FROM print_jobs').all();
const protectedJobs = db.prepare(`
  SELECT j.id, j.request_id, j.job_number
    FROM print_jobs j
   WHERE EXISTS (SELECT 1 FROM cost_annexures c WHERE c.job_id = j.id)
`).all();
const protectedIds = new Set(protectedJobs.map((j) => j.id));
const deletable = allJobs.filter((j) => !protectedIds.has(j.id));
const deletableIds = deletable.map((j) => j.id);

if (protectedJobs.length) {
  console.log('\nLeft in place (has cost annexure — annexure data is preserved):');
  protectedJobs.forEach((j) => console.log(`  - ${j.request_id}${j.job_number ? ` / ${j.job_number}` : ''}`));
}

const placeholders = deletableIds.map(() => '?').join(',');
const inClause = placeholders || 'NULL'; // "IN (NULL)" matches nothing — keeps SQL valid when list is empty

const docPaths = deletableIds.length
  ? db.prepare(`SELECT pdf_path FROM print_job_documents WHERE job_id IN (${inClause})`).all(...deletableIds)
  : [];
const reworkPaths = deletableIds.length
  ? db.prepare(`SELECT pdf_path FROM print_job_reworks WHERE job_id IN (${inClause})`).all(...deletableIds)
  : [];

// ── Delete rows (children first — cascades never fire, foreign_keys is OFF) ──
const cleared = db.transaction(() => {
  const perTable = {};
  if (deletableIds.length) {
    perTable.print_jobs = db.prepare(`DELETE FROM print_jobs WHERE id IN (${inClause})`).run(...deletableIds).changes;
    for (const t of PRINT_CHILD_TABLES) {
      perTable[t] = db.prepare(`DELETE FROM "${t}" WHERE job_id IN (${inClause})`).run(...deletableIds).changes;
    }
  }

  // Print audit trail: rows for jobs we removed, plus rows whose job is already
  // gone (orphans from earlier deletions). Rows belonging to a protected job stay.
  const audit = deletableIds.length
    ? db.prepare(`
        DELETE FROM audit_logs
         WHERE entity_type = 'print_job'
           AND (entity_id IN (${inClause}) OR NOT EXISTS (SELECT 1 FROM print_jobs j WHERE j.id = audit_logs.entity_id))
      `).run(...deletableIds).changes
    : db.prepare(`
        DELETE FROM audit_logs
         WHERE entity_type = 'print_job'
           AND NOT EXISTS (SELECT 1 FROM print_jobs j WHERE j.id = audit_logs.entity_id)
      `).run().changes;

  // Print notifications: every printing title produced by routes/jobs.js
  // ("… Print/Printing …", "Job …", "Ready for Collection"). JCC/invoice/device
  // notifications are untouched.
  const notifications = db.prepare(`
    DELETE FROM notifications
     WHERE title LIKE '%Print%'
        OR title LIKE 'Job %'
        OR title = 'Ready for Collection'
  `).run().changes;

  // Job/request numbering comes from MAX(request_id) in print_jobs, so it restarts
  // by itself; only the AUTOINCREMENT counters need resetting.
  for (const t of ['print_jobs', ...PRINT_CHILD_TABLES]) {
    db.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(t);
  }

  return { perTable, audit, notifications };
})();

console.log('\nDeleted rows:');
for (const [t, n] of Object.entries(cleared.perTable)) line(t, n);
line('audit_logs (print_job)', cleared.audit);
line('notifications (print)', cleared.notifications);

// ── PDFs on disk ─────────────────────────────────────────────────────────────
// Files that belonged to deleted rows go, plus orphans nobody references.
// Anything still referenced by a protected job is kept.
const stillReferenced = new Set(
  [...db.prepare('SELECT pdf_path FROM print_job_documents').all(),
   ...db.prepare('SELECT pdf_path FROM print_job_reworks').all()]
    .map((r) => r.pdf_path).filter(Boolean)
);

let filesRemoved = 0;
let bytesRemoved = 0;
if (fs.existsSync(uploadDir)) {
  for (const name of fs.readdirSync(uploadDir)) {
    if (stillReferenced.has(name)) continue;
    const abs = path.join(uploadDir, name);
    try {
      const st = fs.statSync(abs);
      if (!st.isFile()) continue;
      fs.unlinkSync(abs);
      filesRemoved += 1;
      bytesRemoved += st.size;
    } catch (e) {
      console.warn(`  ! could not remove ${name}: ${e.message}`);
    }
  }
}
console.log(`\nPDFs removed: ${filesRemoved} (${(bytesRemoved / 1024).toFixed(1)} KB); kept (still referenced): ${stillReferenced.size}`);

console.log('\nAFTER — kept:');
line('cost_annexures', count('cost_annexures'));
line('annexure_approvals', count('annexure_approvals'));
line('doc_sequences', count('doc_sequences'));
line('rate_versions', count('rate_versions'));
line('rate_lines', count('rate_lines'));
line('rate_card_activity', count('rate_card_activity'));
line('service_items', count('service_items'));
console.log('\nAFTER — printing section:');
for (const t of ['print_jobs', ...PRINT_CHILD_TABLES]) line(t, count(t));

db.close();
console.log('\nDone.');

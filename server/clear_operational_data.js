// Strips a database down to users and vendors only.
//
// The Docker build runs this on the starter database that is packed into the image
// (see Dockerfile), so no purchase orders, claims or logs can ever travel in the tar.
// Settings, locations and the printing rate card are not needed here: the server
// creates its defaults on first start.
//
// DELETES all rows from every other table, unbinds devices, and resets the
// AUTOINCREMENT counters so new records start from 1.
//
// Usage:  DB_PATH=./database.clean.db node server/clear_operational_data.js
// (Run against a COPY, or with the app stopped. Always back up first.)

import Database from 'better-sqlite3';

const dbPath = process.env.DB_PATH;
// No default on purpose: falling back to database.db would wipe the live data.
if (!dbPath) {
  console.error('Set DB_PATH to the database to be stripped.');
  process.exit(1);
}

const KEEP = new Set(['users', 'vendors']);

const db = new Database(dbPath, { fileMustExist: true });
db.pragma('foreign_keys = OFF');

const tables = db
  .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
  .all()
  .map((r) => r.name);

const toClear = tables.filter((t) => !KEEP.has(t));
const hasSequences = !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'").get();
// Some ledger and audit tables refuse deletes. Lift that for this run only.
const guards = db.prepare("SELECT name, sql FROM sqlite_master WHERE type='trigger' AND sql LIKE '%BEFORE DELETE%'").all();

console.log(`DB: ${dbPath}`);
console.log(`Keeping: ${[...KEEP].join(', ')}`);

const clearAll = db.transaction(() => {
  for (const g of guards) db.exec(`DROP TRIGGER "${g.name}"`);
  for (const t of toClear) {
    const { changes } = db.prepare(`DELETE FROM "${t}"`).run();
    if (hasSequences) db.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(t);
    if (changes > 0) console.log(`  cleared ${String(changes).padStart(5)} rows  ${t}`);
  }
  for (const g of guards) db.exec(g.sql);
});
clearAll();

// Unbind every account's device registration so a fresh deploy doesn't inherit
// dev-machine bindings (otherwise users hit "this browser is already registered
// to another account" and can't log in).
db.prepare(`
  UPDATE users SET
    registered_device_id = NULL,
    device_bound_at = NULL,
    device_user_agent = NULL,
    device_bound_ip = NULL
`).run();
console.log('Unbound all user devices.');

// VACUUM removes the deleted rows from the file itself, and leaving WAL mode keeps
// everything in the one file that is copied on first start.
db.exec('VACUUM');
db.pragma('journal_mode = DELETE');

console.log('Done. Kept:');
for (const t of KEEP) {
  const c = db.prepare(`SELECT COUNT(*) AS c FROM "${t}"`).get().c;
  console.log(`  ${String(c).padStart(5)} rows  ${t}`);
}
db.close();

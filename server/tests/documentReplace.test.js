// Replacing a document's PDF before submission — what changed, and where.
//
// A pre-submission replacement used to record only that a file had been swapped. The
// operator then reprints the whole document, because nothing says three pages moved.
// print_job_reworks already captures exactly this AFTER printing; these tests pin the
// same contract on the before-submission path, so both describe a change the same way.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import db from '../database.js';
import jobsRouter from '../routes/jobs.js';
import { JWT_SECRET } from '../middleware/auth.js';

const app = express();
app.use(express.json());
app.use('/api/jobs', jobsRouter);

const uploadDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../uploads/print-jobs');
const tokenFor = (u) => jwt.sign({ id: u.id, name: u.name, role: u.role }, JWT_SECRET);
const uniq = () => `dr-${process.pid}-${Number(process.hrtime.bigint() % 1000000n)}`;

// A genuinely valid PDF of N pages with a real xref, so the page count is read rather
// than guessed — page validation is enforced against the NEW file, and a fake buffer
// would report zero pages and reject every range under test.
const makePdf = (numPages) => {
  const objs = [
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n',
    `2 0 obj<</Type/Pages/Kids[${Array.from({ length: numPages }, (_, i) => `${i + 3} 0 R`).join(' ')}]/Count ${numPages}>>endobj\n`,
    ...Array.from({ length: numPages }, () =>
      '0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n'),
  ].map((o, i) => (i > 1 ? `${i + 1} ${o}` : o));
  let body = '%PDF-1.4\n';
  const offsets = [];
  for (const o of objs) { offsets.push(body.length); body += o; }
  const xrefAt = body.length;
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) xref += `${String(off).padStart(10, '0')} 00000 n \n`;
  body += `${xref}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
};

const makeUser = () => {
  const ref = uniq();
  const id = Number(db.prepare(
    `INSERT INTO users (ps_number, name, email, password, role, manager_id,
                        is_printer_coordinator, profile_completed, profile_verified_at)
     VALUES (?, ?, ?, 'x', 'initiator', NULL, 0, 1, datetime('now'))`
  ).run(ref, `Test ${ref}`, `${ref}@example.test`).lastInsertRowid);
  return { id, name: `Test ${ref}`, role: 'initiator' };
};

/** A draft job with one saved document, as it exists just before submission. */
const makeDraft = (user, { status = 'draft', pages = 40 } = {}) => {
  const ref = uniq();
  const jobId = Number(db.prepare(
    `INSERT INTO print_jobs (request_id, status, created_by, project_name,
                             department_name, debit_code, number_of_pages)
     VALUES (?, ?, ?, 'P', 'Eng', '3559', ?)`
  ).run(`REQ-${ref}`, status, user.id, pages).lastInsertRowid);

  const filename = `job-${ref}-orig.pdf`;
  fs.mkdirSync(uploadDir, { recursive: true });
  fs.writeFileSync(path.join(uploadDir, filename), makePdf(pages));
  written.add(filename);

  const docId = Number(db.prepare(
    `INSERT INTO print_job_documents (job_id, document_name, quantity, pdf_path, num_pages,
                                      print_side, paper_size, paper_gsm, color_mode, binding_type)
     VALUES (?, 'user manual', 1, ?, ?, 'Single-sided', 'A4', '80', 'Black & White', 'None')`
  ).run(jobId, filename, pages).lastInsertRowid);

  return { jobId, docId, filename };
};

// Files this suite put on disk. A replacement leaves the PREVIOUS upload behind, so
// deleting only the row's current pdf_path orphans one file per replacement.
//
// Tracked explicitly rather than by diffing the directory: test files run concurrently,
// so "anything new since we started" would also match uploads written by rework and
// submissionHistory, and deleting those breaks them.
const written = new Set();

const cleanup = ({ jobId }, userIds = []) => {
  const paths = db.prepare('SELECT pdf_path FROM print_job_documents WHERE job_id = ?').all(jobId);
  db.prepare('DELETE FROM print_job_documents WHERE job_id = ?').run(jobId);
  db.prepare("DELETE FROM audit_logs WHERE entity_type = 'print_job' AND entity_id = ?").run(jobId);
  db.prepare('DELETE FROM print_jobs WHERE id = ?').run(jobId);
  for (const name of new Set([...paths.map((r) => r.pdf_path), ...written])) {
    if (name) { try { fs.unlinkSync(path.join(uploadDir, name)); } catch { /* already gone */ } }
  }
  written.clear();
  for (const id of userIds) {
    for (const t of ['notifications', 'audit_logs', 'user_activity_logs']) {
      try { db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(id); } catch { /* table may not exist */ }
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
  }
};

const replace = (user, { jobId, docId }, { pdf, reason, pages }) => {
  let req = request(app)
    .put(`/api/jobs/${jobId}/documents/${docId}/file`)
    .set('Authorization', `Bearer ${tokenFor(user)}`)
    .attach('pdf', pdf, 'revised.pdf');
  if (reason !== undefined) req = req.field('reason', reason);
  if (pages !== undefined) req = req.field('replaced_pages', pages);
  return req;
};

/** Replace, then note the file multer stored so cleanup can delete it. */
const replaceAndTrack = async (user, draft, opts) => {
  const res = await replace(user, draft, opts);
  const row = db.prepare('SELECT pdf_path FROM print_job_documents WHERE id = ?').get(draft.docId);
  if (row?.pdf_path) written.add(row.pdf_path);
  return res;
};

const docRow = (docId) => db.prepare(
  `SELECT replaced_pages, replaced_pages_norm, replaced_page_count, replace_reason,
          pdf_replace_count, num_pages, pdf_replaced_at
     FROM print_job_documents WHERE id = ?`
).get(docId);

// ── The description is mandatory ────────────────────────────────────────────────

test('a replacement with no description is refused', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    const res = await replaceAndTrack(user, draft, { pdf: makePdf(40) });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /describe what changed/i);
    assert.equal(docRow(draft.docId).pdf_replace_count, 0, 'nothing was recorded');
  } finally { cleanup(draft, [user.id]); }
});

test('a whitespace-only description is refused', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    const res = await replaceAndTrack(user, draft, { pdf: makePdf(40), reason: '   ' });
    assert.equal(res.status, 400);
  } finally { cleanup(draft, [user.id]); }
});

// ── Page notation is validated against the NEW file ─────────────────────────────

test('an unfinished range is rejected rather than read as one page', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    const res = await replaceAndTrack(user, draft, { pdf: makePdf(40), reason: 'fix', pages: '5-' });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /not a page/i);
  } finally { cleanup(draft, [user.id]); }
});

test('a backwards range is rejected with the correction suggested', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    const res = await replaceAndTrack(user, draft, { pdf: makePdf(40), reason: 'fix', pages: '36-30' });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /runs backwards/i);
  } finally { cleanup(draft, [user.id]); }
});

test('a page beyond the replacement PDF is rejected', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    // The new file is 12 pages; "30-36" cannot describe a change in it.
    const res = await replaceAndTrack(user, draft, { pdf: makePdf(12), reason: 'fix', pages: '30-36' });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /does not exist/i);
    assert.equal(docRow(draft.docId).pdf_replace_count, 0, 'the file was not swapped either');
  } finally { cleanup(draft, [user.id]); }
});

// ── What gets recorded ──────────────────────────────────────────────────────────

test('a page subset is stored canonically, expanded and counted', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    const res = await replaceAndTrack(user, draft, {
      pdf: makePdf(40), reason: 'Updated the revision table and fixed figure 3',
      pages: '5, 8, 30-33',
    });
    assert.equal(res.status, 200);

    const row = docRow(draft.docId);
    assert.equal(row.replaced_pages, '5,8,30-33', 'canonical form, ranges collapsed');
    assert.equal(row.replaced_pages_norm, '5,8,30,31,32,33', 'expanded, so no query re-parses ranges');
    assert.equal(row.replaced_page_count, 6);
    assert.equal(row.replace_reason, 'Updated the revision table and fixed figure 3');
    assert.equal(row.pdf_replace_count, 1);
    assert.ok(row.pdf_replaced_at, 'timestamped');
  } finally { cleanup(draft, [user.id]); }
});

test('runs of three or more collapse, pairs stay listed', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    assert.equal((await replaceAndTrack(user, draft, { pdf: makePdf(40), reason: 'x', pages: '5,6,7,8,20,21' })).status, 200);
    const row = docRow(draft.docId);
    assert.equal(row.replaced_pages, '5-8,20,21');
    assert.equal(row.replaced_page_count, 6);
  } finally { cleanup(draft, [user.id]); }
});

test('forgiving input notation still stores one canonical form', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    // Transcribed by hand: en dash, "to", semicolons, stray spaces.
    assert.equal((await replaceAndTrack(user, draft, { pdf: makePdf(40), reason: 'x', pages: '5 ; 8  30 to 33' })).status, 200);
    assert.equal(docRow(draft.docId).replaced_pages, '5,8,30-33');
  } finally { cleanup(draft, [user.id]); }
});

test('omitting pages records a whole-document rewrite, not an empty change', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    const res = await replaceAndTrack(user, draft, { pdf: makePdf(26), reason: 'Complete rewrite after review' });
    assert.equal(res.status, 200);
    assert.match(res.body.message, /whole document/i);

    const row = docRow(draft.docId);
    assert.equal(row.replaced_pages, null, 'no pages claimed');
    assert.equal(row.replaced_page_count, null);
    assert.equal(row.replace_reason, 'Complete rewrite after review');
    assert.equal(row.num_pages, 26, 'the page count follows the new file');
  } finally { cleanup(draft, [user.id]); }
});

test('replacing twice counts both and keeps only the latest description', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    assert.equal((await replaceAndTrack(user, draft, { pdf: makePdf(40), reason: 'first fix', pages: '5' })).status, 200);
    assert.equal((await replaceAndTrack(user, draft, { pdf: makePdf(41), reason: 'second fix', pages: '9' })).status, 200);

    const row = docRow(draft.docId);
    assert.equal(row.pdf_replace_count, 2, 'the count is the audit of how often this churned');
    assert.equal(row.replace_reason, 'second fix');
    assert.equal(row.replaced_pages, '9');
  } finally { cleanup(draft, [user.id]); }
});

test('re-uploading the identical file is refused before anything is recorded', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    const pdf = makePdf(33);
    assert.equal((await replaceAndTrack(user, draft, { pdf, reason: 'real change' })).status, 200);
    const before = docRow(draft.docId);

    const res = await replaceAndTrack(user, draft, { pdf, reason: 'same file again' });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /same file/i);

    const after = docRow(draft.docId);
    assert.equal(after.pdf_replace_count, before.pdf_replace_count, 'no second replacement counted');
    assert.equal(after.replace_reason, 'real change', 'the description was not overwritten');
  } finally { cleanup(draft, [user.id]); }
});

// ── A remark on its own, with no new file ───────────────────────────────────────
//
// The other half of a correction: the file is fine but the spec changed, or the
// requestor wants the coordinator to know what they fixed. A saved document's remarks
// could previously only be set when the entry was first created.

const remark = (user, { jobId, docId }, body) =>
  request(app)
    .put(`/api/jobs/${jobId}/documents/${docId}/remark`)
    .set('Authorization', `Bearer ${tokenFor(user)}`)
    .send(body);

test('a remark records what changed without touching the file', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    const before = db.prepare('SELECT pdf_path FROM print_job_documents WHERE id = ?').get(draft.docId);

    const res = await remark(user, draft, {
      reason: 'Quantity corrected to 2 copies', replaced_pages: '12',
    });
    assert.equal(res.status, 200);

    const row = docRow(draft.docId);
    assert.equal(row.replace_reason, 'Quantity corrected to 2 copies');
    assert.equal(row.replaced_pages, '12');
    assert.equal(row.replaced_page_count, 1);

    const after = db.prepare('SELECT pdf_path FROM print_job_documents WHERE id = ?').get(draft.docId);
    assert.equal(after.pdf_path, before.pdf_path, 'the attached file is untouched');
  } finally { cleanup(draft, [user.id]); }
});

test('a remark does not count as a file replacement', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    await remark(user, draft, { reason: 'Spec note only' });
    // pdf_replace_count is how often the FILE churned. Inflating it for a note would
    // make a document look repeatedly re-uploaded when nothing was.
    assert.equal(docRow(draft.docId).pdf_replace_count, 0);
  } finally { cleanup(draft, [user.id]); }
});

test('a remark with no description is refused', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    assert.equal((await remark(user, draft, {})).status, 400);
    assert.equal((await remark(user, draft, { reason: '  ' })).status, 400);
    assert.equal(docRow(draft.docId).replace_reason, null);
  } finally { cleanup(draft, [user.id]); }
});

test('remark pages are validated against the file currently attached', async () => {
  const user = makeUser();
  const draft = makeDraft(user, { pages: 12 });   // the saved PDF has 12 pages
  try {
    const res = await remark(user, draft, { reason: 'fix', replaced_pages: '30-36' });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /does not exist/i);
    assert.equal(docRow(draft.docId).replace_reason, null, 'nothing was stored');
  } finally { cleanup(draft, [user.id]); }
});

test('an existing remark can be corrected', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    await remark(user, draft, { reason: 'first note', replaced_pages: '5' });
    await remark(user, draft, { reason: 'corrected note' });

    const row = docRow(draft.docId);
    assert.equal(row.replace_reason, 'corrected note');
    assert.equal(row.replaced_pages, null, 'dropping the pages clears them, not leaves them stale');
  } finally { cleanup(draft, [user.id]); }
});

test('a remark cannot be added to a submitted request, or to another user request', async () => {
  const owner = makeUser();
  const stranger = makeUser();
  const submitted = makeDraft(owner, { status: 'submitted' });
  const mine = makeDraft(owner);
  try {
    assert.equal((await remark(owner, submitted, { reason: 'late' })).status, 400);
    assert.equal((await remark(stranger, mine, { reason: 'not mine' })).status, 403);
    assert.equal(docRow(mine.docId).replace_reason, null);
  } finally {
    cleanup(submitted, []);
    cleanup(mine, [owner.id, stranger.id]);
  }
});

// ── The trail the coordinator and operator read ─────────────────────────────────

test('the audit entry names the pages and the reason', async () => {
  const user = makeUser();
  const draft = makeDraft(user);
  try {
    assert.equal((await replaceAndTrack(user, draft, {
      pdf: makePdf(40), reason: 'Fixed the figure on page 8', pages: '8',
    })).status, 200);

    const entry = db.prepare(
      `SELECT details FROM audit_logs
        WHERE entity_type = 'print_job' AND entity_id = ? AND action = 'REPLACE_DOCUMENT_PDF'
        ORDER BY id DESC LIMIT 1`
    ).get(draft.jobId);

    assert.ok(entry, 'an audit row exists');
    assert.match(entry.details, /pages 8/i);
    assert.match(entry.details, /Fixed the figure on page 8/);
  } finally { cleanup(draft, [user.id]); }
});

test('a submitted request still cannot have its PDF swapped', async () => {
  const user = makeUser();
  const draft = makeDraft(user, { status: 'submitted' });
  try {
    // The description requirement must not become a way around the edit lock.
    const res = await replaceAndTrack(user, draft, { pdf: makePdf(40), reason: 'sneaky', pages: '5' });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /no longer be edited/i);
    assert.equal(docRow(draft.docId).pdf_replace_count, 0);
  } finally { cleanup(draft, [user.id]); }
});

test('someone else cannot replace a file on your request', async () => {
  const owner = makeUser();
  const stranger = makeUser();
  const draft = makeDraft(owner);
  try {
    const res = await replaceAndTrack(stranger, draft, { pdf: makePdf(40), reason: 'not mine', pages: '5' });
    assert.equal(res.status, 403);
    assert.equal(docRow(draft.docId).pdf_replace_count, 0);
  } finally { cleanup(draft, [owner.id, stranger.id]); }
});

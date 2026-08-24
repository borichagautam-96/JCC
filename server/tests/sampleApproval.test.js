// Sample-set approval: print one set, get it checked, then print the rest.
//
// The point of the feature is stopping the run BEFORE the waste happens. The existing
// proof flow releases a copy only after the whole job is printed, which saves nothing —
// so the tests that matter here are the ones proving a job cannot skip the stop, and
// that the remainder is derived rather than retyped.

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import db from '../database.js';
import jobsRouter from '../routes/jobs.js';
import { JWT_SECRET } from '../middleware/auth.js';

const uploadsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../uploads/print-jobs');

const app = express();
app.use(express.json());
app.use('/api/jobs', jobsRouter);

const tokenFor = (u) => jwt.sign({ id: u.id, name: u.name, role: u.role }, JWT_SECRET);
const uniq = () => `sa-${process.pid}-${Number(process.hrtime.bigint() % 1000000n)}`;

const makeUser = ({ role = 'initiator', operator = false, coordinator = false } = {}) => {
  const ref = `${uniq()}`;
  const id = Number(db.prepare(
    `INSERT INTO users (ps_number, name, email, password, role, manager_id,
                        is_printer_operator, is_printer_coordinator,
                        profile_completed, profile_verified_at)
     VALUES (?, ?, ?, 'x', ?, NULL, ?, ?, 1, datetime('now'))`
  ).run(ref, `Test ${ref}`, `${ref}@example.test`, role, operator ? 1 : 0, coordinator ? 1 : 0).lastInsertRowid);
  return { id, name: `Test ${ref}`, role };
};

/** A job mid-print, assigned to an operator, with `copies` sets ordered. */
const makeJob = (requestor, operator, { status = 'printing', sampleRequired = 1, copies = 100 } = {}) => {
  const ref = uniq();
  const jobId = Number(db.prepare(
    `INSERT INTO print_jobs (request_id, job_number, status, created_by, assigned_operator_id,
                             project_name, department_name, debit_code, number_of_pages,
                             sample_required)
     VALUES (?, ?, ?, ?, ?, 'P', 'Eng', '3559', 20, ?)`
  ).run(`REQ-${ref}`, `JOB-${ref}`, status, requestor.id, operator?.id ?? null, sampleRequired).lastInsertRowid);

  db.prepare(
    `INSERT INTO print_job_documents (job_id, document_name, quantity, pdf_path, num_pages,
                                      print_side, paper_size, paper_gsm, color_mode, binding_type)
     VALUES (?, 'manual', ?, 'x.pdf', 20, 'Single-sided', 'A4', '80', 'Black & White', 'None')`
  ).run(jobId, copies);

  return { jobId, jobNumber: `JOB-${ref}` };
};

const cleanup = (jobIds, userIds) => {
  for (const id of jobIds) {
    // Reworks first, and their uploaded PDFs with them: the tests below raise real
    // reworks, and foreign_keys is OFF at runtime so deleting the job alone leaves the
    // rework row orphaned and its file on disk for ever.
    for (const r of db.prepare('SELECT pdf_path FROM print_job_reworks WHERE job_id = ?').all(id)) {
      if (!r.pdf_path) continue;
      try { fs.unlinkSync(path.join(uploadsDir, path.basename(r.pdf_path))); } catch { /* already gone */ }
    }
    db.prepare('DELETE FROM print_job_reworks WHERE job_id = ?').run(id);
    db.prepare('DELETE FROM print_job_documents WHERE job_id = ?').run(id);
    db.prepare("DELETE FROM audit_logs WHERE entity_type = 'print_job' AND entity_id = ?").run(id);
    db.prepare('DELETE FROM print_jobs WHERE id = ?').run(id);
  }
  for (const id of userIds) {
    for (const t of ['notifications', 'audit_logs', 'user_activity_logs']) {
      try { db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(id); } catch { /* ignore */ }
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
  }
};

// A structurally valid minimal PDF — enough for the upload handler to accept and
// for the page counter to read a page count from.
// A structurally valid PDF with 20 pages. The page count matters: modified_pages is
// validated against the uploaded file, so a 1-page fixture makes '5, 8' a legitimate
// rejection rather than a test of the rework path.
const MINIMAL_PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R 4 0 R 5 0 R 6 0 R 7 0 R 8 0 R 9 0 R 10 0 R 11 0 R 12 0 R 13 0 R 14 0 R 15 0 R 16 0 R 17 0 R 18 0 R 19 0 R 20 0 R 21 0 R 22 0 R]/Count 20>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n4 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n5 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n6 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n7 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n8 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n9 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n10 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n11 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n12 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n13 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n14 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n15 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n16 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n17 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n18 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n19 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n20 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n21 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n22 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Size 23/Root 1 0 R>>\n%%EOF\n';

const jobRow = (id) => db.prepare(
  `SELECT status, sample_required, sample_size, sample_sent_at, sample_verdict_at,
          sample_verdict_by, sample_verdict_by_name, sample_recorded_by, sample_notes
     FROM print_jobs WHERE id = ?`
).get(id);

const sendSample = (user, jobId, body) => request(app)
  .post(`/api/jobs/${jobId}/sample-sent`)
  .set('Authorization', `Bearer ${tokenFor(user)}`)
  .send(body);

const verdict = (user, jobId, body) => request(app)
  .post(`/api/jobs/${jobId}/sample-verdict`)
  .set('Authorization', `Bearer ${tokenFor(user)}`)
  .send(body);

// ── Sending the sample ──────────────────────────────────────────────────────────

test('the operator sends a sample and the job stops for approval', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op, { copies: 100 });
  try {
    const res = await sendSample(op, jobId, { sample_size: 1 });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'sample_review');
    assert.equal(res.body.remaining, 99, 'the remainder is derived from the order');

    const row = jobRow(jobId);
    assert.equal(row.status, 'sample_review');
    assert.equal(row.sample_size, 1);
    assert.ok(row.sample_sent_at);
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('the operator may sample any job, flagged or not', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op, { sampleRequired: 0 });
  try {
    // The operator is at the machine and can see a long colour run is worth checking.
    // Gating this on a box the requestor ticked days earlier would lock every existing
    // job out of the feature for no benefit.
    const res = await sendSample(op, jobId, { sample_size: 1 });
    assert.equal(res.status, 200);
    assert.equal(jobRow(jobId).status, 'sample_review');
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('a job the requestor flagged cannot be completed without an approved sample', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op, { sampleRequired: 1 });
  try {
    // This is what the flag buys the requestor: the operator cannot skip the check.
    const res = await request(app)
      .post(`/api/jobs/${jobId}/complete-printing`)
      .set('Authorization', `Bearer ${tokenFor(op)}`)
      .send({});
    assert.equal(res.status, 400);
    assert.match(res.body.error, /needs a sample approved first/i);
    assert.equal(jobRow(jobId).status, 'printing', 'nothing was completed');
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('an unflagged job still completes straight through', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op, { sampleRequired: 0 });
  try {
    // The operator MAY sample, but is never forced to.
    const res = await request(app)
      .post(`/api/jobs/${jobId}/complete-printing`)
      .set('Authorization', `Bearer ${tokenFor(op)}`)
      .send({});
    assert.equal(res.status, 200);
    assert.equal(jobRow(jobId).status, 'printing_completed');
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('a sample of the whole order is refused', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op, { copies: 10 });
  try {
    // Printing all 10 leaves no remainder — that is completing the job, not sampling it.
    const res = await sendSample(op, jobId, { sample_size: 10 });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /whole order/i);
    assert.equal(jobRow(jobId).status, 'printing');
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('a single-copy job cannot be sampled, and says why', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op, { copies: 1 });
  try {
    // One copy IS the delivery — there is no remainder to hold back. The message has to
    // point at the way forward, because the operator's only option is a different button.
    const res = await sendSample(op, jobId, { sample_size: 1 });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /single copy/i);
    assert.match(res.body.error, /Complete Printing/i, 'tells the operator what to do instead');
    assert.equal(jobRow(jobId).status, 'printing');
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('the queue tells the UI how many copies were ordered', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId, jobNumber } = makeJob(req, op, { copies: 1 });
  try {
    // Without this the page cannot know a job is single-copy, and would offer a Send
    // Sample button that could only ever fail.
    const res = await request(app).get('/api/jobs/assigned')
      .set('Authorization', `Bearer ${tokenFor(op)}`);
    const row = res.body.find((j) => j.job_number === jobNumber);
    assert.ok(row, 'the job is in the queue');
    assert.equal(row.copies_ordered, 1);
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('the sample size must be a real count', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op);
  try {
    assert.equal((await sendSample(op, jobId, {})).status, 400);
    assert.equal((await sendSample(op, jobId, { sample_size: 0 })).status, 400);
    assert.equal((await sendSample(op, jobId, { sample_size: 'two' })).status, 400);
    assert.equal(jobRow(jobId).status, 'printing');
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('only the assigned operator can send the sample', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const other = makeUser({ operator: true });
  const { jobId } = makeJob(req, op);
  try {
    assert.equal((await sendSample(other, jobId, { sample_size: 1 })).status, 403);
    assert.equal(jobRow(jobId).status, 'printing');
  } finally { cleanup([jobId], [req.id, op.id, other.id]); }
});

// ── The verdict ─────────────────────────────────────────────────────────────────

test('the requestor approves and the remainder is released', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op, { copies: 50 });
  try {
    await sendSample(op, jobId, { sample_size: 2 }).expect(200);

    const res = await verdict(req, jobId, { approved: true });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'printing_remainder');
    assert.equal(res.body.remaining, 48);

    const row = jobRow(jobId);
    assert.equal(row.status, 'printing_remainder');
    assert.equal(row.sample_verdict_by, req.id, 'attributed to the requestor');
    assert.equal(row.sample_recorded_by, null, 'nobody recorded it on their behalf');
    assert.ok(row.sample_verdict_at);
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('a rejection routes into the existing rework flow', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op);
  try {
    await sendSample(op, jobId, { sample_size: 1 }).expect(200);

    const res = await verdict(req, jobId, { approved: false, notes: 'Colour is washed out on page 4' });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'rework_requested');

    const row = jobRow(jobId);
    assert.equal(row.status, 'rework_requested');
    assert.equal(row.sample_notes, 'Colour is washed out on page 4');
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('a rejection must say what is wrong', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op);
  try {
    await sendSample(op, jobId, { sample_size: 1 }).expect(200);
    // Without a reason the operator has nothing to act on.
    const res = await verdict(req, jobId, { approved: false });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /what is wrong/i);
    assert.equal(jobRow(jobId).status, 'sample_review', 'still waiting');
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('a coordinator records a verdict as the requestor decision, not their own', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const coord = makeUser({ coordinator: true });
  const { jobId } = makeJob(req, op);
  try {
    await sendSample(op, jobId, { sample_size: 1 }).expect(200);
    const res = await verdict(coord, jobId, { approved: true });
    assert.equal(res.status, 200);

    const row = jobRow(jobId);
    // The requestor approved at the counter; the coordinator only keyed it in. The
    // trail must not claim the coordinator made the call.
    assert.equal(row.sample_verdict_by, req.id, 'the decision belongs to the requestor');
    assert.equal(row.sample_recorded_by, coord.id, 'and the coordinator is recorded as the keyer');

    const entry = db.prepare(
      `SELECT details FROM audit_logs WHERE entity_type='print_job' AND entity_id=?
        AND action='SAMPLE_APPROVED' ORDER BY id DESC LIMIT 1`
    ).get(jobId);
    assert.match(entry.details, /recorded by/i);
  } finally { cleanup([jobId], [req.id, op.id, coord.id]); }
});

test('an unrelated user cannot approve someone else’s sample', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const stranger = makeUser();
  const { jobId } = makeJob(req, op);
  try {
    await sendSample(op, jobId, { sample_size: 1 }).expect(200);
    assert.equal((await verdict(stranger, jobId, { approved: true })).status, 403);
    assert.equal(jobRow(jobId).status, 'sample_review');
  } finally { cleanup([jobId], [req.id, op.id, stranger.id]); }
});

test('a verdict only applies to a job actually awaiting one', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op);   // still 'printing'
  try {
    const res = await verdict(req, jobId, { approved: true });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /not awaiting sample approval/i);
  } finally { cleanup([jobId], [req.id, op.id]); }
});

// ── The stop cannot be skipped ──────────────────────────────────────────────────

test('a corrected PDF can be sent while the sample is still under review', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op, { copies: 100 });
  try {
    await sendSample(op, jobId, { sample_size: 1 }).expect(200);
    assert.equal(jobRow(jobId).status, 'sample_review');

    // The whole point of the sample step: the requestor is holding one set with 99 still
    // unprinted, so the fix must be sendable NOW. Requiring printing_completed first
    // meant the correction could only arrive after the waste had already happened.
    const res = await request(app)
      .post(`/api/jobs/${jobId}/reworks/request`)
      .set('Authorization', `Bearer ${tokenFor(req)}`)
      .field('modified_pages', '5, 8')
      .field('change_description', 'Revision table wrong on page 5')
      .field('additional_pages', '0')
      .attach('pdf', Buffer.from(MINIMAL_PDF), 'revised.pdf');

    assert.equal(res.status, 201, res.body?.error);
    assert.equal(jobRow(jobId).status, 'rework_requested');
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('the remainder cannot be printed once a rework is raised from the sample', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op, { copies: 100 });
  try {
    await sendSample(op, jobId, { sample_size: 1 }).expect(200);
    await request(app)
      .post(`/api/jobs/${jobId}/reworks/request`)
      .set('Authorization', `Bearer ${tokenFor(req)}`)
      .field('modified_pages', '5')
      .field('change_description', 'wrong page')
      .field('additional_pages', '0')
      .attach('pdf', Buffer.from(MINIMAL_PDF), 'revised.pdf')
      .expect(201);

    // Printing the other 99 from the superseded file is exactly the waste this prevents.
    const res = await request(app)
      .post(`/api/jobs/${jobId}/complete-printing`)
      .set('Authorization', `Bearer ${tokenFor(op)}`)
      .send({});
    assert.equal(res.status, 400);
    assert.equal(jobRow(jobId).status, 'rework_requested');
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('a job under sample review cannot be marked complete', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op);
  try {
    await sendSample(op, jobId, { sample_size: 1 }).expect(200);

    // This is the guarantee the whole feature rests on: the operator cannot print the
    // remainder and close the job while the requestor is still holding the sample.
    const res = await request(app)
      .post(`/api/jobs/${jobId}/complete-printing`)
      .set('Authorization', `Bearer ${tokenFor(op)}`)
      .send({});
    assert.notEqual(res.status, 200);
    assert.equal(jobRow(jobId).status, 'sample_review');
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('the remainder run completes normally once approved', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op, { copies: 20 });
  try {
    await sendSample(op, jobId, { sample_size: 1 }).expect(200);
    await verdict(req, jobId, { approved: true }).expect(200);

    const res = await request(app)
      .post(`/api/jobs/${jobId}/complete-printing`)
      .set('Authorization', `Bearer ${tokenFor(op)}`)
      .send({});
    assert.equal(res.status, 200);
    assert.equal(jobRow(jobId).status, 'printing_completed');
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('a flagged job completes once its sample has been approved', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId } = makeJob(req, op, { sampleRequired: 1, copies: 20 });
  try {
    await sendSample(op, jobId, { sample_size: 1 }).expect(200);
    await verdict(req, jobId, { approved: true }).expect(200);

    const res = await request(app)
      .post(`/api/jobs/${jobId}/complete-printing`)
      .set('Authorization', `Bearer ${tokenFor(op)}`)
      .send({});
    assert.equal(res.status, 200);
    assert.equal(jobRow(jobId).status, 'printing_completed');
  } finally { cleanup([jobId], [req.id, op.id]); }
});

test('the job stays in the operator queue across the whole detour', async () => {
  const req = makeUser();
  const op = makeUser({ operator: true });
  const { jobId, jobNumber } = makeJob(req, op);
  const inQueue = async () => {
    const res = await request(app).get('/api/jobs/assigned')
      .set('Authorization', `Bearer ${tokenFor(op)}`);
    return res.body.some((j) => j.job_number === jobNumber);
  };
  try {
    assert.equal(await inQueue(), true, 'while printing');
    await sendSample(op, jobId, { sample_size: 1 }).expect(200);
    // Losing it here would leave the operator with no way back to the job.
    assert.equal(await inQueue(), true, 'while awaiting approval');
    await verdict(req, jobId, { approved: true }).expect(200);
    assert.equal(await inQueue(), true, 'once released for the remainder');
  } finally { cleanup([jobId], [req.id, op.id]); }
});

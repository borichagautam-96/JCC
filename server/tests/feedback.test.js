// Feedback: screenshots are private, belong to the person who sent them, and are checked by content.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import db from '../database.js';
import feedbackRouter from '../routes/feedback.js';
import { JWT_SECRET } from '../middleware/auth.js';

const app = express();
app.use(express.json());
app.use('/api/feedback', feedbackRouter);

let n = 0;
const mk = (label, role = 'user') => {
  n += 1;
  const id = Number(db.prepare(`INSERT INTO users (ps_number, name, email, password, role, profile_completed, profile_verified_at)
    VALUES (?, ?, ?, 'x', ?, 1, datetime('now'))`).run(`fb${Date.now()}${n}`, label, `${label}${Date.now()}${n}@t.test`, role).lastInsertRowid);
  return { id, token: jwt.sign({ id, name: label, role }, JWT_SECRET) };
};
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const upload = (u, buf, name) => request(app).post('/api/feedback/attachment').set('Authorization', `Bearer ${u.token}`).attach('file', buf, name);
const submit = (u, body) => request(app).post('/api/feedback').set('Authorization', `Bearer ${u.token}`).send(body);

test('a screenshot is checked by content, kept private, and only its sender or an admin can open it', async () => {
  const alice = mk('alice'); const bob = mk('bob'); const admin = mk('boss', 'admin');
  assert.equal((await upload(alice, Buffer.from('not an image'), 'x.png')).status, 400, 'content must match the type');
  assert.equal((await upload(alice, Buffer.from('MZ'), 'x.exe')).status, 400);
  assert.equal((await upload(alice, Buffer.from('<svg onload=alert(1)>'), 'x.svg')).status, 400, 'SVG can carry script');
  assert.equal((await upload(alice, Buffer.alloc(6 * 1024 * 1024, 1), 'big.png')).status, 400);
  assert.equal((await request(app).post('/api/feedback/attachment').attach('file', PNG, 'x.png')).status, 401);

  const up = await upload(alice, PNG, 'shot.png');
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.ok(up.body.attachmentPath.startsWith(`${alice.id}-`));

  // Bob cannot attach Alice's file to his own submission, nor invent a path.
  assert.equal((await submit(bob, { feedbackType: 'bug', description: 'x', attachmentPath: up.body.attachmentPath })).status, 400);
  assert.equal((await submit(bob, { feedbackType: 'bug', description: 'x', attachmentPath: '../../database.db' })).status, 400);
  assert.equal((await submit(alice, { feedbackType: 'bug', description: 'x', attachmentPath: `${alice.id}-00000000-0000-0000-0000-000000000000.png` })).status, 400, 'must exist');

  const ok = await submit(alice, { feedbackType: 'bug', title: 'Broken button', description: 'It does nothing', attachmentPath: up.body.attachmentPath });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const id = ok.body.id;

  const mine = (await request(app).get('/api/feedback/mine').set('Authorization', `Bearer ${alice.token}`)).body;
  const row = mine.find((r) => r.id === id);
  assert.equal(row.has_attachment, 1);
  assert.equal(row.attachment_path, undefined, 'the stored name is never sent to the browser');
  assert.equal(row.title, 'Broken button');

  const get = (u) => request(app).get(`/api/feedback/${id}/attachment`).set('Authorization', `Bearer ${u.token}`);
  assert.equal((await get(alice)).status, 200);
  assert.equal((await get(alice)).headers['content-type'], 'image/png');
  assert.equal((await get(admin)).status, 200);
  assert.equal((await get(bob)).status, 404, 'someone else cannot see it');
  assert.equal((await request(app).get(`/api/feedback/${id}/attachment`)).status, 401);
});

test('a submission without a screenshot still works, and an over-long title is refused', async () => {
  const u = mk('carol');
  assert.equal((await submit(u, { feedbackType: 'improvement', title: 'Add a thing', description: 'Please add a thing' })).status, 201);
  assert.equal((await submit(u, { feedbackType: 'improvement', title: 'x'.repeat(151), description: 'y' })).status, 400);
  assert.equal((await submit(u, { feedbackType: 'nonsense', description: 'y' })).status, 400);
});

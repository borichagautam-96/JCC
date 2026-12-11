// The numbers behind the dashboard tiles' sparklines and "waiting too long" edge.

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTrend, buildAging, parseDbDate } from '../utils/dashboardTrend.js';

const DAY = 86400000;
const NOW = Date.parse('2026-12-10T12:00:00Z');
const ago = (days) => new Date(NOW - days * DAY).toISOString().replace('T', ' ').slice(0, 19);

test('naive database timestamps are read as UTC, ISO ones keep their zone', () => {
  assert.equal(parseDbDate('2026-12-10 12:00:00'), NOW);
  assert.equal(parseDbDate('2026-12-10T12:00:00Z'), NOW);
  assert.equal(parseDbDate('2026-12-10T17:30:00+05:30'), NOW);
  assert.ok(Number.isNaN(parseDbDate(null)));
  assert.ok(Number.isNaN(parseDbDate('not a date')));
});

test('claims are counted in rolling weeks, newest week last, drafts ignored', () => {
  const rows = [
    { status: 'pending_approval_1', created_at: ago(1) },
    { status: 'pending_approval_1', created_at: ago(6) },
    { status: 'pending_approval_2', created_at: ago(8) },
    { status: 'draft', created_at: ago(2) },
    { status: 'rejected', created_at: ago(30) },
    { status: 'pending_approval_1', created_at: ago(200) }, // older than the window
  ];
  const t = buildTrend(rows, NOW, 8);
  assert.equal(t.submitted.length, 8);
  assert.equal(t.submitted[7], 2);          // this week: ago(1), ago(6)
  assert.equal(t.submitted[6], 1);          // last week: ago(8)
  assert.equal(t.submitted[3], 1);          // ago(30) -> 4 weeks back
  assert.equal(t.submitted.reduce((a, b) => a + b, 0), 4);
});

test('approved claims count in the week of final approval, with their gross amount', () => {
  const rows = [
    { status: 'approved', created_at: ago(20), approver2_date: ago(2), gross_amount: '1180', basic_amount: '1000' },
    { status: 'approved', created_at: ago(20), approver2_date: ago(9), gross_amount: '', basic_amount: '500' },
    { status: 'processed', created_at: ago(40), approver2_date: ago(3), gross_amount: '100' },
    { status: 'pending_approval_2', created_at: ago(5), gross_amount: '9999' },
  ];
  const t = buildTrend(rows, NOW, 8);
  assert.deepEqual(t.approved.slice(-2), [1, 2]);
  assert.equal(t.dues[7], 1280);            // 1180 + 100
  assert.equal(t.dues[6], 500);             // falls back to the basic amount
});

test('an empty or missing list gives flat zeros, not an error', () => {
  assert.deepEqual(buildTrend([], NOW, 4), { weeks: 4, submitted: [0, 0, 0, 0], approved: [0, 0, 0, 0], dues: [0, 0, 0, 0] });
  assert.deepEqual(buildTrend(undefined, NOW, 2).submitted, [0, 0]);
  assert.deepEqual(buildAging(undefined, NOW), { pending: 0, stale: 0, late: 0, oldestDays: 0 });
});

test('aging counts only claims still waiting, and restarts the clock at the final approver', () => {
  const rows = [
    { status: 'pending_approval_1', created_at: ago(3) },
    { status: 'pending_approval_1', created_at: ago(8) },                                // stale
    { status: 'pending_approval_1', created_at: ago(20) },                               // stale + late
    { status: 'pending_approval_2', created_at: ago(30), approver1_date: ago(2) },       // manager was quick: not stale
    { status: 'approved', created_at: ago(90), approver2_date: ago(80) },
    { status: 'rejected', created_at: ago(90) },
  ];
  assert.deepEqual(buildAging(rows, NOW), { pending: 4, stale: 2, late: 1, oldestDays: 20 });
});

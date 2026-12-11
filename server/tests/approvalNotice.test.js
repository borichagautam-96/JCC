// The bell decides from a notification's wording whether to announce an approval request.
// These are the messages server/routes/jcc.js writes, plus look-alikes that must not count.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isApprovalRequest, approvalRequests } from '../../src/utils/approvalNotice.js';

const note = (title, message, id = 1) => ({ id, title, message });

const ASKING = [
  note('New JCC Request', 'New JCC voucher JCC0007 from Asha requires approval.'),
  note('New JCC Pending Your Approval', 'JCC JCC0007 from Asha (Acme, ₹100) requires your Level 1 approval.'),
  note('Action Required: JCC Final Approval', 'JCC JCC0007 from Asha has passed Level 1 and needs your final approval.'),
  note('Claimant responded — ready for review', 'Asha responded on JCC0007 and resent it for your approval.'),
  note('Reminder: JCC pending your approval', 'Asha is waiting on JCC0007 — it is still pending your approval.'),
  note('Reminder: JCC pending your approval', 'Asha is waiting on JCC0007 — it is still pending your final approval.'),
];

const NOT_ASKING = [
  note('New JCC — Final Approval Will Be Required', 'JCC JCC0007 from Asha (Acme, ₹100) will need your final approval after Level 1.'),
  note('JCC Voucher Created', 'Your JCC voucher JCC0007 for Acme (₹100) has been submitted for approval.'),
  note('JCC recalled by claimant', 'Asha recalled JCC0007 to make changes. It will return for your approval after they resubmit.'),
  note('JCC Approved at Level 1', 'Your JCC JCC0007 was approved by Ravi (Level 1) and is pending Final Approval.'),
  note('JCC Fully Approved', 'Your JCC JCC0007 has been fully approved.'),
  note('Printing cost ready for your approval', 'PA-12 for PR-3 (₹100) has been checked by Ravi and needs your approval.'),
  note('Return Approval Needed', 'Asset LT-4 return request is pending approval.'),
];

test('every notice that asks for a claim approval counts', () => {
  for (const n of ASKING) assert.equal(isApprovalRequest(n, 'admin'), true, `${n.title}: ${n.message}`);
});

test('status updates, heads-ups and other modules do not count', () => {
  for (const n of NOT_ASKING) assert.equal(isApprovalRequest(n, 'admin'), false, `${n.title}: ${n.message}`);
});

test('a coordinator is not asked to approve by the broadcast notice', () => {
  assert.equal(isApprovalRequest(ASKING[0], 'coordinator'), false);
});

test('one claim counts once, keeping the personal notice', () => {
  const broadcast = { ...ASKING[0], id: 1 };
  const personal = { ...ASKING[1], id: 2 };
  const other = note('New JCC Request', 'New JCC voucher JCC0008 from Asha requires approval.', 3);
  for (const list of [[broadcast, personal, other], [personal, broadcast, other]]) {
    assert.deepEqual(approvalRequests(list, 'admin').map((n) => n.id), [2, 3]);
  }
});

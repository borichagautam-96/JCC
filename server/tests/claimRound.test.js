import test from 'node:test';
import assert from 'node:assert/strict';
import { claimRound } from '../../src/utils/claimRound.js';

const pending = { status: 'pending_approval_1', user_name: 'Asha' };
const asked = { ...pending, info_request_note: 'Which site?', info_request_by: 'Ravi', info_request_at: '2026-12-02 10:00:00' };

test('a claim on its first pass, or not awaiting approval, shows nothing', () => {
    assert.equal(claimRound(pending), null);
    assert.equal(claimRound({ ...asked, info_response_note: null }), null);
    assert.equal(claimRound({ ...asked, status: 'approved', info_response_note: 'Pune' }), null);
});

test('an answer carries its changes; unknown changes are not reported as none', () => {
    const round = claimRound({ ...asked, info_response_note: '', info_response_changes: '[{"label":"Amount (gross)","from":"Rs 1,18,000.00","to":"Rs 98,000.50"}]' });
    assert.equal(round.kind, 'answer');
    assert.equal(round.answeredBy, 'Asha');
    assert.deepEqual(round.changes, [{ label: 'Amount (gross)', from: '₹1,18,000', to: '₹98,000.50' }]);
    assert.equal(claimRound({ ...asked, info_response_note: 'Pune' }).changes, null);
});

test('only the latest round shows', () => {
    const answered = { ...asked, info_response_note: 'Pune' };
    assert.equal(claimRound({ ...answered, last_corrected_at: '2026-12-01 09:00:00' }).kind, 'answer');
    const later = claimRound({ ...answered, last_corrected_at: '2026-12-05 09:00:00', last_corrected_by: 'Asha' });
    assert.deepEqual([later.kind, later.by, later.changes], ['resubmit', 'Asha', []]);
});

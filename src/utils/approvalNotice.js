// Which notifications ask the reader to approve a JCC claim, as opposed to telling them what happened
// to one. Matched on the wording server/routes/jcc.js uses (server/tests/approvalNotice.test.js holds
// each of those messages), so a reworded message there needs this pattern updated with it.

const ASKS = /requires( your)?( level 1)?( final)? approval|pending your (final )?approval|needs your (final )?approval|resent it for your approval/i;

// The "someone raised a claim" notice that goes to every admin and coordinator.
const BROADCAST_TITLE = 'New JCC Request';

export const isApprovalRequest = (note, role) => {
    const text = `${note?.title || ''} ${note?.message || ''}`;
    // Printing costs also "need your approval"; only claims lead to the JCC approval queue.
    if (!/\bJCC/i.test(text) || !ASKS.test(text)) return false;
    // A coordinator hears about every new claim but does not approve them.
    return !(note.title === BROADCAST_TITLE && role === 'coordinator');
};

// One entry per claim: an admin who is also the approver gets both the broadcast and the personal
// notice for the same claim. The personal one is kept.
export const approvalRequests = (notes, role) => {
    const byClaim = new Map();
    for (const note of notes) {
        if (!isApprovalRequest(note, role)) continue;
        const claim = /JCC\d+/i.exec(note.message || '')?.[0] || `note-${note.id}`;
        const held = byClaim.get(claim);
        if (!held || held.title === BROADCAST_TITLE) byClaim.set(claim, note);
    }
    return [...byClaim.values()];
};

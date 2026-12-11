// What an approver should know about how this claim came back to them: the answer to a question, or a
// resubmission, with what changed. Only the latest of the two, and only while it awaits approval.
// null for a claim on its first pass.

const parse = (json) => {
    if (!json) return null;
    try {
        const list = JSON.parse(json);
        return Array.isArray(list) ? list : null;
    } catch {
        return null;
    }
};

// the server writes amounts as "Rs 1,18,000.00"; the screens use ₹ and drop empty paise
const tidy = (change) => {
    if (!change.label.startsWith('Amount')) return change;
    const money = (text) => String(text).replace(/^Rs /, '₹').replace(/\.00$/, '');
    return { ...change, from: money(change.from), to: money(change.to) };
};

export const claimRound = (v) => {
    if (!['pending_approval_1', 'pending_approval_2'].includes(v.status)) return null;

    // info_response_note is cleared when a question is asked, so any value (even '') means answered.
    // A resubmission after the question starts a new round. Both stamps are the database's own text.
    const answered = Boolean(v.info_request_note) && v.info_response_note != null
        && !(v.last_corrected_at && v.last_corrected_at > v.info_request_at);
    if (answered) {
        return {
            kind: 'answer',
            question: v.info_request_note,
            askedBy: v.info_request_by || 'The approver',
            askedAt: v.info_request_at,
            answer: v.info_response_note,
            answeredBy: v.info_responded_by || v.user_name || v.claimed_by || 'The claimant',
            answeredAt: v.info_responded_at,
            // null for answers sent before changes were recorded: unknown, not "nothing changed"
            changes: parse(v.info_response_changes)?.map(tidy) ?? null,
        };
    }

    if (!v.last_corrected_at) return null;
    return {
        kind: 'resubmit',
        by: v.last_corrected_by || v.user_name || 'The claimant',
        at: v.last_corrected_at,
        changes: (parse(v.last_correction_summary) || []).map(tidy),
        rejected: v.prior_reject_level ? { level: Number(v.prior_reject_level), note: v.prior_reject_note, at: v.prior_reject_at } : null,
    };
};

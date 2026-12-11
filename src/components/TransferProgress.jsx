import React from 'react';

// Where a transfer is in its life, at a glance. Built from the dispatch record itself (status, quantities,
// whether a request or a return approval was involved), so it can never disagree with the timeline.
const TransferProgress = ({ d }) => {
    const partly = d.status === 'in_transit' && d.receipt_count > 0;
    const isReturn = d.dispatch_type === 'return';
    const hasApproval = !!d.request_id || isReturn;
    const cancelled = d.status === 'cancelled';
    const rejected = d.status === 'rejected';

    // [label, sub, state]  state: done | current | todo | bad
    const steps = [];
    if (hasApproval) {
        const approved = !!(d.approved_at) || (!isReturn && !!d.request_id) || d.status === 'in_transit' || d.status === 'received';
        steps.push([isReturn ? 'Return requested' : 'Requested', d.request_no || '', 'done']);
        steps.push([rejected ? 'Rejected' : 'Approved', d.approved_by_name || '', rejected ? 'bad' : approved && d.status !== 'requested' ? 'done' : 'current']);
    }
    steps.push(['Dispatched', d.dispatched_at && d.status !== 'requested' && !rejected ? '' : '', d.status === 'requested' || rejected ? 'todo' : 'done']);
    const transitState = cancelled ? 'bad' : d.status === 'received' ? 'done' : d.status === 'in_transit' ? 'current' : 'todo';
    steps.push([cancelled ? 'Cancelled' : 'In transit', partly ? `${d.total_qty_received} of ${d.total_qty_sent} received` : '', transitState]);
    steps.push(['Received', d.status === 'received' ? (d.open_discrepancies ? `${d.open_discrepancies} issue(s) open` : 'Complete') : '', d.status === 'received' ? 'done' : 'todo']);

    return (
        <ol className="lgx-steps" aria-label="Transfer progress">
            {steps.map(([label, sub, state], i) => (
                <li key={label + i} className={`lgx-step is-${state}${state === 'current' && partly ? ' is-partial' : ''}`} aria-current={state === 'current' ? 'step' : undefined}>
                    <span className="lgx-dot" aria-hidden="true">{state === 'done' ? '✓' : state === 'bad' ? '✕' : i + 1}</span>
                    <span className="l">{label}</span>
                    {sub ? <span className="s">{sub}</span> : null}
                </li>
            ))}
        </ol>
    );
};

export default TransferProgress;

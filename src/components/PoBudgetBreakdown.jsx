import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import TickRing from './charts/TickRing';
import { formatCompactINR } from './charts/chartKit';
import { useAuth, getDeviceId } from '../contexts/AuthContext';

// What a PO's budget has gone on, as a donut in the PO detail: Approved, Awaiting approval,
// Recalled / other, and what is left. Hovering or tabbing to a slice (or its legend row) shows its
// amount in the middle and lists its largest claims underneath; the list stays until another slice
// is chosen, so there is time to read it.
//
// The figures count what PO Budget Tracking counts (every claim that is not rejected, at gross), so
// "used" here and there always agree. Styles: styles/pobudget.css.

const rupees = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const COLOURS = {
    approved: 'var(--stat-emerald)',
    awaiting: 'var(--stat-amber)',
    other: 'var(--stat-indigo)',
    remaining: 'color-mix(in srgb, var(--stat-blue) 55%, transparent)',
};
const STATUS_TEXT = {
    approved: 'Approved',
    processed: 'Processed',
    pending: 'Pending',
    pending_approval_1: 'With manager',
    pending_approval_2: 'With final approver',
    info_requested: 'Info requested',
    recalled: 'Recalled',
};

const PoBudgetBreakdown = ({ poNumber }) => {
    const { getToken } = useAuth();
    const [state, setState] = useState({ status: 'loading', data: null });
    const [shownKey, setShownKey] = useState(null);

    useEffect(() => {
        let alive = true;
        setState({ status: 'loading', data: null });
        (async () => {
            try {
                const res = await fetch(`/api/dashboard/po-budget/${encodeURIComponent(poNumber)}/breakdown`, {
                    headers: { Authorization: `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() },
                });
                const data = res.ok ? await res.json() : null;
                if (alive) setState(data?.found ? { status: 'ready', data } : { status: 'failed', data: null });
            } catch {
                if (alive) setState({ status: 'failed', data: null });
            }
        })();
        return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [poNumber]);

    const data = state.data;
    const slices = useMemo(() => {
        if (!data) return [];
        const used = data.groups.map((g) => ({ key: g.key, label: g.label, value: g.amount, color: COLOURS[g.key] }))
            // The odd group is only worth a row when something is in it.
            .filter((s) => s.key !== 'other' || s.value > 0);
        return [...used, { key: 'remaining', label: 'Remaining', value: Math.max(0, data.remainingAmount), color: COLOURS.remaining }];
    }, [data]);

    const onHot = useCallback((index) => { if (index != null) setShownKey(slices[index]?.key || null); }, [slices]);

    if (state.status === 'loading') {
        return (
            <div className="pob" role="status" aria-label="Loading budget">
                <div className="pob-skel">
                    <div className="dx-skel pob-skel-ring" />
                    <div className="pob-skel-lines">{[80, 66, 72].map((w) => <div key={w} className="dx-skel" style={{ width: `${w}%`, height: '0.8rem' }} />)}</div>
                </div>
            </div>
        );
    }
    if (state.status === 'failed') return <div className="pob pob-none">The budget breakdown is not available for this PO.</div>;

    const over = data.remainingAmount < 0;
    const group = data.groups.find((g) => g.key === shownKey);
    const pct = data.totalAmount > 0 ? Math.round((data.usedAmount / data.totalAmount) * 100) : 0;

    return (
        <section className={`pob${over ? ' is-over' : ''}`} aria-label={`Budget use for PO ${data.poNumber}`}>
            <div className="pob-head">
                <h4 className="pob-title">Budget use</h4>
                <span className="pob-used"><b>{rupees(data.usedAmount)}</b> of {rupees(data.totalAmount)} · {pct}%</span>
            </div>
            {over && (
                <div className="pob-over" role="alert"><TriangleAlert size={15} aria-hidden="true" /> Over budget by {rupees(-data.remainingAmount)}</div>
            )}

            {data.usedAmount === 0 && data.totalAmount === 0 ? (
                <div className="pob-none">No amount is set on this PO yet.</div>
            ) : (
                <TickRing
                    slices={slices}
                    ticks={72}
                    centerLabel={over ? 'Committed' : 'PO amount'}
                    formatValue={rupees}
                    formatCenter={formatCompactINR}
                    onHot={onHot}
                />
            )}

            <div className="pob-detail" aria-live="polite">
                {!shownKey && <p className="pob-hint">Hover or tab to a slice to see its claims.</p>}
                {shownKey === 'remaining' && (
                    <p className="pob-hint">{over ? 'Nothing is left on this PO.' : `${rupees(data.remainingAmount)} is still free to claim against this PO.`}</p>
                )}
                {group && (
                    <div key={group.key} className="pob-list" style={{ '--c': COLOURS[group.key] }}>
                        <div className="pob-list-head">{group.label} · {group.count} claim{group.count === 1 ? '' : 's'}</div>
                        {group.count === 0 ? <p className="pob-hint">No claims here.</p> : (
                            <ul>
                                {group.claims.map((c, i) => (
                                    <li key={c.id} style={{ '--i': i }}>
                                        <span className="pob-id">{c.jccNumber}</span>
                                        <span className="pob-status">{STATUS_TEXT[c.status] || c.status}</span>
                                        <span className="pob-amt">{rupees(c.amount)}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                        {group.count > group.claims.length && <p className="pob-more">+ {group.count - group.claims.length} smaller claim{group.count - group.claims.length === 1 ? '' : 's'}</p>}
                    </div>
                )}
            </div>
        </section>
    );
};

export default PoBudgetBreakdown;

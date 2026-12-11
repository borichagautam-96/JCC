import React, { useEffect, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import CountUp from './CountUp';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import { poFit } from '../utils/poFit';

// On the claim form and in the Resubmit / Respond window: how this claim sits in its PO's budget,
// updating as the amount is typed. Already used, then this claim, then what is left; amber from 90%,
// red with a single shake when it would not fit. It only informs and never blocks anything.
//
// `excludeClaimId` is the claim being edited, whose old amount must not count as already used.
// `typed` is for a PO number typed by hand: look it up once the typing pauses, and say so if there is
// no such PO. Styles: styles/pobudget.css.

// whole rupees stay whole; paise show when there are any
const rupees = (n) => {
    const value = Math.round((Number(n) || 0) * 100) / 100;
    return `₹${value.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`;
};
// counted in paise, so the counter's rounding cannot drop any
const Money = ({ value }) => <CountUp value={Math.round(value * 100)} format={(paise) => rupees(paise / 100)} />;

const usePoBudget = (poNumber, excludeClaimId, delay) => {
    const { getToken } = useAuth();
    const [state, setState] = useState({ status: 'none' });

    useEffect(() => {
        const po = String(poNumber || '').trim();
        if (!po) { setState({ status: 'none' }); return undefined; }
        let alive = true;
        const load = async () => {
            setState({ status: 'loading' });
            try {
                const query = excludeClaimId ? `?excludeClaim=${excludeClaimId}` : '';
                const res = await fetch(`/api/dashboard/po-budget/${encodeURIComponent(po)}${query}`, {
                    headers: { Authorization: `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() },
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const data = await res.json();
                if (alive) setState(data.found ? { status: 'ready', data } : { status: 'unknown' });
            } catch {
                if (alive) setState({ status: 'failed' });
            }
        };
        const timer = setTimeout(load, delay);
        return () => { alive = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [poNumber, excludeClaimId]);

    return state;
};

const PoLiveBudget = ({ poNumber, claimAmount, fromBasic = false, excludeClaimId, typed = false }) => {
    const { status, data } = usePoBudget(poNumber, excludeClaimId, typed ? 400 : 0);

    if (status === 'none' || (status === 'unknown' && !typed)) return null;
    if (status === 'unknown') return <p className="plb plb-note">No open PO has this number, so there is no budget to show.</p>;
    if (status === 'loading') return <div className="plb" role="status" aria-label="Loading the PO budget"><div className="dx-skel plb-skel" /></div>;
    if (status === 'failed') return <p className="plb plb-note">The PO budget could not be loaded.</p>;

    const fit = poFit({ ...data, claimAmount });
    const over = fit.state === 'over';
    const verdict = over
        ? (fit.alreadyOver ? `This PO is already over budget by ${rupees(fit.overBy)}.` : `Over by ${rupees(fit.overBy)}. Lower the amount or choose another PO.`)
        : fit.claim === 0 ? 'Type the amount to see how this claim fits.'
            : fit.state === 'near' ? (fit.left === 0 ? 'This claim uses up the PO.' : 'Fits, but the PO will be nearly used up.')
                : 'Fits within the PO.';

    return (
        <div className="plb" data-state={fit.state}>
            <div className="plb-head">
                <span className="plb-title">PO budget · {data.poNumber}</span>
                <span className="plb-total">{rupees(fit.total)}</span>
            </div>

            <div className="plb-track" role="img" aria-label={`Used ${rupees(fit.used)}, this claim ${rupees(fit.claim)}, of ${rupees(fit.total)}`}>
                <i className="plb-used" style={{ transform: `scaleX(${fit.usedShare})` }} />
                <i className="plb-claim" style={{ transform: `translateX(${fit.usedShare * 100}%) scaleX(${fit.claimShare})` }} />
                {over && fit.limitShare < 1 && <i className="plb-limit" style={{ left: `${fit.limitShare * 100}%` }} />}
            </div>

            <dl className="plb-figures">
                <div className="is-used"><dt>Already used</dt><dd><Money value={fit.used} /></dd></div>
                <div className="is-claim"><dt>This claim{fromBasic && fit.claim > 0 ? ' (basic)' : ''}</dt><dd><Money value={fit.claim} /></dd></div>
                <div className="is-left"><dt>{over ? 'Over by' : 'Left'}</dt><dd><Money value={over ? fit.overBy : fit.left} /></dd></div>
            </dl>

            <p className="plb-verdict">{over && <TriangleAlert size={15} aria-hidden="true" />}{verdict}</p>
            {/* Spoken only when the verdict changes kind, not on every keystroke. */}
            <span className="dx-sr-only" role="status">{over ? 'This claim is over the PO budget.' : fit.state === 'near' ? 'This claim takes the PO close to its limit.' : ''}</span>
        </div>
    );
};

export default PoLiveBudget;

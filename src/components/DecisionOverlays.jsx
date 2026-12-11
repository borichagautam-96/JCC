import React, { useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import ApprovalJourney from './ApprovalJourney';
import ApprovedSeal from './ApprovedSeal';

// Two short "it worked" moments for the claim workflow (JCC). Each is a small glass card over a
// dimmed page that dismisses itself after a few seconds, or at once on a click, Enter or Esc, and
// hands control back through `onDone` (callers `await` it, so what used to happen after an OK
// button still happens after this).
//
//   ClaimSentOverlay  after a claim is submitted: the claim number, and the approval rail with a
//                     sheet of paper hopping from Submitted onto the Manager coin
//   DecisionStamp     after an approver decides: an "Approved" seal (with the rail moving on one
//                     step, or finishing) or a "Rejected" stamp slamming down
//
// Both are pictures plus short text: nothing with words in it is ever tilted or scaled. With
// reduced motion they simply appear, finished. Styles: styles/celebrate.css.

const useDismiss = (onDone, holdMs) => {
    const latest = useRef(onDone);
    latest.current = onDone;
    const fired = useRef(false);
    const finish = useCallback(() => {
        if (fired.current) return;
        fired.current = true;
        latest.current?.();
    }, []);
    useEffect(() => {
        const timer = holdMs ? window.setTimeout(finish, holdMs) : 0;
        const onKey = (e) => {
            if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finish(); }
        };
        window.addEventListener('keydown', onKey, true);
        return () => { window.clearTimeout(timer); window.removeEventListener('keydown', onKey, true); };
    }, [finish, holdMs]);
    return finish;
};

const rupees = (n) => {
    const v = Number(String(n ?? '').replace(/,/g, ''));
    return Number.isFinite(v) && String(n).trim() !== '' ? `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : '';
};

const Shell = ({ tone, labelledBy, onDismiss, holdMs, children }) => {
    const btn = useRef(null);
    useEffect(() => { btn.current?.focus(); }, []);
    return createPortal(
        <div className={`cs-scrim is-${tone}`} role="dialog" aria-modal="true" aria-labelledby={labelledBy} onClick={(e) => { if (e.target === e.currentTarget) onDismiss(); }}>
            <div className="cs-card">
                {children(btn)}
                {holdMs ? <span className="cs-timer" aria-hidden="true"><i style={{ animationDuration: `${holdMs}ms` }} /></span> : null}
            </div>
        </div>,
        document.body,
    );
};

const HOLD_SENT = 4600;
const HOLD_DECISION = 3600;

/* ---------------------------------------------------------------- claim submitted */

export const ClaimSentOverlay = ({ jccNo, supplier, amount, onDone }) => {
    const finish = useDismiss(onDone, HOLD_SENT);
    const money = rupees(amount);
    return (
        <Shell tone="sent" labelledBy="cs-sent-title" onDismiss={finish} holdMs={HOLD_SENT}>
            {(btn) => (
                <>
                    <span className="cs-kicker">Claim submitted</span>
                    <h2 id="cs-sent-title" className="cs-no dx-mono">{jccNo}</h2>
                    {(supplier || money) && <p className="cs-meta">{[supplier, money].filter(Boolean).join(' · ')}</p>}
                    <div className="cs-rail"><ApprovalJourney stage={1} from={0} mode="live" carrier /></div>
                    <p className="cs-next">Sent to your manager for approval. You can follow it under Claim History.</p>
                    <button ref={btn} type="button" className="btn btn-primary cs-btn" onClick={finish}>View my claims</button>
                </>
            )}
        </Shell>
    );
};

/* ---------------------------------------------------------------- approver's decision */

// A rubber-stamp: a double ring with a bold cross. A picture, so the slam it plays never touches text.
const RejectedStamp = ({ size = 104 }) => (
    <div className="rj-stamp" style={{ width: size, height: size }} aria-hidden="true">
        <svg viewBox="0 0 120 120" width={size} height={size}>
            <circle className="rj-wave" cx="60" cy="60" r="46" />
            <g className="rj-art">
                <circle cx="60" cy="60" r="46" fill="none" stroke="currentColor" strokeWidth="6" />
                <circle cx="60" cy="60" r="36" fill="none" stroke="currentColor" strokeWidth="2.4" opacity="0.7" />
                <path d="M42 42 L78 78 M78 42 L42 78" fill="none" stroke="currentColor" strokeWidth="9" strokeLinecap="round" />
            </g>
        </svg>
    </div>
);

//   kind      'approved' | 'rejected'
//   heading   "Approved", "Fully approved", "Rejected"
//   lines     short sentences under the heading (what happens next)
//   level     for 'approved': the level just approved (1 = manager, 2 = final); moves the rail
export const DecisionStamp = ({ kind = 'approved', heading, claim, lines = [], level = 1, onDone }) => {
    const finish = useDismiss(onDone, HOLD_DECISION);
    const approved = kind !== 'rejected';
    const finished = approved && level === 2;
    return (
        <Shell tone={approved ? 'approved' : 'rejected'} labelledBy="cs-decision-title" onDismiss={finish} holdMs={HOLD_DECISION}>
            {(btn) => (
                <>
                    {approved ? <ApprovedSeal size={112} /> : <RejectedStamp size={112} />}
                    {claim && <span className="cs-kicker">{claim}</span>}
                    <h2 id="cs-decision-title" className="cs-heading">{heading || (approved ? 'Approved' : 'Rejected')}</h2>
                    {lines.map((line) => <p key={line} className="cs-line">{line}</p>)}
                    {approved && (
                        <div className="cs-rail">
                            <ApprovalJourney stage={finished ? 3 : 2} from={finished ? 2 : 1} mode={finished ? 'done' : 'live'} compact />
                        </div>
                    )}
                    <button ref={btn} type="button" className="btn btn-primary cs-btn" onClick={finish}>Continue</button>
                </>
            )}
        </Shell>
    );
};

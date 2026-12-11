import React from 'react';
import { FilePen, UserCheck, ShieldCheck, BadgeCheck } from 'lucide-react';
import { clamp, useInView, useWidth } from './charts/chartKit';

// Where a JCC is in its approval, as a rail:  Submitted → Manager → Final → Approved.
//
//   • Each stage is a raised "coin". Stages already passed are filled green; the one the claim
//     is waiting at carries a glowing marker that travels there along a recessed groove, and
//     pulses while it waits. When the claim is fully approved the marker lands on the last coin
//     with a single burst.
//   • Coins only ever hold an icon. The labels sit below them and never move or tilt, so text
//     stays crisp; the depth lives on the coins and the groove (containers), not on any words.
//   • All motion is transform / opacity / box-shadow, and it all sits under
//     prefers-reduced-motion: no-preference (the reduced version is the finished picture).
//
//   stage      0 Submitted · 1 Manager · 2 Final · 3 Approved  (where the claim is now)
//   mode       'live'  waiting at `stage`   'info' sent back for more information at `stage`
//              'done'  fully approved (stage should be 3)
//   from       stage the marker starts from (default 0). Pass the previous stage to animate just
//              the last hop, e.g. right after an approval; earlier coins then show as already done.
//   liveColor  colour of the marker while waiting (any CSS colour); the Track Claims cards pass
//              the same amber/red they use for how long the claim has waited.
//   compact    smaller coins, for cards
//   carrier    a small sheet of paper rides above the marker on its trip and is absorbed into the
//              coin it lands on (only when there is a trip, and only with motion allowed)
const STAGES = [
    { key: 'sub', label: 'Submitted', Icon: FilePen },
    { key: 'l1', label: 'Manager', Icon: UserCheck },
    { key: 'l2', label: 'Final', Icon: ShieldCheck },
    { key: 'ok', label: 'Approved', Icon: BadgeCheck },
];
const TRAVEL_MS = 760;
const LAST = STAGES.length - 1;

// Where a claim sits, from the fields the vouchers API already returns.
export const claimStage = (v) => {
    switch (v?.status) {
        case 'pending_approval_1': return { stage: 1, mode: 'live' };
        case 'pending_approval_2': return { stage: 2, mode: 'live' };
        case 'info_requested': return { stage: Number(v.info_requested_level) || (v.approver1_status === 'approved' ? 2 : 1), mode: 'info' };
        case 'approved': case 'processed': return { stage: LAST, mode: 'done' };
        default: return { stage: 0, mode: 'live' };
    }
};

const ApprovalJourney = ({ stage, mode = 'live', from = 0, liveColor, compact = false, label, carrier = false }) => {
    const [ref, inView] = useInView();
    const [railRef, railWidth] = useWidth(180);
    const now = clamp(Math.round(stage), 0, LAST);
    const start = clamp(Math.round(from), 0, now);
    const hops = Math.max(now - start, 0);
    const stepMs = hops ? TRAVEL_MS / hops : 0;

    const stateOf = (i) => {
        if (i < now) return 'done';
        if (i === now) return mode === 'done' ? 'done' : mode === 'info' ? 'info' : 'live';
        return 'todo';
    };
    const words = { live: 'waiting', info: 'sent back for more information', done: 'complete', todo: '' };
    const spoken = label || `Approval progress: ${STAGES[now].label}${mode === 'done' ? ', fully approved' : `, ${words[stateOf(now)]}`} (step ${now + 1} of ${STAGES.length})`;

    return (
        <div
            ref={ref}
            className={`jr${compact ? ' jr--compact' : ''}`}
            data-in={inView ? '1' : '0'}
            data-mode={mode}
            role="img"
            aria-label={spoken}
            style={{
                '--n': now, '--from': start, '--rw': `${railWidth}px`,
                '--step': `${stepMs}ms`, '--travel': `${hops ? TRAVEL_MS : 0}ms`,
                ...(liveColor ? { '--jr-live': liveColor } : null),
            }}
        >
            <div className="jr-rail" ref={railRef} aria-hidden="true">
                <i className="jr-groove" />
                <i className="jr-fill ch-anim" style={{ '--f': now / LAST, '--f0': start / LAST }} />
                <i className="jr-marker ch-anim" />
                {carrier && hops > 0 && <i className="jr-carrier ch-anim"><b /><b /><b /></i>}
            </div>
            <ol className="jr-stages">
                {STAGES.map(({ key, label: text, Icon }, i) => {
                    const st = stateOf(i);
                    const arrives = i > start && i <= now;   // coins the marker passes on this trip
                    return (
                        <li key={key} className={`jr-stage is-${st}`} style={{ '--i': arrives ? i - start : 0 }} aria-hidden="true">
                            <span className="jr-coin">
                                <Icon size={compact ? 14 : 16} className="jr-icon jr-icon--dim" />
                                <span className={`jr-coin-lit${arrives && st !== 'todo' ? ' jr-arrive ch-anim' : ''}`}>
                                    <Icon size={compact ? 14 : 16} className="jr-icon" />
                                </span>
                            </span>
                            <span className="jr-label">{text}</span>
                        </li>
                    );
                })}
            </ol>
        </div>
    );
};

export default ApprovalJourney;

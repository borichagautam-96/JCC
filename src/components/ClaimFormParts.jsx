import React from 'react';
import { Check } from 'lucide-react';

// Small pieces of the claim form.

// A section's header: a number that turns into a tick once the section's required fields are filled.
// (FormProgress sets `data-fp-state` on the section card; the CSS reads it, so this knows nothing about
// the form's values.) The h3 keeps the class FormProgress reads the section's title from.
export const SectionHead = ({ n, title, hint }) => (
    <header className="vr-head">
        <span className="vr-num" aria-hidden="true">
            <span className="vr-num-n">{n}</span>
            <Check className="vr-num-ok" size={15} strokeWidth={3} />
        </span>
        <div className="vr-head-text">
            <h3 className="voucher-section-head-title">{title}</h3>
            {hint && <p className="vr-head-hint">{hint}</p>}
        </div>
        <span className="vr-state" aria-hidden="true" />
    </header>
);

const rupees = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

// How much of the invoice's basic amount the project entries cover. Informational only: it never blocks
// anything, because nothing on the server requires the two to match.
export const AllocationMeter = ({ allocated, basic }) => {
    const hasBasic = basic > 0;
    if (!(allocated > 0) && !hasBasic) return null;
    const diff = hasBasic ? basic - allocated : 0;
    const exact = hasBasic && Math.abs(diff) < 0.005;
    const over = hasBasic && diff < -0.005;
    const tone = !hasBasic ? 'none' : exact ? 'green' : over ? 'red' : 'amber';
    const pct = hasBasic ? Math.max(0, Math.min(100, (allocated / basic) * 100)) : 0;
    const text = !hasBasic
        ? `Entries total ${rupees(allocated)}`
        : exact ? 'Fully allocated'
            : over ? `${rupees(-diff)} over the basic amount`
                : `${rupees(diff)} still to allocate`;
    return (
        <div className={`vr-alloc is-${tone}`} aria-live="polite">
            <div className="vr-alloc-row">
                <span className="vr-alloc-text">{text}</span>
                {hasBasic && <span className="vr-alloc-num">{rupees(allocated)} of {rupees(basic)}</span>}
            </div>
            {hasBasic && <div className="vr-alloc-track" aria-hidden="true"><i style={{ transform: `scaleX(${pct / 100})` }} /></div>}
        </div>
    );
};

import React, { useEffect, useState } from 'react';
import { Check, CircleAlert, ListPlus, Minus, RefreshCw, Upload, X } from 'lucide-react';
import CountUp from './CountUp';

// What happens under the attachment after "Extract from PDF".
//
//   reading  a page being scanned (there is no real progress to report, so none is claimed)
//   done     what was actually found, row by row, with a way to each field that needs attention
//   failed   says so, and offers another file or another try
//
// Rows come from utils/invoiceReading.js. Styles: styles/invoicereader.css.

const SLOW_AFTER_MS = 6000;

// A small invoice, drawn: the thing being read.
const Page = ({ failed = false }) => (
    <span className={`ir-stage${failed ? ' is-failed' : ''}`} aria-hidden="true">
        <span className="ir-page">
            <i className="ir-head" />
            <i className="ir-line" /><i className="ir-line is-short" />
            <i className="ir-line is-gap" /><i className="ir-line" /><i className="ir-line is-short" />
            <i className="ir-total" />
            {!failed && <i className="ir-beam" />}
            {failed && <b className="ir-cross"><X size={20} strokeWidth={3} /></b>}
        </span>
        <span className="ir-shadow" />
    </span>
);

const Reading = () => {
    const [slow, setSlow] = useState(false);
    useEffect(() => {
        const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
        return () => clearTimeout(timer);
    }, []);
    return (
        <div className="ir ir-reading" role="status">
            <Page />
            <div className="ir-copy">
                <p className="ir-title">Reading your invoice…</p>
                <p className="ir-sub">{slow ? 'Still working. Scanned copies take longer.' : 'Looking for the vendor, number, date, amounts and PO.'}</p>
                <span className="ir-busy" aria-hidden="true"><i /></span>
            </div>
        </div>
    );
};

const R = 24;
const AROUND = 2 * Math.PI * R;

const Ring = ({ found, total }) => (
    <span className="ir-ring" aria-hidden="true">
        <svg viewBox="0 0 60 60" width="60" height="60">
            <circle className="ir-ring-track" cx="30" cy="30" r={R} />
            <circle className="ir-ring-fill" cx="30" cy="30" r={R}
                style={{ strokeDasharray: AROUND, strokeDashoffset: AROUND * (1 - found / total) }} />
        </svg>
        <span className="ir-ring-num"><CountUp value={found} />/{total}</span>
    </span>
);

const MARK = {
    filled: <Check size={13} strokeWidth={3.2} />,
    check: <CircleAlert size={14} strokeWidth={2.6} />,
    missing: <CircleAlert size={14} strokeWidth={2.6} />,
    kept: <Minus size={13} strokeWidth={3.2} />,
};
const SPOKEN = { filled: 'read from the invoice', check: 'filled in, please check', missing: 'not filled', kept: 'unchanged' };

const Done = ({ summary, onFill, onLines, onRetry, onClose, linesNote = 'added to Project Details. Add the project code and name.' }) => {
    const { rows, found, total, lineCount } = summary;
    const toDo = rows.filter((r) => r.status === 'missing' || r.status === 'check').length;
    const tone = toDo === 0 ? 'good' : 'part';
    return (
        <section className={`ir ir-done is-${tone}`} aria-label="What was read from the invoice">
            <header className="ir-top">
                <Ring found={found} total={total} />
                <div className="ir-copy">
                    <p className="ir-title" role="status">{found === total ? 'All the details were read' : `Found ${found} of ${total} details`}</p>
                    <p className="ir-sub">{toDo === 0 ? 'Give them a quick check before you submit.' : `${toDo} ${toDo === 1 ? 'field needs' : 'fields need'} your attention.`}</p>
                </div>
                <button type="button" className="ir-btn" onClick={onRetry}><RefreshCw size={14} aria-hidden="true" /> Read again</button>
                <button type="button" className="ir-x" onClick={onClose} aria-label="Hide this summary"><X size={16} aria-hidden="true" /></button>
            </header>

            <ul className="ir-rows">
                {rows.map((r, i) => (
                    <li key={r.field} className={`ir-row is-${r.status}`} style={{ '--i': i }}>
                        <span className="ir-mark" aria-hidden="true">{MARK[r.status]}</span>
                        <span className="ir-row-body">
                            <span className="ir-label">{r.label}<span className="dx-sr-only">, {SPOKEN[r.status]}</span></span>
                            <span className="ir-value">{r.value || 'Not found'}</span>
                            {r.note && <span className="ir-note">{r.note}</span>}
                        </span>
                        {(r.status === 'missing' || r.status === 'check') && (
                            <button type="button" className="ir-go" onClick={() => onFill(r.field)}>
                                {r.status === 'check' ? 'Check' : 'Fill in'}<span className="dx-sr-only"> {r.label}</span>
                            </button>
                        )}
                    </li>
                ))}
            </ul>

            {lineCount > 0 && (
                <p className="ir-lines">
                    <ListPlus size={16} aria-hidden="true" />
                    <span><b>{lineCount} line {lineCount === 1 ? 'item' : 'items'}</b> {linesNote}</span>
                    <button type="button" className="ir-go" onClick={onLines}>View<span className="dx-sr-only"> line items</span></button>
                </p>
            )}
        </section>
    );
};

const Failed = ({ message, onReplace, onRetry, replaceLabel = 'Replace file' }) => (
    <div className="ir ir-failed" role="alert">
        <Page failed />
        <div className="ir-copy">
            <p className="ir-title">Couldn’t read this invoice</p>
            <p className="ir-sub">{message}</p>
            <div className="ir-actions">
                <button type="button" className="ir-btn is-primary" onClick={onReplace}><Upload size={14} aria-hidden="true" /> {replaceLabel}</button>
                <button type="button" className="ir-btn" onClick={onRetry}><RefreshCw size={14} aria-hidden="true" /> Try again</button>
            </div>
        </div>
    </div>
);

const InvoiceReader = ({ reading, ...actions }) => {
    if (!reading) return null;
    if (reading.phase === 'reading') return <Reading />;
    if (reading.phase === 'failed') return <Failed message={reading.message} onReplace={actions.onReplace} onRetry={actions.onRetry} replaceLabel={actions.replaceLabel} />;
    return <Done summary={reading.summary} {...actions} />;
};

export default InvoiceReader;

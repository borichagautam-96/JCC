import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CircleAlert, CircleCheck, ExternalLink, FileText, Minus, Plus, X } from 'lucide-react';
import { MAX_PAGES } from '../utils/useInvoicePages';
import { findOnInvoice, hasText } from '../utils/invoiceFind';
import { prefersReducedMotion } from '../utils/depthFx';

// The invoice itself: a bar with zoom, the pages, and (when a field is being checked) the value
// highlighted where it is printed.
//
//   doc   from useInvoicePages (or { status: 'error', message, pages: [] })
//   find  from useFindOnInvoice, or null
//   extra anything to put in the bar, e.g. a Current / New switch

const ZOOMS = [50, 75, 100, 125, 150, 200, 250, 300];

const shown = ({ kind, value }) => {
    if (kind === 'amount') return `₹${Number(String(value).replace(/,/g, '')).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    if (kind === 'date') {
        const d = new Date(`${value}T00:00:00`);
        return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    }
    return value;
};

const InvoiceViewer = ({ name, doc, find = null, onClose, closeLabel, extra = null }) => {
    const [zoom, setZoom] = useState(100);
    const scroller = useRef(null);
    const drag = useRef(null);

    useEffect(() => { setZoom(100); scroller.current?.scrollTo(0, 0); }, [doc.url]);

    const matches = useMemo(() => (find ? findOnInvoice(doc.text, find.kind, find.value) : []), [doc.text, find]);
    // A total is usually printed again at the foot, so for money go to the last place.
    const target = find?.kind === 'amount' ? matches.length - 1 : 0;
    const where = matches.length ? `${matches[target].page}:${matches[target].x}:${matches[target].y}` : '';

    // Bring the highlighted value into view, moving only the invoice and never the page.
    useEffect(() => {
        if (!where) return undefined;
        const timer = window.setTimeout(() => {
            const box = scroller.current;
            const mark = box?.querySelector('.ip-mark.is-target');
            if (!mark) return;
            const page = mark.parentElement;
            box.scrollTo({
                top: page.offsetTop + mark.offsetTop - box.clientHeight / 2,
                left: page.offsetLeft + mark.offsetLeft + mark.offsetWidth / 2 - box.clientWidth / 2,
                behavior: prefersReducedMotion() ? 'auto' : 'smooth',
            });
        }, 250); // after a change of zoom has settled
        return () => window.clearTimeout(timer);
    }, [where, zoom]);

    let note = null;
    if (find && doc.status === 'ready') {
        if (matches.length) note = { tone: 'ok', text: <>{find.label} <b>{shown(find)}</b> is highlighted{matches.length > 1 ? `, in ${matches.length} places` : ''}.</> };
        else if (!hasText(doc.text)) note = { tone: 'plain', text: 'This invoice is a picture, so values can’t be highlighted.' };
        else note = { tone: 'warn', text: <>Couldn’t find {find.label.toLowerCase()} <b>{shown(find)}</b>{doc.total > MAX_PAGES ? ` in the first ${MAX_PAGES} pages` : ' on this invoice'}. Please check it.</> };
    }

    const step = (by) => setZoom((z) => ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + by))]);

    // Zoomed in, the page can be dragged with the mouse. (Touch screens already scroll by dragging.)
    const onPointerDown = (e) => {
        if (e.pointerType !== 'mouse' || e.button !== 0) return;
        const el = scroller.current;
        if (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight) return;
        drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
        el.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e) => {
        const d = drag.current;
        if (!d) return;
        scroller.current.scrollLeft = d.left - (e.clientX - d.x);
        scroller.current.scrollTop = d.top - (e.clientY - d.y);
    };
    const endDrag = () => { drag.current = null; };

    return (
        <>
            <div className="ip-bar">
                <span className="ip-title">
                    <FileText size={16} aria-hidden="true" />
                    <span className="ip-name" title={name}>{name}</span>
                </span>
                {extra}
                <span className="ip-tools">
                    <button type="button" className="ip-btn" onClick={() => step(-1)} disabled={zoom === ZOOMS[0]} aria-label="Zoom out" title="Zoom out"><Minus size={15} aria-hidden="true" /></button>
                    <button type="button" className="ip-btn ip-zoom" onClick={() => setZoom(100)} title="Fit to width" aria-label={`Zoom ${zoom} percent. Fit to width`}>{zoom}%</button>
                    <button type="button" className="ip-btn" onClick={() => step(1)} disabled={zoom === ZOOMS[ZOOMS.length - 1]} aria-label="Zoom in" title="Zoom in"><Plus size={15} aria-hidden="true" /></button>
                    {doc.url && (
                        <a className="ip-btn" href={doc.url} target="_blank" rel="noreferrer" aria-label="Open in a new tab" title="Open in a new tab"><ExternalLink size={15} aria-hidden="true" /></a>
                    )}
                    <button type="button" className="ip-btn ip-close" onClick={onClose} aria-label={closeLabel} title={closeLabel}><X size={16} aria-hidden="true" /></button>
                </span>
            </div>
            <div
                ref={scroller}
                className={`ip-scroll${zoom > 100 ? ' is-zoomed' : ''}`}
                tabIndex={0}
                role="region"
                aria-label="Invoice pages"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
            >
                {doc.status === 'loading' && <div className="ip-wait" role="status"><span className="ip-sheet" aria-hidden="true" />Opening the invoice…</div>}
                {doc.status === 'error' && (
                    <div className="ip-wait" role="status">
                        {doc.message || 'This file can’t be shown here. It may be damaged or locked with a password.'}
                        {doc.url && <a className="btn btn-outline btn-sm" href={doc.url} target="_blank" rel="noreferrer">Open the file</a>}
                    </div>
                )}
                {doc.pages.map((src, i) => (
                    <div key={src} className="ip-page" style={{ width: `${zoom}%`, aspectRatio: doc.ratios?.[i] || undefined }}>
                        <img src={src} alt={`Invoice page ${i + 1} of ${doc.total}`} draggable={false} />
                        {matches.map((m, n) => (m.page === i ? (
                            <span
                                // The value is part of the key so the stroke is drawn again when it changes.
                                key={`${find.value}-${n}`}
                                className={`ip-mark${n === target ? ' is-target' : ''}`}
                                style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: `${m.w * 100}%`, height: `${m.h * 100}%` }}
                                aria-hidden="true"
                            />
                        ) : null))}
                    </div>
                ))}
                {doc.total > MAX_PAGES && <p className="ip-more">Showing {MAX_PAGES} of {doc.total} pages. Open in a new tab to see the rest.</p>}
            </div>
            <div aria-live="polite">
                {note && (
                    <p className={`ip-note is-${note.tone}`}>
                        {note.tone === 'ok' ? <CircleCheck size={15} aria-hidden="true" /> : <CircleAlert size={15} aria-hidden="true" />}
                        <span>{note.text}</span>
                    </p>
                )}
            </div>
        </>
    );
};

export default InvoiceViewer;

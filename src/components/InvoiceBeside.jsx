import React, { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileText } from 'lucide-react';
import InvoiceViewer from './InvoiceViewer';
import { useInvoicePages } from '../utils/useInvoicePages';
import { prefersReducedMotion } from '../utils/depthFx';

// The attached invoice, beside the claim form, so the fields can be checked against it.
//
//   <div ref={layoutRef} className="vr-layout">
//       <div className="vr-layout-main">…the form…</div>
//       <InvoiceBeside ref={invoiceRef} file={attachmentFile} layoutRef={layoutRef} find={finder.find} />
//   </div>
//
// Where there is room it is a second column that stays put while the form scrolls. Where there is
// not (a phone, a narrow window) it is a "View invoice" button that opens the same viewer on top.
// `invoiceRef.current.show()` brings it up from elsewhere on the page.

const DOCK_FROM = 1080; // px of width around the form needed for two columns

// A blank sheet that travels from the attached file to where the invoice appears.
const fly = (from, to) => {
    if (!from || !to || prefersReducedMotion() || typeof document.body.animate !== 'function') return;
    const a = from.getBoundingClientRect();
    const b = to.getBoundingClientRect();
    const sheet = document.createElement('div');
    sheet.className = 'ip-flight';
    sheet.setAttribute('aria-hidden', 'true');
    Object.assign(sheet.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${Math.min(b.height, window.innerHeight - b.top)}px` });
    document.body.appendChild(sheet);
    const sheetBox = sheet.getBoundingClientRect();
    const start = `translate(${a.left - sheetBox.left}px, ${a.top - sheetBox.top}px) scale(${a.width / sheetBox.width}, ${a.height / sheetBox.height})`;
    const run = sheet.animate(
        [{ transform: start, opacity: 0.95 }, { opacity: 0.9, offset: 0.7 }, { transform: 'none', opacity: 0 }],
        { duration: 620, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
    run.onfinish = () => sheet.remove();
    run.oncancel = () => sheet.remove();
};

// Making room for the panel narrows the form, which moves everything in it. This keeps the upload
// box where it was on screen while the layout settles, unless the person scrolls themselves.
const holdPlace = (element) => {
    if (!element) return () => {};
    const wanted = element.getBoundingClientRect().top;
    let frame = 0;
    const until = performance.now() + 800;
    const stop = () => {
        cancelAnimationFrame(frame);
        ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach((t) => window.removeEventListener(t, stop));
    };
    const tick = () => {
        const off = element.getBoundingClientRect().top - wanted;
        if (Math.abs(off) > 1) window.scrollBy({ top: off, behavior: 'instant' });
        if (performance.now() < until && element.isConnected) frame = requestAnimationFrame(tick);
        else stop();
    };
    ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach((t) => window.addEventListener(t, stop, { passive: true }));
    return () => { tick(); };
};

const InvoiceBeside = forwardRef(({ file, layoutRef, find }, ref) => {
    const doc = useInvoicePages(file);
    const [roomy, setRoomy] = useState(false);
    const [hidden, setHidden] = useState(false); // docked, but closed by the person
    const [sheet, setSheet] = useState(false);   // not docked, opened on top
    const [top, setTop] = useState(72);
    const aside = useRef(null);
    const flown = useRef(null);
    const [atFile, setAtFile] = useState(false); // the attached file's own row (and its "View") is on screen

    useEffect(() => {
        const box = file && layoutRef.current?.querySelector('.filedrop');
        if (!box || typeof IntersectionObserver === 'undefined') { setAtFile(false); return undefined; }
        const io = new IntersectionObserver(([entry]) => setAtFile(entry.isIntersecting));
        io.observe(box);
        return () => io.disconnect();
    }, [file, layoutRef]);

    // Measured on the element AROUND the page, which does not change when the panel appears.
    // (A plain effect: in a layout effect the parent's ref is not attached yet.)
    useEffect(() => {
        const around = layoutRef.current?.parentElement?.parentElement;
        if (!around) return undefined;
        const measure = () => {
            setRoomy(around.getBoundingClientRect().width >= DOCK_FROM);
            const nav = document.querySelector('.app-navbar');
            setTop(nav ? Math.round(nav.getBoundingClientRect().height) + 8 : 8);
        };
        measure();
        window.addEventListener('resize', measure);
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
        ro?.observe(around);
        return () => { window.removeEventListener('resize', measure); ro?.disconnect(); };
    }, [layoutRef]);

    const docked = !!file && roomy && !hidden;

    useLayoutEffect(() => {
        const layout = layoutRef.current;
        if (!layout) return;
        if (layout.classList.contains('has-invoice') === docked) return;
        const settle = holdPlace(layout.querySelector('.filedrop'));
        layout.classList.toggle('has-invoice', docked);
        layout.parentElement?.classList.toggle('has-invoice', docked);
        settle();
    }, [docked, layoutRef]);

    // A new file starts open again.
    useEffect(() => { setHidden(false); setSheet(false); }, [file]);

    // Once per file: the sheet flies from the upload box into the panel.
    useEffect(() => {
        if (!file) { flown.current = null; return undefined; }
        if (!docked || flown.current === file) return undefined;
        flown.current = file;
        const id = requestAnimationFrame(() => fly(layoutRef.current?.querySelector('.filedrop-file-icon'), aside.current));
        return () => cancelAnimationFrame(id);
    }, [file, docked, layoutRef]);

    useImperativeHandle(ref, () => ({
        show: () => {
            if (!roomy) { setSheet(true); return; }
            setHidden(false);
            requestAnimationFrame(() => {
                const el = aside.current;
                if (!el) return;
                el.classList.remove('is-called');
                void el.offsetWidth; // eslint-disable-line no-void
                el.classList.add('is-called');
                el.querySelector('.ip-scroll')?.focus({ preventScroll: true });
            });
        },
    }), [roomy]);

    if (!file) return null;

    return (
        <>
            {docked && (
                <aside ref={aside} className="ip is-docked" style={{ '--ip-top': `${top}px` }} aria-label="Attached invoice">
                    <InvoiceViewer name={file.name} doc={doc} find={find} onClose={() => setHidden(true)} closeLabel="Hide invoice" />
                </aside>
            )}
            {!docked && !sheet && !atFile && createPortal(
                <button type="button" className="ip-fab" onClick={() => (roomy ? setHidden(false) : setSheet(true))}>
                    <FileText size={16} aria-hidden="true" /> View invoice
                </button>,
                document.body,
            )}
            {!docked && sheet && createPortal(
                <div className="app-modal-backdrop ip-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setSheet(false); }}>
                    <div className="ip is-sheet" role="dialog" aria-modal="true" aria-label="Attached invoice">
                        <InvoiceViewer name={file.name} doc={doc} find={find} onClose={() => setSheet(false)} closeLabel="Close" />
                    </div>
                </div>,
                document.body,
            )}
        </>
    );
});

InvoiceBeside.displayName = 'InvoiceBeside';

export default InvoiceBeside;

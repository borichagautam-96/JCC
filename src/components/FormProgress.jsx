import React, { useCallback, useEffect, useRef, useState } from 'react';
import CountUp from './CountUp';

// A tracker for long forms: a sticky strip of the form's sections (done / current / how many
// fields are left in each) and, once the page's own Submit buttons have scrolled out of view, a
// bar at the bottom with what is left to fill and the same actions.
//
// It reads the form from the DOM and never touches its state or handlers:
//   - a section is anything matching `sectionSelector` inside `rootRef`;
//   - a REQUIRED field is an `.input-group` whose label carries a "*" (how both forms already
//     mark them), and it is FILLED when its control has a value (text/number/textarea),
//     a chosen option (the custom Select / date picker), or is ticked (checkbox);
//   - a required control that is not in an `.input-group` (a cell in a table) can carry
//     `data-fp-required` and `data-fp-label` instead, and is counted the same way;
//   - the bar's actions click the real buttons (found by `selector`), so they behave exactly
//     as those do, disabled states included.
//
// Re-reads on typing and on any change to the form's DOM (debounced), and when `watchKey`
// changes (e.g. the step of a wizard).

const CONTROL = 'input:not([type="hidden"]):not(.dx-select-mirror):not(.dp-required-mirror), textarea, .dx-select-trigger, .dp-input';

const isVisible = (el) => !!el && el.getClientRects().length > 0;

const isFilled = (c) => {
    if (!c) return true;
    if (c.matches('.dx-select-trigger')) return !c.querySelector('.dx-select-value')?.classList.contains('is-placeholder');
    if (c.matches('.dp-input')) return !c.classList.contains('is-empty');
    if (c.type === 'checkbox') return c.checked;
    if (c.type === 'radio') return true;
    return String(c.value ?? '').trim() !== '';
};

const labelOf = (group) => (group.querySelector('.input-label, label')?.textContent || 'this field').replace(/\*/g, '').replace(/\s+/g, ' ').trim();

const readSections = (root, sectionSelector) => {
    if (!root) return [];
    return Array.from(root.querySelectorAll(sectionSelector)).filter(isVisible).map((el) => {
        const heading = el.querySelector('h3, h2, .voucher-section-head-title');
        const title = (heading?.textContent || 'Section').replace(/^\s*\d+\.\s*/, '').replace(/\s+/g, ' ').trim();
        const groups = Array.from(el.querySelectorAll('.input-group'))
            .filter((g) => isVisible(g) && (g.querySelector('.input-label, label')?.textContent || '').includes('*'));
        const fields = groups.map((g) => ({ group: g, control: g.querySelector(CONTROL), label: labelOf(g) }));
        el.querySelectorAll('[data-fp-required]').forEach((control) => {
            if (isVisible(control)) fields.push({ group: control.closest('td') || control, control, label: control.getAttribute('data-fp-label') || 'this field' });
        });
        const missing = fields.filter((f) => !isFilled(f.control));
        return { el, title, total: fields.length, filled: fields.length - missing.length, missing };
    });
};

// Below this form width the tracker stays a strip across the top; wider, it is a panel down the
// right-hand side, beside the form, and follows you as you scroll.
const RAIL_MIN_WIDTH = 1040;

const FormProgress = ({ rootRef, sectionSelector, actions = [], watchKey }) => {
    const [sections, setSections] = useState([]);
    const [active, setActive] = useState(0);
    const [actionState, setActionState] = useState([]);   // [{ label, disabled, primary }]
    const [barOn, setBarOn] = useState(false);
    const [top, setTop] = useState(72);
    const [box, setBox] = useState({ left: 0, width: 0 });   // where the form sits, for the floating bar
    const timer = useRef(0);
    const pingTimer = useRef(0);

    const scan = useCallback(() => {
        const root = rootRef.current;
        const next = readSections(root, sectionSelector);
        next.forEach((s) => {
            s.el.setAttribute('data-fp-section', '');
            // For the page's own styling (a section header can show a tick / "3 left" without knowing the form).
            s.el.setAttribute('data-fp-state', s.total === 0 ? 'optional' : s.filled === s.total ? 'done' : 'todo');
            s.el.style.setProperty('--fp-left', String(s.total - s.filled));
        });
        setSections(next);
        setActionState(actions.map((a) => {
            const btn = root?.querySelector(a.selector);
            return { ...a, present: !!btn, disabled: !!btn?.disabled };
        }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rootRef, sectionSelector, actions.map((a) => a.selector).join('|')]);

    const schedule = useCallback(() => {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(scan, 120);
    }, [scan]);

    // Read the form now, after every change to it, and whenever the page says it changed.
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return undefined;
        scan();
        const settle = window.setTimeout(scan, 400); // second look: lazy fields, autofill, fonts
        root.addEventListener('input', schedule);
        root.addEventListener('change', schedule);
        const mo = new MutationObserver(schedule);
        mo.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'disabled', 'value', 'data-fp-required'] });
        return () => {
            window.clearTimeout(timer.current);
            window.clearTimeout(settle);
            root.removeEventListener('input', schedule);
            root.removeEventListener('change', schedule);
            mo.disconnect();
        };
    }, [rootRef, scan, schedule, watchKey]);

    // The bottom bar floats over the page but lines up with the form (so it clears the sidebar,
    // whether that is open, a rail, or a drawer).
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return undefined;
        const measure = () => { const r = root.getBoundingClientRect(); setBox({ left: Math.round(r.left), width: Math.round(r.width) }); };
        measure();
        window.addEventListener('resize', measure);
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
        ro?.observe(root);
        // The sidebar slides on a 0.4s transition: measure again once it has settled.
        const settle = window.setInterval(measure, 500);
        return () => { window.removeEventListener('resize', measure); ro?.disconnect(); window.clearInterval(settle); };
    }, [rootRef]);

    // Wide enough? Then the form becomes two columns (form | tracker): the class on the form's own
    // element is what makes the grid (see formflow.css), so no page has to know about it.
    const rail = box.width >= RAIL_MIN_WIDTH;
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return undefined;
        root.classList.toggle('fp-has-rail', rail);
        return () => root.classList.remove('fp-has-rail');
    }, [rootRef, rail]);

    // Sit just under the app's top bar, wherever it ends.
    useEffect(() => {
        const measure = () => {
            const nav = document.querySelector('.app-navbar');
            setTop(nav ? Math.round(nav.getBoundingClientRect().height) + 8 : 8);
        };
        measure();
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
    }, []);

    // Which section is under the reading line.
    useEffect(() => {
        let raf = 0;
        const update = () => {
            raf = 0;
            const line = window.innerHeight * 0.38;
            let at = 0;
            sections.forEach((s, i) => { if (s.el.getBoundingClientRect().top <= line) at = i; });
            setActive(at);
        };
        const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
        update();
        window.addEventListener('scroll', onScroll, true);
        window.addEventListener('resize', onScroll);
        return () => { window.removeEventListener('scroll', onScroll, true); window.removeEventListener('resize', onScroll); if (raf) cancelAnimationFrame(raf); };
    }, [sections]);

    // The bottom bar only appears while the page's own action buttons are off screen.
    useEffect(() => {
        const root = rootRef.current;
        const buttons = actions.map((a) => root?.querySelector(a.selector)).filter(Boolean);
        if (!buttons.length || typeof IntersectionObserver === 'undefined') { setBarOn(false); return undefined; }
        const seen = new Map();
        const io = new IntersectionObserver((entries) => {
            entries.forEach((e) => seen.set(e.target, e.isIntersecting));
            setBarOn(![...seen.values()].some(Boolean));
        }, { threshold: 0.2 });
        buttons.forEach((b) => { seen.set(b, true); io.observe(b); });
        return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rootRef, actionState.map((a) => a.present).join('|'), watchKey]);

    useEffect(() => () => window.clearTimeout(pingTimer.current), []);

    const goTo = (section) => section.el.scrollIntoView({ behavior: 'smooth', block: 'start' });

    const totalReq = sections.reduce((n, s) => n + s.total, 0);
    const filledReq = sections.reduce((n, s) => n + s.filled, 0);
    const nextMissing = sections.flatMap((s) => s.missing)[0];
    const complete = totalReq > 0 && filledReq === totalReq;

    const jumpToMissing = () => {
        if (!nextMissing) return;
        const { group, control } = nextMissing;
        group.scrollIntoView({ behavior: 'smooth', block: 'center' });
        window.setTimeout(() => control?.focus?.({ preventScroll: true }), 350);
        group.classList.remove('fp-ping');
        void group.offsetWidth; // eslint-disable-line no-void
        group.classList.add('fp-ping');
        window.clearTimeout(pingTimer.current);
        pingTimer.current = window.setTimeout(() => group.classList.remove('fp-ping'), 1500);
    };

    const runAction = (a) => rootRef.current?.querySelector(a.selector)?.click();

    if (sections.length === 0) return null;
    const pct = totalReq ? Math.round((filledReq / totalReq) * 100) : 100;

    return (
        <>
            <nav className={`fp-bar${rail ? ' is-rail' : ''}`} style={{ top }} aria-label="Form sections">
                <ol className="fp-steps">
                    {sections.map((s, i) => {
                        const optional = s.total === 0;
                        const done = !optional && s.filled === s.total;
                        const left = s.total - s.filled;
                        return (
                            <li key={`${s.title}-${i}`} className={`fp-step${done ? ' is-done' : ''}${optional ? ' is-optional' : ''}${i === active ? ' is-active' : ''}`} style={{ '--i': i }}>
                                <button type="button" className="fp-step-btn" onClick={() => goTo(s)} aria-current={i === active ? 'step' : undefined}>
                                    <span className="fp-dot" aria-hidden="true">
                                        {done
                                            ? <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                                            : i + 1}
                                    </span>
                                    <span className="fp-step-text">
                                        <span className="fp-step-title">{s.title}</span>
                                        <span className="fp-step-sub">{optional ? 'Optional' : done ? 'Complete' : `${left} left`}</span>
                                    </span>
                                </button>
                            </li>
                        );
                    })}
                </ol>
                <div className="fp-total" aria-label={`${filledReq} of ${totalReq} required fields filled`}>
                    <span className="fp-ring" style={{ '--p': pct }} aria-hidden="true" />
                    <span className="fp-total-num"><CountUp value={filledReq} /><span className="fp-total-of">/{totalReq}</span></span>
                    <span className="fp-total-label" aria-hidden="true">required fields filled</span>
                </div>
                <span className="fp-track" aria-hidden="true"><i style={{ transform: `scaleX(${pct / 100})` }} /></span>
            </nav>

            <div className={`fp-dock${barOn ? ' is-on' : ''}`} style={{ left: box.left, width: box.width }} aria-hidden={!barOn}>
                <div className="fp-dock-inner">
                    <div className="fp-dock-msg">
                        {complete
                            ? <><span className="fp-dock-ok" aria-hidden="true">✓</span> All required fields are filled.</>
                            : <><strong>{totalReq - filledReq}</strong> required field{totalReq - filledReq === 1 ? '' : 's'} left{nextMissing ? <> · next: <span className="fp-dock-next">{nextMissing.label}</span></> : null}</>}
                    </div>
                    {!complete && nextMissing && (
                        <button type="button" className="btn btn-sm btn-outline" tabIndex={barOn ? 0 : -1} onClick={jumpToMissing}>Go to it ↓</button>
                    )}
                    {actionState.filter((a) => a.present).map((a) => (
                        <button
                            key={a.selector}
                            type="button"
                            tabIndex={barOn ? 0 : -1}
                            className={`btn btn-sm ${a.primary ? 'btn-primary' : 'btn-outline'}`}
                            disabled={a.disabled}
                            onClick={() => runAction(a)}
                        >
                            {a.label}
                        </button>
                    ))}
                </div>
            </div>
        </>
    );
};

export default FormProgress;

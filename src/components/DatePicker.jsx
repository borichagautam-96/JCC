import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
    addDays, addMonths, subMonths, endOfMonth, endOfWeek, format, getDaysInMonth, isSameDay,
    isSameMonth, isToday, parseISO, startOfMonth, startOfWeek,
} from 'date-fns';

// Premium date picker — a drop-in replacement for <input type="date">.
//
// Emits the same event shape a native date input does:
//   onChange({ target: { name, value: 'yyyy-MM-dd' } })
// and reads a 'yyyy-MM-dd' string value, so existing handleChange handlers,
// formData, and validation stay completely untouched.
//
// The native calendar popup can't be styled or animated; this renders its own,
// which is the only way to get the sliding months / animated cells / hover
// states the design calls for.

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const ISO = 'yyyy-MM-dd';

const toDate = (v) => {
    if (!v) return null;
    try { const d = parseISO(v); return Number.isNaN(d.getTime()) ? null : d; } catch { return null; }
};

const DatePicker = ({
    name,
    value,
    onChange,
    min,
    max,
    disabled = false,
    required = false,
    id,
    className = '',
    placeholder = 'Select date',
}) => {
    const selected = useMemo(() => toDate(value), [value]);
    const minDate = useMemo(() => toDate(min), [min]);
    const maxDate = useMemo(() => toDate(max), [max]);

    const [open, setOpen] = useState(false);
    const [closing, setClosing] = useState(false);
    const [viewMonth, setViewMonth] = useState(() => startOfMonth(selected || new Date()));
    const [focusDate, setFocusDate] = useState(() => selected || new Date());
    const [slideDir, setSlideDir] = useState(null); // 'left' | 'right' | 'zoom'
    // 'days' is the calendar; 'months' is the quick jump (12 months of `yearView`), reached by
    // clicking the title — so an invoice from last March is two clicks away, not ten.
    const [view, setView] = useState('days');
    const [yearView, setYearView] = useState(() => (selected || new Date()).getFullYear());
    // The glide highlight follows the pointer / keyboard focus while it is over the grid.
    const [glideOn, setGlideOn] = useState(false);
    // The field flashes when its value changes (not on first render).
    const [flash, setFlash] = useState(false);
    const firstValue = useRef(true);

    const rootRef = useRef(null);
    const btnRef = useRef(null);
    const popRef = useRef(null);
    const gridRef = useRef(null);
    const glideRef = useRef(null);
    const monthsRef = useRef(null);
    const closeTimer = useRef(null);
    const [coords, setCoords] = useState({ top: 0, left: 0, openUp: false });

    useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);

    useEffect(() => {
        if (firstValue.current) { firstValue.current = false; return undefined; }
        setFlash(true);
        const t = window.setTimeout(() => setFlash(false), 700);
        return () => window.clearTimeout(t);
    }, [value]);

    // Position the (portaled, fixed) popup relative to the trigger, flipping up
    // or right-aligning when it would overflow the viewport. Fixed positioning
    // means no ancestor's overflow can ever clip it.
    const POP_W = 268;
    const POP_H = 372; // measured: the 6-week calendar plus header and footer
    const reposition = useCallback(() => {
        const r = btnRef.current?.getBoundingClientRect();
        if (!r) return;
        const vw = window.innerWidth, vh = window.innerHeight;
        const openUp = r.bottom + 8 + POP_H > vh && r.top - 8 - POP_H > 0;
        let left = r.left;
        if (left + POP_W > vw - 8) left = Math.max(8, r.right - POP_W);
        const top = openUp ? r.top - 8 - POP_H : r.bottom + 8;
        setCoords({ top, left, openUp });
    }, []);

    // Keep the visible month in sync when the value changes from outside.
    useEffect(() => {
        if (selected) { setViewMonth(startOfMonth(selected)); setFocusDate(selected); }
    }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

    const isDisabled = useCallback((d) => {
        if (minDate && d < startOfDayLocal(minDate)) return true;
        if (maxDate && d > d23(maxDate)) return true;
        return false;
    }, [minDate, maxDate]);

    const closePopup = useCallback(() => {
        if (closeTimer.current) clearTimeout(closeTimer.current);
        setClosing(true);
        closeTimer.current = setTimeout(() => { setOpen(false); setClosing(false); }, 160);
    }, []);

    const openPopup = useCallback(() => {
        if (disabled) return;
        setViewMonth(startOfMonth(selected || new Date()));
        setFocusDate(selected || new Date());
        setSlideDir(null);
        setView('days');
        setYearView((selected || new Date()).getFullYear());
        setGlideOn(false);
        reposition();
        setOpen(true);
    }, [disabled, selected, reposition]);

    // Close on outside click (checks both the trigger root and the portaled popup).
    useEffect(() => {
        if (!open) return undefined;
        const onDown = (e) => {
            if (rootRef.current?.contains(e.target)) return;
            if (popRef.current?.contains(e.target)) return;
            closePopup();
        };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
    }, [open, closePopup]);

    // Keep it anchored while the page scrolls or resizes.
    useEffect(() => {
        if (!open) return undefined;
        const onMove = () => reposition();
        window.addEventListener('scroll', onMove, true);
        window.addEventListener('resize', onMove);
        return () => {
            window.removeEventListener('scroll', onMove, true);
            window.removeEventListener('resize', onMove);
        };
    }, [open, reposition]);

    // Move focus to the grid once it opens (keyboard nav).
    useEffect(() => {
        if (open && !closing && view === 'days' && gridRef.current) {
            const el = gridRef.current.querySelector('[data-focused="true"]');
            if (el) el.focus();
        }
    }, [open, closing, focusDate, view]);

    // In the month picker, focus lands on the selected (else the current) month.
    useEffect(() => {
        if (open && !closing && view === 'months' && monthsRef.current) {
            const el = monthsRef.current.querySelector('.is-selected:not(:disabled), .is-today:not(:disabled), .dp-month:not(:disabled)');
            if (el) el.focus({ preventScroll: true });
        }
    }, [open, closing, view, yearView]);

    // One highlight that glides to whichever day the pointer or keyboard is on. It snaps to its
    // first position (no slide in from the corner), then glides from there.
    useLayoutEffect(() => {
        const glide = glideRef.current;
        const grid = gridRef.current;
        if (!open || view !== 'days' || !glide || !grid) return;
        const el = grid.querySelector('[data-focused="true"]');
        if (!el || el.disabled || !glideOn) { glide.dataset.on = '0'; return; }
        const move = `translate3d(${el.offsetLeft}px, ${el.offsetTop}px, 0)`;
        if (glide.dataset.on !== '1') {
            glide.style.transition = 'none';
            glide.style.transform = move;
            void glide.offsetWidth; // eslint-disable-line no-void
            glide.style.transition = '';
            glide.dataset.on = '1';
        } else {
            glide.style.transform = move;
        }
    }, [open, view, focusDate, viewMonth, glideOn]);

    const commit = useCallback((d) => {
        onChange?.({ target: { name, value: format(d, ISO) } });
        closePopup();
    }, [onChange, name, closePopup]);

    const goMonth = useCallback((dir) => {
        setSlideDir(dir === 'next' ? 'left' : 'right');
        if (view === 'months') { setYearView((y) => y + (dir === 'next' ? 1 : -1)); return; }
        setViewMonth((m) => (dir === 'next' ? addMonths(m, 1) : subMonths(m, 1)));
    }, [view]);

    const toggleView = () => {
        setSlideDir('zoom');
        if (view === 'days') { setYearView(viewMonth.getFullYear()); setView('months'); } else { setView('days'); }
    };

    // A month is unavailable when every day in it is outside min/max.
    const monthDisabled = (year, month) => {
        const first = new Date(year, month, 1);
        const last = endOfMonth(first);
        return (!!minDate && last < startOfDayLocal(minDate)) || (!!maxDate && first > d23(maxDate));
    };

    const pickMonth = (month) => {
        const target = new Date(yearView, month, 1);
        const day = Math.min(focusDate.getDate(), getDaysInMonth(target));
        setSlideDir('zoom');
        setViewMonth(target);
        setFocusDate(new Date(yearView, month, day));
        setView('days');
    };

    const onMonthsKeyDown = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); setSlideDir('zoom'); setView('days'); return; }
        const keys = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 };
        if (!(e.key in keys)) return;
        e.preventDefault();
        const buttons = [...monthsRef.current.querySelectorAll('.dp-month')];
        const at = buttons.indexOf(document.activeElement);
        const next = buttons[Math.min(11, Math.max(0, (at < 0 ? 0 : at) + keys[e.key]))];
        if (next && !next.disabled) next.focus();
    };

    // 6 full weeks so the grid height never changes between months.
    const days = useMemo(() => {
        const start = startOfWeek(startOfMonth(viewMonth), { weekStartsOn: 0 });
        return Array.from({ length: 42 }, (_, i) => addDays(start, i));
    }, [viewMonth]);

    const onGridKeyDown = (e) => {
        let next = focusDate;
        switch (e.key) {
            case 'ArrowLeft':  next = addDays(focusDate, -1); break;
            case 'ArrowRight': next = addDays(focusDate, 1); break;
            case 'ArrowUp':    next = addDays(focusDate, -7); break;
            case 'ArrowDown':  next = addDays(focusDate, 7); break;
            case 'PageUp':     next = subMonths(focusDate, 1); break;
            case 'PageDown':   next = addMonths(focusDate, 1); break;
            case 'Home':       next = startOfWeek(focusDate, { weekStartsOn: 0 }); break;
            case 'End':        next = endOfWeek(focusDate, { weekStartsOn: 0 }); break;
            case 'Enter':
            case ' ':          e.preventDefault(); if (!isDisabled(focusDate)) commit(focusDate); return;
            case 'Escape':     e.preventDefault(); closePopup(); return;
            default: return;
        }
        e.preventDefault();
        if (!isSameMonth(next, viewMonth)) setSlideDir(next > focusDate ? 'left' : 'right');
        setFocusDate(next);
        setViewMonth(startOfMonth(next));
    };

    const displayText = selected ? format(selected, 'dd MMM yyyy') : '';

    return (
        <div className={`dp-root ${className}`} ref={rootRef}>
            <button
                type="button"
                id={id}
                ref={btnRef}
                className={`dp-input${open ? ' is-open' : ''}${!displayText ? ' is-empty' : ''}${flash ? ' is-flash' : ''}`}
                onClick={() => (open ? closePopup() : openPopup())}
                disabled={disabled}
                aria-haspopup="dialog"
                aria-expanded={open}
                aria-label={displayText ? `Selected date ${displayText}. Change date` : placeholder}
            >
                <span className="dp-input-text">{displayText || placeholder}</span>
                <svg className="dp-cal-icon" viewBox="0 0 24 24" width="18" height="18" fill="none"
                     stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="3" y="4.5" width="18" height="17" rx="2.5" />
                    <path d="M3 9h18M8 2.5v4M16 2.5v4" />
                </svg>
            </button>
            {/* keep a hidden required mirror so native form validation still works */}
            {required && (
                <input
                    tabIndex={-1}
                    aria-hidden="true"
                    className="dp-required-mirror"
                    required
                    value={value || ''}
                    onChange={() => {}}
                />
            )}

            {open && createPortal((
                <div
                    ref={popRef}
                    className={`dp-pop${closing ? ' is-closing' : ''}${coords.openUp ? ' dp-up' : ''}`}
                    role="dialog"
                    aria-modal="false"
                    aria-label="Choose date"
                    style={{ position: 'fixed', top: `${coords.top}px`, left: `${coords.left}px` }}
                >
                    <div className="dp-head">
                        <button type="button" className="dp-nav dp-nav--prev" onClick={() => goMonth('prev')} aria-label={view === 'months' ? 'Previous year' : 'Previous month'}>
                            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 6l-6 6 6 6" /></svg>
                        </button>
                        <button
                            type="button"
                            className={`dp-title${view === 'months' ? ' is-months' : ''}`}
                            onClick={toggleView}
                            aria-live="polite"
                            aria-label={view === 'months' ? `${yearView}. Back to the calendar` : `${format(viewMonth, 'MMMM yyyy')}. Choose month and year`}
                        >
                            <span
                                key={view === 'months' ? `y${yearView}` : format(viewMonth, 'yyyy-MM')}
                                className={`dp-title-text${slideDir === 'left' || slideDir === 'right' ? ` dp-roll-${slideDir}` : ''}`}
                            >
                                {view === 'months' ? yearView : format(viewMonth, 'MMMM yyyy')}
                            </span>
                            <svg className="dp-title-chev" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
                        </button>
                        <button type="button" className="dp-nav dp-nav--next" onClick={() => goMonth('next')} aria-label={view === 'months' ? 'Next year' : 'Next month'}>
                            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
                        </button>
                    </div>

                    <div className="dp-body">
                        {view === 'days' ? (
                            <>
                                <div className="dp-weekdays" aria-hidden="true">
                                    {WEEKDAYS.map((w) => <span key={w} className="dp-weekday">{w}</span>)}
                                </div>

                                <div className="dp-grid-wrap">
                                    <span className="dp-glide" ref={glideRef} data-on="0" aria-hidden="true" />
                                    <div
                                        className={`dp-grid${slideDir ? ` dp-slide-${slideDir}` : ''}`}
                                        role="grid"
                                        ref={gridRef}
                                        onKeyDown={(e) => { setGlideOn(true); onGridKeyDown(e); }}
                                        onMouseEnter={() => setGlideOn(true)}
                                        onMouseLeave={() => setGlideOn(false)}
                                        key={format(viewMonth, 'yyyy-MM')}
                                    >
                                        {days.map((d, i) => {
                                            const out = !isSameMonth(d, viewMonth);
                                            const dis = isDisabled(d);
                                            const sel = selected && isSameDay(d, selected);
                                            const today = isToday(d);
                                            const foc = isSameDay(d, focusDate);
                                            return (
                                                <button
                                                    key={d.toISOString()}
                                                    type="button"
                                                    role="gridcell"
                                                    tabIndex={foc ? 0 : -1}
                                                    data-focused={foc ? 'true' : undefined}
                                                    aria-selected={sel ? 'true' : 'false'}
                                                    aria-disabled={dis ? 'true' : undefined}
                                                    aria-label={format(d, 'EEEE, d MMMM yyyy')}
                                                    disabled={dis}
                                                    style={{ '--w': (i % 7) + Math.floor(i / 7) }}
                                                    className={[
                                                        'dp-day',
                                                        out ? 'is-out' : '',
                                                        dis ? 'is-disabled' : '',
                                                        sel ? 'is-selected' : '',
                                                        today ? 'is-today' : '',
                                                    ].filter(Boolean).join(' ')}
                                                    onClick={() => !dis && commit(d)}
                                                    onMouseEnter={() => setFocusDate(d)}
                                                >
                                                    <span className="dp-day-num">{format(d, 'd')}</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </>
                        ) : (
                            <div
                                className={`dp-months${slideDir ? ` dp-slide-${slideDir}` : ''}`}
                                role="grid"
                                aria-label={`Months of ${yearView}`}
                                ref={monthsRef}
                                onKeyDown={onMonthsKeyDown}
                                key={`months-${yearView}`}
                            >
                                {Array.from({ length: 12 }, (_, m) => {
                                    const dis = monthDisabled(yearView, m);
                                    const sel = !!selected && selected.getFullYear() === yearView && selected.getMonth() === m;
                                    const now = new Date();
                                    const cur = now.getFullYear() === yearView && now.getMonth() === m;
                                    return (
                                        <button
                                            key={m}
                                            type="button"
                                            role="gridcell"
                                            className={`dp-month${sel ? ' is-selected' : ''}${cur ? ' is-today' : ''}${dis ? ' is-disabled' : ''}`}
                                            style={{ '--w': (m % 3) + Math.floor(m / 3) }}
                                            disabled={dis}
                                            aria-selected={sel ? 'true' : 'false'}
                                            aria-label={format(new Date(yearView, m, 1), 'MMMM yyyy')}
                                            onClick={() => pickMonth(m)}
                                        >
                                            {format(new Date(yearView, m, 1), 'MMM')}
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    <div className="dp-foot">
                        <button
                            type="button"
                            className="dp-foot-btn"
                            onClick={() => { const t = new Date(); if (!isDisabled(t)) commit(t); }}
                        >
                            Today
                        </button>
                        <button
                            type="button"
                            className="dp-foot-btn dp-foot-clear"
                            onClick={() => { onChange?.({ target: { name, value: '' } }); closePopup(); }}
                        >
                            Clear
                        </button>
                    </div>
                </div>
            ), document.body)}
        </div>
    );
};

// min/max are date-only; compare against the day's boundaries.
function startOfDayLocal(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function d23(d) { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; }

export default DatePicker;

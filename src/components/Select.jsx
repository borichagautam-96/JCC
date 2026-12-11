import React, {
    Children, Fragment, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';

// A drop-in replacement for the native <select>.
//
//   <Select className="input-field" value={x} onChange={(e) => setX(e.target.value)}>
//       <option value="">Choose…</option>
//       <option value="a">A</option>
//   </Select>
//
// Same props, same <option>/<optgroup> children, and onChange receives an event shaped like the
// native one ({ target: { name, id, value } }), so existing handlers keep working untouched.
//
// Why it exists: the browser draws a native dropdown list itself — it cannot be styled or
// animated. This renders its own: a glass panel that springs open, items that rise in, one
// highlight that glides between them, a check on the chosen one, full keyboard control
// (arrows, Home/End, Enter, Escape, type-ahead) and the listbox ARIA pattern.
//
// No wrapper element is rendered: the trigger is a direct child of whatever held the <select>,
// so layout rules like `.input-group > .input-field` keep applying. The list is a portal with
// position: fixed, so no card's overflow can clip it.

const textOf = (node) => {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join('');
    if (isValidElement(node)) return textOf(node.props.children);
    return '';
};

// <option>/<optgroup> children -> a flat list. A native option with no value attribute uses its
// text as the value; that is kept.
const collect = (children, out = []) => {
    Children.forEach(children, (child) => {
        if (!isValidElement(child)) return;
        if (child.type === Fragment) { collect(child.props.children, out); return; }
        if (child.type === 'optgroup') {
            out.push({ kind: 'group', label: child.props.label });
            collect(child.props.children, out);
            return;
        }
        if (child.type === 'option') {
            const label = textOf(child.props.children);
            out.push({
                kind: 'option',
                value: child.props.value !== undefined ? String(child.props.value) : label,
                label,
                disabled: !!child.props.disabled,
                hidden: !!child.props.hidden,
            });
        }
    });
    return out;
};

const MAX_H = 300;
const GAP = 6;

const Select = ({
    value,
    defaultValue,
    onChange,
    onBlur,
    onFocus,
    name,
    id,
    className = '',
    style,
    disabled = false,
    required = false,
    placeholder = '',
    title,
    autoFocus,
    tabIndex,
    children,
    'aria-label': ariaLabel,
    'aria-labelledby': ariaLabelledBy,
    'aria-invalid': ariaInvalid,
}) => {
    const entries = collect(children);
    const options = entries.filter((e) => e.kind === 'option');
    const isControlled = value !== undefined;
    const [inner, setInner] = useState(() => (defaultValue !== undefined ? String(defaultValue) : (options[0]?.value ?? '')));
    const current = String(isControlled ? (value ?? '') : inner);
    const selected = options.find((o) => o.value === current) || null;

    const uid = useId();
    const listId = `${uid}-list`;
    const [open, setOpen] = useState(false);
    const [closing, setClosing] = useState(false);
    const [active, setActive] = useState(-1); // index into the visible options
    const [pos, setPos] = useState({ left: 0, top: 0, minWidth: 160, maxHeight: MAX_H, up: false });

    const btnRef = useRef(null);
    const popRef = useRef(null);
    const listRef = useRef(null);
    const glideRef = useRef(null);
    const closeTimer = useRef(0);
    const typeBuf = useRef({ text: '', at: 0 });

    const visible = options.filter((o) => !o.hidden);
    const usable = (i) => i >= 0 && i < visible.length && !visible[i].disabled;

    useEffect(() => () => window.clearTimeout(closeTimer.current), []);

    const reposition = useCallback(() => {
        const r = btnRef.current?.getBoundingClientRect();
        if (!r) return;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const below = vh - r.bottom - GAP - 10;
        const above = r.top - GAP - 10;
        // Open upwards only when there is clearly more room above than below.
        const up = below < 200 && above > below;
        const maxHeight = Math.max(120, Math.min(MAX_H, up ? above : below));
        const minWidth = Math.max(r.width, 140);
        let left = r.left;
        if (left + minWidth > vw - 8) left = Math.max(8, vw - 8 - minWidth);
        setPos({
            left,
            minWidth,
            maxHeight,
            up,
            top: up ? undefined : r.bottom + GAP,
            bottom: up ? vh - r.top + GAP : undefined,
        });
    }, []);

    const openList = useCallback(() => {
        if (disabled || open) return;
        window.clearTimeout(closeTimer.current);
        setClosing(false);
        const at = visible.findIndex((o) => o.value === current);
        setActive(at >= 0 ? at : visible.findIndex((o) => !o.disabled));
        reposition();
        setOpen(true);
    }, [disabled, open, visible, current, reposition]); // eslint-disable-line react-hooks/exhaustive-deps

    const closeList = useCallback((refocus = false) => {
        if (!open) return;
        window.clearTimeout(closeTimer.current);
        setClosing(true);
        closeTimer.current = window.setTimeout(() => { setOpen(false); setClosing(false); }, 130);
        if (refocus) btnRef.current?.focus();
    }, [open]);

    const choose = useCallback((opt) => {
        if (!opt || opt.disabled) return;
        if (!isControlled) setInner(opt.value);
        if (opt.value !== current && onChange) {
            const target = { name, id, value: opt.value, type: 'select-one' };
            onChange({ target, currentTarget: target, type: 'change', preventDefault() {}, stopPropagation() {}, persist() {} });
        }
        closeList(true);
    }, [isControlled, current, onChange, name, id, closeList]);

    // Outside click closes it. The list is a portal, so check both it and the trigger.
    useEffect(() => {
        if (!open) return undefined;
        const onDown = (e) => {
            if (btnRef.current?.contains(e.target) || popRef.current?.contains(e.target)) return;
            closeList(false);
        };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
    }, [open, closeList]);

    // Stay anchored while the page scrolls or resizes (but not when the list itself scrolls).
    useEffect(() => {
        if (!open) return undefined;
        const onScroll = (e) => { if (!popRef.current?.contains(e.target)) reposition(); };
        window.addEventListener('scroll', onScroll, true);
        window.addEventListener('resize', reposition);
        return () => { window.removeEventListener('scroll', onScroll, true); window.removeEventListener('resize', reposition); };
    }, [open, reposition]);

    // One highlight glides to the active row; it snaps to its first position, then glides. The
    // list is scrolled (by hand, so the page never moves) to keep the active row in view.
    useLayoutEffect(() => {
        if (!open) return;
        const list = listRef.current;
        const glide = glideRef.current;
        if (!list || !glide) return;
        const el = list.querySelector('[data-active="true"]');
        if (!el) { glide.dataset.on = '0'; return; }
        const move = `translate3d(0, ${el.offsetTop}px, 0)`;
        glide.style.height = `${el.offsetHeight}px`;
        if (glide.dataset.on !== '1') {
            glide.style.transition = 'none';
            glide.style.transform = move;
            void glide.offsetWidth; // eslint-disable-line no-void
            glide.style.transition = '';
            glide.dataset.on = '1';
        } else {
            glide.style.transform = move;
        }
        const top = el.offsetTop;
        const bottom = top + el.offsetHeight;
        if (top < list.scrollTop) list.scrollTop = top - 4;
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 4;
    }, [open, active]);

    const step = (from, dir) => {
        let i = from;
        for (let n = 0; n < visible.length; n += 1) {
            i = (i + dir + visible.length) % visible.length;
            if (usable(i)) return i;
        }
        return from;
    };

    const onKeyDown = (e) => {
        if (disabled) return;
        const k = e.key;
        if (!open) {
            if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(k)) { e.preventDefault(); openList(); }
            else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { openList(); }
            return;
        }
        if (k === 'ArrowDown') { e.preventDefault(); setActive((a) => step(a, 1)); }
        else if (k === 'ArrowUp') { e.preventDefault(); setActive((a) => step(a, -1)); }
        else if (k === 'Home') { e.preventDefault(); setActive(visible.findIndex((o) => !o.disabled)); }
        else if (k === 'End') { e.preventDefault(); for (let i = visible.length - 1; i >= 0; i -= 1) { if (usable(i)) { setActive(i); break; } } }
        else if (k === 'Enter' || k === ' ') { e.preventDefault(); choose(visible[active]); }
        else if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); closeList(true); }
        else if (k === 'Tab') { closeList(false); }
        else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
            // Type-ahead: letters typed in quick succession narrow to the first matching label.
            const now = Date.now();
            const buf = typeBuf.current;
            buf.text = (now - buf.at > 700 ? '' : buf.text) + k.toLowerCase();
            buf.at = now;
            const from = buf.text.length === 1 ? active + 1 : active;
            for (let n = 0; n < visible.length; n += 1) {
                const i = (from + n + visible.length) % visible.length;
                if (usable(i) && visible[i].label.toLowerCase().startsWith(buf.text)) { setActive(i); break; }
            }
        }
    };

    const label = selected ? selected.label : '';
    const showPlaceholder = !selected || selected.value === '';
    let optionIndex = -1;

    return (
        <>
            <button
                type="button"
                ref={btnRef}
                id={id}
                className={`${className} dx-select-trigger${open && !closing ? ' is-open' : ''}`}
                style={style}
                disabled={disabled}
                title={title}
                autoFocus={autoFocus}
                tabIndex={tabIndex}
                aria-haspopup="listbox"
                aria-expanded={open && !closing}
                aria-controls={open ? listId : undefined}
                aria-activedescendant={open && active >= 0 ? `${uid}-o${active}` : undefined}
                aria-label={ariaLabel}
                aria-labelledby={ariaLabelledBy}
                aria-invalid={ariaInvalid}
                onClick={() => (open && !closing ? closeList(false) : openList())}
                onKeyDown={onKeyDown}
                onBlur={onBlur}
                onFocus={onFocus}
            >
                <span className={`dx-select-value${showPlaceholder ? ' is-placeholder' : ''}`}>{label || placeholder || ' '}</span>
                <svg className="dx-select-chev" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
            </button>

            {/* A real form value + native "required" validation, as a <select> would give. */}
            {name && !required && <input type="hidden" name={name} value={current} />}
            {required && (
                <input tabIndex={-1} aria-hidden="true" className="dx-select-mirror" required name={name} value={current} onChange={() => {}} />
            )}

            {open && createPortal((
                <div
                    ref={popRef}
                    className={`dx-sel-pop${closing ? ' is-closing' : ''}${pos.up ? ' is-up' : ''}`}
                    style={{ left: pos.left, top: pos.top, bottom: pos.bottom, minWidth: pos.minWidth }}
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.preventDefault() /* keep focus on the trigger */}
                >
                    <div
                        ref={listRef}
                        id={listId}
                        className="dx-sel-list"
                        role="listbox"
                        aria-label={ariaLabel}
                        style={{ maxHeight: pos.maxHeight }}
                    >
                        <span className="dx-sel-glide" ref={glideRef} data-on="0" aria-hidden="true" />
                        {entries.map((entry, n) => {
                            if (entry.kind === 'group') return <div key={`g${n}`} className="dx-sel-group" role="presentation">{entry.label}</div>;
                            if (entry.hidden) return null;
                            optionIndex += 1;
                            const i = optionIndex;
                            const isSel = entry.value === current;
                            return (
                                <div
                                    key={`o${n}`}
                                    id={`${uid}-o${i}`}
                                    role="option"
                                    aria-selected={isSel}
                                    aria-disabled={entry.disabled || undefined}
                                    data-active={i === active ? 'true' : undefined}
                                    className={`dx-sel-item${isSel ? ' is-selected' : ''}${entry.disabled ? ' is-disabled' : ''}`}
                                    style={{ '--i': Math.min(i, 10) }}
                                    onMouseEnter={() => { if (!entry.disabled) setActive(i); }}
                                    onClick={() => choose(entry)}
                                >
                                    <span className="dx-sel-text">{entry.label || ' '}</span>
                                    <svg className="dx-sel-check" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                                </div>
                            );
                        })}
                    </div>
                </div>
            ), document.body)}
        </>
    );
};

export default Select;

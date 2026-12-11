import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Ellipsis } from 'lucide-react';

// The "⋯" button at the end of a table row and the small menu it opens.
//
//   <RowMenu label="More actions for JCC0003" items={[
//     { key: 'recall', label: 'Recall claim', icon: <Undo2 size={15} />, onClick: fn, tone: 'warn' },
//     { key: 'used',   label: 'Recall (already used)', disabled: true, hint: 'Why it is off' },
//   ]} />
//
// It is for the secondary, occasional actions, so a row keeps a fixed set of icon slots and nothing
// shifts between rows. The menu is a portal (position: fixed), so a table's overflow can never clip it.
// Keyboard: Enter/Space/ArrowDown opens, Arrow keys / Home / End move, Enter chooses, Esc closes and
// returns focus to the button. Renders nothing when there are no items.
const RowMenu = ({ items, label = 'More actions' }) => {
    const [open, setOpen] = useState(false);
    const [pos, setPos] = useState({ top: 0, left: 0, up: false });
    const btnRef = useRef(null);
    const popRef = useRef(null);

    const close = (refocus) => {
        setOpen(false);
        if (refocus) btnRef.current?.focus();
    };

    const toggle = () => {
        if (!open) {
            const r = btnRef.current?.getBoundingClientRect();
            if (r) {
                const up = window.innerHeight - r.bottom < 190;
                setPos({ top: Math.round(up ? r.top - 6 : r.bottom + 6), right: Math.max(8, Math.round(window.innerWidth - r.right)), up });
            }
        }
        setOpen((v) => !v);
    };

    // Focus the first enabled item as the menu opens.
    useLayoutEffect(() => {
        if (!open) return;
        popRef.current?.querySelector('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
    }, [open]);

    useEffect(() => {
        if (!open) return undefined;
        const onDown = (e) => {
            if (btnRef.current?.contains(e.target) || popRef.current?.contains(e.target)) return;
            setOpen(false);
        };
        const onScroll = () => setOpen(false);
        document.addEventListener('mousedown', onDown);
        window.addEventListener('scroll', onScroll, true);
        window.addEventListener('resize', onScroll);
        return () => {
            document.removeEventListener('mousedown', onDown);
            window.removeEventListener('scroll', onScroll, true);
            window.removeEventListener('resize', onScroll);
        };
    }, [open]);

    if (!items || items.length === 0) return null;

    const onMenuKey = (e) => {
        const nodes = [...popRef.current.querySelectorAll('[role="menuitem"]:not([aria-disabled="true"])')];
        const i = nodes.indexOf(document.activeElement);
        if (e.key === 'Escape') { e.preventDefault(); close(true); }
        else if (e.key === 'Tab') { setOpen(false); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); nodes[(i + 1) % nodes.length]?.focus(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); nodes[(i - 1 + nodes.length) % nodes.length]?.focus(); }
        else if (e.key === 'Home') { e.preventDefault(); nodes[0]?.focus(); }
        else if (e.key === 'End') { e.preventDefault(); nodes[nodes.length - 1]?.focus(); }
    };

    return (
        <>
            <button
                ref={btnRef}
                type="button"
                className={`vh-icon vh-icon--more${open ? ' is-open' : ''}`}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={label}
                title="More actions"
                onClick={toggle}
            >
                <Ellipsis size={17} aria-hidden="true" />
            </button>
            {open && createPortal(
                <div
                    ref={popRef}
                    className={`rowmenu${pos.up ? ' is-up' : ''}`}
                    role="menu"
                    aria-label={label}
                    style={{ top: pos.top, right: pos.right }}
                    onKeyDown={onMenuKey}
                >
                    {items.map((it, i) => (
                        <button
                            key={it.key}
                            type="button"
                            role="menuitem"
                            aria-disabled={it.disabled || undefined}
                            tabIndex={-1}
                            title={it.hint}
                            className={`rowmenu-item${it.tone ? ` is-${it.tone}` : ''}${it.disabled ? ' is-disabled' : ''}`}
                            style={{ '--i': i }}
                            onClick={() => { if (it.disabled) return; close(false); it.onClick?.(); }}
                        >
                            {it.icon && <span className="rowmenu-icon" aria-hidden="true">{it.icon}</span>}
                            <span className="rowmenu-text">{it.label}</span>
                        </button>
                    ))}
                </div>,
                document.body,
            )}
        </>
    );
};

export default RowMenu;

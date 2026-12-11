import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LayoutPanelLeft, Check } from 'lucide-react';

// Chooses how the app's navigation looks, from the top bar. Three layouts:
//   sidebar   the full menu down the left (names always visible)
//   rail      a slim column of icons; hovering one grows its name out beside it
//   floating  the full-width page with a floating bar of the main pages at the bottom
//             (the whole menu opens from "More")
// The choice is remembered on this device. Desktop only: on a phone the floating bar is the
// navigation already.

const OPTIONS = [
    { key: 'sidebar', label: 'Sidebar', hint: 'The full menu down the left, names always visible.' },
    { key: 'rail', label: 'Icon rail', hint: 'A slim column of icons. Hover one and its name grows out.' },
    { key: 'floating', label: 'Floating bar', hint: 'Main pages in a floating bar (top, side or bottom); the full menu is one tap on More.' },
];

const POSITIONS = [
    { key: 'top', label: 'Top' },
    { key: 'left', label: 'Left' },
    { key: 'right', label: 'Right' },
    { key: 'bottom', label: 'Bottom' },
];

const NavStyleSwitch = ({ mode, onChange, dockPos = 'top', onDockPos }) => {
    const [open, setOpen] = useState(false);
    const [pos, setPos] = useState({ top: 0, right: 0 });
    const btnRef = useRef(null);
    const popRef = useRef(null);

    const toggle = () => {
        if (!open) {
            const r = btnRef.current?.getBoundingClientRect();
            if (r) setPos({ top: Math.round(r.bottom + 10), right: Math.max(8, Math.round(window.innerWidth - r.right)) });
        }
        setOpen((v) => !v);
    };

    useEffect(() => {
        if (!open) return undefined;
        const onDown = (e) => {
            if (btnRef.current?.contains(e.target) || popRef.current?.contains(e.target)) return;
            setOpen(false);
        };
        const onKey = (e) => { if (e.key === 'Escape') { setOpen(false); btnRef.current?.focus(); } };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
    }, [open]);

    const choose = (key) => { onChange(key); setOpen(false); };

    return (
        <>
            <button
                ref={btnRef}
                type="button"
                className="nav-glass-btn navstyle-btn"
                onClick={toggle}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label="Change navigation layout"
                title="Navigation layout"
            >
                <LayoutPanelLeft size={16} aria-hidden="true" />
                <span className="navstyle-text">Layout</span>
            </button>

            {open && createPortal(
                <div ref={popRef} className="navstyle-pop" role="menu" aria-label="Navigation layout" style={{ top: pos.top, right: pos.right }}>
                    <div className="navstyle-title">Navigation layout</div>
                    {OPTIONS.map((o, i) => (
                        <button
                            key={o.key}
                            type="button"
                            role="menuitemradio"
                            aria-checked={mode === o.key}
                            className={`navstyle-opt${mode === o.key ? ' is-on' : ''}`}
                            style={{ '--i': i }}
                            onClick={() => choose(o.key)}
                        >
                            <span className={`ns-prev ns-prev--${o.key}`} aria-hidden="true"><i /><b /></span>
                            <span className="navstyle-opt-text">
                                <span className="navstyle-opt-label">{o.label}</span>
                                <span className="navstyle-opt-hint">{o.hint}</span>
                            </span>
                            <Check className="navstyle-check" size={16} strokeWidth={2.6} aria-hidden="true" />
                        </button>
                    ))}
                    {mode === 'floating' && onDockPos && (
                        <div className="navstyle-pos" role="group" aria-label="Bar position">
                            <span className="navstyle-pos-title">Bar position</span>
                            <div className="navstyle-pos-row">
                                {POSITIONS.map((p) => (
                                    <button
                                        key={p.key}
                                        type="button"
                                        className={`navstyle-pos-btn${dockPos === p.key ? ' is-on' : ''}`}
                                        aria-pressed={dockPos === p.key}
                                        onClick={() => onDockPos(p.key)}
                                    >
                                        <span className={`ns-pos ns-pos--${p.key}`} aria-hidden="true"><i /></span>
                                        {p.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                </div>,
                document.body,
            )}
        </>
    );
};

export default NavStyleSwitch;

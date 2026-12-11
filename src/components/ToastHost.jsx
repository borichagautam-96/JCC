import React, { useEffect, useRef, useState } from 'react';

// The stack of toasts (top right). A toast is a small, non-blocking message: it slides in, a bar
// counts down its life, hovering or focusing it pauses the countdown, and it can be dismissed
// with the ×. State lives in DialogProvider; this only draws and times them.
//
// Timing is in JS (a timer that remembers how much time is left, so pause/resume is exact);
// the countdown bar is the same duration as a CSS animation and is paused with it. Under
// reduced motion there is no bar and no slide, but the timer still dismisses the toast.

const ICONS = {
    success: <path d="M5 12.5l4.5 4.5L19 7.5" />,
    error: <><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16.5v.01" /></>,
    warning: <><path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17v.01" /></>,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8v.01" /></>,
};

const Toast = ({ toast, onDismiss }) => {
    const [leaving, setLeaving] = useState(false);
    const [paused, setPaused] = useState(false);
    const left = useRef(toast.duration);
    const startedAt = useRef(0);
    const timer = useRef(0);

    const dismiss = () => {
        if (leaving) return;
        window.clearTimeout(timer.current);
        setLeaving(true);
        window.setTimeout(() => onDismiss(toast.id), 240);
    };

    useEffect(() => {
        if (paused || leaving) return undefined;
        startedAt.current = Date.now();
        timer.current = window.setTimeout(dismiss, left.current);
        return () => {
            window.clearTimeout(timer.current);
            left.current = Math.max(400, left.current - (Date.now() - startedAt.current));
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [paused, leaving]);

    const live = toast.variant === 'error' ? 'alert' : 'status';
    return (
        <div
            className={`dx-toast dx-toast--${toast.variant}${leaving ? ' is-leaving' : ''}${paused ? ' is-paused' : ''}`}
            role={live}
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            onFocus={() => setPaused(true)}
            onBlur={() => setPaused(false)}
        >
            <span className="dx-toast-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                    {ICONS[toast.variant] || ICONS.info}
                </svg>
            </span>
            <span className="dx-toast-body">
                {toast.title && <span className="dx-toast-title">{toast.title}</span>}
                <span className="dx-toast-msg">{toast.message}</span>
            </span>
            <button type="button" className="dx-toast-close" onClick={dismiss} aria-label="Dismiss notification">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
            <span className="dx-toast-bar" style={{ animationDuration: `${toast.duration}ms` }} aria-hidden="true" />
        </div>
    );
};

const ToastHost = ({ toasts, onDismiss }) => (
    <div className="dx-toast-host" role="region" aria-label="Notifications">
        {toasts.map((t) => <Toast key={t.id} toast={t} onDismiss={onDismiss} />)}
    </div>
);

export default ToastHost;

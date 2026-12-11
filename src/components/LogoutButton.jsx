import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LogOut } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

// Premium logout choreography. The auth logic is untouched — this only wraps
// the existing logout() call with feedback:
//   idle -> working (progress) -> success (drawn check) -> page fade -> /login
//
// The idle face stays mounted and fades out while the state overlay is absolutely
// positioned on top, so the button's box never changes size (no layout shift).

const PROGRESS_MS = 900;
const SUCCESS_MS = 900;
const FADE_MS = 320;

const easeInOutQuad = (t) => (t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2);

const ClassicLogoutButton = ({ className = '', label = 'Logout', iconSize = 16, style }) => {
    const { logout } = useAuth();
    const navigate = useNavigate();
    const [phase, setPhase] = useState('idle'); // idle | working | success

    const barRef = useRef(null);
    const rafRef = useRef(null);
    const timers = useRef([]);
    const alive = useRef(true);

    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
            timers.current.forEach(clearTimeout);
            if (rafRef.current) cancelAnimationFrame(rafRef.current);
            document.documentElement.classList.remove('is-logging-out');
        };
    }, []);

    const later = (fn, ms) => { timers.current.push(setTimeout(fn, ms)); };

    // Progress is written straight to the DOM — no re-render per frame.
    const runProgress = () => {
        const start = performance.now();
        const tick = (now) => {
            if (!alive.current) return;
            const t = Math.min(1, (now - start) / PROGRESS_MS);
            if (barRef.current) barRef.current.style.transform = `scaleX(${easeInOutQuad(t)})`;
            if (t < 1) rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
    };

    const handleClick = useCallback(() => {
        if (phase !== 'idle') return;
        setPhase('working');
        requestAnimationFrame(runProgress);

        // NOTE: logout() clears the auth state, which trips the route guard and
        // unmounts this button immediately. So it is called at the END of the
        // sequence, not the start — otherwise the animation is cut off.
        later(() => {
            if (!alive.current) return;
            setPhase('success');

            later(async () => {
                if (!alive.current) return;

                const root = document.documentElement;
                root.classList.add('is-logging-out');
                // Safety net: this fires regardless of unmount/errors, so the
                // fade can never strand the app at opacity 0.
                setTimeout(() => root.classList.remove('is-logging-out'), 1500);

                try {
                    await logout();
                } catch (err) {
                    console.error('Logout error:', err);
                } finally {
                    navigate('/login', { replace: true });
                    requestAnimationFrame(() => root.classList.remove('is-logging-out'));
                }
            }, SUCCESS_MS);
        }, PROGRESS_MS);
    }, [phase, logout, navigate]);

    const busy = phase !== 'idle';

    return (
        <button
            type="button"
            onClick={handleClick}
            disabled={busy}
            aria-busy={busy}
            style={style}
            className={`logout-btn ${className}${busy ? ' is-busy' : ''}${phase === 'success' ? ' is-success' : ''}`}
        >
            <span className={`logout-face${busy ? ' is-hidden' : ''}`}>
                <LogOut size={iconSize} className="logout-icon" />
                <span>{label}</span>
            </span>

            {phase === 'working' && (
                <span className="logout-state">🚪 Logging Out…</span>
            )}

            {phase === 'success' && (
                <span className="logout-state">
                    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                        <path
                            className="logout-check"
                            d="M4 12.5l5 5L20 6.5"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.6"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        />
                    </svg>
                    Logged Out Successfully
                </span>
            )}

            {phase === 'working' && (
                <span className="logout-progress" aria-hidden="true">
                    <span className="logout-progress-fill" ref={barRef} />
                </span>
            )}
        </button>
    );
};

// ── Glass variant (sidebar) and crimson variant (hub) ────────────────────────
// The same logout() call, wrapped in the sign-out sequence (~1.6s in all):
//   1. leaving     the arrow shoots out, the door swings                      300ms
//   2. processing  solid red, a progress line grows, a spinner shows          500ms
//   3. success     green, the check pops                                      320ms
//   4. dissolve    everything — sidebar, page, navbar, an open hub — fades as ONE layer, 420ms
//   5. logout API (a failure is ignored), session cleared, back to /login, which rises in
// then (6) the button is put back. Under reduced motion the stages are brief static states and
// the dissolve is a plain swap, with no waiting.
//
// logout() unmounts this button (the route guard fires), so — as in the classic button — it is
// called at the END, never at the start, or the animation would be cut off.
const SIGNOUT_STAGES = { leaving: 300, processing: 500, success: 320, dissolve: 420, restore: 500 };
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const GlassSignOut = ({ label = 'Sign Out', variant = 'glass' }) => {
    const { logout } = useAuth();
    const navigate = useNavigate();
    const [phase, setPhase] = useState('idle'); // idle | leaving | processing | success
    const busy = useRef(false);                  // guards a double click before state catches up
    const alive = useRef(true);

    useEffect(() => {
        alive.current = true;
        return () => { alive.current = false; };
    }, []);

    const handleClick = async () => {
        if (busy.current) return;
        busy.current = true;
        const quick = reducedMotion();
        const wait = (ms) => new Promise((resolve) => { window.setTimeout(resolve, quick ? 0 : ms); });
        const body = document.body;

        try {
            if (!quick) { setPhase('leaving'); await wait(SIGNOUT_STAGES.leaving); }
            setPhase('processing');
            await wait(SIGNOUT_STAGES.processing);
            setPhase('success');
            await wait(SIGNOUT_STAGES.success);

            // Dissolve everything together, then leave. `signing-out` stays on <body> until the
            // sign-in screen has mounted and removed it, so the old app can never flash back.
            body.classList.add('signing-out');
            await wait(SIGNOUT_STAGES.dissolve);

            try { sessionStorage.removeItem('dx-sidebar-intro'); } catch { /* storage blocked */ }
            // Before logout(), not after: clearing the session is what mounts the sign-in screen,
            // and it must already know it is a return (one calm fade) and not a first visit.
            body.classList.add('just-logged-out');
            try {
                await logout();            // clears server session + local state; failures are ignored inside
            } catch (err) {
                console.error('Logout error:', err);
            }
            navigate('/login', { replace: true });
        } finally {
            // If this button is still on screen the sequence failed to leave; put it back.
            window.setTimeout(() => {
                if (alive.current) { setPhase('idle'); busy.current = false; }
                document.body.classList.remove('signing-out');
            }, quick ? 0 : SIGNOUT_STAGES.restore);
        }
    };

    const text = phase === 'processing' ? 'Logging Out…' : phase === 'success' ? 'Logged Out Successfully' : label;

    return (
        <button
            type="button"
            className={`signout-btn${variant === 'crimson' ? ' signout-btn--crimson' : ''}${phase !== 'idle' ? ` is-${phase}` : ''}`}
            onClick={handleClick}
            disabled={phase !== 'idle'}
            aria-busy={phase !== 'idle'}
            aria-label={phase === 'idle' ? label : undefined}
            title={label}
        >
            <svg className="so-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path className="so-door" d="M9 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4" />
                <g className="so-arrow"><path d="M16 17l5-5-5-5" /><path d="M21 12H9" /></g>
            </svg>
            <span className="so-spinner" aria-hidden="true" />
            <svg className="so-icon so-check" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M4 12.5l5 5L20 6.5" />
            </svg>
            <span className="signout-label" aria-live="polite">{text}</span>
        </button>
    );
};

const LogoutButton = ({ variant = 'classic', ...props }) => (
    (variant === 'glass' || variant === 'crimson')
        ? <GlassSignOut label={props.label} variant={variant} />
        : <ClassicLogoutButton {...props} />
);

export default LogoutButton;

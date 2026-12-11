import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import ThemeToggle from '../components/ThemeToggle';
import DxBackdrop from '../components/DxBackdrop';
import { RotatingWord } from '../components/LoginArt';
import LoginScene from '../components/LoginScene';
import { useServerStatus } from '../utils/useServerStatus';
import { peekAuthNotice, clearAuthNotice } from '../utils/authNotice';
import { parseServerDate } from '../utils/datetime';
import { version as APP_VERSION } from '../../package.json';

// Sign-in screen.
//
// The button runs a small state machine — idle -> processing -> success — and on success the
// whole screen fades out before the session is committed, so the hub (which the router shows
// the moment the user exists) rises in on a clean slate instead of cutting in over this screen.
//
// Timings that are deliberate waits (everything else never blocks the action):
//   processing is shown for at least 700ms, measured from the click, even if the server is faster
//   success is held for 600ms; the screen then fades out for 440ms
// If the request fails, none of that runs: the button returns to idle at once.
// Under prefers-reduced-motion the waits are skipped; the states still change.

const MIN_PROCESSING_MS = 700;
const VERIFY_LABEL_AT_MS = 900;
const SUCCESS_HOLD_MS = 600;
const HANDOVER_MS = 440;

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((resolve) => { window.setTimeout(resolve, reducedMotion() ? 0 : ms); });

// Left over from a previous sign-out or sign-in; none of them may outlive this one.
const CHOREOGRAPHY_CLASSES = ['signing-out', 'just-logged-out', 'logging-in', 'signout-from-hub'];

// An error about the ID itself (format / unregistered) marks the PS field. Anything else —
// including the server's deliberately generic "Invalid credentials" — marks the password.
const isIdentifierError = (message) => /username|ps number|identifier|user id|format|registered/i.test(message || '');

// "Good morning" from the visitor's own clock; late at night it stays "Welcome back".
const greeting = () => {
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 12) return 'Good morning';
    if (hour >= 12 && hour < 17) return 'Good afternoon';
    if (hour >= 17 && hour < 22) return 'Good evening';
    return 'Welcome back';
};

// Optional: who to contact for access (set VITE_ADMIN_CONTACT to an email or phone to show it, click to copy).
const ADMIN_CONTACT = String(import.meta.env.VITE_ADMIN_CONTACT || '').trim();
const REMEMBER_KEY = 'infloai-remember';
const LAST_USER_KEY = 'infloai-last-user';

const readRemembered = () => {
    try { return localStorage.getItem(REMEMBER_KEY) === '1' ? (localStorage.getItem(LAST_USER_KEY) || '') : ''; } catch { return ''; }
};

const NOTICE_TEXT = {
    expired: 'Your session expired. Please sign in again.',
    signedout: "You've been signed out.",
    terminated: 'Your session has ended. Please sign in again.',
};

// What the sign-in screen tells someone when it fails. The server's own wording is kept where it names
// something specific (which account holds the device), and each case says what to DO next.
const describeError = (error, psValue) => {
    const code = error?.code;
    const status = error?.status;
    const raw = error?.message || '';
    if (code === 'DEVICE_TAKEN' || code === 'DEVICE_MISMATCH') {
        return {
            kind: 'device',
            title: code === 'DEVICE_TAKEN' ? 'This browser belongs to another account' : 'Your account is tied to another device',
            message: raw,
            steps: ['Ask your administrator to unbind your device.', `Give them your PS number${psValue ? ` (${psValue})` : ''}.`, 'Then sign in again here.'],
            field: null,
        };
    }
    if (code === 'ACCOUNT_LOCKED') {
        const until = error?.lockUntil ? parseServerDate(error.lockUntil) : null;
        const time = until ? until.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
        return { kind: 'lock', title: 'Account temporarily locked', message: time ? `Too many incorrect attempts. You can try again after ${time}.` : 'Too many incorrect attempts. Please try again later.', field: null };
    }
    if (status === 429) {
        return { kind: 'lock', title: 'Too many attempts', message: 'Wait about 15 minutes before trying again.', field: null };
    }
    if (code === 'LDAP_UNAVAILABLE') {
        return { kind: 'server', title: "The directory service can't be reached", message: 'Try again shortly, or contact your administrator if it keeps happening.', field: null };
    }
    if (!status || status >= 500 || /failed to fetch|networkerror|load failed/i.test(raw)) {
        return { kind: 'server', title: "Can't complete sign-in right now", message: 'The server did not respond properly. Check your connection and try again in a moment.', field: null };
    }
    if (isIdentifierError(raw)) return { title: 'Check your username', message: raw, field: 'ps' };
    if (/invalid credentials/i.test(raw)) {
        return { title: 'Incorrect username or password', message: 'Check them and try again. Passwords are case-sensitive.', field: 'pw' };
    }
    return { message: raw || 'Sign-in failed. Please try again.', field: 'pw' };
};

const STATUS_TEXT = {
    checking: 'Checking connection…',
    ok: 'All systems operational',
    down: "Can't reach the server — Sign In is paused, retrying",
};

const LoginPage = () => {
    const { login } = useAuth();
    const [hello] = useState(greeting);
    const serverState = useServerStatus();
    const shellRef = useRef(null);
    const brandRef = useRef(null);

    const [ps, setPs] = useState(readRemembered);
    const [pw, setPw] = useState('');
    const [showPw, setShowPw] = useState(false);
    const [caps, setCaps] = useState(false);
    const [remember, setRemember] = useState(() => { try { return localStorage.getItem(REMEMBER_KEY) === '1'; } catch { return false; } });
    const [notice, setNotice] = useState(peekAuthNotice);   // why you are here: expired / signed out / ended
    const [copied, setCopied] = useState(false);

    const [phase, setPhase] = useState('idle');          // idle | processing | success
    const [verifying, setVerifying] = useState(false);   // processing: "Connecting…" -> "Verifying…"
    const [handover, setHandover] = useState(false);

    const [alertInfo, setAlertInfo] = useState(null);   // { title?, message, steps?, kind? }
    const [errField, setErrField] = useState(null);      // 'ps' | 'pw' | null
    const [errNonce, setErrNonce] = useState(0);         // bumps on every error so the shake replays

    const psRef = useRef(null);
    const pwRef = useRef(null);
    const psBoxRef = useRef(null);
    const pwBoxRef = useRef(null);
    const alive = useRef(true);

    useEffect(() => {
        alive.current = true;
        // Coming back from a sign-out, the dissolve class is still on <body>; the screen that
        // replaced the app is now mounted, so let the fade-in take over.
        document.body.classList.remove('signing-out');

        // Browsers fill saved credentials in late and often without firing React's onChange, so
        // the ticks (and the values we submit) must be reconciled with what is really in the DOM.
        const sync = () => {
            if (!alive.current) return;
            if (psRef.current) setPs(psRef.current.value);
            if (pwRef.current) setPw(pwRef.current.value);
        };
        const timer = window.setTimeout(sync, 400);
        clearAuthNotice();                         // it is shown once; the state above keeps it for this visit
        if (readRemembered()) window.setTimeout(() => pwRef.current?.focus(), 60);
        return () => { alive.current = false; window.clearTimeout(timer); };
    }, []);

    // Pointer: writes two numbers (-1..1) on the shell for the parallax, and where the pointer is
    // inside the brand pane for the lit grid. One write per frame; nothing runs on a touch
    // screen or when motion is reduced. All the drawing is CSS.
    useEffect(() => {
        const shell = shellRef.current;
        const brand = brandRef.current;
        if (!shell || !brand || reducedMotion() || !window.matchMedia('(pointer: fine)').matches) return undefined;
        let raf = 0;
        let px = 0; let py = 0; let lx = -999; let ly = -999; let inside = false;
        let rect = brand.getBoundingClientRect();
        const measure = () => { rect = brand.getBoundingClientRect(); };
        const flush = () => {
            raf = 0;
            shell.style.setProperty('--lt-px', px.toFixed(3));
            shell.style.setProperty('--lt-py', py.toFixed(3));
            brand.style.setProperty('--lt-lx', `${lx}px`);
            brand.style.setProperty('--lt-ly', `${ly}px`);
            brand.dataset.lit = inside ? '1' : '0';
        };
        const onMove = (e) => {
            px = (e.clientX / window.innerWidth) * 2 - 1;
            py = (e.clientY / window.innerHeight) * 2 - 1;
            lx = e.clientX - rect.left;
            ly = e.clientY - rect.top;
            inside = e.clientX >= rect.left && e.clientX <= rect.right;
            if (!raf) raf = requestAnimationFrame(flush);
        };
        const onLeave = (e) => { if (!e.relatedTarget) { inside = false; if (!raf) raf = requestAnimationFrame(flush); } };
        window.addEventListener('pointermove', onMove, { passive: true });
        document.addEventListener('pointerout', onLeave, { passive: true });
        window.addEventListener('resize', measure);
        return () => {
            window.removeEventListener('pointermove', onMove);
            document.removeEventListener('pointerout', onLeave);
            window.removeEventListener('resize', measure);
            if (raf) cancelAnimationFrame(raf);
        };
    }, []);

    // "Connecting to domain…" becomes "Verifying credentials…" after 900ms of waiting.
    useEffect(() => {
        if (phase !== 'processing') { setVerifying(false); return undefined; }
        const timer = window.setTimeout(() => setVerifying(true), VERIFY_LABEL_AT_MS);
        return () => window.clearTimeout(timer);
    }, [phase]);

    // On every error: restart the shake on the wrong box, then focus and select that field.
    useEffect(() => {
        if (!errField) return;
        const box = errField === 'ps' ? psBoxRef.current : pwBoxRef.current;
        const input = errField === 'ps' ? psRef.current : pwRef.current;
        if (box) {
            box.classList.remove('is-shaking');
            void box.offsetWidth; // eslint-disable-line no-void
            box.classList.add('is-shaking');
        }
        if (input) { input.focus(); input.select?.(); }
    }, [errNonce]); // eslint-disable-line react-hooks/exhaustive-deps

    const fail = (field, info) => {
        setPhase('idle');
        setAlertInfo(typeof info === 'string' ? { message: info } : info);
        setErrField(field);
        setErrNonce((n) => n + 1);
    };

    const clearError = () => {
        if (errField) setErrField(null);
        if (alertInfo) setAlertInfo(null);
    };

    const handleCaps = (event) => {
        if (typeof event.getModifierState === 'function') setCaps(event.getModifierState('CapsLock'));
    };

    const handleSubmit = async (event) => {
        event.preventDefault();
        if (phase !== 'idle' || serverState === 'down') return;

        // Read what is actually in the fields — autofill may not have reached state.
        const psValue = (psRef.current?.value || '').trim();
        const pwValue = pwRef.current?.value || '';
        setPs(psValue);
        setPw(pwValue);

        if (!psValue) { fail('ps', 'Enter your username or PS number.'); return; }
        if (!pwValue) { fail('pw', 'Enter your password.'); return; }

        setAlertInfo(null);
        setNotice(null);
        setErrField(null);
        setPhase('processing');
        const startedAt = performance.now();

        let result;
        try {
            result = await login(psValue, pwValue, { deferCommit: true });
        } catch (error) {
            if (!alive.current) return;
            const info = describeError(error, psValue);
            fail(info.field, info);
            return;
        }

        // Show the working state long enough to be seen, however fast the server was.
        const remaining = MIN_PROCESSING_MS - (performance.now() - startedAt);
        if (remaining > 0) await wait(remaining);
        if (!alive.current) return;

        // Remember the username (never the password) only if asked to.
        try {
            if (remember) { localStorage.setItem(REMEMBER_KEY, '1'); localStorage.setItem(LAST_USER_KEY, psValue); }
            else { localStorage.removeItem(REMEMBER_KEY); localStorage.removeItem(LAST_USER_KEY); }
        } catch { /* storage blocked */ }

        setPhase('success');
        await wait(SUCCESS_HOLD_MS);
        if (!alive.current) return;

        // Hand-over: clear any leftovers from a previous sign-out, make the sidebar play its
        // intro for this sign-in, fade this screen out, THEN commit the session. Committing is
        // what swaps the route to the hub (or the profile step), so it must come last.
        CHOREOGRAPHY_CLASSES.forEach((cls) => document.body.classList.remove(cls));
        try { sessionStorage.removeItem('dx-sidebar-intro'); } catch { /* storage blocked */ }
        setHandover(true);
        await wait(HANDOVER_MS);
        result.commit();
    };

    const busy = phase !== 'idle';
    const offline = serverState === 'down';
    const label = phase === 'processing'
        ? (verifying ? 'Verifying credentials…' : 'Connecting to domain…')
        : phase === 'success' ? 'Logged In Successfully' : offline ? 'Server unavailable' : 'Sign In';

    const copyContact = async () => {
        try { await navigator.clipboard.writeText(ADMIN_CONTACT); } catch { return; }
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
    };

    return (
        <div ref={shellRef} className={`lt-shell${handover ? ' is-handover' : ''}`} data-phase={phase}>
            {/* The aurora + pointer-lit grid the Hub uses, behind the sign-in side. */}
            <DxBackdrop />

            {/* The same glass theme switch as the app navbar, mounted INSIDE the login container
                so it shares this screen's stacking context. */}
            <div className="login-theme-switch"><ThemeToggle /></div>

            {/* ── Brand pane ── */}
            <aside ref={brandRef} className="lt-brand" aria-hidden="true" data-lit="0">
                {/* Backdrop: slow glows, a faint grid, and the same grid lit under the pointer. */}
                <div className="lt-glows"><i /><i /><i /></div>
                <div className="lt-bgrid" />
                <div className="lt-bgrid lt-bgrid--lit" />
                <svg className="lt-rings" viewBox="0 0 400 400">
                    <circle className="lt-ring-1" cx="200" cy="200" r="190" />
                    <circle className="lt-ring-2" cx="200" cy="200" r="140" />
                    <circle className="lt-ring-3" cx="200" cy="200" r="90" />
                </svg>
                {/* 3D scene: a claim hopping Submitted -> Manager -> Final -> Approved (JCC). */}
                <LoginScene />

                <div className="lt-enter" style={{ '--d': '60ms' }}>
                    <div className="lt-brand-mark"><img src="/infloai-mark.svg" alt="" /></div>
                </div>
                <h2 className="lt-brand-name lt-enter" style={{ '--d': '140ms' }}>InFloAI</h2>
                <RotatingWord />
                <p className="lt-brand-tag lt-enter" style={{ '--d': '380ms' }}>One place for claims, approvals, printing and logistics — from request to completion.</p>
                <ul className="lt-brand-points">
                    {['Claims and approvals, tracked end to end', 'Printing requests with coordinator verification', 'Stock and dispatches across every location'].map((text, i) => (
                        <li key={text} className="lt-enter" style={{ '--d': `${520 + i * 90}ms` }}>
                            <svg viewBox="0 0 24 24"><path d="M4 12.5l5 5L20 6.5" /></svg>
                            {text}
                        </li>
                    ))}
                </ul>
            </aside>

            {/* ── Sign-in card ── */}
            <main className="lt-stage">
                <div className="lt-card dx-tilt lt-enter">
                    {/* A soft highlight that follows the pointer across the card (the card itself
                        never tilts or scales — it carries the form, and moving text blurs it). */}
                    <span className="dx-glare" aria-hidden="true" />
                    <div className="lt-band lt-enter">
                        <span className="lt-band-mark lt-enter" style={{ '--d': '120ms' }}><img src="/infloai-mark.svg" alt="InFloAI logo" /></span>
                        <div className="lt-enter" style={{ '--d': '180ms' }}>
                            <h1 className="lt-band-title">InFloAI</h1>
                            <p className="lt-band-sub">Workflow automation</p>
                        </div>
                        <span className="lt-badge lt-enter" style={{ '--d': '240ms' }}>
                            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
                            Secure directory login
                        </span>
                    </div>

                    <div className="lt-body">
                        <h2 className="lt-title lt-enter" style={{ '--d': '200ms' }}>{hello}</h2>
                        <p className="lt-subtitle lt-enter" style={{ '--d': '240ms' }}>Sign in with your username or PS Number.</p>

                        {notice && !alertInfo && (
                            <div className={`lt-notice is-${notice.kind}`} role="status">
                                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></svg>
                                <span>{notice.message || NOTICE_TEXT[notice.kind] || NOTICE_TEXT.terminated}</span>
                                <button type="button" className="lt-notice-x" onClick={() => setNotice(null)} aria-label="Dismiss">×</button>
                            </div>
                        )}

                        {alertInfo && (
                            <div className={`lt-alert${alertInfo.kind ? ` is-${alertInfo.kind}` : ''}`} role="alert">
                                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></svg>
                                <div className="lt-alert-body">
                                    {alertInfo.title && <strong>{alertInfo.title}</strong>}
                                    <span>{alertInfo.message}</span>
                                    {alertInfo.steps && (
                                        <ol className="lt-alert-steps">
                                            {alertInfo.steps.map((step) => <li key={step}>{step}</li>)}
                                        </ol>
                                    )}
                                </div>
                            </div>
                        )}

                        <form onSubmit={handleSubmit} noValidate>
                            {/* PS number */}
                            <div className={`lt-field lt-enter${ps ? ' is-filled' : ''}${errField === 'ps' ? ' has-error' : ''}`} style={{ '--d': '280ms' }}>
                                <label className="lt-label" htmlFor="lt-ps">Username / PS Number</label>
                                <div className="lt-box" ref={psBoxRef}>
                                    <svg className="lt-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>
                                    <input
                                        id="lt-ps"
                                        ref={psRef}
                                        className="lt-input"
                                        type="text"
                                        name="psNumber"
                                        autoComplete="username"
                                        placeholder="Enter username or PS Number"
                                        value={ps}
                                        onChange={(e) => { clearError(); setPs(e.target.value); }}
                                        onBlur={(e) => setPs(e.target.value)}
                                        disabled={busy}
                                        aria-invalid={errField === 'ps'}
                                        autoFocus={!readRemembered()}
                                    />
                                    <svg className="lt-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" /></svg>
                                </div>
                            </div>

                            {/* Password */}
                            <div className={`lt-field lt-enter${showPw ? ' is-revealed' : ''}${errField === 'pw' ? ' has-error' : ''}`} style={{ '--d': '345ms' }}>
                                <label className="lt-label" htmlFor="lt-pw">Password</label>
                                <div className="lt-box" ref={pwBoxRef}>
                                    <svg className="lt-ico lt-lock" viewBox="0 0 24 24" aria-hidden="true">
                                        <rect className="lt-lock-body" x="5" y="11" width="14" height="10" rx="2" />
                                        <g className="lt-shackle lt-shackle-shut"><path d="M8 11V8a4 4 0 0 1 8 0v3" /></g>
                                        <g className="lt-shackle lt-shackle-ajar"><path d="M8 11V8a4 4 0 0 1 8 0" /></g>
                                    </svg>
                                    <input
                                        id="lt-pw"
                                        ref={pwRef}
                                        className="lt-input"
                                        type={showPw ? 'text' : 'password'}
                                        name="password"
                                        autoComplete="current-password"
                                        placeholder="Enter your password"
                                        value={pw}
                                        onChange={(e) => { clearError(); setPw(e.target.value); }}
                                        onBlur={(e) => { setPw(e.target.value); setCaps(false); }}
                                        onKeyDown={handleCaps}
                                        onKeyUp={handleCaps}
                                        disabled={busy}
                                        aria-invalid={errField === 'pw'}
                                    />
                                    <button
                                        type="button"
                                        className={`lt-eye${showPw ? ' is-revealed' : ''}`}
                                        onClick={() => setShowPw((v) => !v)}
                                        aria-label={showPw ? 'Hide password' : 'Show password'}
                                        aria-pressed={showPw}
                                    >
                                        <svg className="lt-eye-open" viewBox="0 0 24 24" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                                        <svg className="lt-eye-shut" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s4 6 10 6 10-6 10-6" /><path d="M4.5 15.2 3 17.2M9 17.6l-.8 2.4M15 17.6l.8 2.4M19.5 15.2l1.5 2" /></svg>
                                    </button>
                                </div>
                                <div className={`lt-caps${caps ? ' is-on' : ''}`} role="alert" aria-hidden={!caps}>
                                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>
                                    {caps ? 'Caps Lock is on' : ''}
                                </div>
                            </div>

                            <label className="lt-remember lt-enter" style={{ '--d': '420ms' }}>
                                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} disabled={busy} />
                                <span>Remember my username on this device</span>
                            </label>

                            <div className="lt-enter" style={{ '--d': '475ms' }}>
                                <button
                                    type="submit"
                                    className={`lt-submit${phase === 'processing' ? ' is-processing' : ''}${phase === 'success' ? ' is-success' : ''}`}
                                    disabled={busy || offline}
                                    aria-busy={phase === 'processing'}
                                >
                                    {phase === 'processing' && <span className="lt-spinner" aria-hidden="true" />}
                                    {phase === 'success' && (
                                        <svg className="lt-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" /></svg>
                                    )}
                                    <span aria-live="polite">{label}</span>
                                </button>
                            </div>
                        </form>

                        <p className="lt-foot lt-enter" style={{ '--d': '540ms' }}>
                            Need access? Contact your administrator
                            {ADMIN_CONTACT ? <> at <button type="button" className="lt-copy" onClick={copyContact} title="Copy">{copied ? 'Copied ✓' : ADMIN_CONTACT}</button></> : '.'}
                        </p>
                        <p className="lt-status lt-enter" style={{ '--d': '600ms' }} data-state={serverState} role="status" aria-live="polite">
                            <i className="lt-status-dot" aria-hidden="true" />
                            {STATUS_TEXT[serverState]}
                        </p>
                        <p className="lt-meta lt-enter" style={{ '--d': '660ms' }}>InFloAI v{APP_VERSION} · Developed by Development Team (D&amp;T)</p>
                    </div>
                </div>
            </main>
        </div>
    );
};

export default LoginPage;

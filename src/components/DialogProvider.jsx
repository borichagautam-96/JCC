import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { ArrowRight, Ban, CircleCheck, CircleQuestionMark, CircleX, Info, LogOut, Send, Trash2, TriangleAlert, Undo2, Unplug } from 'lucide-react';
import ToastHost from './ToastHost';

const DialogContext = createContext(null);

export const useDialog = () => {
    const ctx = useContext(DialogContext);
    if (!ctx) throw new Error('useDialog must be used within DialogProvider');
    return ctx;
};

/* ─── Tones ───
   One look per kind of decision: danger (delete, reject), warning (recall, unbind, end a session),
   success (approve, release), info, and plain confirm. A tone sets the icon, the accent colour (see
   styles/dialogs.css) and how careful the dialog is: danger and warning start on Cancel, and Enter
   never confirms them, so a stray key cannot do the destructive thing. */
const TONE_ICONS = { danger: Trash2, warning: TriangleAlert, success: CircleCheck, error: CircleX, info: Info, confirm: CircleQuestionMark };
const NAMED_ICONS = { trash: Trash2, x: CircleX, undo: Undo2, check: CircleCheck, unplug: Unplug, logout: LogOut, ban: Ban, send: Send, info: Info, help: CircleQuestionMark, warn: TriangleAlert };
const TONES = ['danger', 'warning', 'success', 'error', 'info', 'confirm'];

// Any tone the palette does not know falls back to 'confirm' rather than rendering nothing.
const toneOf = (variant) => (TONES.includes(variant) ? variant : 'confirm');
const isCareful = (tone) => tone === 'danger' || tone === 'warning';

// A confirm that did not say what tone it is gets one from its own words, so the existing calls look right
// without being edited one by one: "Delete this vendor?" is danger, "Recall …" is warning, "Approve …" success.
const inferTone = (...parts) => {
    const t = parts.filter(Boolean).join(' ').toLowerCase();
    if (/\b(delete|remove|clear all|discard|reject|destroy|erase|wipe)\b/.test(t)) return 'danger';
    if (/\b(recall|unbind|reset|revoke|withdraw|end (this )?user|cancel this|cancel the|log(ged)? out)\b/.test(t)) return 'warning';
    if (/\b(approve|release|accept|verify)\b/.test(t)) return 'success';
    return 'confirm';
};

/* ─── Auto-detect alert type from message ─── */
function detectAlertType(message) {
    const m = (message || '').toLowerCase();
    // Error keywords must be checked FIRST — they must win over positive words.
    // e.g. "Cannot approve: claim status is approved" contains both 'cannot' AND
    // 'approved', so without this ordering it would incorrectly show as success.
    if (m.includes('fail') || m.includes('error') || m.includes('cannot') || m.includes('unable') || m.includes('invalid') || m.includes('denied') || m.includes('unauthorized')) return 'error';
    if (m.includes('please') || m.includes('provide') || m.includes('required')) return 'warning';
    if (m.includes('success') || m.includes('created') || m.includes('updated') || m.includes('deleted') || m.includes('imported') || m.includes('released') || m.includes('approved') || m.includes('resubmitted') || m.includes('uploaded') || m.includes('verified') || m.includes('sent')) return 'success';
    return 'info';
}


/* ─── Toasts ───
   A success message that is short and one line does not need to stop the person and ask for an
   OK: it becomes a toast, and `await dialog.alert(...)` resolves at once. Everything that does
   need reading stays a dialog — errors, warnings, anything long or on several lines — and a
   caller can force a dialog with { modal: true } (used where the message carries a number
   someone has to note down, like a reference or UID). */
const TOAST_MAX_CHARS = 140;
const TOAST_MAX_VISIBLE = 4;
const toastDuration = (message, title) => Math.min(8000, Math.max(3200, 2400 + (String(message).length + String(title || '').length) * 45));

/* ─── Dialog Component ─── */
const DialogBox = ({ dialog, onClose }) => {
    const [visible, setVisible] = useState(false);
    const [exiting, setExiting] = useState(false);
    const [inputValue, setInputValue] = useState(dialog.defaultValue || '');
    const [reason, setReason] = useState('');
    const [reasonChip, setReasonChip] = useState('');
    const [typed, setTyped] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const cancelRef = useRef(null);
    const primaryRef = useRef(null);
    const inputRef = useRef(null);
    const typeRef = useRef(null);
    const isPrompt = dialog.type === 'prompt';
    const isAsk = dialog.type === 'ask';
    const isConfirm = dialog.type === 'confirm';
    const twoButton = isConfirm || isPrompt || isAsk;
    const tone = toneOf(isConfirm || isPrompt || isAsk ? (dialog.variant || 'confirm') : (dialog.variant || detectAlertType(dialog.message)));
    const careful = twoButton && isCareful(tone);
    const needReason = isAsk && dialog.reasonRequired;
    const wantsReason = isAsk && (dialog.reasonRequired || dialog.reasonLabel || (dialog.reasons && dialog.reasons.length > 0));
    const typeWord = isAsk ? dialog.typeToConfirm : '';
    const confirmBlocked = busy
        || (needReason && !reason.trim())
        || (typeWord && typed.trim().toLowerCase() !== String(typeWord).trim().toLowerCase());

    useEffect(() => {
        // Trigger enter animation
        requestAnimationFrame(() => {
            requestAnimationFrame(() => setVisible(true));
        });
        // Where focus starts: the thing to type into, else Cancel for a risky action, else the main button.
        if (typeRef.current) typeRef.current.focus();
        else if (inputRef.current && (isPrompt || needReason)) inputRef.current.focus();
        else if (careful && cancelRef.current) cancelRef.current.focus();
        else if (primaryRef.current) primaryRef.current.focus();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleClose = useCallback((result) => {
        setExiting(true);
        setVisible(false);
        setTimeout(() => onClose(result), 220);
    }, [onClose]);

    const cancelValue = isPrompt ? null : isAsk ? null : isConfirm ? false : undefined;

    const confirmNow = useCallback(async () => {
        if (confirmBlocked) return;
        if (isPrompt) { handleClose(inputValue); return; }
        if (!isAsk) { handleClose(isConfirm ? true : undefined); return; }
        const payload = { ok: true, reason: reason.trim() };
        if (typeof dialog.run === 'function') {
            setBusy(true);
            setError('');
            try {
                payload.result = await dialog.run(payload.reason);
            } catch (err) {
                setError(err?.message || 'Something went wrong. Please try again.');
                setBusy(false);
                return;
            }
        }
        handleClose(payload);
    }, [confirmBlocked, isPrompt, isAsk, isConfirm, inputValue, reason, dialog, handleClose]);

    // Keyboard support
    useEffect(() => {
        const handler = (e) => {
            if (e.key === 'Escape') {
                if (!busy) handleClose(cancelValue);
            } else if (e.key === 'Enter' && !e.shiftKey) {
                const inTextarea = e.target && e.target.tagName === 'TEXTAREA';
                const onButton = e.target && e.target.tagName === 'BUTTON';
                if (onButton) return;                       // a focused button handles its own Enter
                if (inTextarea) { if (e.ctrlKey || e.metaKey) { e.preventDefault(); confirmNow(); } return; }
                if (careful) return;                        // Enter never confirms a risky action
                e.preventDefault();
                confirmNow();
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [handleClose, cancelValue, careful, confirmNow, busy]);

    const titleText = dialog.title || (twoButton ? 'Confirm Action' :
        tone === 'success' ? 'Success' :
        tone === 'error' ? 'Error' :
        tone === 'warning' ? 'Warning' : 'Notice');

    const Icon = (dialog.icon && NAMED_ICONS[dialog.icon]) || TONE_ICONS[tone];
    const summary = dialog.summary;
    const lines = String(dialog.message || '').split('\n');
    const confirmText = busy && dialog.busyLabel ? dialog.busyLabel : (dialog.confirmLabel || (isPrompt ? 'OK' : 'Confirm'));

    const pickReason = (text) => {
        setReasonChip(text);
        setReason(text === 'Other' ? '' : text);
        window.setTimeout(() => inputRef.current?.focus(), 0);
    };

    return (
        <div
            className={`lg-dialog-overlay lgd-overlay${visible && !exiting ? ' is-in' : ''}`}
            onClick={(e) => {
                if (e.target === e.currentTarget && !busy && !careful) handleClose(cancelValue);
            }}
        >
            <div
                className={`lg-dialog-card lgd-card tone-${tone}${visible && !exiting ? ' is-in' : ''}${exiting ? ' is-out' : ''}`}
                role={twoButton ? 'alertdialog' : 'dialog'}
                aria-modal="true"
                aria-labelledby="dialog-title"
                aria-describedby="dialog-desc"
            >
                <div className="lgd-stripe" />
                <div className="lgd-body">
                    <span className="lgd-icon" aria-hidden="true"><Icon size={30} strokeWidth={2} /></span>
                    <h3 id="dialog-title" className="lgd-title">{titleText}</h3>
                    <p id="dialog-desc" className="lgd-message">
                        {lines.map((line, i) => (
                            <React.Fragment key={i}>{line}{i < lines.length - 1 && <br />}</React.Fragment>
                        ))}
                    </p>

                    {summary && (
                        <div className="lgd-summary">
                            <div className="lgd-summary-main">
                                <div className="lgd-summary-title">{summary.title}</div>
                                {summary.subtitle && <div className="lgd-summary-sub">{summary.subtitle}</div>}
                            </div>
                            {summary.meta && <div className="lgd-summary-meta">{summary.meta}</div>}
                        </div>
                    )}

                    {dialog.bullets && dialog.bullets.length > 0 && (
                        <ul className="lgd-bullets">
                            {dialog.bullets.map((b, i) => <li key={i}>{b}</li>)}
                        </ul>
                    )}

                    {dialog.note && (
                        <p className="lgd-note"><ArrowRight size={14} aria-hidden="true" /><span>{dialog.note}</span></p>
                    )}

                    {wantsReason && (
                        <div className="lgd-field">
                            <label className="lgd-label" htmlFor="lgd-reason">
                                {dialog.reasonLabel || 'Reason'}{needReason ? <span className="lgd-req"> *</span> : <span className="lgd-opt"> (optional)</span>}
                            </label>
                            {dialog.reasons && dialog.reasons.length > 0 && (
                                <div className="lgd-chips" role="group" aria-label="Quick reasons">
                                    {dialog.reasons.map((r) => (
                                        <button key={r} type="button" className={`lgd-chip${reasonChip === r ? ' is-on' : ''}`} onClick={() => pickReason(r)} aria-pressed={reasonChip === r}>{r}</button>
                                    ))}
                                </div>
                            )}
                            <textarea
                                id="lgd-reason"
                                ref={inputRef}
                                className="app-prompt-input lgd-input"
                                rows={3}
                                placeholder={dialog.reasonPlaceholder || (needReason ? 'Say why…' : 'Add a note…')}
                                value={reason}
                                onChange={(e) => { setReason(e.target.value); setReasonChip(''); }}
                                disabled={busy}
                            />
                        </div>
                    )}

                    {isPrompt && (
                        dialog.multiline ? (
                            <textarea
                                ref={inputRef}
                                className="app-prompt-input"
                                rows={3}
                                placeholder={dialog.placeholder || ''}
                                value={inputValue}
                                onChange={(e) => setInputValue(e.target.value)}
                            />
                        ) : (
                            <input
                                ref={inputRef}
                                type="text"
                                className="app-prompt-input"
                                placeholder={dialog.placeholder || ''}
                                value={inputValue}
                                onChange={(e) => setInputValue(e.target.value)}
                            />
                        )
                    )}

                    {typeWord && (
                        <div className="lgd-field">
                            <label className="lgd-label" htmlFor="lgd-type">Type <b className="lgd-word">{typeWord}</b> to confirm</label>
                            <input
                                id="lgd-type"
                                ref={typeRef}
                                type="text"
                                className="app-prompt-input lgd-input"
                                autoComplete="off"
                                value={typed}
                                onChange={(e) => setTyped(e.target.value)}
                                disabled={busy}
                            />
                        </div>
                    )}

                    {error && <p className="lgd-error" role="alert">{error}</p>}
                </div>

                <div className="lgd-foot">
                    {twoButton ? (
                        <>
                            <button ref={cancelRef} type="button" className="lgd-btn lgd-btn-cancel" disabled={busy} onClick={() => handleClose(cancelValue)}>
                                {dialog.cancelLabel || 'Cancel'}
                            </button>
                            <button ref={primaryRef} type="button" className="lgd-btn lgd-btn-primary" disabled={!!confirmBlocked} onClick={confirmNow}>
                                {busy && <span className="lgd-spin" aria-hidden="true" />}{confirmText}
                            </button>
                        </>
                    ) : (
                        <button ref={primaryRef} type="button" className="lgd-btn lgd-btn-primary" onClick={() => handleClose(undefined)}>
                            OK
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};

/* ─── Provider ─── */
export const DialogProvider = ({ children }) => {
    const [dialogs, setDialogs] = useState([]);
    const [toasts, setToasts] = useState([]);
    const resolverMap = useRef({});
    const idCounter = useRef(0);
    const lastToast = useRef({ key: '', at: 0 });

    // dialog.toast(message, { variant: 'success' | 'info' | 'warning' | 'error', title, duration })
    const showToast = useCallback((message, options = {}) => {
        const text = String(message ?? '');
        const variant = ['success', 'error', 'warning', 'info'].includes(options.variant) ? options.variant : 'success';
        // The same message twice within a moment (a double click) shows once.
        const key = `${variant}|${options.title || ''}|${text}`;
        const now = Date.now();
        if (lastToast.current.key === key && now - lastToast.current.at < 1500) return 0;
        lastToast.current = { key, at: now };
        const id = ++idCounter.current;
        const duration = options.duration || toastDuration(text, options.title);
        setToasts((prev) => [{ id, variant, title: options.title, message: text, duration }, ...prev].slice(0, TOAST_MAX_VISIBLE));
        return id;
    }, []);

    const dismissToast = useCallback((id) => setToasts((prev) => prev.filter((t) => t.id !== id)), []);

    const showAlert = useCallback((message, options = {}) => {
        const text = String(message);
        const variant = options.variant || detectAlertType(text);
        if (!options.modal && variant === 'success' && !text.includes('\n') && text.length <= TOAST_MAX_CHARS) {
            showToast(text, { variant: 'success', title: options.title && !['Success', 'Done'].includes(options.title) ? options.title : undefined });
            return Promise.resolve();
        }
        return new Promise((resolve) => {
            const id = ++idCounter.current;
            resolverMap.current[id] = resolve;
            setDialogs((prev) => [...prev, {
                id,
                type: 'alert',
                message: String(message),
                title: options.title,
                variant: options.variant,
            }]);
        });
    }, []);

    const showConfirm = useCallback((message, options = {}) => {
        return new Promise((resolve) => {
            const id = ++idCounter.current;
            resolverMap.current[id] = resolve;
            const opts = typeof options === 'string' ? { title: options } : (options || {});
            setDialogs((prev) => [...prev, {
                id,
                type: 'confirm',
                message: String(message),
                title: opts.title || undefined,
                variant: opts.variant || inferTone(opts.title, opts.confirmLabel, String(message)),
                confirmLabel: opts.confirmLabel || undefined,
                cancelLabel: opts.cancelLabel || undefined,
            }]);
        });
    }, []);

    // Styled replacement for window.prompt(). Resolves to the entered string on
    // OK/Enter, or null on Cancel/Escape (matching window.prompt semantics).
    const showPrompt = useCallback((message, options = {}) => {
        return new Promise((resolve) => {
            const id = ++idCounter.current;
            resolverMap.current[id] = resolve;
            const opts = typeof options === 'string' ? { defaultValue: options } : (options || {});
            setDialogs((prev) => [...prev, {
                id,
                type: 'prompt',
                message: String(message),
                title: opts.title || undefined,
                variant: opts.variant || inferTone(opts.title, opts.confirmLabel),
                placeholder: opts.placeholder || '',
                defaultValue: opts.defaultValue || '',
                multiline: !!opts.multiline,
                confirmLabel: opts.confirmLabel || undefined,
                cancelLabel: opts.cancelLabel || undefined,
            }]);
        });
    }, []);

    // dialog.ask({ ... }) is the full-strength confirm: it says what is being acted on, what will happen, and
    // can collect a reason or make the person type a word first. It resolves to
    //   { ok: true, reason, result }   when they confirm (result = whatever `run` returned), or
    //   null                           when they cancel.
    //
    //   tone            'danger' | 'warning' | 'success' | 'info' | 'confirm'  (icon + colour + how careful it is)
    //   icon            'trash' | 'x' | 'undo' | 'check' | 'unplug' | 'logout' | 'ban' | 'send' | 'info' | 'help' | 'warn'
    //   title, message  what it is, in a sentence
    //   summary         { title, subtitle, meta }: the thing being acted on, shown as a card
    //   bullets         what will happen, one short line each
    //   note            what happens next, one line
    //   reasons         quick-pick chips that fill the reason box;  reasonLabel / reasonPlaceholder / reasonRequired
    //   typeToConfirm   a word the person must type before the button enables
    //   confirmLabel / cancelLabel / busyLabel
    //   run(reason)     optional async work: the dialog stays open with the button busy while it runs, a failure
    //                   is shown inside the dialog (and can be retried), and success closes it.
    const showAsk = useCallback((options = {}) => {
        return new Promise((resolve) => {
            const id = ++idCounter.current;
            resolverMap.current[id] = resolve;
            const o = options || {};
            setDialogs((prev) => [...prev, {
                id,
                type: 'ask',
                message: String(o.message || ''),
                title: o.title || undefined,
                variant: o.tone || o.variant || inferTone(o.title, o.confirmLabel, o.message),
                icon: o.icon,
                summary: o.summary,
                bullets: o.bullets,
                note: o.note,
                reasons: o.reasons,
                reasonLabel: o.reasonLabel,
                reasonPlaceholder: o.reasonPlaceholder,
                reasonRequired: !!o.reasonRequired,
                typeToConfirm: o.typeToConfirm,
                confirmLabel: o.confirmLabel,
                cancelLabel: o.cancelLabel,
                busyLabel: o.busyLabel,
                run: o.run,
            }]);
        });
    }, []);

    const handleClose = useCallback((id, result) => {
        const resolver = resolverMap.current[id];
        if (resolver) {
            resolver(result);
            delete resolverMap.current[id];
        }
        setDialogs((prev) => prev.filter((d) => d.id !== id));
    }, []);

    return (
        <DialogContext.Provider value={{ alert: showAlert, confirm: showConfirm, prompt: showPrompt, ask: showAsk, toast: showToast }}>
            {children}
            <ToastHost toasts={toasts} onDismiss={dismissToast} />
            {dialogs.map((dialog) => (
                <DialogBox
                    key={dialog.id}
                    dialog={dialog}
                    onClose={(result) => handleClose(dialog.id, result)}
                />
            ))}
        </DialogContext.Provider>
    );
};

export default DialogProvider;

import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Download, Loader2, Paperclip, X, ChevronLeft, ChevronRight, Share2 } from 'lucide-react';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import GlassTabs from './GlassTabs';
import DownloadButton from './DownloadButton';
import EmptyState from './EmptyState';
import { daysSince, formatDay, formatDateTime, msSince } from '../utils/datetime';

// An assigned invoice, in one popup used by both Assigned Invoices and the Dashboard.
//
//   header (pinned)  invoice no (copy), status pill, vendor, amount, who -> who, the actions that apply
//   progress strip   Assigned -> Accepted -> Claim submitted -> Completed, with who and when
//   tabs             Details | Activity (always loaded, in plain words) | Invoice file (inline preview)
//
// It only DISPLAYS what it is given; accepting, creating a claim and loading the history stay with the page.
//
//   <InvoiceDetailsDialog invoice history historyLoading onLoadHistory onClose
//        onPrev onNext hasPrev hasNext onShare canAccept onAccept canCreateVoucher onCreateVoucher />

const rupees = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const day = (v) => formatDay(v, { fallback: '' });
const full = (v) => formatDateTime(v, { dateStyle: 'medium', timeStyle: 'short', fallback: '' });
const STALE = 3;
const LATE = 7;
const waitText = (d) => (d <= 0 ? 'today' : d === 1 ? '1 day' : `${d} days`);

const ago = (v) => {
    const ms = msSince(v);
    if (ms === null || ms < 0) return formatDateTime(v);
    const min = Math.floor(ms / 60000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min} min ago`;
    const h = Math.floor(min / 60);
    if (h < 24) return `${h} h ago`;
    const d = Math.floor(h / 24);
    return d < 30 ? `${d} day${d === 1 ? '' : 's'} ago` : full(v);
};

const statusOf = (inv) => {
    if (inv.status === 'rejected') return { label: 'Rejected', tone: 'bad' };
    if (inv.completed_at) return { label: 'Completed', tone: 'good' };
    if (inv.status === 'voucher_created' || inv.voucher_submitted_at) return { label: 'Claim submitted', tone: 'good' };
    if (inv.accepted_at) return { label: 'Accepted', tone: 'info' };
    return { label: 'Awaiting acceptance', tone: 'warn' };
};

const stepsOf = (inv) => {
    const rejected = inv.status === 'rejected';
    const assignedAt = inv.assigned_at || inv.created_at;
    const submitted = !!(inv.voucher_submitted_at || inv.status === 'voucher_created');
    const raw = [
        { key: 'asg', label: 'Assigned', who: inv.assigned_by_name || inv.uploader_name, at: assignedAt, done: true, since: null },
        { key: 'acc', label: 'Accepted', who: inv.accepted_by_name || inv.assigned_to_name || inv.assigned_to, at: inv.accepted_at, done: !!(inv.accepted_at || submitted || inv.completed_at), since: assignedAt },
        { key: 'sub', label: 'Claim submitted', who: null, at: inv.voucher_submitted_at, done: !!(submitted || inv.completed_at), since: inv.accepted_at },
        { key: 'fin', label: 'Completed', who: null, at: inv.completed_at, done: !!inv.completed_at, since: inv.voucher_submitted_at },
    ];
    let marked = false;
    return raw.map((s) => {
        if (s.done) return { ...s, state: 'done' };
        if (!marked) { marked = true; return { ...s, state: rejected ? 'bad' : 'active' }; }
        return { ...s, state: 'todo' };
    });
};

const CopyBtn = ({ value, label }) => {
    const [done, setDone] = useState(false);
    if (!value) return null;
    const copy = async () => {
        try { await navigator.clipboard.writeText(String(value)); } catch { return; }
        setDone(true);
        window.setTimeout(() => setDone(false), 1300);
    };
    return (
        <button type="button" className="idl-icon" onClick={copy} title={`Copy ${label}`} aria-label={`Copy ${label}`}>
            {done ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        </button>
    );
};

const Field = ({ label, children }) => (children ? <div className="idl-field"><dt>{label}</dt><dd>{children}</dd></div> : null);

// One history event, as a sentence.
const sentence = (ev) => {
    const by = ev.action_by_name || 'Someone';
    const type = String(ev.action_type || '').toLowerCase();
    const to = ev.assigned_to_name ? <> to <b>{ev.assigned_to_name}</b></> : null;
    if (type === 'assigned') return { text: <><b>{by}</b> assigned this invoice{to}</>, tone: 'info' };
    if (type === 'accepted') return { text: <><b>{by}</b> accepted this invoice</>, tone: 'good' };
    if (type === 'rejected') return { text: <><b>{by}</b> rejected this invoice</>, tone: 'bad' };
    if (type.includes('reassign')) return { text: <><b>{by}</b> reassigned this invoice{to}</>, tone: 'info' };
    if (type.includes('voucher') || type.includes('claim')) return { text: <><b>{by}</b> created the claim</>, tone: 'good' };
    return { text: <><b>{by}</b> {type.replace(/_/g, ' ') || 'updated this invoice'}</>, tone: 'info' };
};

const InvoiceFile = ({ invoice }) => {
    const { getToken } = useAuth();
    const [state, setState] = useState({ phase: 'loading', url: '', type: '', error: '' });
    const name = String(invoice.file_path || '');
    const ext = name.split('.').pop().toLowerCase();

    useEffect(() => {
        if (!name) return undefined;
        let gone = false;
        let url = '';
        setState({ phase: 'loading', url: '', type: '', error: '' });
        (async () => {
            try {
                const res = await fetch(`/api/invoices/file/${invoice.id}`, { headers: { Authorization: `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() } });
                if (!res.ok) throw new Error(res.status === 403 ? 'You are not allowed to view this file.' : 'The file could not be loaded.');
                const blob = await res.blob();
                url = URL.createObjectURL(blob);
                if (!gone) setState({ phase: 'ready', url, type: blob.type, error: '' });
            } catch (e) {
                if (!gone) setState({ phase: 'error', url: '', type: '', error: e.message || 'The file could not be loaded.' });
            }
        })();
        return () => { gone = true; if (url) URL.revokeObjectURL(url); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [invoice.id, name]);

    if (!name) return <EmptyState icon="doc" title="No file attached" hint="This invoice has no file on record." compact />;
    if (state.phase === 'loading') return <div className="idl-wait"><Loader2 size={18} className="idl-spin" aria-hidden="true" /> Loading the invoice…</div>;
    if (state.phase === 'error') return <p className="idl-error" role="alert">{state.error}</p>;
    const fileName = name.split(/[\\/]/).pop();
    const isImage = ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext) || state.type.startsWith('image/');
    const isPdf = ext === 'pdf' || state.type === 'application/pdf';
    return (
        <div className="idl-file">
            <div className="idl-file-bar">
                <span className="idl-file-name" title={fileName}><Paperclip size={15} aria-hidden="true" /> {fileName}</span>
                <a className="idl-btn" href={state.url} target="_blank" rel="noreferrer"><ExternalLink size={15} aria-hidden="true" /> Open</a>
                <DownloadButton className="idl-btn" href={state.url} fileName={fileName} tag={invoice.invoice_number}><Download size={15} aria-hidden="true" /> Download</DownloadButton>
            </div>
            {isImage ? <img className="idl-file-img" src={state.url} alt={`Invoice ${invoice.invoice_number || ''}`} />
                : isPdf ? <iframe className="idl-file-frame" src={state.url} title="Invoice" />
                    : <div className="idl-wait">This file type cannot be previewed. Use Open or Download.</div>}
        </div>
    );
};

const InvoiceDetailsDialog = ({
    invoice, history, historyLoading, onLoadHistory, onClose, onPrev, onNext, hasPrev, hasNext, onShare,
    canAccept, onAccept, canCreateVoucher, onCreateVoucher,
}) => {
    const [tab, setTab] = useState('details');
    const [busy, setBusy] = useState(false);
    const panelRef = useRef(null);
    const returnTo = useRef(null);

    // A different invoice (Previous / Next) starts on Details again.
    useEffect(() => { setTab('details'); }, [invoice.id]);

    // The activity is always wanted here, so it loads once per invoice: no "View history" button.
    useEffect(() => {
        if (!history && !historyLoading && onLoadHistory) onLoadHistory(invoice.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [invoice.id]);

    useEffect(() => {
        returnTo.current = document.activeElement;
        panelRef.current?.focus();
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey);
        const prev = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            window.removeEventListener('keydown', onKey);
            document.body.style.overflow = prev;
            try { returnTo.current?.focus?.(); } catch { /* element gone */ }
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const status = statusOf(invoice);
    const steps = stepsOf(invoice);
    const waitingSince = !invoice.accepted_at && status.tone === 'warn' ? (invoice.assigned_at || invoice.created_at) : null;
    const waited = waitingSince ? daysSince(waitingSince) : null;
    const assignedBy = invoice.assigned_by_name || invoice.uploader_name;
    const assignedTo = invoice.assigned_to_name || invoice.assigned_to;
    const events = history?.history || [];

    const run = async (fn) => { setBusy(true); try { await fn(); } finally { setBusy(false); } };

    const tabs = [
        { key: 'details', label: 'Details' },
        { key: 'activity', label: 'Activity', count: events.length },
        { key: 'file', label: 'Invoice file' },
    ];

    return (
        <div className="idl-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <div ref={panelRef} tabIndex={-1} className="idl-panel" role="dialog" aria-modal="true" aria-label={`Invoice ${invoice.invoice_number || ''}`}>
                <header className="idl-head">
                    <div className="idl-top">
                        <div className="idl-id">
                            <h2>{invoice.invoice_number || 'Invoice'}</h2>
                            <CopyBtn value={invoice.invoice_number} label="invoice number" />
                            <span className={`idl-pill is-${status.tone}`}>{status.label}</span>
                        </div>
                        <div className="idl-top-actions">
                            {(onPrev || onNext) && (
                                <>
                                    <button type="button" className="idl-icon" onClick={onPrev} disabled={!hasPrev} aria-label="Previous invoice" title="Previous"><ChevronLeft size={17} aria-hidden="true" /></button>
                                    <button type="button" className="idl-icon" onClick={onNext} disabled={!hasNext} aria-label="Next invoice" title="Next"><ChevronRight size={17} aria-hidden="true" /></button>
                                </>
                            )}
                            <button type="button" className="idl-icon" onClick={onClose} aria-label="Close" title="Close (Esc)"><X size={18} aria-hidden="true" /></button>
                        </div>
                    </div>

                    <div className="idl-hero">
                        <div className="idl-hero-main">
                            <div className="idl-vendor" title={invoice.vendor_name || undefined}>{invoice.vendor_name || '—'}</div>
                            <div className="idl-by">
                                {assignedBy ? <><b>{assignedBy}</b> → <b>{assignedTo || '—'}</b></> : <>Assigned to <b>{assignedTo || '—'}</b></>}
                                {waited !== null && <span className={`idl-wait-chip${waited >= LATE ? ' is-late' : waited >= STALE ? ' is-stale' : ''}`}>waiting {waitText(waited)}</span>}
                            </div>
                        </div>
                        <div className="idl-amount">{rupees(invoice.amount)}</div>
                    </div>

                    {(canAccept || canCreateVoucher) && (
                        <div className="idl-actions">
                            {canAccept && (
                                <button type="button" className="idl-btn is-green" disabled={busy} onClick={() => run(onAccept)}>
                                    {busy ? <Loader2 size={15} className="idl-spin" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />} Accept invoice
                                </button>
                            )}
                            {canCreateVoucher && <button type="button" className="idl-btn is-primary" disabled={busy} onClick={onCreateVoucher}>Create claim</button>}
                        </div>
                    )}

                    <ol className="idl-steps" aria-label="Invoice progress">
                        {steps.map((s) => {
                            const days = s.state === 'active' && s.since ? daysSince(s.since) : null;
                            const tone = days !== null && days >= LATE ? ' is-late' : days !== null && days >= STALE ? ' is-stale' : '';
                            return (
                                <li key={s.key} className={`idl-step is-${s.state}${tone}`}>
                                    <span className="idl-dot" aria-hidden="true">{s.state === 'done' ? <Check size={12} strokeWidth={3} /> : s.state === 'bad' ? <X size={12} strokeWidth={3} /> : null}</span>
                                    <span className="idl-step-label">{s.label}</span>
                                    <span className="idl-step-who">{s.who || ''}</span>
                                    <span className="idl-step-when">{s.state === 'active' && days !== null ? `waiting ${waitText(days)}` : s.at ? day(s.at) : ''}</span>
                                </li>
                            );
                        })}
                    </ol>

                    <div className="idl-tabs">
                        <GlassTabs label="Invoice sections" value={tab} onChange={setTab} tabs={tabs} />
                    </div>
                </header>

                <div className="idl-body">
                    {tab === 'details' && (
                        <div className="idl-pane" key="details">
                            <section className="idl-section">
                                <h4>Invoice</h4>
                                <dl className="idl-grid">
                                    <Field label="Invoice date">{day(invoice.invoice_date)}</Field>
                                    <Field label="PO number">
                                        {invoice.po_number ? (
                                            <span className="idl-inline">
                                                {invoice.po_number}
                                                <CopyBtn value={invoice.po_number} label="PO number" />
                                                {onShare && <button type="button" className="idl-icon" onClick={() => onShare(invoice.po_number, 'PO Number')} title="Share PO number" aria-label="Share PO number"><Share2 size={14} aria-hidden="true" /></button>}
                                            </span>
                                        ) : null}
                                    </Field>
                                    <Field label="Amount">{rupees(invoice.amount)}</Field>
                                    <Field label="Vendor">{invoice.vendor_name}</Field>
                                </dl>
                            </section>
                            <section className="idl-section">
                                <h4>Handling</h4>
                                <dl className="idl-grid">
                                    <Field label="Assigned by">{assignedBy}</Field>
                                    <Field label="Assigned to">{assignedTo}</Field>
                                    <Field label="Assigned on">{full(invoice.assigned_at || invoice.created_at)}</Field>
                                    <Field label="Accepted">{invoice.accepted_at ? `${invoice.accepted_by_name ? `${invoice.accepted_by_name} · ` : ''}${full(invoice.accepted_at)}` : null}</Field>
                                    <Field label="Claim submitted">{full(invoice.voucher_submitted_at)}</Field>
                                    <Field label="Completed">{full(invoice.completed_at)}</Field>
                                </dl>
                            </section>
                        </div>
                    )}

                    {tab === 'activity' && (
                        <div className="idl-pane" key="activity">
                            {historyLoading && !history ? (
                                <div className="idl-wait"><Loader2 size={18} className="idl-spin" aria-hidden="true" /> Loading activity…</div>
                            ) : events.length === 0 ? (
                                <EmptyState icon="inbox" title="No activity yet" hint="Events appear here as the invoice moves along." compact />
                            ) : (
                                <ol className="idl-timeline">
                                    {[...events].reverse().map((ev) => {
                                        const s = sentence(ev);
                                        return (
                                            <li key={ev.id} className={`idl-tl is-${s.tone}`}>
                                                <span className="idl-tl-dot" aria-hidden="true" />
                                                <div className="idl-tl-main">
                                                    <div className="idl-tl-text">{s.text}</div>
                                                    {ev.notes && <div className="idl-tl-note">{ev.notes}</div>}
                                                    <div className="idl-tl-time" title={formatDateTime(ev.action_at)}>{ago(ev.action_at)}</div>
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ol>
                            )}
                        </div>
                    )}

                    {tab === 'file' && <div className="idl-pane" key="file"><InvoiceFile invoice={invoice} /></div>}
                </div>
            </div>
        </div>
    );
};

export default InvoiceDetailsDialog;

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Download, Loader2, Paperclip, X } from 'lucide-react';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import GlassTabs from './GlassTabs';
import DownloadButton from './DownloadButton';
import EmptyState from './EmptyState';
import { AllocationMeter } from './ClaimFormParts';
import { daysSince, formatDay, formatDateTime } from '../utils/datetime';

// The claim view as a right-hand drawer (a full-screen sheet on a phone), so the list stays visible behind it.
//
//   header (pinned)   number + status, supplier, the gross amount, who/when, and the actions that apply
//   progress strip    Submitted -> Manager -> Final -> Buyer, with who and when, and how long a step has waited
//   tabs              Details | Items | Approvals | Invoice file
//
// It only DISPLAYS the claim it is given (the page loads it); the actions are handed in as callbacks, so what
// someone may do (and the rules for it) stays where it always was.
//
//   <ClaimDrawer voucher loading statusMeta buyerAck corrections actions onClose />
//   actions: [{ key, label, icon, onClick, tone: 'primary'|'warn'|'default', disabled, title, download }]  (onClick may return a promise)

const rupees = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const has = (v) => v != null && String(v).trim() !== '';
const STALE = 7;
const LATE = 14;
const dt = (v) => formatDateTime(v, { dateStyle: 'medium', timeStyle: 'short' });
const waitText = (d) => (d <= 0 ? 'today' : d === 1 ? '1 day' : `${d} days`);

/* ---------- a value you can click to copy ---------- */
const CopyValue = ({ value, label }) => {
    const [done, setDone] = useState(false);
    const copy = async () => {
        try { await navigator.clipboard.writeText(String(value)); } catch { return; }
        setDone(true);
        window.setTimeout(() => setDone(false), 1300);
    };
    return (
        <button type="button" className="cd-copy" onClick={copy} title={`Copy ${label}`} aria-label={`Copy ${label}: ${value}`}>
            <span>{value}</span>
            {done ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
        </button>
    );
};

const Field = ({ label, children, className = '' }) => (
    <div className={`cd-field${className}`}>
        <dt>{label}</dt>
        <dd>{children}</dd>
    </div>
);

const Section = ({ title, children, aside }) => (
    <section className="cd-section">
        <header className="cd-section-head"><h4>{title}</h4>{aside}</header>
        {children}
    </section>
);

/* ---------- the progress strip ---------- */
const stepsOf = (v, ackKey) => {
    const approved = ['approved', 'processed'].includes(v.status);
    const s1 = v.approver1_status;
    const s2 = v.approver2_status;
    const decide = (status, activeWhen) => (status === 'approved' ? 'done' : status === 'rejected' ? 'bad' : activeWhen ? 'active' : 'todo');
    return [
        { key: 'sub', label: 'Submitted', who: v.claimed_by || v.user_name, at: v.created_at, state: 'done', since: null },
        { key: 'mgr', label: 'Manager', who: v.approver1_name, at: v.approver1_date, state: decide(s1, v.status === 'pending_approval_1'), since: v.created_at },
        { key: 'fin', label: 'Final', who: v.approver2_name, at: v.approver2_date, state: decide(s2, v.status === 'pending_approval_2'), since: v.approver1_date || v.created_at },
        {
            key: 'buy',
            label: 'Buyer',
            who: v.buyer_name,
            at: v.buyer_ack_at,
            state: ackKey === 'received' ? 'done' : ackKey === 'issue_raised' ? 'bad' : approved ? 'active' : 'todo',
            since: v.approver2_date || v.approver1_date,
        },
    ];
};

const Progress = ({ voucher, ackKey }) => {
    const steps = stepsOf(voucher, ackKey);
    return (
        <ol className="cd-steps" aria-label="Claim progress">
            {steps.map((s) => {
                const days = s.state === 'active' && s.since ? daysSince(s.since) : null;
                const tone = days !== null && days >= LATE ? ' is-late' : days !== null && days >= STALE ? ' is-stale' : '';
                return (
                    <li key={s.key} className={`cd-step is-${s.state}${tone}`}>
                        <span className="cd-step-dot" aria-hidden="true">
                            {s.state === 'done' ? <Check size={13} strokeWidth={3} /> : s.state === 'bad' ? <X size={13} strokeWidth={3} /> : null}
                        </span>
                        <span className="cd-step-label">{s.label}</span>
                        <span className="cd-step-who">{s.who || '—'}</span>
                        <span className="cd-step-when">
                            {s.state === 'active' && days !== null ? `waiting ${waitText(days)}` : s.at ? formatDay(s.at) : ''}
                        </span>
                    </li>
                );
            })}
        </ol>
    );
};

/* ---------- invoice file: fetched with the person's own sign-in, shown inline ---------- */
const InvoiceFile = ({ voucher }) => {
    const { getToken } = useAuth();
    const [state, setState] = useState({ phase: 'idle', url: '', type: '', error: '' });
    const name = String(voucher.attachment_path || '');
    const ext = name.split('.').pop().toLowerCase();
    const isImage = ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext);
    const isPdf = ext === 'pdf';

    useEffect(() => {
        if (!name) return undefined;
        let revoked = false;
        let url = '';
        setState({ phase: 'loading', url: '', type: '', error: '' });
        (async () => {
            try {
                const res = await fetch(`/api/jcc/voucher-file/${voucher.id}`, { headers: { Authorization: `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() } });
                if (!res.ok) throw new Error(res.status === 403 ? 'You are not allowed to view this file.' : 'The file could not be loaded.');
                const blob = await res.blob();
                url = URL.createObjectURL(blob);
                if (!revoked) setState({ phase: 'ready', url, type: blob.type, error: '' });
            } catch (e) {
                if (!revoked) setState({ phase: 'error', url: '', type: '', error: e.message || 'The file could not be loaded.' });
            }
        })();
        return () => { revoked = true; if (url) URL.revokeObjectURL(url); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [voucher.id, name]);

    if (!name) return <EmptyState icon="doc" title="No invoice attached" hint="This claim was submitted without an invoice file." compact />;
    if (state.phase === 'loading' || state.phase === 'idle') return <div className="cd-file-wait"><Loader2 size={18} className="cd-spin" aria-hidden="true" /> Loading the invoice…</div>;
    if (state.phase === 'error') return <p className="cd-file-error" role="alert">{state.error}</p>;

    const fileName = name.split(/[\\/]/).pop();
    return (
        <div className="cd-file">
            <div className="cd-file-bar">
                <span className="cd-file-name" title={fileName}><Paperclip size={15} aria-hidden="true" /> {fileName}</span>
                <a className="cd-btn" href={state.url} target="_blank" rel="noreferrer"><ExternalLink size={15} aria-hidden="true" /> Open</a>
                <DownloadButton className="cd-btn" href={state.url} fileName={fileName} tag={voucher.jcc_number || voucher.invoice_number}><Download size={15} aria-hidden="true" /> Download</DownloadButton>
            </div>
            {isImage || state.type.startsWith('image/')
                ? <img className="cd-file-img" src={state.url} alt={`Invoice ${voucher.invoice_number || ''}`} />
                : isPdf || state.type === 'application/pdf'
                    ? <iframe className="cd-file-frame" src={state.url} title="Invoice" />
                    : <div className="cd-file-wait">This file type cannot be previewed. Use Open or Download.</div>}
        </div>
    );
};

/* ---------- the drawer ---------- */
const ClaimDrawer = ({ voucher, loading, statusMeta, buyerAck, corrections = [], actions = [], onClose }) => {
    const [tab, setTab] = useState('details');
    const [busyKey, setBusyKey] = useState('');
    const [copied, setCopied] = useState(false);
    const panelRef = useRef(null);
    const returnTo = useRef(null);

    // Open on Details for each claim; keep focus inside while open and hand it back on close; Esc closes.
    useEffect(() => { setTab('details'); }, [voucher.id]);
    useEffect(() => {
        returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        window.setTimeout(() => panelRef.current?.focus(), 30);
        const onKey = (e) => {
            if (e.key !== 'Escape') return;
            if (document.querySelector('.lg-dialog-overlay, .dx-sel-pop, .dp-pop, .rowmenu')) return; // an Esc meant for something on top
            onClose();
        };
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('keydown', onKey); returnTo.current?.focus?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const id = voucher.jcc_number || `JCC${String(voucher.id).padStart(4, '0')}`;
    const gross = voucher.gross_amount ?? voucher.basic_amount;
    const basic = Number(voucher.basic_amount);
    const tax = has(voucher.gross_amount) && has(voucher.basic_amount) ? Number(voucher.gross_amount) - basic : null;
    const materials = voucher.materials || [];
    const anyProject = materials.some((m) => m.project_code || m.project_name);
    const allocated = materials.reduce((n, m) => n + (Number.parseFloat(m.amount) || 0), 0);
    const ackKey = String(voucher.buyer_ack_status || 'pending').toLowerCase();

    const copyId = async () => {
        try { await navigator.clipboard.writeText(id); } catch { return; }
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1300);
    };

    const run = async (a) => {
        if (a.disabled || busyKey) return;
        setBusyKey(a.key);
        try { await a.onClick(); } finally { setBusyKey(''); }
    };

    const tabs = useMemo(() => [
        { key: 'details', label: 'Details' },
        { key: 'items', label: 'Items', count: materials.length },
        { key: 'approvals', label: 'Approvals', badge: voucher.buyer_ack_note ? { text: 'Issue', tone: 'red' } : null },
        { key: 'file', label: 'Invoice file' },
    ], [materials.length, voucher.buyer_ack_note]);

    return (
        <div className="cd-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <aside ref={panelRef} tabIndex={-1} className="cd-panel" role="dialog" aria-modal="true" aria-label={`Claim ${id}`}>
                <header className="cd-head">
                    <div className="cd-head-top">
                        <div className="cd-id">
                            <h2 className="cd-id-text">{id}</h2>
                            <button type="button" className="cd-icon-btn" onClick={copyId} title="Copy the claim number" aria-label={`Copy ${id}`}>
                                {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                            </button>
                            <span className={`vh-pill vh-pill--${statusMeta.tone}`}>{statusMeta.label}</span>
                        </div>
                        <button type="button" className="cd-icon-btn cd-close" onClick={onClose} aria-label="Close" title="Close (Esc)"><X size={18} aria-hidden="true" /></button>
                    </div>

                    <div className="cd-hero">
                        <div className="cd-hero-main">
                            <div className="cd-supplier" title={voucher.supplier || undefined}>{voucher.supplier || '—'}</div>
                            <div className="cd-by">
                                {voucher.claimed_by || voucher.user_name ? <>Claimed by <b>{voucher.claimed_by || voucher.user_name}</b></> : null}
                                {voucher.claimed_date || voucher.created_at ? <> · {formatDay(voucher.claimed_date || voucher.created_at)}</> : null}
                            </div>
                        </div>
                        {has(gross) && (
                            <div className="cd-amount">
                                <div className="cd-amount-num">{rupees(gross)}</div>
                                {tax !== null && tax > 0 && <div className="cd-amount-sub">{rupees(basic)} + {rupees(tax)} GST</div>}
                            </div>
                        )}
                    </div>

                    {actions.length > 0 && (
                        <div className="cd-actions">
                            {actions.map((a) => {
                                const Icon = a.icon;
                                // A download action animates itself; `download` carries what to print on the page.
                                if (a.download) {
                                    return (
                                        <DownloadButton key={a.key} className="cd-btn" title={a.title} tag={a.download.tag} disabled={a.disabled || !!busyKey} onDownload={a.onClick}>
                                            {Icon ? <Icon size={15} aria-hidden="true" /> : null}
                                            {a.label}
                                        </DownloadButton>
                                    );
                                }
                                return (
                                    <button
                                        key={a.key}
                                        type="button"
                                        className={`cd-btn${a.tone ? ` is-${a.tone}` : ''}`}
                                        disabled={a.disabled || (!!busyKey && busyKey !== a.key)}
                                        title={a.title}
                                        onClick={() => run(a)}
                                    >
                                        {busyKey === a.key ? <Loader2 size={15} className="cd-spin" aria-hidden="true" /> : Icon ? <Icon size={15} aria-hidden="true" /> : null}
                                        {a.label}
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    <Progress voucher={voucher} ackKey={ackKey} />

                    <div className="cd-tabs">
                        <GlassTabs label="Claim sections" value={tab} onChange={setTab} tabs={tabs} />
                    </div>
                </header>

                <div className="cd-body">
                    {loading && <div className="cd-loading" aria-live="polite"><Loader2 size={16} className="cd-spin" aria-hidden="true" /> Loading the full claim…</div>}

                    {tab === 'details' && (
                        <div className="cd-pane" key="details">
                            <Section title="Claim">
                                <dl className="cd-grid">
                                    {has(voucher.department) && <Field label="Department">{voucher.department}</Field>}
                                    {has(voucher.department_code) && <Field label="Department code">{voucher.department_code}</Field>}
                                    {has(voucher.claimed_date) && <Field label="Claim date">{formatDay(voucher.claimed_date)}</Field>}
                                    {has(voucher.expense_booking_location) && <Field label="Booking location">{voucher.expense_booking_location}</Field>}
                                    {has(voucher.nature_of_expenses) && <Field label="Nature of expense">{voucher.nature_of_expenses}</Field>}
                                    {has(voucher.jcc_category) && String(voucher.jcc_category).toLowerCase() !== String(voucher.nature_of_expenses || '').toLowerCase() && <Field label="Category">{voucher.jcc_category}</Field>}
                                </dl>
                                {has(voucher.description) && <p className="cd-purpose"><span>Purpose</span>{voucher.description}</p>}
                            </Section>

                            <Section title="Invoice">
                                <dl className="cd-grid">
                                    {has(voucher.invoice_number) && <Field label="Invoice no."><CopyValue value={voucher.invoice_number} label="invoice number" /></Field>}
                                    {has(voucher.invoice_date) && <Field label="Invoice date">{formatDay(voucher.invoice_date)}</Field>}
                                    {has(voucher.po_number) && <Field label="PO number"><CopyValue value={voucher.po_number} label="PO number" /></Field>}
                                    {has(voucher.buyer_name) && <Field label="Buyer">{voucher.buyer_name}</Field>}
                                    {has(voucher.buyer_email) && <Field label="Buyer email">{voucher.buyer_email}</Field>}
                                </dl>
                            </Section>

                            <Section title="Amounts">
                                <div className="cd-money">
                                    <div><span>Basic</span><b>{has(voucher.basic_amount) ? rupees(voucher.basic_amount) : '—'}</b></div>
                                    <div><span>GST{has(voucher.gst_rate) ? ` ${voucher.gst_rate}%` : ''}</span><b>{tax !== null ? rupees(tax) : '—'}</b></div>
                                    <div className="is-total"><span>Gross</span><b>{has(gross) ? rupees(gross) : '—'}</b></div>
                                </div>
                            </Section>

                            {(has(voucher.project_code) || has(voucher.project_name) || has(voucher.project_amount)) && (
                                <Section title="Project">
                                    <dl className="cd-grid">
                                        {has(voucher.project_code) && <Field label="Project code">{voucher.project_code}</Field>}
                                        {has(voucher.project_name) && <Field label="Project name">{voucher.project_name}</Field>}
                                        {has(voucher.project_amount) && <Field label="Project amount">{rupees(voucher.project_amount)}</Field>}
                                    </dl>
                                </Section>
                            )}
                        </div>
                    )}

                    {tab === 'items' && (
                        <div className="cd-pane" key="items">
                            {materials.length === 0 ? (
                                <EmptyState icon="box" title="No items listed" hint="This claim has no project or material lines." compact />
                            ) : (
                                <>
                                    <div className="cd-table-wrap">
                                        <table className="cd-table">
                                            <thead>
                                                <tr>
                                                    <th className="cd-num">#</th>
                                                    <th>Description</th>
                                                    <th className="cd-r">Qty</th>
                                                    <th className="cd-r">Amount</th>
                                                    {anyProject && <th>Project</th>}
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {materials.map((m, i) => (
                                                    <tr key={m.id ?? i}>
                                                        <td className="cd-num">{i + 1}</td>
                                                        <td className="cd-desc">{m.description_of_material || '—'}</td>
                                                        <td className="cd-r">{m.quantity ?? '—'}</td>
                                                        <td className="cd-r">{has(m.amount) ? rupees(m.amount) : '—'}</td>
                                                        {anyProject && <td>{[m.project_code, m.project_name].filter(Boolean).join(' · ') || '—'}</td>}
                                                    </tr>
                                                ))}
                                            </tbody>
                                            <tfoot>
                                                <tr>
                                                    <td colSpan={anyProject ? 3 : 3} className="cd-r">Total</td>
                                                    <td className="cd-r">{rupees(allocated)}</td>
                                                    {anyProject && <td />}
                                                </tr>
                                            </tfoot>
                                        </table>
                                    </div>
                                    <AllocationMeter allocated={allocated} basic={Number.isFinite(basic) ? basic : 0} />
                                </>
                            )}
                        </div>
                    )}

                    {tab === 'approvals' && (
                        <div className="cd-pane" key="approvals">
                            {voucher.status === 'recalled' && voucher.recalled_at && (
                                <div className="cd-banner is-orange"><b>Recalled</b> by {voucher.recalled_by || '—'} on {formatDay(voucher.recalled_at)}{voucher.recall_reason ? ` — ${voucher.recall_reason}` : ''}</div>
                            )}
                            {voucher.status === 'info_requested' && (
                                <div className="cd-banner is-amber"><b>{voucher.info_request_by || 'The approver'} asked for more information</b>{voucher.info_request_note ? `: ${voucher.info_request_note}` : ''}</div>
                            )}

                            <Section title="Timeline">
                                <ol className="cd-timeline">
                                    <li className="is-done">
                                        <b>Submitted</b>
                                        <span>{voucher.claimed_by || voucher.user_name || '—'} · {voucher.created_at ? dt(voucher.created_at) : '—'}</span>
                                    </li>
                                    {voucher.recalled_at && voucher.status !== 'recalled' && (
                                        <li className="is-warn">
                                            <b>Recalled</b>
                                            <span>{voucher.recalled_by || '—'} · {dt(voucher.recalled_at)}</span>
                                            {voucher.recall_reason && <p>{voucher.recall_reason}</p>}
                                        </li>
                                    )}
                                    {[
                                        ['Manager', voucher.approver1_name, voucher.approver1_status, voucher.approver1_date, voucher.approver1_remark],
                                        ['Final approver', voucher.approver2_name, voucher.approver2_status, voucher.approver2_date, voucher.approver2_remark],
                                    ].map(([label, name, status, at, remark]) => (
                                        <li key={label} className={status === 'approved' ? 'is-done' : status === 'rejected' ? 'is-bad' : ''}>
                                            <b>{label}{name ? ` · ${name}` : ''}</b>
                                            <span>{status === 'approved' ? `Approved${at ? ` · ${dt(at)}` : ''}` : status === 'rejected' ? `Rejected${at ? ` · ${dt(at)}` : ''}` : 'Waiting'}</span>
                                            {remark && <p>“{remark}”</p>}
                                        </li>
                                    ))}
                                    <li className={ackKey === 'received' ? 'is-done' : ackKey === 'issue_raised' ? 'is-bad' : ''}>
                                        <b>Buyer{voucher.buyer_name ? ` · ${voucher.buyer_name}` : ''}</b>
                                        <span>
                                            {buyerAck.label}
                                            {voucher.buyer_ack_at ? ` · ${dt(voucher.buyer_ack_at)}` : ''}
                                            {(voucher.buyer_ack_by_name || voucher.buyer_ack_by) ? ` · ${voucher.buyer_ack_by_name || voucher.buyer_ack_by}` : ''}
                                        </span>
                                    </li>
                                </ol>
                            </Section>

                            {voucher.buyer_ack_note && (
                                <div className="cd-banner is-red"><b>Issue reported by the buyer</b><div>{voucher.buyer_ack_note}</div></div>
                            )}
                            {ackKey === 'pending' && voucher.prior_buyer_ack_note && (
                                <div className="cd-banner is-amber"><b>Issue the buyer raised before this was corrected</b><div>{voucher.prior_buyer_ack_note}</div></div>
                            )}

                            {corrections.length > 0 && (
                                <Section title={`Corrections made${voucher.last_corrected_by ? ` by ${voucher.last_corrected_by}` : ''}${voucher.last_corrected_at ? ` · ${formatDay(voucher.last_corrected_at)}` : ''}`}>
                                    <div className="cd-table-wrap">
                                        <table className="cd-table">
                                            <thead><tr><th>Field</th><th>Was</th><th>Now</th></tr></thead>
                                            <tbody>
                                                {corrections.map((c) => (
                                                    <tr key={c.label}>
                                                        <td><b>{c.label}</b></td>
                                                        <td className="cd-was">{c.from}</td>
                                                        <td className="cd-now">{c.to}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </Section>
                            )}
                        </div>
                    )}

                    {tab === 'file' && (
                        <div className="cd-pane" key="file">
                            <InvoiceFile voucher={voucher} />
                        </div>
                    )}
                </div>
            </aside>
        </div>
    );
};

export default ClaimDrawer;

// Shared with the approver's review dialog (components/ApprovalReview.jsx), so both read the same way.
export { Progress as ClaimProgress, Field as ClaimField, Section as ClaimSection, CopyValue };

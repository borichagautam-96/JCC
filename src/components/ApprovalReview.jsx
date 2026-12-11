import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, Info, Loader2, Maximize2, Paperclip, X, CircleCheck, CircleX } from 'lucide-react';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import { ClaimProgress, ClaimField, ClaimSection, CopyValue } from './ClaimDrawer';
import { AllocationMeter } from './ClaimFormParts';
import DownloadButton from './DownloadButton';
import ClaimChanges from './ClaimChanges';
import { claimRound } from '../utils/claimRound';
import { attachmentName } from '../utils/attachmentName';
import { daysSince, formatDay } from '../utils/datetime';

// The approver's review dialog: everything needed to decide on a claim, and the decision, in one place.
//
//   header (pinned)  claim number + status + how long it has waited, supplier, the gross amount, progress
//   body             left: the answer or what changed (a returned claim), details, amounts, PO budget, items
//                    right: the attached document
//   footer (pinned)  the remark, and Cancel / Request info / Reject / Approve
//
// It only shows the claim and hands the decision back through callbacks, so the approval rules (what
// Approve, Reject and Request info actually do) stay in CoordinatorPage where they always were.
// A remark is REQUIRED to reject and OPTIONAL to approve; the Reject button says so until one is typed.

const rupees = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const has = (v) => v != null && String(v).trim() !== '';
const REASONS = ['Wrong amount', 'Missing or wrong invoice', 'Wrong PO or project', 'Duplicate claim'];
const STATUS = {
    pending_approval_1: 'Pending manager approval',
    pending_approval_2: 'Pending final approval',
    info_requested: 'Info requested',
};

const ApprovalReview = ({ voucher, pdfUrl, remark, setRemark, busy, onClose, onFullscreen, onRequestInfo, onReject, onApprove }) => {
    const { getToken } = useAuth();
    const [detail, setDetail] = useState(null);
    const [detailDone, setDetailDone] = useState(false);   // false while the full claim is still loading (shows placeholders)
    const [po, setPo] = useState(null);
    const [copied, setCopied] = useState(false);

    // The list row has the headline fields; the full claim adds items, the earlier approver's remark, etc.
    useEffect(() => {
        let alive = true;
        setDetail(null);
        setDetailDone(false);
        (async () => {
            try {
                const res = await fetch(`/api/jcc/vouchers/${voucher.id}`, { headers: { Authorization: `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() } });
                if (res.ok && alive) setDetail(await res.json());
            } catch { /* the headline fields are enough */ }
            if (alive) setDetailDone(true);
        })();
        return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [voucher.id]);

    // How much of the PO this claim is drawing on (the same figures as the dashboard's PO tab).
    useEffect(() => {
        let alive = true;
        setPo(null);
        if (!voucher.po_number) return undefined;
        (async () => {
            try {
                const res = await fetch('/api/dashboard/po-budget', { headers: { Authorization: `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() } });
                if (!res.ok) return;
                const rows = await res.json();
                const row = Array.isArray(rows) ? rows.find((p) => String(p.poNumber) === String(voucher.po_number)) : null;
                if (row && alive) setPo(row);
            } catch { /* no budget line */ }
        })();
        return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [voucher.po_number]);

    const v = useMemo(() => ({ ...voucher, ...(detail || {}) }), [voucher, detail]);
    const id = v.jcc_number || `JCC${String(v.id).padStart(4, '0')}`;
    const gross = v.gross_amount ?? v.basic_amount;
    const basic = Number(v.basic_amount);
    const tax = has(v.gross_amount) && has(v.basic_amount) ? Number(v.gross_amount) - basic : null;
    const materials = detail?.materials || [];
    const allocated = materials.reduce((n, m) => n + (Number.parseFloat(m.amount) || 0), 0);
    const level = v.status === 'pending_approval_1' ? 1 : v.status === 'pending_approval_2' ? 2 : 0;
    const since = level === 2 ? (v.approver1_date || v.created_at) : v.created_at;
    const waited = level ? daysSince(since) : null;
    const waitTone = waited >= 14 ? ' is-late' : waited >= 7 ? ' is-stale' : '';
    const hasRemark = remark.trim() !== '';
    const poPct = po ? Math.min(100, Number(po.utilizationPercent) || 0) : 0;
    const poTone = po && (po.remainingAmount <= 0 ? 'red' : poPct >= 80 ? 'amber' : 'green');
    // A claim that came back: what was answered or changed, and a mark on each value that is new.
    const round = claimRound(v);
    const changed = (label) => (round?.changes?.some((c) => c.label === label) ? ' is-changed' : '');

    const copyId = async () => {
        try { await navigator.clipboard.writeText(id); } catch { return; }
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1300);
    };

    return (
        <div className="app-modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
            <div className="app-modal app-modal-lg ar-modal" role="dialog" aria-modal="true" aria-label={`Review claim ${id}`}>
                <header className="ar-head">
                    <div className="ar-head-top">
                        <div className="ar-title">
                            <span className="ar-eyebrow">Review claim</span>
                            <div className="ar-id-row">
                                <h2 className="ar-id">{id}</h2>
                                <button type="button" className="cd-icon-btn" onClick={copyId} title="Copy the claim number" aria-label={`Copy ${id}`}>
                                    {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                                </button>
                                <span className="vh-pill vh-pill--amber">{STATUS[v.status] || v.status}</span>
                                {waited !== null && <span className={`ar-wait${waitTone}`}>waiting {waited <= 0 ? 'since today' : waited === 1 ? '1 day' : `${waited} days`}</span>}
                            </div>
                        </div>
                        <button type="button" className="cd-icon-btn cd-close" onClick={onClose} disabled={busy} aria-label="Close" title="Close (Esc)"><X size={18} aria-hidden="true" /></button>
                    </div>

                    <div className="cd-hero">
                        <div className="cd-hero-main">
                            <div className="cd-supplier" title={v.supplier || undefined}>{v.supplier || '—'}</div>
                            <div className="cd-by">Requested by <b>{v.user_name || v.claimed_by || '—'}</b> · {formatDay(v.created_at)}</div>
                        </div>
                        {has(gross) && (
                            <div className={`cd-amount${changed('Amount (gross)')}`}>
                                <div className="cd-amount-num">{rupees(gross)}</div>
                                {tax !== null && tax > 0 && <div className="cd-amount-sub">{rupees(basic)} + {rupees(tax)} GST</div>}
                            </div>
                        )}
                    </div>

                    <ClaimProgress voucher={v} ackKey="pending" />
                </header>

                <div className="ar-body">
                    <div className="ar-main">
                        <ClaimChanges round={round} />
                        {Number(v.outdoor_duty) === 1 && (
                            <div className="cd-banner is-amber"><b>Backdated: outdoor / field duty</b>
                                <div>Duty period {formatDay(v.outdoor_from)} → {formatDay(v.outdoor_to)}{v.outdoor_remark ? ` · ${v.outdoor_remark}` : ''}</div>
                            </div>
                        )}
                        {level === 2 && v.approver1_status === 'approved' && (
                            <div className="cd-banner is-green"><b>Manager {v.approver1_name || ''} approved</b>{v.approver1_date ? ` on ${formatDay(v.approver1_date)}` : ''}{v.approver1_remark ? <div>“{v.approver1_remark}”</div> : null}</div>
                        )}
                        {v.status === 'info_requested' && (
                            <div className="cd-banner is-amber"><b>Waiting for the claimant to answer</b>{v.info_request_note ? <div>“{v.info_request_note}”</div> : null}</div>
                        )}

                        <ClaimSection title="Details">
                            <dl className="cd-grid">
                                {has(v.invoice_number) && <ClaimField label="Invoice no." className={changed('Invoice number')}><CopyValue value={v.invoice_number} label="invoice number" /></ClaimField>}
                                {has(v.invoice_date) && <ClaimField label="Invoice date">{formatDay(v.invoice_date)}</ClaimField>}
                                {has(v.po_number) && <ClaimField label="PO number" className={changed('PO number')}><CopyValue value={v.po_number} label="PO number" /></ClaimField>}
                                {has(v.department) && <ClaimField label="Department">{[v.department, v.department_code].filter(Boolean).join(' · ')}</ClaimField>}
                                {has(v.nature_of_expenses) && <ClaimField label="Nature of expense">{v.nature_of_expenses}</ClaimField>}
                                {has(v.expense_booking_location) && <ClaimField label="Booking location">{v.expense_booking_location}</ClaimField>}
                                {has(v.buyer_name) && <ClaimField label="Buyer">{v.buyer_name}</ClaimField>}
                                {has(v.project_code) && <ClaimField label="Project" className={changed('Project code')}>{[v.project_code, v.project_name].filter(Boolean).join(' · ')}</ClaimField>}
                            </dl>
                            {has(v.description) && <p className={`cd-purpose${changed('Description')}`}><span>Purpose</span>{v.description}</p>}
                        </ClaimSection>

                        <ClaimSection title="Amounts">
                            <div className="cd-money">
                                <div className={changed('Amount (basic)').trim()}><span>Basic</span><b>{has(v.basic_amount) ? rupees(v.basic_amount) : '—'}</b></div>
                                <div><span>GST{has(v.gst_rate) ? ` ${v.gst_rate}%` : ''}</span><b>{tax !== null ? rupees(tax) : '—'}</b></div>
                                <div className={`is-total${changed('Amount (gross)')}`}><span>Gross</span><b>{has(gross) ? rupees(gross) : '—'}</b></div>
                            </div>
                            {po && (
                                <div className={`ar-po is-${poTone}`}>
                                    <div className="ar-po-row">
                                        <span><b>PO {po.poNumber}</b>{po.vendorName ? ` · ${po.vendorName}` : ''}</span>
                                        <span>{po.remainingAmount <= 0 ? 'Budget fully used' : `${rupees(po.remainingAmount)} left of ${rupees(po.totalAmount)}`}</span>
                                    </div>
                                    <div className="ar-po-track" aria-hidden="true"><i style={{ transform: `scaleX(${poPct / 100})` }} /></div>
                                    <div className="ar-po-note">{Math.round(poPct)}% of the PO budget is committed, including this claim.</div>
                                </div>
                            )}
                        </ClaimSection>

                        {/* While the full claim loads, the items section holds its place so nothing jumps when it arrives. */}
                        {!detailDone && (
                            <ClaimSection title="Items">
                                <div className="ar-skel" role="status" aria-label="Loading items">
                                    {[78, 92, 64].map((w, i) => <div key={i} className="dx-skel" style={{ width: `${w}%`, height: '0.95rem', '--i': i }} />)}
                                </div>
                            </ClaimSection>
                        )}

                        {materials.length > 0 && (
                            <ClaimSection title={`Items (${materials.length})`}>
                                <div className="cd-table-wrap">
                                    <table className="cd-table">
                                        <thead><tr><th className="cd-num">#</th><th>Description</th><th className="cd-r">Qty</th><th className="cd-r">Amount</th></tr></thead>
                                        <tbody>
                                            {materials.map((m, i) => (
                                                <tr key={m.id ?? i}>
                                                    <td className="cd-num">{i + 1}</td>
                                                    <td className="cd-desc">{m.description_of_material || '—'}</td>
                                                    <td className="cd-r">{m.quantity ?? '—'}</td>
                                                    <td className="cd-r">{has(m.amount) ? rupees(m.amount) : '—'}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                        <tfoot><tr><td colSpan={3} className="cd-r">Total</td><td className="cd-r">{rupees(allocated)}</td></tr></tfoot>
                                    </table>
                                </div>
                                <AllocationMeter allocated={allocated} basic={Number.isFinite(basic) ? basic : 0} />
                            </ClaimSection>
                        )}
                    </div>

                    <aside className="ar-doc" aria-label="Attached document">
                        <h3 className={`ar-doc-title${changed('Supplier invoice')}`}><Paperclip size={15} aria-hidden="true" /> Attached document</h3>
                        {v.attachment_path ? (
                            <div className="ar-doc-box">
                                {/\.(jpg|jpeg|png)$/i.test(v.attachment_path)
                                    ? <img className="ar-doc-view" src={pdfUrl || ''} alt="Claim attachment" />
                                    : <embed className="ar-doc-view" src={pdfUrl || ''} type="application/pdf" />}
                                <div className="ar-doc-bar">
                                    <button type="button" className="cd-btn" onClick={onFullscreen} disabled={!pdfUrl}><Maximize2 size={15} aria-hidden="true" /> Full screen</button>
                                    <DownloadButton className="cd-btn" href={pdfUrl} disabled={!pdfUrl} fileName={attachmentName(id, v.attachment_path)} tag={id}><Download size={15} aria-hidden="true" /> Download</DownloadButton>
                                </div>
                            </div>
                        ) : (
                            <div className="ar-doc-empty">No attachment on this claim.</div>
                        )}
                    </aside>
                </div>

                <footer className="ar-foot">
                    <div className="ar-remark-head">
                        <label htmlFor="ar-remark">Remark <span>required to reject · optional to approve</span></label>
                        <div className="ar-chips" role="group" aria-label="Quick reasons for rejecting">
                            {REASONS.map((r) => (
                                <button key={r} type="button" className={`ar-chip${remark === r ? ' is-on' : ''}`} onClick={() => setRemark(r)} disabled={busy}>{r}</button>
                            ))}
                        </div>
                    </div>
                    <textarea
                        id="ar-remark"
                        className="ar-textarea"
                        rows={2}
                        value={remark}
                        onChange={(e) => setRemark(e.target.value)}
                        placeholder="Add a remark for the claimant…"
                        disabled={busy}
                    />
                    <div className="ar-actions">
                        <button type="button" className="ar-btn ar-cancel" onClick={onClose} disabled={busy}>Cancel</button>
                        <span className="ar-next">
                            {level === 1
                                ? `After you approve, it goes to ${v.approver2_name || 'the final approver'}.`
                                : level === 2 ? 'Final approval: the claim is then fully approved.' : ''}
                        </span>
                        <button type="button" className="ar-btn ar-info" onClick={onRequestInfo} disabled={busy} title="Send it back with a question, without rejecting">
                            <Info size={15} aria-hidden="true" /> Request info
                        </button>
                        <button type="button" className="ar-btn ar-reject" onClick={onReject} disabled={busy || !hasRemark} title={hasRemark ? 'Reject this claim' : 'Add a remark to reject'}>
                            <CircleX size={15} aria-hidden="true" /> Reject
                        </button>
                        <button type="button" className="ar-btn ar-approve" onClick={onApprove} disabled={busy}>
                            {busy ? <Loader2 size={15} className="cd-spin" aria-hidden="true" /> : <CircleCheck size={15} aria-hidden="true" />} {busy ? 'Working…' : 'Approve claim'}
                        </button>
                    </div>
                </footer>
            </div>
        </div>
    );
};

export default ApprovalReview;

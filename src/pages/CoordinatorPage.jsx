import React, { useState, useEffect, useRef } from 'react';
import { ShieldCheck } from 'lucide-react';
import ApprovalReview from '../components/ApprovalReview';
import DownloadButton from '../components/DownloadButton';
import { attachmentName } from '../utils/attachmentName';
import { DecisionStamp } from '../components/DecisionOverlays';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import { useDialog } from '../components/DialogProvider';
import { formatDate } from '../utils/datetime';
import Select from '../components/Select';

const CoordinatorPage = () => {
    const [invoices, setInvoices] = useState([]);
    const [vouchers, setVouchers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [selectedInvoice, setSelectedInvoice] = useState(null);
    const [selectedVoucher, setSelectedVoucher] = useState(null); // For viewing voucher details
    const [voucherRemark, setVoucherRemark] = useState(''); // Remark for approval/rejection
    const [pdfUrl, setPdfUrl] = useState(null); // For displaying PDF with auth
    const [pdfFullScreen, setPdfFullScreen] = useState(false); // Full-screen document viewer
    const [infoModal, setInfoModal] = useState(null); // Request-info modal { id, jccId }
    const [infoNote, setInfoNote] = useState('');
    const [isApproving, setIsApproving] = useState(false); // Guard against double-click / concurrent requests
    const [selectedIds, setSelectedIds] = useState([]); // Bulk selection of pending claims
    const [bulkBusy, setBulkBusy] = useState(false);
    // Presentational only — which card is mid-request, and the last success
    // confirmation. Neither is read by any approval logic.
    const [approvingId, setApprovingId] = useState(null);
    const [approvedLabel, setApprovedLabel] = useState(null);
    // The approved seal / rejected stamp card shown after a decision lands (see DecisionOverlays).
    const [decision, setDecision] = useState(null);
    const showDecision = (config) => new Promise((resolve) => setDecision({ ...config, resolve }));
    const [jccData, setJccData] = useState({
        description: '',
        category: '',
        approvedAmount: '',
    });
    const { getToken, user } = useAuth();
    const dialog = useDialog();

    // ── Bulk selection helpers ───────────────────────────────────────────────
    const toggleSelect = (id) => {
        setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
    };
    const toggleSelectAll = () => {
        setSelectedIds(prev => prev.length === vouchers.length ? [] : vouchers.map(v => v.id));
    };

const amountOf = (v) => `₹${(Number.parseFloat(v?.gross_amount || v?.basic_amount || 0) || 0).toLocaleString('en-IN')}`;

    // What an approver is told before approving: which claim, and what happens next.
    const askApprove = (voucher, label, { comment = true } = {}) => dialog.ask({
        tone: 'success',
        icon: 'check',
        title: 'Approve claim',
        message: 'Approve this claim?',
        summary: { title: label, subtitle: voucher?.supplier, meta: amountOf(voucher) },
        note: voucher?.status === 'pending_approval_1'
            ? `After you approve, it goes to ${voucher?.approver2_name || 'the final approver'} for final approval.`
            : 'This is the final approval: the claim is then fully approved and the buyer is notified.',
        ...(comment ? { reasonLabel: 'Comment', reasonPlaceholder: 'Add a comment for the claimant (optional)…' } : {}),
        confirmLabel: 'Approve claim',
    });

    // Rejecting needs a reason the claimant will see. One popup, one or many claims.
    const askReject = async (target) => {
        const bulk = target.mode === 'bulk';
        const count = bulk ? target.ids.length : 1;
        const answer = await dialog.ask({
            tone: 'danger',
            icon: 'x',
            title: bulk ? `Reject ${count} claims` : 'Reject claim',
            message: bulk ? 'Give one reason for all of them. Each claimant will see it.' : 'Give a reason. The claimant will see it and can correct and resubmit.',
            summary: bulk
                ? { title: `${count} claims selected` }
                : { title: target.label, subtitle: target.voucher?.supplier, meta: amountOf(target.voucher) },
            reasons: ['Wrong amount', 'Missing or wrong invoice', 'Wrong PO or project', 'Duplicate claim', 'Other'],
            reasonLabel: 'Reason',
            reasonRequired: true,
            reasonPlaceholder: "e.g. Amount doesn't match the invoice…",
            confirmLabel: bulk ? `Reject ${count} claims` : 'Reject claim',
        });
        if (!answer) return;
        if (!bulk) { handleRejectVoucher(target.id, answer.reason); return; }
        setBulkBusy(true);
        try {
            const res = await fetch(`/api/jcc/bulk-reject`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() },
                body: JSON.stringify({ ids: target.ids, remark: answer.reason }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Bulk reject failed');
            setSelectedIds([]);
            await dialog.alert(data.message || `Rejected ${count} claim(s).`);
            fetchPendingData();
        } catch (err) {
            console.error('Bulk reject error:', err);
            await dialog.alert(err.message || 'Failed to bulk reject.');
        } finally {
            setBulkBusy(false);
        }
    };

    const runBulk = async (mode /* 'approve' | 'reject' */) => {
        if (selectedIds.length === 0) return;
        if (mode === 'reject') {
            await askReject({ mode: 'bulk', ids: [...selectedIds] });
            return;
        }
        const ok = await dialog.ask({
            tone: 'success',
            icon: 'check',
            title: 'Approve claims',
            message: 'Approve all the selected claims?',
            summary: { title: `${selectedIds.length} claim${selectedIds.length === 1 ? '' : 's'} selected` },
            note: 'Each one moves on to its next step, or is fully approved if you are its final approver.',
            confirmLabel: `Approve ${selectedIds.length} claim${selectedIds.length === 1 ? '' : 's'}`,
        });
        if (!ok) return;
        setBulkBusy(true);
        try {
            const res = await fetch(`/api/jcc/bulk-approve`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() },
                body: JSON.stringify({ ids: selectedIds, remark: 'Bulk approved' }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Bulk approve failed');
            setSelectedIds([]);
            await dialog.alert(data.message || `Approved ${selectedIds.length} claim(s).`);
            fetchPendingData();
        } catch (err) {
            console.error('Bulk approve error:', err);
            await dialog.alert(err.message || 'Failed to bulk approve.');
        } finally {
            setBulkBusy(false);
        }
    };

    useEffect(() => {
        fetchPendingData();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Fetch PDF with authentication
    const fetchPdfUrl = async (voucherId) => {
        try {
            const response = await fetch(`/api/jcc/voucher-file/${voucherId}`, {
                headers: {
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
            });

            if (response.ok) {
                const blob = await response.blob();
                const url = URL.createObjectURL(blob);
                setPdfUrl(url);
            }
        } catch (error) {
            console.error('Error fetching PDF:', error);
        }
    };

    // Cleanup PDF URL when modal closes
    const closeVoucherModal = () => {
        setSelectedVoucher(null);
        setVoucherRemark('');
        setPdfFullScreen(false);
        if (pdfUrl) {
            URL.revokeObjectURL(pdfUrl);
            setPdfUrl(null);
        }
    };

    const fetchPendingData = async () => {
        try {
            // Fetch pending invoices
            const invoicesResponse = await fetch('/api/invoices/pending', {
                headers: {
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
            });
            const invoicesData = await invoicesResponse.json();
            setInvoices(invoicesData);

            // ── Fetch vouchers ────────────────────────────────────────────────
            // For managers and final_approvers use the dedicated server-side
            // /my-approvals endpoint which filters by assigned approver name at
            // the DB level (reliable LOWER(TRIM()) matching).
            // For coordinators/admins fetch all vouchers and show pending ones.
            let filteredVouchers;

            if (user?.role === 'manager' || user?.role === 'final_approver') {
                const approvalsResponse = await fetch('/api/jcc/my-approvals', {
                    headers: {
                        'Authorization': `Bearer ${getToken()}`,
                        'X-Device-ID': getDeviceId(),
                    },
                });
                filteredVouchers = approvalsResponse.ok ? await approvalsResponse.json() : [];
                console.log('My approvals (server-filtered):', filteredVouchers);
            } else {
                // For coordinators/admins: show all pending vouchers
                const vouchersResponse = await fetch('/api/jcc/vouchers', {
                    headers: {
                        'Authorization': `Bearer ${getToken()}`,
                        'X-Device-ID': getDeviceId(),
                    },
                });
                const vouchersData = vouchersResponse.ok ? await vouchersResponse.json() : [];
                filteredVouchers = vouchersData.filter(v =>
                    v.status === 'pending_approval_1' ||
                    v.status === 'pending_approval_2' ||
                    v.status === 'pending'
                );
            }

            setVouchers(filteredVouchers);
        } catch (error) {
            console.error('Error fetching data:', error);
        } finally {
            setLoading(false);
        }
    };


    const handleVerifyInvoice = async (invoiceId) => {
        try {
            const response = await fetch(`/api/jcc/verify/${invoiceId}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
                body: JSON.stringify(jccData),
            });

            if (response.ok) {
                await dialog.alert('Invoice verified and JCC entry created successfully!');
                setSelectedInvoice(null);
                setJccData({ description: '', category: '', approvedAmount: '' });
                fetchPendingData();
            }
        } catch (error) {
            console.error('Error verifying invoice:', error);
            await dialog.alert('Failed to verify invoice');
        }
    };

    const handleReject = async (invoiceId) => {
        const confirmed = await dialog.confirm('Are you sure you want to reject this invoice?', { title: 'Reject invoice', confirmLabel: 'Reject invoice' });
        if (!confirmed) return;

        try {
            const response = await fetch(`/api/invoices/${invoiceId}/reject`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
            });

            if (response.ok) {
                await dialog.alert('Invoice rejected');
                fetchPendingData();
            }
        } catch (error) {
            console.error('Error rejecting invoice:', error);
        }
    };

    // Confirms the approval landed and says what happens next. An approver who sees
    // a row vanish has no way to tell a success from a silent failure.
    const showApprovedDialog = async (label, result) => {
        const finished = result?.level === 2;
        await showDecision({
            kind: 'approved',
            level: finished ? 2 : 1,
            claim: label,
            heading: finished ? 'Fully approved' : 'Approved',
            lines: finished
                ? ['The claimant and the buyer have been notified, and the JCC PDF has been sent to the buyer.']
                : [`It has moved to ${result?.nextApprover || 'the final approver'} for final approval.`],
        });
    };

    const handleApproveVoucher = async (voucherId, remarkOverride) => {
        if (isApproving) return;
        setIsApproving(true);
        const remarkToSend = remarkOverride !== undefined ? remarkOverride : voucherRemark;

        try {
            // Always fetch the very latest status from DB before acting
            const freshResponse = await fetch(`/api/jcc/vouchers/${voucherId}`, {
                headers: {
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
            });

            let liveVoucher = vouchers.find(v => v.id === voucherId);
            if (freshResponse.ok) {
                liveVoucher = await freshResponse.json();
            }

            // Determine endpoint by live status
            let endpoint;
            if (liveVoucher?.status === 'pending_approval_1') {
                endpoint = `/api/jcc/approve-level-1/${voucherId}`;
            } else if (liveVoucher?.status === 'pending_approval_2') {
                endpoint = `/api/jcc/approve-level-2/${voucherId}`;
            } else {
                setIsApproving(false);
                await dialog.alert(`Cannot approve: claim is already "${liveVoucher?.status || 'unknown'}". Please refresh.`);
                return;
            }

            const response = await fetch(endpoint, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
                body: JSON.stringify({ remark: remarkToSend }),
            });

            // ALWAYS reset guard first so UI never gets stuck
            setIsApproving(false);

            if (response.ok) {
                // Close modal and refresh list immediately — no blocking dialog
                setVouchers(prev => prev.filter(v => v.id !== voucherId));
                closeVoucherModal();
                fetchPendingData();
                // Which level was approved decides what happens next, so the caller
                // can tell the approver whether it moved on or is finished.
                return {
                    ok: true,
                    level: liveVoucher?.status === 'pending_approval_1' ? 1 : 2,
                    nextApprover: liveVoucher?.approver2_name || null,
                };
            }

            let errMsg = 'Failed to approve claim';
            try { const d = await response.json(); errMsg = d.error || errMsg; } catch (_) {}
            await dialog.alert(errMsg);
            return { ok: false };
        } catch (error) {
            console.error('Error approving claim:', error);
            setIsApproving(false);
            await dialog.alert('Failed to approve claim: ' + (error?.message || 'Network error'));
            return { ok: false };
        }
    };

    const handleRejectVoucher = async (voucherId, remarkOverride) => {
        const remarkToSend = remarkOverride !== undefined ? remarkOverride : voucherRemark;
        if (!String(remarkToSend).trim()) {
            await dialog.alert('Please provide a remark for rejection');
            return;
        }

        if (isApproving) return;
        setIsApproving(true);

        try {
            const freshResponse = await fetch(`/api/jcc/vouchers/${voucherId}`, {
                headers: {
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
            });

            let liveVoucher = vouchers.find(v => v.id === voucherId);
            if (freshResponse.ok) {
                liveVoucher = await freshResponse.json();
            }

            let endpoint;
            if (liveVoucher?.status === 'pending_approval_1') {
                endpoint = `/api/jcc/reject-level-1/${voucherId}`;
            } else if (liveVoucher?.status === 'pending_approval_2') {
                endpoint = `/api/jcc/reject-level-2/${voucherId}`;
            } else {
                setIsApproving(false);
                await dialog.alert(`Cannot reject: claim is already "${liveVoucher?.status || 'unknown'}". Please refresh.`);
                return;
            }

            const response = await fetch(endpoint, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
                body: JSON.stringify({ remark: remarkToSend }),
            });

            // ALWAYS reset guard first
            setIsApproving(false);

            if (response.ok) {
                // Close modal and refresh immediately; the stamp plays over the list and nothing waits for it
                setVouchers(prev => prev.filter(v => v.id !== voucherId));
                closeVoucherModal();
                fetchPendingData();
                showDecision({
                    kind: 'rejected',
                    claim: liveVoucher?.jcc_number || `JCC${String(voucherId).padStart(4, '0')}`,
                    heading: 'Rejected',
                    lines: ['The claimant has been told why, and can correct the claim and resubmit it.'],
                });
            } else {
                let errMsg = 'Failed to reject claim';
                try { const d = await response.json(); errMsg = d.error || errMsg; } catch (_) {}
                await dialog.alert(errMsg);
            }
        } catch (error) {
            console.error('Error rejecting claim:', error);
            setIsApproving(false);
            await dialog.alert('Failed to reject claim: ' + (error?.message || 'Network error'));
        }
    };

    // Request more info (soft-return) — sends the claim back with a question,
    // WITHOUT rejecting. The claim is preserved and returns to this approver.
    // Open the styled "Request Info" modal (replaces the native window.prompt)
    const handleRequestInfo = (voucherId) => {
        const v = vouchers.find(x => x.id === voucherId) || selectedVoucher;
        const jccId = v ? (v.jcc_number || `JCC${String(v.id).padStart(4, '0')}`) : `#${voucherId}`;
        setInfoNote('');
        setInfoModal({ id: voucherId, jccId });
    };

    const submitInfoRequest = async () => {
        if (!infoModal) return;
        if (!String(infoNote).trim()) { await dialog.alert('Please enter a note describing what you need.'); return; }
        if (isApproving) return;
        setIsApproving(true);
        try {
            const res = await fetch(`/api/jcc/request-info/${infoModal.id}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() },
                body: JSON.stringify({ note: infoNote }),
            });
            const data = await res.json();
            setIsApproving(false);
            if (!res.ok) throw new Error(data.error || 'Failed to request info');
            setVouchers(prev => prev.filter(v => v.id !== infoModal.id));
            setInfoModal(null);
            closeVoucherModal();
            fetchPendingData();
            await dialog.alert(data.message || 'Sent back to the claimant for more info.');
        } catch (error) {
            setIsApproving(false);
            await dialog.alert(error.message || 'Failed to request info.');
        }
    };

    if (loading) {
        return (
            <div className="container" style={{ paddingTop: 'var(--spacing-2xl)', paddingBottom: 'var(--spacing-2xl)' }}>
                <div className="pa-skel-header" />
                <div className="card-grid">
                    {[0, 1, 2, 3].map((n) => (
                        <div key={n} className="pa-skel-card" style={{ '--pa-i': n }}>
                            <div className="pa-skel pa-skel-title" />
                            <div className="pa-skel pa-skel-pill" />
                            <div className="pa-skel pa-skel-row" />
                            <div className="pa-skel pa-skel-row" />
                            <div className="pa-skel pa-skel-row" />
                            <div className="pa-skel pa-skel-row short" />
                            <div className="pa-skel pa-skel-btn" />
                            <div className="pa-skel-actions">
                                <div className="pa-skel pa-skel-chip" />
                                <div className="pa-skel pa-skel-chip" />
                                <div className="pa-skel pa-skel-chip" />
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        );
    }


    return (
        <div className="container" style={{ paddingTop: 'var(--spacing-2xl)', paddingBottom: 'var(--spacing-2xl)' }}>
            <div className="fade-in">
                <header className="pa-hero">
                    <span className="pa-hero-icon" aria-hidden="true"><ShieldCheck size={24} /></span>
                    <div>
                        <h1 className="pa-hero-title">
                            {user?.role === 'manager' || user?.role === 'final_approver' ? 'Approval Dashboard' : 'Verify Invoices & Approve Claims'}
                        </h1>
                        <p className="pa-hero-sub">
                            {user?.role === 'manager' || user?.role === 'final_approver'
                                ? 'Review and approve pending claim requests assigned to you'
                                : 'Review OCR-extracted invoice data and approve pending claim requests'}
                        </p>
                    </div>
                </header>

                {/* Success confirmation — purely presentational; the approval
                    itself is handled entirely by handleApproveVoucher. */}
                {approvedLabel && (
                    <div className="pa-toast" role="status" aria-live="polite">
                        <svg className="pa-toast-icon" viewBox="0 0 24 24" width="22" height="22" fill="none"
                             stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <circle className="pa-toast-circle" cx="12" cy="12" r="10" />
                            <path className="pa-toast-check" d="M8 12l2.5 2.5L16 9" />
                        </svg>
                        <span><strong>{approvedLabel}</strong> approved</span>
                    </div>
                )}

                {/* Pending Claims Section */}
                {vouchers.length > 0 && (
                    <>
                        <h2 className="pa-section-title">
                            Pending Claims <span className="pa-count">{vouchers.length}</span>
                        </h2>

                        {/* Bulk action bar — select several claims and approve/reject in one go */}
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px', marginBottom: '1rem', padding: '10px 14px', background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: '10px' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', margin: 0, fontSize: '0.9rem', color: 'var(--text-body)' }}>
                                <input
                                    type="checkbox"
                                    checked={selectedIds.length > 0 && selectedIds.length === vouchers.length}
                                    onChange={toggleSelectAll}
                                    className="pa-check" style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                                />
                                Select all
                            </label>
                            <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>{selectedIds.length} selected</span>
                            <div style={{ flex: 1 }} />
                            <button
                                type="button"
                                className="btn pa-bulk pa-bulk-approve"
                                disabled={selectedIds.length === 0 || bulkBusy}
                                onClick={() => runBulk('approve')}
                            >
                                {bulkBusy ? 'Working…' : `✓ Approve selected (${selectedIds.length})`}
                            </button>
                            <button
                                type="button"
                                className="btn pa-bulk pa-bulk-reject"
                                disabled={selectedIds.length === 0 || bulkBusy}
                                onClick={() => runBulk('reject')}
                            >
                                ✕ Reject selected
                            </button>
                        </div>

                        <div className="card-grid" style={{ marginBottom: '2rem' }}>
                            {vouchers.map((voucher, i) => (
                                <div key={voucher.id} className={`glass-card pa-card${approvingId === voucher.id ? ' is-working' : ''}`} style={{ '--pa-i': i, background: 'var(--surface)', border: selectedIds.includes(voucher.id) ? '2px solid #0066CC' : '1px solid #E0E0E0' }}>
                                    <div style={{ marginBottom: 'var(--spacing-md)' }}>
                                        <div className="flex items-center gap-sm" style={{ marginBottom: '8px' }}>
                                            <input
                                                type="checkbox"
                                                checked={selectedIds.includes(voucher.id)}
                                                onChange={() => toggleSelect(voucher.id)}
                                                className="pa-check" style={{ width: '16px', height: '16px', cursor: 'pointer', flexShrink: 0 }}
                                                title="Select for bulk action"
                                            />
                                            <h3 style={{ margin: 0, color: '#0066CC', fontSize: '1.1rem' }}>{voucher.jcc_number || `JCC${String(voucher.id).padStart(4, '0')}`}</h3>
                                        </div>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                            <span className="pa-badge" style={{ display: 'inline-flex', alignItems: 'center', padding: '3px 10px', borderRadius: '999px', fontSize: '0.7rem', fontWeight: 600, background: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A', whiteSpace: 'nowrap' }}>
                                                {voucher.status === 'pending_approval_1' ? 'Pending Manager' : 'Pending Final'}
                                            </span>
                                            {Number(voucher.outdoor_duty) === 1 && (
                                                <span style={{ display: 'inline-flex', alignItems: 'center', padding: '3px 10px', borderRadius: '999px', fontSize: '0.7rem', fontWeight: 600, background: '#FFF7ED', color: '#9A3412', border: '1px solid #FED7AA', whiteSpace: 'nowrap' }} title={voucher.outdoor_remark || 'Outdoor / field duty'}>
                                                    ⚠ Backdated
                                                </span>
                                            )}
                                        </div>
                                    </div>

                                    <div style={{ display: 'grid', gap: 'var(--spacing-sm)', marginBottom: 'var(--spacing-lg)' }}>
                                        <div className="flex justify-between pa-row">
                                            <span className="pa-label" style={{ color: 'var(--text-muted)' }}>Supplier:</span>
                                            <strong className="pa-value" style={{ color: 'var(--text-strong)' }}>{voucher.supplier}</strong>
                                        </div>
                                        <div className="flex justify-between pa-row">
                                            <span className="pa-label" style={{ color: 'var(--text-muted)' }}>Invoice No.:</span>
                                            <strong className="pa-value" style={{ color: 'var(--text-strong)' }}>{voucher.invoice_number}</strong>
                                        </div>
                                        <div className="flex justify-between pa-row">
                                            <span className="pa-label" style={{ color: 'var(--text-muted)' }}>Amount:</span>
                                            <strong className="pa-value pa-amount" style={{ color: '#0066CC', fontSize: '1.1rem' }}>₹{parseFloat(voucher.gross_amount || voucher.basic_amount || 0).toLocaleString()}</strong>
                                        </div>
                                        <div className="flex justify-between pa-row">
                                            <span className="pa-label" style={{ color: 'var(--text-muted)' }}>PO No.:</span>
                                            <strong className="pa-value" style={{ color: 'var(--text-strong)' }}>{voucher.po_number || 'N/A'}</strong>
                                        </div>
                                        <div className="flex justify-between pa-row">
                                            <span className="pa-label" style={{ color: 'var(--text-muted)' }}>Requested By:</span>
                                            <strong className="pa-value" style={{ color: 'var(--text-strong)' }}>{voucher.user_name}</strong>
                                        </div>
                                        <div className="flex justify-between pa-row">
                                            <span className="pa-label" style={{ color: 'var(--text-muted)' }}>Date:</span>
                                            <strong className="pa-value" style={{ color: 'var(--text-strong)' }}>{formatDate(voucher.created_at)}</strong>
                                        </div>
                                        {voucher.description && (
                                            <div>
                                                <span className="pa-label" style={{ color: 'var(--text-muted)' }}>Description:</span>
                                                <p style={{ margin: '4px 0 0 0', fontSize: '0.875rem', color: 'var(--text-strong)' }}>{voucher.description}</p>
                                            </div>
                                        )}
                                    </div>

                                    <div style={{ display: 'grid', gap: '8px' }}>
                                        <button
                                            onClick={() => {
                                                setSelectedVoucher(voucher);
                                                if (voucher.attachment_path) {
                                                    fetchPdfUrl(voucher.id);
                                                }
                                            }}
                                            className="pa-btn pa-btn-view"
                                        >
                                            View Details
                                        </button>
                                        {/* Quick actions — compact */}
                                        <div style={{ display: 'flex', gap: '6px' }}>
                                            <button
                                                disabled={isApproving || bulkBusy}
                                                title="Approve this claim"
                                                onClick={async () => {
                                                    const label = voucher.jcc_number || `JCC${String(voucher.id).padStart(4, '0')}`;
                                                    const answer = await askApprove(voucher, label);
                                                    if (!answer) return;
                                                    // Spinner tracks the real request — no artificial delay. The remark is the
                                                    // comment they typed, or "Approved" as it has always been.
                                                    setApprovingId(voucher.id);
                                                    try {
                                                        const result = await handleApproveVoucher(voucher.id, answer.reason || 'Approved');
                                                        if (result?.ok) {
                                                            setApprovedLabel(label);
                                                            setTimeout(() => setApprovedLabel(null), 2200);
                                                            await showApprovedDialog(label, result);
                                                        }
                                                    } finally {
                                                        setApprovingId(null);
                                                    }
                                                }}
                                                className="pa-btn pa-btn-approve" style={{ flex: 1, padding: '7px 6px', fontSize: '0.8rem', fontWeight: 600, border: 'none', borderRadius: '8px', background: '#059669', color: '#fff', cursor: 'pointer', opacity: (isApproving || bulkBusy) ? 0.6 : 1 }}
                                            >
                                                {approvingId === voucher.id
                                                    ? <><span className="pa-spin" aria-hidden="true" />Approving…</>
                                                    : '✓ Approve'}
                                            </button>
                                            <button
                                                disabled={isApproving || bulkBusy}
                                                title="Request Info — send back to the claimant with a question, without rejecting"
                                                onClick={() => handleRequestInfo(voucher.id)}
                                                className="pa-btn pa-btn-info" style={{ flex: 1, padding: '7px 6px', fontSize: '0.8rem', fontWeight: 600, border: 'none', borderRadius: '8px', background: '#D97706', color: '#fff', cursor: 'pointer', opacity: (isApproving || bulkBusy) ? 0.6 : 1 }}
                                            >
                                                ℹ Info
                                            </button>
                                            <button
                                                disabled={isApproving || bulkBusy}
                                                title="Reject this claim"
                                                onClick={() => askReject({ mode: 'single', id: voucher.id, voucher, label: voucher.jcc_number || `JCC${String(voucher.id).padStart(4, '0')}` })}
                                                className="pa-btn pa-btn-reject" style={{ flex: 1, padding: '7px 6px', fontSize: '0.8rem', fontWeight: 600, border: 'none', borderRadius: '8px', background: '#DC2626', color: '#fff', cursor: 'pointer', opacity: (isApproving || bulkBusy) ? 0.6 : 1 }}
                                            >
                                                ✕ Reject
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </>
                )}

                {/* The popups and windows live outside the claim list on purpose: approving or rejecting
                    the last claim empties the list, and anything inside it would vanish with it. */}
                {decision && (
                    <DecisionStamp
                        kind={decision.kind}
                        level={decision.level}
                        claim={decision.claim}
                        heading={decision.heading}
                        lines={decision.lines}
                        onDone={() => { decision.resolve(); setDecision(null); }}
                    />
                )}

                {/* Claim review: everything needed to decide, and the decision */}
                {selectedVoucher && (
                    <ApprovalReview
                        voucher={selectedVoucher}
                        pdfUrl={pdfUrl}
                        remark={voucherRemark}
                        setRemark={setVoucherRemark}
                        busy={isApproving}
                        onClose={closeVoucherModal}
                        onFullscreen={() => setPdfFullScreen(true)}
                        onRequestInfo={() => handleRequestInfo(selectedVoucher.id)}
                        onReject={() => handleRejectVoucher(selectedVoucher.id)}
                        onApprove={async () => {
                            // Same confirm-then-report flow as the quick action, so
                            // approving from the detail view behaves identically.
                            const label = selectedVoucher.jcc_number
                                || `JCC${String(selectedVoucher.id).padStart(4, '0')}`;
                            // The remark box in the review is this view's comment, so the popup only confirms.
                            const answer = await askApprove(selectedVoucher, label, { comment: false });
                            if (!answer) return;
                            const result = await handleApproveVoucher(selectedVoucher.id);
                            if (result?.ok) await showApprovedDialog(label, result);
                        }}
                    />
                )}

                {/* Request Info modal */}
                {infoModal && (
                    <div className="app-modal-backdrop" style={{ zIndex: 2500 }}>
                        <div style={{ background: 'var(--surface)', borderRadius: '16px', width: '100%', maxWidth: '460px', padding: '1.5rem', boxShadow: '0 24px 60px rgba(15,23,42,0.28)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '0.5rem' }}>
                                <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: '#FFF7ED', color: '#D97706', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '18px', flexShrink: 0 }}>ℹ</div>
                                <div>
                                    <h3 style={{ margin: 0, color: 'var(--text-strong)', fontSize: '1.1rem' }}>Request more info</h3>
                                    <div style={{ fontSize: '0.8rem', color: 'var(--text-faint)' }}>{infoModal.jccId}</div>
                                </div>
                            </div>
                            <p style={{ margin: '0 0 0.75rem', color: 'var(--text-body)', fontSize: '0.88rem', lineHeight: 1.5 }}>
                                Ask the claimant for what you need. This sends the claim back to them <strong>without rejecting</strong> — it returns to you once they respond.
                            </p>
                            <textarea
                                value={infoNote}
                                onChange={(e) => setInfoNote(e.target.value)}
                                autoFocus
                                placeholder="e.g. Please attach the GST invoice / confirm the PO number…"
                                style={{ width: '100%', minHeight: '96px', padding: '0.75rem', border: '1px solid var(--border)', borderRadius: '10px', fontSize: '0.92rem', fontFamily: 'inherit', resize: 'vertical', background: '#FCFDFE' }}
                            />
                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '1rem' }}>
                                <button
                                    onClick={() => setInfoModal(null)}
                                    disabled={isApproving}
                                    style={{ padding: '8px 16px', borderRadius: '9px', border: '1px solid var(--border-strong)', background: 'var(--surface)', color: 'var(--text-body)', fontWeight: 600, fontSize: '0.88rem', cursor: 'pointer' }}
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={submitInfoRequest}
                                    disabled={isApproving || !infoNote.trim()}
                                    style={{ padding: '8px 18px', borderRadius: '9px', border: 'none', background: (isApproving || !infoNote.trim()) ? '#FCD9A8' : '#D97706', color: '#fff', fontWeight: 700, fontSize: '0.88rem', cursor: (isApproving || !infoNote.trim()) ? 'not-allowed' : 'pointer' }}
                                >
                                    {isApproving ? 'Sending…' : 'Send to claimant'}
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* Full-screen document viewer */}
                {pdfFullScreen && pdfUrl && (
                    <div style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(15,23,42,0.92)', display: 'flex', flexDirection: 'column' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 16px', color: '#fff', gap: '10px' }}>
                            <span style={{ fontWeight: 600, fontSize: '0.95rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {selectedVoucher ? (selectedVoucher.jcc_number || `JCC${String(selectedVoucher.id).padStart(4, '0')}`) : 'Document'} — Attachment
                            </span>
                            <div style={{ display: 'flex', gap: '10px', flexShrink: 0 }}>
                                <DownloadButton
                                    href={pdfUrl}
                                    fileName={attachmentName(selectedVoucher?.jcc_number || `JCC${String(selectedVoucher?.id).padStart(4, '0')}`, selectedVoucher?.attachment_path)}
                                    tag={selectedVoucher?.jcc_number || undefined}
                                    style={{ color: '#fff', background: 'transparent', fontFamily: 'inherit', fontSize: '0.85rem', border: '1px solid rgba(255,255,255,0.4)', borderRadius: '8px', padding: '6px 12px', cursor: 'pointer' }}
                                >⬇ Download</DownloadButton>
                                <button onClick={() => setPdfFullScreen(false)} style={{ background: 'var(--surface)', color: 'var(--text-strong)', border: 'none', borderRadius: '8px', padding: '6px 14px', fontWeight: 600, cursor: 'pointer' }}>✕ Close</button>
                            </div>
                        </div>
                        <div style={{ flex: 1, minHeight: 0, padding: '0 12px 12px' }}>
                            {selectedVoucher && selectedVoucher.attachment_path && selectedVoucher.attachment_path.match(/\.(jpg|jpeg|png)$/i) ? (
                                <img src={pdfUrl} alt="Attachment" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                            ) : (
                                <iframe title="Attachment full screen" src={pdfUrl} style={{ width: '100%', height: '100%', border: 'none', borderRadius: '8px', background: 'var(--surface)' }} />
                            )}
                        </div>
                    </div>
                )}


                {/* Pending Invoices Section */}
                <h2 className="pa-section-title">
                    Pending Invoices <span className="pa-count">{invoices.length}</span>
                </h2>

                {invoices.length === 0 && vouchers.length === 0 ? (
                    <div className="glass-card text-center" style={{ padding: 'var(--spacing-2xl)' }}>
                        <svg style={{ width: '64px', height: '64px', margin: '0 auto var(--spacing-md)', color: 'var(--text-muted)' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                        <h3>No Pending Items</h3>
                        <p className="text-muted">All invoices and claims have been processed</p>
                    </div>
                ) : (
                    <div className="card-grid">
                        {invoices.map((invoice) => (
                            <div key={invoice.id} className="glass-card">
                                <div className="flex justify-between items-center mb-md">
                                    <h3 style={{ margin: 0 }}>{invoice.vendor_name || 'Unknown Vendor'}</h3>
                                    <span className="badge badge-warning">Pending</span>
                                </div>

                                <div style={{ marginBottom: 'var(--spacing-md)' }}>
                                    {invoice.file_path && (
                                        <img
                                            src={`/api/invoices/file/${invoice.id}`}
                                            alt="Invoice"
                                            style={{
                                                width: '100%',
                                                maxHeight: '200px',
                                                objectFit: 'contain',
                                                borderRadius: 'var(--radius-md)',
                                                background: 'rgba(255, 255, 255, 0.05)',
                                                marginBottom: 'var(--spacing-md)'
                                            }}
                                        />
                                    )}

                                    <div style={{ display: 'grid', gap: 'var(--spacing-sm)' }}>
                                        <div className="flex justify-between pa-row">
                                            <span className="text-muted">Invoice Number:</span>
                                            <strong>{invoice.invoice_number || 'N/A'}</strong>
                                        </div>
                                        <div className="flex justify-between pa-row">
                                            <span className="text-muted">Amount:</span>
                                            <strong>₹{invoice.amount || '0.00'}</strong>
                                        </div>
                                        <div className="flex justify-between pa-row">
                                            <span className="text-muted">Date:</span>
                                            <strong>{invoice.invoice_date || 'N/A'}</strong>
                                        </div>
                                        <div className="flex justify-between pa-row">
                                            <span className="text-muted">Uploaded:</span>
                                            <strong>{formatDate(invoice.created_at)}</strong>
                                        </div>
                                    </div>
                                </div>

                                {selectedInvoice === invoice.id ? (
                                    <div style={{ marginTop: 'var(--spacing-lg)', padding: 'var(--spacing-md)', border: '1px solid var(--primary)', borderRadius: 'var(--radius-md)' }}>
                                        <h4 className="mb-md">Create JCC Entry</h4>

                                        <div className="input-group">
                                            <label className="input-label">Category</label>
                                            <Select
                                                className="input-field"
                                                value={jccData.category}
                                                onChange={(e) => setJccData({ ...jccData, category: e.target.value })}
                                            >
                                                <option value="">Select Category</option>
                                                <option value="Materials">Materials</option>
                                                <option value="Services">Services</option>
                                                <option value="Equipment">Equipment</option>
                                                <option value="Other">Other</option>
                                            </Select>
                                        </div>

                                        <div className="input-group">
                                            <label className="input-label">Approved Amount (₹)</label>
                                            <input
                                                type="number"
                                                step="0.01"
                                                className="input-field"
                                                value={jccData.approvedAmount}
                                                onChange={(e) => setJccData({ ...jccData, approvedAmount: e.target.value })}
                                                placeholder={invoice.amount || '0.00'}
                                            />
                                        </div>

                                        <div className="input-group">
                                            <label className="input-label">Description</label>
                                            <textarea
                                                className="input-field"
                                                rows="3"
                                                value={jccData.description}
                                                onChange={(e) => setJccData({ ...jccData, description: e.target.value })}
                                                placeholder="Enter description for JCC entry"
                                            />
                                        </div>

                                        <div className="flex gap-sm">
                                            <button
                                                className="btn btn-success"
                                                style={{ flex: 1 }}
                                                onClick={() => handleVerifyInvoice(invoice.id)}
                                            >
                                                ✓ Approve & Create JCC
                                            </button>
                                            <button
                                                className="btn btn-outline"
                                                onClick={() => setSelectedInvoice(null)}
                                            >
                                                Cancel
                                            </button>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="flex gap-sm" style={{ marginTop: 'var(--spacing-lg)' }}>
                                        <button
                                            className="btn btn-primary"
                                            style={{ flex: 1 }}
                                            onClick={() => {
                                                setSelectedInvoice(invoice.id);
                                                setJccData({
                                                    description: `Payment for ${invoice.vendor_name}`,
                                                    category: '',
                                                    approvedAmount: invoice.amount || ''
                                                });
                                            }}
                                        >
                                            Verify & Allocate
                                        </button>
                                        <button
                                            className="btn btn-danger"
                                            onClick={() => handleReject(invoice.id)}
                                        >
                                            Reject
                                        </button>
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
};

export default CoordinatorPage;

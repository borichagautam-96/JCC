import React, { useState, useEffect } from 'react';
import { Search, Download, Copy, Eye } from 'lucide-react';
import DownloadButton from '../components/DownloadButton';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import { isPending, isApproved, isRejected } from '../constants/voucherStatus';
import { useDialog } from '../components/DialogProvider';
import '../voucher-styles.css';
import { daysSince, formatDate, formatDateTime } from '../utils/datetime';

// Label/value pairs for the read-only claim view. Rows with no value are dropped
// rather than rendered as blanks — a claim that skipped optional fields should not
// show a column of dashes.
// Plain-text labels for the Status and Buyer ACK columns, at module scope so the
// search filter can use them — the styled maps inside the component are declared
// after the filter runs, and const is not hoisted.
const STATUS_LABELS = {
    pending: 'Pending',
    pending_approval_1: 'Pending Manager Approval',
    pending_approval_2: 'Pending Final Approval',
    approved: 'Approved',
    rejected: 'Rejected',
    info_requested: 'Info Requested',
    recalled: 'Recalled',
};

const BUYER_ACK_LABELS = {
    pending: 'Awaiting buyer',
    received: 'Received',
    issue_raised: 'Issue raised',
};

const ViewGrid = ({ rows }) => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.6rem 1rem' }}>
        {rows.filter(([, v]) => v != null && String(v).trim() !== '').map(([label, value]) => (
            <div key={label + String(value)} style={{ minWidth: 0 }}>
                <div className="text-muted" style={{ fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    {label}
                </div>
                {/* A long unbroken value — an email, a supplier name — would otherwise
                    overflow its grid cell and sit on top of the next one. */}
                <div style={{ fontSize: '0.86rem', fontWeight: 600, overflowWrap: 'anywhere' }}>{value}</div>
            </div>
        ))}
    </div>
);

const VoucherHistoryPage = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const [vouchers, setVouchers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');

    // Honor ?q=... passed from global search to pre-filter the list
    useEffect(() => {
        const params = new URLSearchParams(location.search);
        const q = params.get('q');
        if (q) setSearchTerm(q);
    }, [location.search]);
    const [paymentLogModal, setPaymentLogModal] = useState(null);
    const [paymentLogData, setPaymentLogData] = useState(null);
    const [paymentLogLoading, setPaymentLogLoading] = useState(false);
    const [paymentUpdateForm, setPaymentUpdateForm] = useState({
        status: 'submitted_to_vendor',
        referenceNo: '',
        remarks: '',
    });
    const [apiSyncWarning, setApiSyncWarning] = useState('');

    const parseApiResponse = async (response, fallbackErrorMessage) => {
        const contentType = response.headers.get('content-type') || '';
        const isJson = contentType.includes('application/json');

        if (isJson) {
            setApiSyncWarning('');
            const data = await response.json();
            if (!response.ok) {
                throw new Error(data?.error || fallbackErrorMessage);
            }
            return data;
        }

        const text = await response.text();
        const shortText = (text || '').trim().slice(0, 140);
        const looksLikeHtml = /<!doctype html>|<html/i.test((text || '').trim());

        if (looksLikeHtml) {
            setApiSyncWarning('Backend API mismatch detected. Voucher page received HTML instead of JSON. Restart backend from this project and refresh the page.');
            const syncError = new Error('Payment log API is not available on the active backend.');
            syncError.isApiSyncWarning = true;
            throw syncError;
        }

        if (!response.ok) {
            throw new Error(text || fallbackErrorMessage);
        }

        const responseSuffix = shortText ? ` Response: ${shortText}` : '';
        throw new Error(`Unexpected server response. Please restart backend and try again.${responseSuffix}`);
    };
    const { getToken, user } = useAuth();
    const dialog = useDialog();

    useEffect(() => {
        fetchVouchers();
    }, []);

    // Resubmit Modal State
    const [resubmitVoucher, setResubmitVoucher] = useState(null);
    const [resubmitMode, setResubmitMode] = useState('resubmit'); // 'resubmit' | 'respond'
    const [resubmitData, setResubmitData] = useState({
        description: '',
        gross_amount: '',
        basic_amount: '',
        po_number: '',
        invoice_number: '',
        project_code: '',
        // A File, or null to keep whatever is already attached. Skipped by the
        // field-by-field append in handleSubmitResubmission and added separately.
        attachment: null,
        responseNote: ''
    });

    const openResubmitModal = (voucher, mode = 'resubmit') => {
        setResubmitMode(mode);
        setResubmitVoucher(voucher);
        setResubmitData({
            description: voucher.description || '',
            gross_amount: voucher.gross_amount || '',
            basic_amount: voucher.basic_amount || '',
            po_number: voucher.po_number || '',
            invoice_number: voucher.invoice_number || '',
            project_code: voucher.project_code || '',
            attachment: null,
            responseNote: ''
        });
    };

    const closeResubmitModal = () => {
        setResubmitVoucher(null);
        setResubmitMode('resubmit');
        setResubmitData({
            description: '',
            gross_amount: '',
            basic_amount: '',
            po_number: '',
            invoice_number: '',
            project_code: '',
            attachment: null,
            responseNote: ''
        });
    };

    // Read-only view of everything the claimant filled in.
    //
    // Fetched fresh rather than reusing the list row: the list carries only the columns
    // the table needs, and a viewer built from it would silently omit whatever was not
    // in that SELECT.
    const [viewVoucher, setViewVoucher] = useState(null);
    const [viewLoading, setViewLoading] = useState(false);

    const openViewModal = async (voucher) => {
        setViewVoucher({ ...voucher, _partial: true });
        setViewLoading(true);
        try {
            const res = await fetch(`/api/jcc/vouchers/${voucher.id}`, {
                headers: { Authorization: `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() },
            });
            if (res.ok) setViewVoucher(await res.json());
        } catch (e) {
            console.warn('claim detail load failed', e);
        } finally {
            setViewLoading(false);
        }
    };

    const handleSubmitResubmission = async () => {
        if (!resubmitVoucher) return;
        const isRespond = resubmitMode === 'respond';
        const url = isRespond
            ? `/api/jcc/vouchers/${resubmitVoucher.id}/respond-info`
            : `/api/jcc/vouchers/${resubmitVoucher.id}/resubmit`;

        try {
            // Resubmission carries an optional replacement invoice, so it goes as
            // multipart. Content-Type is deliberately NOT set — the browser has to add
            // its own multipart boundary, and naming the type here would strip it and
            // the server would parse nothing.
            //
            // "Respond to approver" has no file field and stays JSON.
            let body;
            const headers = { Authorization: `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() };
            if (isRespond) {
                headers['Content-Type'] = 'application/json';
                body = JSON.stringify(resubmitData);
            } else {
                body = new FormData();
                Object.entries(resubmitData).forEach(([k, v]) => {
                    if (k === 'attachment') return;
                    body.append(k, v == null ? '' : String(v));
                });
                if (resubmitData.attachment) body.append('attachment', resubmitData.attachment);
            }

            const response = await fetch(url, { method: 'POST', headers, body });

            if (response.ok) {
                await dialog.alert(isRespond ? 'Response sent — your claim is back with the approver.' : 'Voucher resubmitted successfully!');
                closeResubmitModal();
                fetchVouchers(); // Refresh list
            } else {
                const data = await response.json();
                await dialog.alert(`Failed: ${data.error}`);
            }
        } catch (error) {
            console.error('Error submitting:', error);
            await dialog.alert('An error occurred. Please try again.');
        }
    };

    const fetchVouchers = async () => {
        try {
            const response = await fetch('/api/jcc/vouchers', {
                headers: {
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
            });
            if (response.ok) {
                const data = await response.json();
                setVouchers(data);
            } else {
                console.error('Failed to fetch vouchers:', response.status);
            }
        } catch (error) {
            console.error('Error fetching vouchers:', error);
        } finally {
            setLoading(false);
        }
    };

    // Filter vouchers based on search term
    // Search covers every column the table shows, not just three of them: the point
    // is "find it by whatever I remember about it". indexOf is called once per row
    // rather than inside the predicate, which was O(n^2) on a long history.
    const filteredVouchers = (() => {
        const search = searchTerm.trim().toLowerCase();
        if (!search) return vouchers;

        return vouchers.filter((voucher, index) => {
            const status = STATUS_LABELS[voucher.status] || voucher.status || '';
            const buyerAck = BUYER_ACK_LABELS[String(voucher.buyer_ack_status || 'pending').toLowerCase()] || '';
            const gross = voucher.gross_amount ?? voucher.basic_amount;

            return [
                index + 1,                                              // SR No.
                voucher.jcc_number,
                `JCC${String(voucher.id).padStart(4, '0')}`,
                voucher.supplier,
                voucher.invoice_number,
                voucher.po_number,
                voucher.user_name,                                      // Created by
                voucher.claimed_by,
                status,
                buyerAck,
                voucher.buyer_ack_note,
                voucher.prior_buyer_ack_note,
                voucher.department,
                voucher.department_code,
                voucher.project_code,
                voucher.description,
                // Amounts match both as typed (1180) and as displayed (1,180).
                gross,
                gross != null ? Number(gross).toLocaleString() : null,
            ].filter((v) => v != null).some((v) => String(v).toLowerCase().includes(search));
        });
    })();

    const handleDownloadPDF = async (voucher) => {
        const voucherId = voucher?.id;
        try {
            const token = getToken();
            console.log('Downloading PDF for voucher:', voucherId, 'jcc:', voucher?.jcc_number, 'status:', voucher?.status);
            const response = await fetch(`/api/jcc/download-jcc-pdf/${voucherId}`, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'X-Device-ID': getDeviceId()
                }
            });

            if (!response.ok) {
                const errText = await response.text();
                // Try to parse JSON error if possible
                try {
                    const errJson = JSON.parse(errText);
                    console.error('Download failed:', errJson);
                    await dialog.alert(`Failed to download PDF: ${errJson.error || errText}`);
                } catch (e) {
                    console.error('Download failed (text):', errText);
                    await dialog.alert(`Failed to download PDF: ${errText}`);
                }
                return false;
            }

            // Get the blob from response
            const blob = await response.blob();

            // Create a temporary URL for the blob
            const url = window.URL.createObjectURL(blob);

            // Create a temporary link and trigger download
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `${voucher?.jcc_number || `JCC${String(voucherId).padStart(4, '0')}`}.pdf`);
            document.body.appendChild(link);
            link.click();

            // Clean up
            document.body.removeChild(link);
            window.URL.revokeObjectURL(url);
            return true;
        } catch (error) {
            console.error('Error downloading PDF:', error);
            await dialog.alert(`Failed to download PDF: ${error?.message || 'Network error'}`);
            return false;
        }
    };

    const paymentStatusStyles = {
        awaiting_approval: { bg: '#EEF2FF', text: '#3730A3', label: 'Awaiting Approval' },
        pending_payment: { bg: '#FEF3C7', text: '#92400E', label: 'Pending Payment' },
        submitted_to_vendor: { bg: '#DBEAFE', text: '#1E40AF', label: 'Submitted To Vendor' },
        payment_initiated: { bg: '#E0E7FF', text: '#4338CA', label: 'Payment Initiated' },
        debited: { bg: '#D1FAE5', text: '#065F46', label: 'Debited' },
        settled: { bg: '#BBF7D0', text: '#14532D', label: 'Settled' },
        failed: { bg: '#FEE2E2', text: '#991B1B', label: 'Failed' },
        reversed: { bg: '#FDE68A', text: '#78350F', label: 'Reversed' },
    };

    const paymentStatusTransitions = {
        awaiting_approval: ['pending_payment'],
        pending_payment: ['submitted_to_vendor', 'payment_initiated', 'failed'],
        submitted_to_vendor: ['payment_initiated', 'failed'],
        payment_initiated: ['debited', 'failed'],
        debited: ['settled', 'reversed', 'failed'],
        settled: [],
        failed: ['payment_initiated', 'reversed'],
        reversed: ['payment_initiated'],
    };

    // What the buyer said about the claim after it was approved.
    const buyerAckStyles = {
        pending: { bg: '#F1F5F9', text: '#334155', label: 'Awaiting buyer' },
        received: { bg: '#DCFCE7', text: '#166534', label: 'Received' },
        issue_raised: { bg: '#FEE2E2', text: '#991B1B', label: 'Issue raised' },
    };

    const renderBuyerAckBadge = (status) => {
        const style = buyerAckStyles[String(status || 'pending').toLowerCase()] || buyerAckStyles.pending;
        return (
            <span className="inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold"
                  style={{ background: style.bg, color: style.text }}>
                {style.label}
            </span>
        );
    };

    // The server stores the resubmission diff as JSON. Bad JSON must not break the
    // page, so a parse failure just means there is no detail to show.
    const parseCorrections = (voucher) => {
        if (!voucher?.last_correction_summary) return [];
        try {
            const parsed = JSON.parse(voucher.last_correction_summary);
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    };

    const supplierAckStyles = {
        not_sent: { bg: '#F1F5F9', text: '#334155', label: 'Not Sent' },
        pending: { bg: '#FEF3C7', text: '#92400E', label: 'Pending Response' },
        acknowledged: { bg: '#DCFCE7', text: '#166534', label: 'Acknowledged' },
        rejected: { bg: '#FEE2E2', text: '#991B1B', label: 'Rejected' },
        expired: { bg: '#E2E8F0', text: '#334155', label: 'Link Expired' },
    };

    const renderPaymentBadge = (status) => {
        const safe = status || 'awaiting_approval';
        const style = paymentStatusStyles[safe] || paymentStatusStyles.awaiting_approval;
        return (
            <span className="inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold" style={{ background: style.bg, color: style.text }}>
                {style.label}
            </span>
        );
    };

    const renderSupplierAckBadge = (status) => {
        const safe = (status || 'not_sent').toLowerCase();
        const style = supplierAckStyles[safe] || supplierAckStyles.not_sent;
        return (
            <span className="inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold" style={{ background: style.bg, color: style.text }}>
                {style.label}
            </span>
        );
    };

    const openPaymentLog = async (voucher) => {
        setPaymentLogModal(voucher);
        setPaymentLogLoading(true);
        setPaymentLogData(null);

        try {
            const response = await fetch(`/api/jcc/vouchers/${voucher.id}/payment-log`, {
                headers: {
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
            });

            const data = await parseApiResponse(response, 'Failed to fetch payment log');

            const currentStatus = data.voucher?.payment_status || 'awaiting_approval';
            const nextStatuses = paymentStatusTransitions[currentStatus] || [];

            setPaymentLogData(data);
            setPaymentUpdateForm({
                status: nextStatuses[0] || '',
                referenceNo: data.voucher?.payment_reference || '',
                remarks: data.voucher?.payment_remarks || '',
            });
        } catch (error) {
            console.error('Error loading payment log:', error);
            if (!error?.isApiSyncWarning) {
                await dialog.alert(error.message || 'Failed to load payment log');
            }
            setPaymentLogModal(null);
        } finally {
            setPaymentLogLoading(false);
        }
    };

    const closePaymentLogModal = () => {
        setPaymentLogModal(null);
        setPaymentLogData(null);
        setPaymentLogLoading(false);
        setPaymentUpdateForm({ status: '', referenceNo: '', remarks: '' });
    };

    const canUpdatePayment = ['admin', 'coordinator', 'manager', 'final_approver'].includes(user?.role);

    const handleApprovePayment = async (voucher) => {
        if (!voucher?.id || !canUpdatePayment) return;

        try {
            const response = await fetch(`/api/jcc/vouchers/${voucher.id}/payment-status`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
                body: JSON.stringify({
                    status: 'payment_initiated',
                    referenceNo: voucher.payment_reference || '',
                    remarks: 'Payment approved from Voucher History',
                    actionSource: 'manual',
                }),
            });

            await parseApiResponse(response, 'Failed to approve payment');
            await dialog.alert(`Payment approved for ${voucher.jcc_number || `JCC${String(voucher.id).padStart(4, '0')}`}.`);
            fetchVouchers();
        } catch (error) {
            console.error('Error approving payment:', error);
            if (!error?.isApiSyncWarning) {
                await dialog.alert(error.message || 'Failed to approve payment');
            }
        }
    };

    const handleSendToSupplier = async (voucher) => {
        if (!voucher?.id || !canUpdatePayment) return;

        try {
            const response = await fetch(`/api/jcc/vouchers/${voucher.id}/send-to-supplier`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
            });

            const data = await parseApiResponse(response, 'Failed to send JCC to supplier');
            await dialog.alert(`${voucher.jcc_number || `JCC${String(voucher.id).padStart(4, '0')}`} sent to supplier email ${data?.recipientEmail || ''}`.trim());
            if (paymentLogModal?.id === voucher.id) {
                await openPaymentLog(paymentLogModal);
            }
            fetchVouchers();
        } catch (error) {
            console.error('Error sending voucher to supplier:', error);
            if (!error?.isApiSyncWarning) {
                await dialog.alert(error.message || 'Failed to send JCC to supplier');
            }
        }
    };

    const updatePaymentStatus = async () => {
        if (!paymentLogModal) return;

        const currentStatus = paymentLogData?.voucher?.payment_status || 'awaiting_approval';
        if (!paymentUpdateForm.status) {
            await dialog.alert('No valid next status available for this payment state.');
            return;
        }

        if (paymentUpdateForm.status === currentStatus) {
            await dialog.alert('Please select a valid next payment status.');
            return;
        }

        try {
            const response = await fetch(`/api/jcc/vouchers/${paymentLogModal.id}/payment-status`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
                body: JSON.stringify({
                    status: paymentUpdateForm.status,
                    referenceNo: paymentUpdateForm.referenceNo,
                    remarks: paymentUpdateForm.remarks,
                }),
            });

            const data = await parseApiResponse(response, 'Failed to update payment status');

            if (data?.supplierDispatch?.recipientEmail) {
                await dialog.alert(`${paymentLogModal.jcc_number || `JCC${String(paymentLogModal.id).padStart(4, '0')}`} sent to supplier email ${data.supplierDispatch.recipientEmail}`);
            }

            await openPaymentLog(paymentLogModal);
            fetchVouchers();
        } catch (error) {
            console.error('Error updating payment status:', error);
            if (!error?.isApiSyncWarning) {
                await dialog.alert(error.message || 'Failed to update payment status');
            }
        }
    };

    const getStatusBadge = (status) => {
        const statusColors = {
            pending: { cls: 'bg-amber-50 text-amber-700', label: 'Pending' },
            pending_approval_1: { cls: 'bg-amber-50 text-amber-700', label: 'Pending Manager Approval' },
            pending_approval_2: { cls: 'bg-amber-50 text-amber-700', label: 'Pending Final Approval' },
            approved: { cls: 'bg-emerald-50 text-emerald-700', label: 'Approved' },
            rejected: { cls: 'bg-red-50 text-red-700', label: 'Rejected' },
            info_requested: { cls: 'bg-amber-100 text-amber-800', label: 'ℹ Info Requested' },
            recalled: { cls: 'bg-orange-100 text-orange-800', label: '↩ Recalled' },
        };

        const style = statusColors[status] || statusColors.pending;

        return (
            <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${style.cls}`}>
                {style.label}
            </span>
        );
    };

    // Reminder is only allowed after the approver has held the claim for 3 days.
    // Measured from submission (L1) or Level-1 approval (L2); SQLite times are UTC.
    const REMIND_MIN_DAYS = 3;
    const remindEligible = (voucher) => {
        const since = voucher.status === 'pending_approval_2'
            ? (voucher.approver1_date || voucher.created_at)
            : voucher.created_at;
        if (!since) return false;
        const elapsedDays = daysSince(since);
        return elapsedDays !== null && elapsedDays >= REMIND_MIN_DAYS;
    };

    // Recall your own claim to fix a mistake — keeps the same JCC number and goes
    // back through approval after you resubmit.
    const handleRecall = async (voucher) => {
        const jccId = voucher.jcc_number || `JCC${String(voucher.id).padStart(4, '0')}`;
        const ok = await dialog.confirm(`Recall ${jccId}? It will be pulled back so you can edit it and resubmit under the same number (it then returns for approval).`, { title: 'Recall Claim', confirmLabel: 'Recall' });
        if (!ok) return;
        const reason = (await dialog.prompt('Reason for recalling (optional):', {
            title: 'Recall Claim',
            placeholder: 'Add a reason (optional)…',
        })) || '';
        try {
            const res = await fetch(`/api/jcc/vouchers/${voucher.id}/recall`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() },
                body: JSON.stringify({ reason }),
            });
            const data = await res.json();
            await dialog.alert(res.ok ? (data.message || 'Claim recalled — edit and resubmit it below.') : (data.error || 'Could not recall.'));
            if (res.ok) fetchVouchers();
        } catch (err) {
            console.error('Error recalling:', err);
            await dialog.alert('Could not recall the claim. Please try again.');
        }
    };

    // Send a manual reminder to the current approver (rate-limited server-side)
    const handleRemind = async (voucher) => {
        try {
            const res = await fetch(`/api/jcc/vouchers/${voucher.id}/remind`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() },
            });
            const data = await res.json();
            await dialog.alert(res.ok ? (data.message || 'Reminder sent.') : (data.error || 'Could not send reminder.'));
        } catch (error) {
            console.error('Error sending reminder:', error);
            await dialog.alert('Could not send reminder. Please try again.');
        }
    };

    // 'pending' is not a voucher status — it belongs to approver_status and
    // supplier_ack_status. Comparing against it matched nothing, so this tile showed 0
    // however many claims were actually in flight.
    const pendingCount = vouchers.filter((v) => isPending(v.status)).length;
    const approvedCount = vouchers.filter((v) => isApproved(v.status)).length;
    const rejectedCount = vouchers.filter((v) => isRejected(v.status)).length;

    if (loading) {
        return (
            <div className="container page-shell voucher-page fade-in">
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-500">
                    Loading voucher history...
                </div>
            </div>
        );
    }

    return (
        <div className="container page-shell voucher-page fade-in">
            {/* Header */}
            <div className="voucher-hero">
                <h1>
                    {user?.role === 'admin' ? 'All Voucher History' : 'My Voucher History'}
                </h1>
                <p>
                    {user?.role === 'admin'
                        ? 'View and manage all voucher requests'
                        : 'Track the status of your voucher requests'}
                </p>
            </div>

            {apiSyncWarning && (
                <div style={{
                    background: '#FEF3C7',
                    border: '1px solid #F59E0B',
                    color: '#78350F',
                    borderRadius: '8px',
                    padding: '0.85rem 1rem',
                    marginBottom: '1rem',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.75rem'
                }}>
                    <span style={{ fontWeight: 600 }}>{apiSyncWarning}</span>
                    <button
                        type="button"
                        onClick={() => setApiSyncWarning('')}
                        style={{
                            border: 'none',
                            background: '#F59E0B',
                            color: 'white',
                            borderRadius: '6px',
                            padding: '0.35rem 0.65rem',
                            cursor: 'pointer',
                            fontWeight: 700,
                        }}
                    >
                        Dismiss
                    </button>
                </div>
            )}

            {/* Search Bar */}
            <div className="glass-card voucher-search-card">
                <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                    <input
                        type="text"
                        placeholder="Search JCC no., supplier, invoice, PO, status, amount…"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="premium-search-field w-full rounded-lg border border-slate-300 bg-white py-3 pl-10 pr-4 text-sm text-slate-700 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
                    />
                </div>
                <div className="mt-3 flex items-center justify-between gap-3">
                    <p className="text-sm text-slate-500">
                        {searchTerm
                            ? `Found ${filteredVouchers.length} result${filteredVouchers.length !== 1 ? 's' : ''}`
                            : 'Search across every column — JCC no., supplier, invoice, PO, status, amount…'}
                    </p>
                    {searchTerm && (
                        <button onClick={() => setSearchTerm('')} className="btn btn-danger">
                            Clear
                        </button>
                    )}
                </div>
            </div>

            {/* Vouchers Table */}
            <div className="glass-card voucher-table-shell">
                <div className="overflow-x-auto">
                    <table className="min-w-full border-separate border-spacing-0 overflow-hidden rounded-xl border border-slate-200 bg-white">
                        <thead>
                            <tr className="bg-slate-50">
                                <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-700">SR NO.</th>
                                <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-700">VOUCHER ID</th>
                                <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-700">SUPPLIER</th>
                                <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-700">INVOICE NO.</th>
                                <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-700">AMOUNT</th>
                                <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-700">PO NO.</th>
                                <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-700">STATUS</th>

                                <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-700">BUYER ACK</th>
                                <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-700">CREATED BY</th>
                                <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-700">DATE</th>
                                <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-700">DOWNLOAD JCC</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredVouchers.length === 0 ? (
                                <tr>
                                    <td colSpan="11" className="px-4 py-12 text-center text-sm text-slate-500">
                                        {searchTerm ? `No vouchers found matching "${searchTerm}"` : 'No vouchers found'}
                                    </td>
                                </tr>
                            ) : (
                                filteredVouchers.map((voucher, index) => (
                                    <tr key={voucher.id} className="border-t border-slate-100 hover:bg-slate-50/60">
                                        <td className="px-4 py-3 text-sm font-semibold text-slate-500">
                                            {index + 1}
                                        </td>
                                        <td className="px-4 py-3 font-semibold text-slate-900">
                                            {voucher.jcc_number || `JCC${String(voucher.id).padStart(4, '0')}`}
                                        </td>
                                        <td className="px-4 py-3 text-sm text-slate-700">{voucher.supplier}</td>
                                        <td className="px-4 py-3 text-sm text-slate-700">{voucher.invoice_number}</td>
                                        {/* Gross — what is actually payable, and what consumes the
                                            PO budget. Falls back to basic on older rows written
                                            before gross_amount existed. */}
                                        <td className="px-4 py-3 text-sm font-semibold text-slate-900">
                                            ₹{Number.parseFloat(voucher.gross_amount || voucher.basic_amount || 0).toLocaleString()}
                                        </td>
                                        <td className="px-4 py-3 text-sm text-slate-700">{voucher.po_number || '-'}</td>
                                        <td className="px-4 py-3 align-top">{getStatusBadge(voucher.status)}</td>

                                        {/* What the buyer said. An issue is the one thing here the
                                            claimant has to act on, so the note is shown in the row
                                            rather than hidden behind the View button. */}
                                        <td className="px-4 py-3 align-top">
                                            {/* A plain block, not a flex column: the Status badge beside
                                                this one is inline and sits on a text baseline, so a flex
                                                item here would land 2px higher and the two badges would
                                                not line up. */}
                                            <div className="space-y-1">
                                                {renderBuyerAckBadge(voucher.buyer_ack_status)}
                                                {voucher.buyer_ack_note && (
                                                    <div className="text-xs" style={{ color: '#991B1B', maxWidth: '190px' }}>
                                                        &ldquo;{voucher.buyer_ack_note}&rdquo;
                                                    </div>
                                                )}
                                                {/* Their earlier complaint, once it has been corrected and is
                                                    waiting on them again. */}
                                                {String(voucher.buyer_ack_status || 'pending').toLowerCase() === 'pending'
                                                    && voucher.prior_buyer_ack_note && (
                                                    <div className="text-xs" style={{ color: '#B45309', maxWidth: '190px' }}>
                                                        Fixed: &ldquo;{voucher.prior_buyer_ack_note}&rdquo;
                                                    </div>
                                                )}
                                            </div>
                                        </td>
                                        <td className="px-4 py-3 text-sm text-slate-700">{voucher.user_name}</td>
                                        <td className="px-4 py-3 text-sm text-slate-500">
                                            {formatDate(voucher.created_at)}
                                        </td>
                                        <td className="px-4 py-3">
                                            <div className="flex items-center gap-2">

                                                {(voucher.status === 'approved' || voucher.status === 'processed') && (
                                                    <DownloadButton
                                                        onDownload={() => handleDownloadPDF(voucher)}
                                                        className="inline-flex items-center rounded-md p-1.5 text-blue-700 hover:bg-blue-50"
                                                        title="Download JCC PDF"
                                                        aria-label="Download JCC PDF"
                                                    >
                                                        <Download className="h-4 w-4" />
                                                    </DownloadButton>
                                                )}

                                                {/* Clone into a new claim — only for roles that can create claims */}
                                                {['initiator', 'user', 'admin'].includes(user?.role) && (
                                                <button
                                                    onClick={() => navigate('/voucher', { state: { prefill: {
                                                        supplier: voucher.supplier || '',
                                                        buyerName: voucher.buyer_name || '',
                                                        buyerEmail: voucher.buyer_email || '',
                                                        department: voucher.department || '',
                                                        expenseBookingLocation: voucher.expense_booking_location || '',
                                                        natureOfExpenses: voucher.nature_of_expenses || '',
                                                        poNumber: voucher.po_number || '',
                                                        projectCode: voucher.project_code || '',
                                                        projectName: voucher.project_name || '',
                                                        approver1: voucher.approver1_name || '',
                                                        approver2: voucher.approver2_name || '',
                                                    } } })}
                                                    className="inline-flex items-center rounded-md p-1.5 text-indigo-700 hover:bg-indigo-50"
                                                    title="Clone into a new claim (vendor, PO, project, approvers)"
                                                    aria-label="Clone into a new claim"
                                                >
                                                    <Copy className="h-4 w-4" />
                                                </button>
                                                )}

                                                {/* View — the whole claim as it was filled in. Icon-only: the
                                                    row already carries five controls, and a word here pushed the
                                                    table into a horizontal scroll. */}
                                                <button
                                                    onClick={() => openViewModal(voucher)}
                                                    className="btn-icon-neutral inline-flex items-center rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
                                                    title="View the full claim"
                                                    aria-label="View the full claim"
                                                >
                                                    <Eye className="h-4 w-4" />
                                                </button>

                                                {/* Resubmit — for rejected OR recalled claims (same JCC number, back to approval) */}
                                                {(['rejected', 'recalled'].includes(voucher.status) && (!user.id || user.id === voucher.user_id || user.role === 'admin')) && (
                                                    <button
                                                        onClick={() => openResubmitModal(voucher)}
                                                        className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-600"
                                                        title={voucher.status === 'recalled' ? 'Edit your recalled claim and resubmit' : 'Correction Required - Resubmit'}
                                                    >
                                                        <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                                                        </svg>
                                                        {voucher.status === 'recalled' ? 'Edit & Resubmit' : 'Resubmit'}
                                                    </button>
                                                )}

                                                {/* Recall — the claimant (or admin) can pull back their own claim to fix it.
                                                    Once only: a recall wipes both approvals, so repeated ones would
                                                    let a claim be re-edited after every sign-off. Shown DISABLED
                                                    rather than hidden, so the reason is visible instead of the
                                                    button silently vanishing. */}
                                                {(['pending_approval_1', 'pending_approval_2', 'approved'].includes(voucher.status) && (!user.id || user.id === voucher.user_id || user.role === 'admin')) && (
                                                    <button
                                                        onClick={() => handleRecall(voucher)}
                                                        disabled={!!voucher.recalled_at}
                                                        className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-1.5 text-xs font-semibold ${
                                                            voucher.recalled_at
                                                                ? 'border-slate-200 text-slate-400 cursor-not-allowed'
                                                                : 'border-orange-300 text-orange-700 hover:bg-orange-50'
                                                        }`}
                                                        title={voucher.recalled_at
                                                            ? 'Already recalled once — ask an approver to return it if it still needs changes'
                                                            : 'Recall this claim to fix a mistake — same JCC number, goes back for approval'}
                                                    >
                                                        {/* "Used" rather than "Recalled once": the two-word label
                                                            wrapped onto a second line and stretched every row. The
                                                            full explanation is in the tooltip. */}
                                                        ↩ {voucher.recalled_at ? 'Used' : 'Recall'}
                                                    </button>
                                                )}

                                                {/* Remind approver — for the claimant on pending claims, after 3 days */}
                                                {(['pending_approval_1', 'pending_approval_2'].includes(voucher.status) && remindEligible(voucher) && (!user.id || user.id === voucher.user_id || user.role === 'admin')) && (
                                                    <button
                                                        onClick={() => handleRemind(voucher)}
                                                        className="inline-flex items-center gap-1 rounded-md border border-amber-300 px-2.5 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-50"
                                                        title="Remind the current approver (once per day)"
                                                    >
                                                        🔔 Remind
                                                    </button>
                                                )}

                                                {/* Respond button for claims where the approver asked for more info */}
                                                {(voucher.status === 'info_requested' && (!user.id || user.id === voucher.user_id || user.role === 'admin')) && (
                                                    <button
                                                        onClick={() => openResubmitModal(voucher, 'respond')}
                                                        className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                                                        title={voucher.info_request_note ? `Approver asked: ${voucher.info_request_note}` : 'Respond and resend'}
                                                    >
                                                        ℹ Respond
                                                    </button>
                                                )}
                                            </div>
                                            {voucher.status === 'info_requested' && voucher.info_request_note && (
                                                <div className="mt-1 max-w-xs text-xs text-amber-800" title={voucher.info_request_note}>
                                                    <span className="font-semibold">{voucher.info_request_by || 'Approver'} asks:</span> {voucher.info_request_note.length > 60 ? voucher.info_request_note.slice(0, 60) + '…' : voucher.info_request_note}
                                                </div>
                                            )}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {viewVoucher && (
                <div className="voucher-modal-backdrop">
                    <div className="voucher-modal voucher-modal-lg">
                        <div className="voucher-modal-header">
                            <h3 className="voucher-modal-title">
                                {viewVoucher.jcc_number || `JCC${String(viewVoucher.id).padStart(4, '0')}`}
                                <span style={{ marginLeft: '0.6rem' }}>{getStatusBadge(viewVoucher.status)}</span>
                            </h3>
                            <button onClick={() => setViewVoucher(null)} className="btn btn-outline">Close</button>
                        </div>

                        {viewLoading && <p style={{ margin: '0.75rem 0 0', color: 'var(--text-muted)' }}>Loading…</p>}

                        {/* Grouped the way the claim form asks for it, so a reader can check
                            the screen against what they typed rather than hunting a flat list. */}
                        <div className="voucher-modal-panel" style={{ marginTop: '0.75rem' }}>
                            <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Claim</div>
                            <ViewGrid rows={[
                                ['Claimed by', viewVoucher.claimed_by],
                                ['Department', [viewVoucher.department, viewVoucher.department_code].filter(Boolean).join(' · ')],
                                ['Claim date', viewVoucher.claimed_date ? formatDate(viewVoucher.claimed_date) : null],
                                ['Booking location', viewVoucher.expense_booking_location],
                                ['Nature of expense', viewVoucher.nature_of_expenses],
                                ['Category', viewVoucher.jcc_category],
                            ]} />
                            {viewVoucher.description && (
                                <div style={{ marginTop: '0.6rem' }}>
                                    <div className="text-muted" style={{ fontSize: '0.72rem', textTransform: 'uppercase' }}>Description / Purpose</div>
                                    <div style={{ fontSize: '0.86rem' }}>{viewVoucher.description}</div>
                                </div>
                            )}
                        </div>

                        <div className="voucher-modal-panel" style={{ marginTop: '0.75rem' }}>
                            <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Invoice &amp; amounts</div>
                            <ViewGrid rows={[
                                ['Supplier', viewVoucher.supplier],
                                ['Invoice no.', viewVoucher.invoice_number],
                                ['Invoice date', viewVoucher.invoice_date ? formatDate(viewVoucher.invoice_date) : null],
                                ['PO number', viewVoucher.po_number],
                                ['Buyer', viewVoucher.buyer_name],
                                ['Buyer email', viewVoucher.buyer_email],
                                ['Basic amount', viewVoucher.basic_amount != null ? `₹${Number(viewVoucher.basic_amount).toLocaleString('en-IN')}` : null],
                                ['GST rate', viewVoucher.gst_rate != null ? `${viewVoucher.gst_rate}%` : null],
                                /* Gross is what is payable and what consumes the PO budget, so it
                                   is the figure a reader is checking against. */
                                ['Gross amount', viewVoucher.gross_amount != null ? `₹${Number(viewVoucher.gross_amount).toLocaleString('en-IN')}` : null],
                            ]} />
                        </div>

                        {(viewVoucher.project_code || viewVoucher.project_name || (viewVoucher.materials || []).length > 0) && (
                            <div className="voucher-modal-panel" style={{ marginTop: '0.75rem' }}>
                                <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Project details</div>
                                <ViewGrid rows={[
                                    ['Project code', viewVoucher.project_code],
                                    ['Project name', viewVoucher.project_name],
                                    ['Project amount', viewVoucher.project_amount != null && viewVoucher.project_amount !== ''
                                        ? `₹${Number(viewVoucher.project_amount).toLocaleString('en-IN')}` : null],
                                ]} />
                                {(viewVoucher.materials || []).length > 0 && (
                                    <div className="table-container" style={{ marginTop: '0.6rem' }}>
                                        <table className="table table-compact">
                                            <thead>
                                                <tr><th>Description</th><th>Qty</th><th style={{ textAlign: 'right' }}>Amount</th><th>Project</th></tr>
                                            </thead>
                                            <tbody>
                                                {viewVoucher.materials.map((m) => (
                                                    <tr key={m.id}>
                                                        <td>{m.description_of_material || '—'}</td>
                                                        <td>{m.quantity ?? '—'}</td>
                                                        <td style={{ textAlign: 'right' }}>
                                                            {m.amount != null && m.amount !== '' ? `₹${Number(m.amount).toLocaleString('en-IN')}` : '—'}
                                                        </td>
                                                        <td>{[m.project_code, m.project_name].filter(Boolean).join(' · ') || '—'}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="voucher-modal-panel" style={{ marginTop: '0.75rem' }}>
                            <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Approvals</div>
                            <ViewGrid rows={[
                                ['Approver 1', viewVoucher.approver1_name],
                                ['Status', viewVoucher.approver1_status],
                                ['Decided', viewVoucher.approver1_date ? formatDate(viewVoucher.approver1_date) : null],
                                ['Approver 2', viewVoucher.approver2_name],
                                ['Status', viewVoucher.approver2_status],
                                ['Decided', viewVoucher.approver2_date ? formatDate(viewVoucher.approver2_date) : null],
                            ]} />
                            {viewVoucher.approver1_remark && (
                                <div style={{ marginTop: '0.5rem', fontSize: '0.84rem' }}>
                                    <strong>Approver 1 remark:</strong> {viewVoucher.approver1_remark}
                                </div>
                            )}
                            {viewVoucher.approver2_remark && (
                                <div style={{ marginTop: '0.3rem', fontSize: '0.84rem' }}>
                                    <strong>Approver 2 remark:</strong> {viewVoucher.approver2_remark}
                                </div>
                            )}
                            {/* Shown only when it happened — an empty "recalled" row on a claim
                                that was never recalled is just noise. */}
                            {viewVoucher.recalled_at && (
                                <div style={{ marginTop: '0.5rem', fontSize: '0.84rem', color: '#B45309' }}>
                                    <strong>Recalled</strong> by {viewVoucher.recalled_by || '—'} on {formatDate(viewVoucher.recalled_at)}
                                    {viewVoucher.recall_reason ? ` — ${viewVoucher.recall_reason}` : ''}
                                </div>
                            )}
                        </div>

                        {/* The buyer's response closes the loop on the claim, so it belongs
                            in the full view — including what they objected to and what was
                            changed in answer to it. */}
                        <div className="voucher-modal-panel" style={{ marginTop: '0.75rem' }}>
                            <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Buyer acknowledgement</div>
                            <ViewGrid rows={[
                                ['Buyer', viewVoucher.buyer_name],
                                ['Buyer email', viewVoucher.buyer_email],
                                ['Response', buyerAckStyles[String(viewVoucher.buyer_ack_status || 'pending').toLowerCase()]?.label
                                    || 'Awaiting buyer'],
                                ['Responded by', viewVoucher.buyer_ack_by_name || viewVoucher.buyer_ack_by],
                                ['Responded on', viewVoucher.buyer_ack_at ? formatDateTime(viewVoucher.buyer_ack_at) : null],
                            ]} />

                            {viewVoucher.buyer_ack_note && (
                                <div style={{ marginTop: '0.6rem', background: '#FEE2E2', borderLeft: '4px solid #DC2626',
                                              padding: '0.5rem 0.75rem', fontSize: '0.84rem' }}>
                                    <strong>Issue reported by the buyer:</strong>
                                    <div style={{ marginTop: '0.2rem' }}>{viewVoucher.buyer_ack_note}</div>
                                </div>
                            )}

                            {String(viewVoucher.buyer_ack_status || 'pending').toLowerCase() === 'pending'
                                && viewVoucher.prior_buyer_ack_note && (
                                <div style={{ marginTop: '0.6rem', background: '#FEF3C7', borderLeft: '4px solid #F59E0B',
                                              padding: '0.5rem 0.75rem', fontSize: '0.84rem' }}>
                                    <strong>Issue the buyer raised before this was corrected:</strong>
                                    <div style={{ marginTop: '0.2rem' }}>{viewVoucher.prior_buyer_ack_note}</div>
                                </div>
                            )}

                            {/* What the last resubmission actually changed — the same derived
                                diff the buyer is shown, so both sides read the same record. */}
                            {parseCorrections(viewVoucher).length > 0 && (
                                <div style={{ marginTop: '0.6rem' }}>
                                    <div style={{ fontSize: '0.84rem', fontWeight: 600, marginBottom: '0.3rem' }}>
                                        Corrections made
                                        {viewVoucher.last_corrected_by ? ` by ${viewVoucher.last_corrected_by}` : ''}
                                        {viewVoucher.last_corrected_at ? ` on ${formatDate(viewVoucher.last_corrected_at)}` : ''}
                                    </div>
                                    <div className="table-container">
                                        <table className="table table-compact">
                                            <thead>
                                                <tr><th>Field</th><th>Was</th><th>Now</th></tr>
                                            </thead>
                                            <tbody>
                                                {parseCorrections(viewVoucher).map((c) => (
                                                    <tr key={c.label}>
                                                        <td style={{ fontWeight: 600 }}>{c.label}</td>
                                                        <td style={{ color: '#B91C1C', textDecoration: 'line-through' }}>{c.from}</td>
                                                        <td style={{ color: '#15803D', fontWeight: 600 }}>{c.to}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Says whether an invoice is attached. Opening it needs an auth
                            header, so it is not a plain link; the download lives on the
                            claim form rather than being reinvented here. */}
                        <div className="text-muted" style={{ marginTop: '0.75rem', fontSize: '0.8rem' }}>
                            {viewVoucher.attachment_path ? 'Invoice attached' : 'No invoice attached'}
                        </div>
                    </div>
                </div>
            )}

            {paymentLogModal && (
                <div className="voucher-modal-backdrop">
                    <div className="voucher-modal voucher-modal-lg">
                        <div className="voucher-modal-header">
                            <h3 className="voucher-modal-title">Payment Log - {paymentLogModal.jcc_number || `JCC${String(paymentLogModal.id).padStart(4, '0')}`}</h3>
                            <button onClick={closePaymentLogModal} className="btn btn-outline">Close</button>
                        </div>

                        {paymentLogLoading ? (
                            <p style={{ marginTop: '1rem' }}>Loading payment logs...</p>
                        ) : (
                            <>
                                            {(() => {
                                                const currentStatus = paymentLogData?.voucher?.payment_status || 'awaiting_approval';
                                                const allowedNextStatuses = paymentStatusTransitions[currentStatus] || [];

                                                return (
                                                    <>
                                <div className="voucher-modal-panel">
                                    <div className="voucher-modal-log-head">
                                        <div><strong>Supplier:</strong> {paymentLogData?.voucher?.supplier || '-'}</div>
                                        <div><strong>Invoice:</strong> {paymentLogData?.voucher?.invoice_number || '-'}</div>
                                        <div><strong>Amount:</strong> ₹{Number.parseFloat(paymentLogData?.voucher?.gross_amount || paymentLogData?.voucher?.basic_amount || 0).toLocaleString()}</div>
                                        <div><strong>Current:</strong> {renderPaymentBadge(paymentLogData?.voucher?.payment_status)}</div>
                                    </div>
                                </div>

                                <div className="voucher-modal-panel">
                                    <h4 style={{ margin: '0 0 0.6rem 0' }}>Supplier Acknowledgement</h4>
                                    <div className="voucher-modal-grid">
                                        <div>
                                            <div className="voucher-modal-muted" style={{ fontSize: '0.8rem', marginBottom: '0.2rem' }}>Status</div>
                                            {renderSupplierAckBadge(paymentLogData?.voucher?.supplier_ack_status)}
                                        </div>
                                        <div>
                                            <div className="voucher-modal-muted" style={{ fontSize: '0.8rem', marginBottom: '0.2rem' }}>Recipient Email</div>
                                            <div>{paymentLogData?.voucher?.supplier_ack_email || '-'}</div>
                                        </div>
                                        <div>
                                            <div className="voucher-modal-muted" style={{ fontSize: '0.8rem', marginBottom: '0.2rem' }}>Sent At</div>
                                            <div>{formatDateTime(paymentLogData?.voucher?.supplier_ack_sent_at)}</div>
                                        </div>
                                        <div>
                                            <div className="voucher-modal-muted" style={{ fontSize: '0.8rem', marginBottom: '0.2rem' }}>Expires At</div>
                                            <div>{formatDateTime(paymentLogData?.voucher?.supplier_ack_expires_at)}</div>
                                        </div>
                                        <div>
                                            <div className="voucher-modal-muted" style={{ fontSize: '0.8rem', marginBottom: '0.2rem' }}>Responded At</div>
                                            <div>{formatDateTime(paymentLogData?.voucher?.supplier_ack_at)}</div>
                                        </div>
                                        <div>
                                            <div className="voucher-modal-muted" style={{ fontSize: '0.8rem', marginBottom: '0.2rem' }}>Responded By</div>
                                            <div>{paymentLogData?.voucher?.supplier_ack_by_email || '-'}</div>
                                        </div>
                                    </div>

                                    {paymentLogData?.voucher?.supplier_ack_remarks && (
                                        <div style={{ marginTop: '0.75rem' }}>
                                            <div className="voucher-modal-muted" style={{ fontSize: '0.8rem', marginBottom: '0.2rem' }}>Remarks</div>
                                            <div>{paymentLogData.voucher.supplier_ack_remarks}</div>
                                        </div>
                                    )}

                                    {paymentLogData?.voucher?.status === 'approved' && canUpdatePayment && String(paymentLogData?.voucher?.supplier_ack_status || '').toLowerCase() !== 'acknowledged' && (
                                        <button
                                            className="btn btn-primary"
                                            style={{ marginTop: '0.75rem' }}
                                            onClick={() => handleSendToSupplier({
                                                id: paymentLogModal.id,
                                                supplier_ack_status: paymentLogData?.voucher?.supplier_ack_status,
                                            })}
                                        >
                                            {String(paymentLogData?.voucher?.supplier_ack_status || '').toLowerCase() === 'pending' ? 'Resend to Supplier' : 'Send to Supplier'}
                                        </button>
                                    )}
                                </div>

                                <div className="voucher-modal-panel">
                                    <h4 style={{ margin: '0 0 0.6rem 0' }}>Update Payment Status</h4>
                                    <div className="voucher-modal-grid">
                                        <select
                                            value={paymentUpdateForm.status}
                                            onChange={(e) => setPaymentUpdateForm((prev) => ({ ...prev, status: e.target.value }))}
                                            className="input-field"
                                            disabled={allowedNextStatuses.length === 0}
                                        >
                                            <option value="" disabled>Select next status</option>
                                            {allowedNextStatuses.map((status) => (
                                                <option key={status} value={status}>
                                                    {paymentStatusStyles[status]?.label || status}
                                                </option>
                                            ))}
                                        </select>
                                        <input
                                            className="input-field"
                                            placeholder="Reference no (optional)"
                                            value={paymentUpdateForm.referenceNo}
                                            onChange={(e) => setPaymentUpdateForm((prev) => ({ ...prev, referenceNo: e.target.value }))}
                                        />
                                        <textarea
                                            className="input-field voucher-modal-full"
                                            style={{ minHeight: '80px' }}
                                            placeholder="Remarks"
                                            value={paymentUpdateForm.remarks}
                                            onChange={(e) => setPaymentUpdateForm((prev) => ({ ...prev, remarks: e.target.value }))}
                                        />
                                    </div>
                                    {allowedNextStatuses.length === 0 && (
                                        <p className="voucher-modal-muted" style={{ marginTop: '0.75rem' }}>
                                            No further transitions are allowed from this payment status.
                                        </p>
                                    )}
                                    <button
                                        className="btn btn-primary"
                                        style={{ marginTop: '0.75rem' }}
                                        onClick={updatePaymentStatus}
                                        disabled={allowedNextStatuses.length === 0}
                                    >
                                        Save Payment Update
                                    </button>
                                </div>

                                <div style={{ marginTop: '1rem' }}>
                                    <h4 style={{ margin: '0 0 0.6rem 0' }}>Timeline</h4>
                                    {paymentLogData?.logs?.length === 0 ? (
                                        <p className="voucher-modal-muted">No payment events logged yet.</p>
                                    ) : (
                                        paymentLogData.logs.map((log) => (
                                            <div key={log.id} className="voucher-modal-log-row">
                                                <div className="voucher-modal-log-head">
                                                    <div>
                                                        <strong>{log.old_status || '-'} → {log.new_status}</strong>
                                                        {log.reference_no ? ` | Ref: ${log.reference_no}` : ''}
                                                        {log.remarks ? ` | ${log.remarks}` : ''}
                                                    </div>
                                                    <div className="voucher-modal-muted">{formatDateTime(log.created_at)}</div>
                                                </div>
                                                <div style={{ color: 'var(--text-body)', fontSize: '0.875rem' }}>by {log.action_by_name || 'system'}</div>
                                            </div>
                                        ))
                                    )}
                                </div>
                                        </>
                                    );
                                })()}
                            </>
                        )}
                    </div>
                </div>
            )}

            {/* Summary Stats */}
            <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
                    <div className="text-sm font-semibold text-amber-700">Pending</div>
                    <div className="mt-2 text-4xl font-bold text-amber-800">{pendingCount}</div>
                </div>

                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5">
                    <div className="text-sm font-semibold text-emerald-700">Approved</div>
                    <div className="mt-2 text-4xl font-bold text-emerald-800">{approvedCount}</div>
                </div>

                <div className="rounded-xl border border-red-200 bg-red-50 p-5">
                    <div className="text-sm font-semibold text-red-700">Rejected</div>
                    <div className="mt-2 text-4xl font-bold text-red-800">{rejectedCount}</div>
                </div>
            </div>
            {/* Resubmit Modal */}
            {resubmitVoucher && (
                <div className="voucher-modal-backdrop">
                    <div className="voucher-modal voucher-modal-md">
                        <div className="voucher-modal-header voucher-modal-header-lined">
                            <h2 className="voucher-modal-title">
                                {resubmitMode === 'respond' ? 'Respond to Approver' : 'Resubmit Voucher'}
                            </h2>
                            <span className="voucher-modal-chip">
                                {resubmitVoucher.jcc_number || `JCC${String(resubmitVoucher.id).padStart(4, '0')}`}
                            </span>
                        </div>

                        {resubmitMode === 'respond' ? (
                            <div className="voucher-modal-warning" style={{ background: '#FFFBEB', borderColor: '#FCD34D' }}>
                                <div className="voucher-modal-warning-head">
                                    <svg width="20" height="20" fill="none" stroke="#D97706" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                    </svg>
                                    <strong>{resubmitVoucher.info_request_by || 'Approver'} needs more info</strong>
                                </div>
                                <p style={{ margin: 0, color: '#92400E', fontSize: '0.95rem', lineHeight: 1.5 }}>
                                    {resubmitVoucher.info_request_note}
                                </p>
                            </div>
                        ) : resubmitVoucher.status === 'recalled' ? (
                            <div className="voucher-modal-warning" style={{ background: '#FFF7ED', borderColor: '#FDBA74' }}>
                                <div className="voucher-modal-warning-head">
                                    <svg width="20" height="20" fill="none" stroke="#EA580C" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a5 5 0 015 5v2M3 10l4-4m-4 4l4 4" />
                                    </svg>
                                    <strong>You recalled this claim</strong>
                                </div>
                                <p style={{ margin: 0, color: '#9A3412', fontSize: '0.95rem', lineHeight: 1.5 }}>
                                    {resubmitVoucher.recall_reason
                                        ? resubmitVoucher.recall_reason
                                        : 'Edit any fields below and resubmit — it keeps the same JCC number and goes back for approval. The PO budget is not charged twice.'}
                                </p>
                            </div>
                        ) : (
                            <div className="voucher-modal-warning">
                                <div className="voucher-modal-warning-head">
                                    <svg width="20" height="20" fill="none" stroke="#DC2626" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                    </svg>
                                    <strong>Rejection Reason</strong>
                                </div>
                                <p style={{ margin: 0, color: '#7F1D1D', fontSize: '0.95rem', lineHeight: 1.5 }}>
                                    {resubmitVoucher.approver1_status === 'rejected' ? resubmitVoucher.approver1_remark : resubmitVoucher.approver2_remark}
                                </p>
                            </div>
                        )}

                        {resubmitMode === 'respond' && (
                            <div className="input-group" style={{ marginBottom: '1.25rem' }}>
                                <label className="input-label">Your response to the approver</label>
                                <textarea
                                    rows="2"
                                    value={resubmitData.responseNote}
                                    onChange={(e) => setResubmitData({ ...resubmitData, responseNote: e.target.value })}
                                    className="input-field"
                                    placeholder="Reply to their question and update any fields below if needed"
                                    style={{ resize: 'vertical', minHeight: '70px' }}
                                />
                            </div>
                        )}

                        <div className="input-group" style={{ marginBottom: '1.25rem' }}>
                            <label className="input-label">
                                Description / Purpose
                            </label>
                            <textarea
                                rows="3"
                                value={resubmitData.description}
                                onChange={(e) => setResubmitData({ ...resubmitData, description: e.target.value })}
                                className="input-field"
                                style={{ resize: 'vertical', minHeight: '90px' }}
                            />
                        </div>

                        <div className="voucher-modal-grid" style={{ marginBottom: '1.25rem' }}>
                            <div className="input-group">
                                <label className="input-label">Gross Amount (₹)</label>
                                <input
                                    type="number"
                                    value={resubmitData.gross_amount}
                                    onChange={(e) => setResubmitData({ ...resubmitData, gross_amount: e.target.value })}
                                    className="input-field"
                                />
                            </div>
                            <div className="input-group">
                                <label className="input-label">Basic Amount (₹)</label>
                                <input
                                    type="number"
                                    value={resubmitData.basic_amount}
                                    onChange={(e) => setResubmitData({ ...resubmitData, basic_amount: e.target.value })}
                                    className="input-field"
                                />
                            </div>
                        </div>

                        <div className="voucher-modal-grid" style={{ marginBottom: '2rem' }}>
                            <div className="input-group">
                                <label className="input-label">PO Number</label>
                                <input
                                    type="text"
                                    value={resubmitData.po_number}
                                    onChange={(e) => setResubmitData({ ...resubmitData, po_number: e.target.value })}
                                    className="input-field"
                                />
                            </div>
                            <div className="input-group">
                                <label className="input-label">Invoice Number</label>
                                <input
                                    type="text"
                                    value={resubmitData.invoice_number}
                                    onChange={(e) => setResubmitData({ ...resubmitData, invoice_number: e.target.value })}
                                    className="input-field"
                                />
                            </div>
                        </div>

                        {/* Only on a resubmit: responding to an approver's query goes to a
                            different endpoint, which takes no file. */}
                        {resubmitMode !== 'respond' && (
                            <div className="voucher-modal-grid" style={{ marginBottom: '2rem' }}>
                                <div className="input-group">
                                    <label className="input-label">Project Code</label>
                                    <input
                                        type="text"
                                        value={resubmitData.project_code}
                                        onChange={(e) => setResubmitData({ ...resubmitData, project_code: e.target.value })}
                                        className="input-field"
                                    />
                                </div>
                                <div className="input-group">
                                    <label className="input-label">Replace Invoice</label>
                                    <input
                                        type="file"
                                        accept="application/pdf,image/jpeg,image/jpg,image/png"
                                        onChange={(e) => setResubmitData({ ...resubmitData, attachment: e.target.files?.[0] || null })}
                                        className="input-field"
                                    />
                                    {/* Says what leaving it empty does — otherwise a claim
                                        recalled to fix an amount looks like it needs the
                                        invoice uploading all over again. */}
                                    <small className="text-muted" style={{ fontSize: '0.76rem' }}>
                                        {resubmitData.attachment
                                            ? `Replacing with ${resubmitData.attachment.name}`
                                            : resubmitVoucher?.attachment_path
                                                ? 'Leave empty to keep the current invoice'
                                                : 'No invoice attached yet'}
                                    </small>
                                </div>
                            </div>
                        )}

                        <div className="voucher-modal-actions">
                            <button
                                onClick={closeResubmitModal}
                                className="btn btn-outline"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleSubmitResubmission}
                                className="btn btn-primary"
                            >
                                {resubmitMode === 'respond' ? 'Send Response & Resend' : 'Confirm Resubmission'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default VoucherHistoryPage;

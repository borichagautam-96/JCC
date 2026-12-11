import React, { useState, useEffect, useRef } from 'react';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import { useLocation, useNavigate } from 'react-router-dom';
import { formatDate, formatDateTime } from '../utils/datetime';
import PageSkeleton, { TableSkeleton } from '../components/PageSkeleton';
import InvoiceDetailsDialog from '../components/InvoiceDetailsDialog';

const AssignedInvoicesPage = () => {
    const { user, getToken } = useAuth();
    const isAdmin = String(user?.role || '').toLowerCase() === 'admin';
    const navigate = useNavigate();
    const location = useLocation();
    const [assignedInvoices, setAssignedInvoices] = useState([]);
    const [invoiceHistories, setInvoiceHistories] = useState({});
    const [loadingHistoryId, setLoadingHistoryId] = useState(null);
    const [selectedInvoice, setSelectedInvoice] = useState(null);
    const modalContentRef = useRef(null);
    const lastProcessedFocusKeyRef = useRef('');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        fetchAssignedInvoices();
    }, []);

    useEffect(() => {
        const queryParams = new URLSearchParams(location.search || '');

        const parsePositiveNumber = (value) => {
            if (value === undefined || value === null || String(value).trim() === '') return null;
            const parsed = Number(value);
            return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
        };

        const stateFocusInvoiceId = parsePositiveNumber(location.state?.focusInvoiceId);
        const queryFocusInvoiceId = parsePositiveNumber(queryParams.get('focusInvoiceId'));
        const focusInvoiceId = queryFocusInvoiceId || stateFocusInvoiceId;

        const focusPoNumber = String(
            queryParams.get('focusPoNumber') || location.state?.focusPoNumber || ''
        ).trim();
        const focusInvoiceNumber = String(
            queryParams.get('focusInvoiceNumber') || location.state?.focusInvoiceNumber || ''
        ).trim();
        const focusInvoiceSnapshot = location.state?.focusInvoice || null;

        const shouldOpenHistory = queryParams.get('openHistory') === '1' || Boolean(location.state?.openHistory);

        const hasFocusTarget = Boolean(focusInvoiceId) || Boolean(focusPoNumber) || Boolean(focusInvoiceNumber) || Boolean(focusInvoiceSnapshot);
        if (!hasFocusTarget) {
            return;
        }

        const focusKey = `${location.key}|${focusInvoiceId || ''}|${focusPoNumber}|${focusInvoiceNumber}|${focusInvoiceSnapshot?.id || ''}|${shouldOpenHistory ? 'history' : 'details'}`;
        if (lastProcessedFocusKeyRef.current === focusKey) {
            return;
        }

        const targetInvoice = (Array.isArray(assignedInvoices) && assignedInvoices.length > 0
            ? assignedInvoices.find((invoice) => Number(invoice.id) === focusInvoiceId)
                || assignedInvoices.find((invoice) => String(invoice.po_number || '').trim() === focusPoNumber)
                || assignedInvoices.find((invoice) => String(invoice.invoice_number || '').trim() === focusInvoiceNumber)
            : null)
            || focusInvoiceSnapshot;
        if (!targetInvoice) {
            return;
        }

        // Let page transition finish first, then open deep-linked details.
        const timerId = globalThis.setTimeout(() => {
            setSelectedInvoice(targetInvoice);
            if (shouldOpenHistory && !invoiceHistories[targetInvoice.id]) {
                loadInvoiceHistory(targetInvoice.id);
            }
            lastProcessedFocusKeyRef.current = focusKey;
        }, 260);
        return () => globalThis.clearTimeout(timerId);
    }, [assignedInvoices, location.key, location.search, location.state]);

    const fetchAssignedInvoices = async () => {
        try {
            setError('');
            const response = await fetch('/api/invoices/assigned', {
                headers: { 'Authorization': `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() }
            });
            if (response.ok) {
                const data = await response.json();
                setAssignedInvoices(data);
            } else {
                let message = 'Failed to load assigned invoices';
                try {
                    const errorData = await response.json();
                    message = errorData?.error || message;
                } catch {
                    // Keep fallback message when backend response is not JSON.
                }
                setAssignedInvoices([]);
                setError(message);
            }
        } catch (error) {
            console.error('Error fetching assigned invoices', error);
            setAssignedInvoices([]);
            setError('Failed to load assigned invoices');
        } finally {
            setLoading(false);
        }
    };

    const handleCreateVoucher = (invoice) => {
        navigate('/create-voucher', { state: { invoiceData: invoice } });
    };

    const isAssignedToCurrentUser = (invoice) => {
        if (!user) return false;
        return invoice.assigned_to_user_id === user.id
            || (!!user.ps_number && invoice.assigned_to === user.ps_number)
            || (!!user.name && invoice.assigned_to === user.name);
    };

    const handleAcceptInvoice = async (invoiceId) => {
        try {
            const response = await fetch(`/api/invoices/${invoiceId}/accept`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
            });

            if (!response.ok) {
                const data = await response.json();
                throw new Error(data.error || 'Failed to accept invoice');
            }

            await fetchAssignedInvoices();
        } catch (acceptError) {
            console.error('Error accepting invoice:', acceptError);
            setError(acceptError.message || 'Failed to accept invoice');
        }
    };

    const loadInvoiceHistory = async (invoiceId) => {
        setLoadingHistoryId(invoiceId);
        try {
            const response = await fetch(`/api/invoices/${invoiceId}/history`, {
                headers: {
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
            });

            if (!response.ok) {
                const data = await response.json();
                throw new Error(data.error || 'Failed to load history');
            }

            const historyData = await response.json();
            setInvoiceHistories((prev) => ({ ...prev, [invoiceId]: historyData }));
        } catch (historyError) {
            console.error('Error loading invoice history:', historyError);
            setError(historyError.message || 'Failed to load invoice history');
        } finally {
            setLoadingHistoryId(null);
        }
    };

    const handleToggleHistory = async (invoiceId) => {
        if (invoiceHistories[invoiceId]) {
            setInvoiceHistories((prev) => {
                const next = { ...prev };
                delete next[invoiceId];
                return next;
            });
            return;
        }

        await loadInvoiceHistory(invoiceId);
    };

    const openDetails = (invoice) => {
        setSelectedInvoice(invoice);
    };

    const closeDetails = () => {
        setSelectedInvoice(null);
    };

    useEffect(() => {
        if (!selectedInvoice) return undefined;

        const handleEscKey = (event) => {
            if (event.key === 'Escape') {
                closeDetails();
            }
        };

        const handleOutsideClick = (event) => {
            const modalElement = modalContentRef.current;
            if (!modalElement) return;
            if (!modalElement.contains(event.target)) {
                closeDetails();
            }
        };

        globalThis.addEventListener('keydown', handleEscKey);
        globalThis.addEventListener('mousedown', handleOutsideClick);
        return () => {
            globalThis.removeEventListener('keydown', handleEscKey);
            globalThis.removeEventListener('mousedown', handleOutsideClick);
        };
    }, [selectedInvoice]);

    let content;
    if (loading) {
        content = (
            <TableSkeleton rows={6} columns={6} />
        );
    } else if (error) {
        content = (
            <div className="p-lg bg-red-50 text-red-600 rounded-md border border-red-100">
                {error}
            </div>
        );
    } else {
        content = (
            <div className="glass-card overflow-hidden">
                <div className="table-container">
                    <table className="table jcc-rows">
                        <thead>
                            <tr>
                                <th>PO Number</th>
                                <th>Amount</th>
                                <th>Time Assigned</th>
                                <th>Assigned By</th>
                                {isAdmin && <th>Assigned To</th>}
                                <th>Accepted Status</th>
                                <th>Action</th>
                            </tr>
                        </thead>
                        <tbody>
                            {assignedInvoices.length === 0 ? (
                                <tr>
                                    <td colSpan={isAdmin ? 7 : 6} className="text-center" style={{ color: 'var(--text-muted)', padding: '1.5rem' }}>
                                        No assigned invoices found.
                                    </td>
                                </tr>
                            ) : assignedInvoices.map((invoice) => {
                                const isVoucherCreated = invoice.status === 'voucher_created';
                                const acceptedStatus = isVoucherCreated
                                    ? 'Claim Submitted'
                                    : invoice.accepted_at
                                        ? 'Accepted'
                                        : 'Pending';
                                const statusClass = isVoucherCreated
                                    ? 'status-approved'
                                    : invoice.accepted_at
                                        ? 'status-info'
                                        : 'status-pending';

                                return (
                                    <React.Fragment key={invoice.id}>
                                        <tr>
                                            <td>{invoice.po_number || '-'}</td>
                                            <td>₹{Number.parseFloat(invoice.amount || 0).toLocaleString()}</td>
                                            <td>{formatDateTime(invoice.assigned_at || invoice.created_at)}</td>
                                            <td>{invoice.assigned_by_name || invoice.uploader_name || '-'}</td>
                                            {isAdmin && <td>{invoice.assigned_to_name || invoice.assigned_to || '-'}</td>}
                                            <td>
                                                <span className={`status-badge ${statusClass}`}>
                                                    {acceptedStatus}
                                                </span>
                                            </td>
                                            <td style={{ minWidth: '250px' }}>
                                                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                                                    {isAssignedToCurrentUser(invoice) && !invoice.accepted_at && !isVoucherCreated && (
                                                        <button
                                                            onClick={() => handleAcceptInvoice(invoice.id)}
                                                            className="btn btn-sm"
                                                            style={{ background: '#059669', color: 'white' }}
                                                        >
                                                            Accept
                                                        </button>
                                                    )}
                                                    {isAssignedToCurrentUser(invoice) && !isVoucherCreated && (
                                                        <button
                                                            onClick={() => handleCreateVoucher(invoice)}
                                                            className="btn btn-sm btn-primary"
                                                        >
                                                            Create Voucher
                                                        </button>
                                                    )}
                                                    <button
                                                        onClick={() => openDetails(invoice)}
                                                        className="btn btn-sm btn-outline"
                                                    >
                                                        Show More Details
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    </React.Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>
        );
    }

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <div className="page-header">
                    <div>
                        <h1 className="page-title">Assigned Invoices</h1>
                        <p className="page-subtitle">
                            {isAdmin
                                ? 'Track all assigned invoices and assignees'
                                : 'Track invoices assigned to you and who assigned them'}
                        </p>
                    </div>
                </div>

                {content}

                {selectedInvoice && (() => {
                    // Show the live row, so accepting here updates the popup too.
                    const live = assignedInvoices.find((i) => i.id === selectedInvoice.id) || selectedInvoice;
                    const voucherDone = live.status === 'voucher_created';
                    const mine = isAssignedToCurrentUser(live);
                    return (
                        <InvoiceDetailsDialog
                            invoice={live}
                            history={invoiceHistories[live.id]}
                            historyLoading={loadingHistoryId === live.id}
                            onLoadHistory={loadInvoiceHistory}
                            onClose={closeDetails}
                            canAccept={mine && !live.accepted_at && !voucherDone}
                            onAccept={async () => { await handleAcceptInvoice(live.id); await loadInvoiceHistory(live.id); }}
                            canCreateVoucher={mine && !voucherDone}
                            onCreateVoucher={() => handleCreateVoucher(live)}
                        />
                    );
                })()}
            </div>
        </div>
    );
};

export default AssignedInvoicesPage;

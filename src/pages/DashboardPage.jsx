import React, { useState, useEffect, useRef } from 'react';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import { useNavigate } from 'react-router-dom';
import { formatDate, formatDateTime, msSince, dateSortValue } from '../utils/datetime';
import KpiCard from '../components/KpiCard';
import TickRing from '../components/charts/TickRing';
import UtilizationMeter from '../components/charts/UtilizationMeter';
import { formatCompactINR } from '../components/charts/chartKit';
import Select from '../components/Select';
import PageSkeleton from '../components/PageSkeleton';
import EmptyState from '../components/EmptyState';
import { useSortable, SortTh } from '../utils/useSortable';
import CountUp from '../components/CountUp';
import { TopVendorsPanel, RecentActivityPanel, DuesSplitPanel, LowPoStrip, AgeChip, PanelHead, invoiceWaitDays, LATE_DAYS } from '../components/DashboardExtras';
import GlassTabs from '../components/GlassTabs';
import { ListChecks, ArrowRight, MessageCircleQuestionMark, ClipboardCheck, PencilLine, TriangleAlert, Hourglass, FileText, Wallet, ClipboardList } from 'lucide-react';
import InvoiceDetailsDialog from '../components/InvoiceDetailsDialog';

// What each sortable column sorts by (module scope: the hook needs a stable object).
const VENDOR_SORT = {
    vendor: (v) => v.vendor_name,
    dues: (v) => Number(v.total_dues),
    status: (v) => v.status,
    updated: (v) => v.last_updated,
};
const PO_SORT = {
    po: (p) => p.poNumber,
    vendor: (p) => p.vendorName,
    total: (p) => Number(p.totalAmount),
    used: (p) => Number(p.usedAmount),
    remaining: (p) => Number(p.remainingAmount),
    util: (p) => Number(p.utilizationPercent),
};

// Assigned invoices: "Waiting" is days since assignment (null once a voucher exists, which sinks to the bottom).
const ASSIGNED_SORT = {
    amount: (i) => Number(i.amount),
    date: (i) => dateSortValue(i.invoice_date, null),
    age: invoiceWaitDays,
};

const TABLE_ROWS = 5; // every table shows this many, then "Show all"

const DashboardPage = () => {
    const DEFAULT_ASSIGNED_INVOICES_LIMIT = 5;
    const [dashboardData, setDashboardData] = useState({
        totalDues: 0,
        pendingInvoices: 0,
        approvedInvoices: 0,
        vendorDues: [],
        recentActivity: [],
    });
    const [poBudget, setPoBudget] = useState([]);
    const poSort = useSortable(poBudget, PO_SORT, { key: 'util', dir: 'desc' }); // fullest budgets first
    const [assignedInvoices, setAssignedInvoices] = useState([]); // New state
    // Longest-waiting first, so the ones that are stuck are not hidden behind "Show more".
    const assignedSort = useSortable(assignedInvoices, ASSIGNED_SORT, { key: 'age', dir: 'desc' });
    const [showAllAssignedInvoices, setShowAllAssignedInvoices] = useState(false);
    const [showAllVendors, setShowAllVendors] = useState(false);
    const [showAllPos, setShowAllPos] = useState(false);
    // Which section of the dashboard is open; remembered on this device.
    const [tab, setTabState] = useState(() => {
        try { return localStorage.getItem('dash_tab') || 'overview'; } catch { return 'overview'; }
    });
    const setTab = (next) => {
        setTabState(next);
        try { localStorage.setItem('dash_tab', next); } catch { /* private mode */ }
    };
    const [selectedTrackedInvoice, setSelectedTrackedInvoice] = useState(null);
    const [invoiceHistories, setInvoiceHistories] = useState({});
    const [loadingHistoryId, setLoadingHistoryId] = useState(null);
    const modalContentRef = useRef(null);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState('all');
    const [pendingActions, setPendingActions] = useState({ toApprove: 0, drafts: 0, rejected: 0, pendingMine: 0, needsMyInput: 0 });
    const { getToken, user } = useAuth(); // Get user for role check
    const isAdmin = String(user?.role || '').toLowerCase() === 'admin';
    const navigate = useNavigate(); // For navigation
    const canViewAssignedInvoices = user?.role !== 'manager' && user?.role !== 'final_approver';

    const logActivity = async (payload) => {
        try {
            const token = getToken();
            if (!token) return;
            await fetch('/api/users/activity', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                    'X-Device-ID': getDeviceId(),
                },
                body: JSON.stringify(payload),
            });
        } catch (error) {
            console.warn('Dashboard activity log failed:', error);
        }
    };

    const fetchPendingActions = async () => {
        try {
            const res = await fetch('/api/jcc/pending-actions', {
                headers: { Authorization: `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() },
            });
            if (res.ok) setPendingActions(await res.json());
        } catch (error) {
            console.warn('Pending actions fetch failed:', error);
        }
    };

    useEffect(() => {
        fetchDashboardData();
        fetchPOBudget();
        fetchPendingActions();
        if (canViewAssignedInvoices) {
            fetchAssignedInvoices(); // Fetch assigned invoices
        } else {
            setAssignedInvoices([]);
        }
        const interval = setInterval(() => {
            fetchDashboardData();
            fetchPOBudget();
            if (canViewAssignedInvoices) {
                fetchAssignedInvoices();
            }
        }, 30000);
        return () => clearInterval(interval);
    }, [canViewAssignedInvoices]);

    // ... (fetchDashboardData and fetchPOBudget remain same)

    const fetchAssignedInvoices = async () => {
        try {
            const response = await fetch('/api/invoices/assigned', {
                headers: { 'Authorization': `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() }
            });
            if (response.ok) {
                const data = await response.json();
                setAssignedInvoices(Array.isArray(data) ? data : []);
            } else {
                setAssignedInvoices([]);
            }
        } catch (error) {
            console.error('Error fetching assigned invoices:', error);
            setAssignedInvoices([]);
        }
    };

    const fetchDashboardData = async () => {
        try {
            const response = await fetch('/api/dashboard/summary', {
                headers: {
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
            });
            if (!response.ok) {
                setDashboardData({
                    totalDues: 0,
                    pendingInvoices: 0,
                    approvedInvoices: 0,
                    vendorDues: [],
                    recentActivity: [],
                });
                return;
            }

            const data = await response.json();
            setDashboardData({
                totalDues: Number(data?.totalDues || 0),
                pendingInvoices: Number(data?.pendingInvoices || 0),
                approvedInvoices: Number(data?.approvedInvoices || 0),
                vendorDues: Array.isArray(data?.vendorDues) ? data.vendorDues : [],
                recentActivity: Array.isArray(data?.recentActivity) ? data.recentActivity : [],
                trend: data?.trend && Array.isArray(data.trend.submitted) ? data.trend : null,
                aging: data?.aging || null,
            });
        } catch (error) {
            console.error('Error fetching dashboard data:', error);
            setDashboardData({
                totalDues: 0,
                pendingInvoices: 0,
                approvedInvoices: 0,
                vendorDues: [],
                recentActivity: [],
            });
        } finally {
            setLoading(false);
        }
    };

    const fetchPOBudget = async () => {
        try {
            const response = await fetch('/api/dashboard/po-budget', {
                headers: {
                    'Authorization': `Bearer ${getToken()}`,
                    'X-Device-ID': getDeviceId(),
                },
            });
            if (!response.ok) {
                setPoBudget([]);
                return;
            }
            const data = await response.json();
            setPoBudget(Array.isArray(data) ? data : []);
        } catch (error) {
            console.error('Error fetching PO budget:', error);
            setPoBudget([]);
        }
    };

    const isAssignedToCurrentUser = (invoice) => {
        if (!user) return false;
        return invoice.assigned_to_user_id === user.id
            || (!!user.ps_number && invoice.assigned_to === user.ps_number)
            || (!!user.name && invoice.assigned_to === user.name);
    };

    const actionGroupStyle = {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '0.5rem',
        flexWrap: 'wrap'
    };

    const trackButtonStyle = {
        background: '#1E3A5F',
        color: 'white',
        border: '1px solid #2C4B73',
        borderRadius: '8px',
        padding: '0.45rem 0.85rem',
        fontSize: '0.82rem',
        fontWeight: 600,
        lineHeight: 1.2,
        cursor: 'pointer',
        whiteSpace: 'nowrap'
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
        } finally {
            setLoadingHistoryId(null);
        }
    };

    const handleTrackAssignment = (invoice) => {
        setSelectedTrackedInvoice(invoice);
        loadInvoiceHistory(invoice.id);
        logActivity({
            eventName: 'dashboard.track_assignment.open',
            module: 'dashboard',
            screen: '/dashboard',
            entityType: 'invoice',
            entityId: invoice.id,
            metadata: { poNumber: invoice.po_number, invoiceNumber: invoice.invoice_number },
        });
    };

    const closeTrackModal = () => {
        setSelectedTrackedInvoice(null);
    };

    const currentTrackedIndex = selectedTrackedInvoice
        ? assignedInvoices.findIndex((invoice) => Number(invoice.id) === Number(selectedTrackedInvoice.id))
        : -1;

    const hasPrevTrackedInvoice = currentTrackedIndex > 0;
    const hasNextTrackedInvoice = currentTrackedIndex >= 0 && currentTrackedIndex < assignedInvoices.length - 1;

    const openTrackedInvoiceAt = (index) => {
        if (index < 0 || index >= assignedInvoices.length) return;
        const invoice = assignedInvoices[index];
        if (!invoice) return;
        setSelectedTrackedInvoice(invoice);
        loadInvoiceHistory(invoice.id);
    };

    const handleOpenPrevTrackedInvoice = () => {
        if (!hasPrevTrackedInvoice) return;
        openTrackedInvoiceAt(currentTrackedIndex - 1);
        logActivity({
            eventName: 'dashboard.track_assignment.prev',
            module: 'dashboard',
            screen: '/dashboard',
            entityType: 'invoice',
            entityId: assignedInvoices[currentTrackedIndex - 1]?.id,
        });
    };

    const handleOpenNextTrackedInvoice = () => {
        if (!hasNextTrackedInvoice) return;
        openTrackedInvoiceAt(currentTrackedIndex + 1);
        logActivity({
            eventName: 'dashboard.track_assignment.next',
            module: 'dashboard',
            screen: '/dashboard',
            entityType: 'invoice',
            entityId: assignedInvoices[currentTrackedIndex + 1]?.id,
        });
    };

    const copyTextToClipboard = async (value, label) => {
        const text = String(value || '').trim();
        if (!text) return;
        try {
            await globalThis.navigator.clipboard.writeText(text);
            logActivity({
                eventName: 'dashboard.copy',
                module: 'dashboard',
                screen: '/dashboard',
                entityType: 'invoice',
                entityId: selectedTrackedInvoice?.id,
                metadata: { label },
            });
        } catch (error) {
            console.warn(`Failed to copy ${label}:`, error);
        }
    };

    const shareTextValue = async (value, label) => {
        const text = String(value || '').trim();
        if (!text) return;
        try {
            if (globalThis.navigator.share) {
                await globalThis.navigator.share({ title: label, text: `${label}: ${text}` });
                logActivity({
                    eventName: 'dashboard.share',
                    module: 'dashboard',
                    screen: '/dashboard',
                    entityType: 'invoice',
                    entityId: selectedTrackedInvoice?.id,
                    metadata: { label },
                });
            } else {
                await copyTextToClipboard(text, label);
            }
        } catch (error) {
            console.warn(`Share canceled/failed for ${label}:`, error);
        }
    };

    const safeVendorDues = Array.isArray(dashboardData?.vendorDues) ? dashboardData.vendorDues : [];

    // Claims that have waited a week or more for an approver light the Pending tile's edge:
    // amber once any has waited 7 days, red once any has waited 14.
    const aging = dashboardData?.aging;
    const waitingAlert = aging && aging.stale > 0
        ? {
            tone: aging.late > 0 ? 'red' : 'amber',
            text: aging.late > 0
                ? `${aging.late} waiting over 14 days`
                : `${aging.stale} waiting over 7 days`,
        }
        : null;

    const filteredVendorDues = safeVendorDues.filter((vendor) => {
        if (filter === 'all') return true;
        return vendor.status === filter;
    });
    const vendorSort = useSortable(filteredVendorDues, VENDOR_SORT);

    // The ring and the panel beside it follow the dropdown, built from the very rows the
    // table lists: "Pending Only" shows just the pending dues, "Approved Only" just the
    // approved ones, "All Vendors" both.
    const dueOf = (v) => Number(v.total_dues) || 0;
    const duesApproved = filteredVendorDues.filter((v) => v.status === 'approved').reduce((s, v) => s + dueOf(v), 0);
    const duesPending = filteredVendorDues.filter((v) => v.status !== 'approved').reduce((s, v) => s + dueOf(v), 0);
    const duesSlices = [
        ...(filter !== 'approved' ? [{ key: 'pending', label: 'Pending approval', value: duesPending, color: 'var(--stat-amber)' }] : []),
        ...(filter !== 'pending' ? [{ key: 'approved', label: 'Approved', value: duesApproved, color: 'var(--stat-emerald)' }] : []),
    ];
    const duesCenterLabel = filter === 'pending' ? 'Pending dues' : filter === 'approved' ? 'Approved dues' : 'Total dues';
    const duesTotal = duesApproved + duesPending;
    const rupees = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;

    // Who is holding these dues: the same owner the table's "Approved/Pending With" column
    // shows (see getApprovalOwner), grouped so each person appears once with their total.
    const ownerOf = (v) => {
        if (v.status === 'approved') return v.approver2_name || v.approver1_name || 'Approver';
        if (v.approver1_status === 'approved' && v.approver2_status === 'pending') return v.approver2_name || 'Approver 2';
        return v.approver1_name || 'Approver 1';
    };
    const holderMap = new Map();
    filteredVendorDues.forEach((v) => {
        const approved = v.status === 'approved';
        const key = `${approved ? 'a' : 'p'}|${ownerOf(v)}`;
        const g = holderMap.get(key) || { key, approved, owner: ownerOf(v), total: 0, count: 0, oldestMs: null, latest: null };
        g.total += dueOf(v);
        g.count += 1;
        const age = msSince(v.last_updated);
        if (age != null && (g.oldestMs == null || age > g.oldestMs)) { g.oldestMs = age; g.oldest = v.last_updated; }
        holderMap.set(key, g);
    });
    // Pending first (that is where action is needed), biggest amount first within each.
    const holders = [...holderMap.values()].sort((a, b) => (a.approved - b.approved) || (b.total - a.total));
    const HOLDERS_SHOWN = 4;
    const holdersTitle = filter === 'pending' ? 'Waiting on' : filter === 'approved' ? 'Approved by' : 'Who holds these dues';
    const daysOf = (ms) => Math.max(0, Math.floor(ms / 86400000));

    const hasMoreAssignedInvoices = assignedInvoices.length > DEFAULT_ASSIGNED_INVOICES_LIMIT;
    const displayedAssignedInvoices = showAllAssignedInvoices
        ? assignedSort.rows
        : assignedSort.rows.slice(0, DEFAULT_ASSIGNED_INVOICES_LIMIT);

    // A "running low" chip opens the PO tab (and the whole list, in case the row is below the first few),
    // scrolls to its row and lights it briefly.
    const jumpToPo = (poNumber) => {
        const find = () => document.querySelector(`tr[data-po="${CSS.escape(String(poNumber))}"]`);
        const flash = (row) => {
            row.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
            row.classList.remove('po-flash');
            void row.offsetWidth; // eslint-disable-line no-void
            row.classList.add('po-flash');
            window.setTimeout(() => row.classList.remove('po-flash'), 1600);
        };
        const now = find();
        if (now) { flash(now); return; }
        setTab('pos');
        setShowAllPos(true);
        window.setTimeout(() => { const row = find(); if (row) flash(row); }, 120);
    };

    const getApprovalOwner = (vendor) => {
        if (vendor.status === 'approved') {
            return vendor.approver2_name || vendor.approver1_name || '-';
        }

        if (vendor.approver1_status === 'approved' && vendor.approver2_status === 'pending') {
            return `Pending with ${vendor.approver2_name || 'Approver 2'}`;
        }

        return `Pending with ${vendor.approver1_name || 'Approver 1'}`;
    };

    const getApprovalTime = (vendor) => {
        if (vendor.status === 'approved') {
            return formatDateTime(vendor.approver2_date || vendor.approver1_date);
        }

        if (vendor.approver1_status === 'approved') {
            return `L1 approved on ${formatDateTime(vendor.approver1_date)}`;
        }

        return '-';
    };

    useEffect(() => {
        if (!selectedTrackedInvoice) return undefined;

        const handleEscKey = (event) => {
            if (event.key === 'Escape') {
                closeTrackModal();
            }
        };

        const handleOutsideClick = (event) => {
            const modalElement = modalContentRef.current;
            if (!modalElement) return;
            if (!modalElement.contains(event.target)) {
                closeTrackModal();
            }
        };

        globalThis.addEventListener('keydown', handleEscKey);
        globalThis.addEventListener('mousedown', handleOutsideClick);
        return () => {
            globalThis.removeEventListener('keydown', handleEscKey);
            globalThis.removeEventListener('mousedown', handleOutsideClick);
        };
    }, [selectedTrackedInvoice]);

    if (loading) {
        return <PageSkeleton kpis={3} table rows={6} columns={6} />;
    }

    // What needs this person, in the order it matters. Each tile only exists when its count is above zero.
    const myActions = [
        { key: 'input', count: pendingActions.needsMyInput, label: 'Info requested — respond', to: '/voucher-history', color: 'var(--stat-amber)', icon: MessageCircleQuestionMark },
        { key: 'approve', count: pendingActions.toApprove, label: 'Claims to approve', to: '/coordinator', color: 'var(--stat-amber)', icon: ClipboardCheck },
        { key: 'drafts', count: pendingActions.drafts, label: 'Drafts to finish', to: '/voucher', color: 'var(--stat-indigo)', icon: PencilLine },
        { key: 'rejected', count: pendingActions.rejected, label: 'Rejected — need fixing', to: '/voucher-history', color: 'var(--stat-red)', icon: TriangleAlert },
        { key: 'mine', count: pendingActions.pendingMine, label: 'My claims in progress', to: '/voucher-history', color: 'var(--stat-blue)', icon: Hourglass },
    ].filter((a) => a.count > 0);
    const myActionsTotal = myActions.reduce((n, a) => n + a.count, 0);

    const openInvoices = assignedInvoices.filter((i) => i.status !== 'voucher_created').length;
    const lateInvoices = assignedInvoices.filter((i) => (invoiceWaitDays(i) ?? -1) >= LATE_DAYS).length;
    const pendingEntries = safeVendorDues.filter((v) => v.status !== 'approved').length;
    const lowPos = poBudget.filter((p) => Number(p.utilizationPercent) >= 80);
    const tabs = [
        { key: 'overview', label: 'Overview' },
        ...(canViewAssignedInvoices && assignedInvoices.length > 0
            ? [{ key: 'invoices', label: 'Invoices', badge: lateInvoices > 0 ? { text: `${lateInvoices} late`, tone: 'red' } : openInvoices > 0 ? { text: String(openInvoices), tone: 'none' } : null }]
            : []),
        { key: 'vendors', label: 'Vendor dues', badge: pendingEntries > 0 ? { text: `${pendingEntries} pending`, tone: 'amber' } : null },
        { key: 'pos', label: 'PO budget', badge: lowPos.length > 0 ? { text: `${lowPos.length} low`, tone: lowPos.some((p) => p.remainingAmount <= 0) ? 'red' : 'amber' } : null },
    ];
    const activeTab = tabs.some((t) => t.key === tab) ? tab : 'overview';

    return (
        <div className="container page-shell">
            <div className="fade-in">
                {/* Header */}
                <div className="page-header">
                    <div>
                        <h1 className="page-title">Vendor Dues Dashboard</h1>
                        <p className="page-subtitle">Real-time tracking of all vendor payments</p>
                    </div>

                </div>

                {/* What needs me: a slim row, not a panel */}
                {myActions.length > 0 && (
                    <section className="needs" aria-label="My pending actions">
                        <span className="needs-label">
                            <ListChecks size={16} aria-hidden="true" />
                            Needs you
                            <span className="needs-total">{myActionsTotal}</span>
                        </span>
                        <div className="needs-chips">
                            {myActions.map((a, i) => {
                                const Icon = a.icon;
                                return (
                                    <button key={a.key} type="button" className="needs-chip" style={{ '--c': a.color, '--i': i }} onClick={() => navigate(a.to)}>
                                        <Icon size={15} aria-hidden="true" />
                                        <CountUp className="needs-num" value={a.count} />
                                        <span className="needs-text">{a.label}</span>
                                        <ArrowRight className="needs-arrow" size={13} aria-hidden="true" />
                                    </button>
                                );
                            })}
                        </div>
                    </section>
                )}

                {/* Stats Cards */}
                <div className="card-grid mb-xl dash-kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
                    <KpiCard index={0} label="Total Dues" value={Number(dashboardData.totalDues) || 0} prefix="₹" color="var(--stat-blue)" hint="View approved claims" onClick={() => navigate('/voucher-history?status=approved')} trend={{ data: dashboardData.trend?.dues, label: 'Amount approved per week', unit: ' rupees' }} />
                    <KpiCard index={1} label="Pending Invoices" value={Number(dashboardData.pendingInvoices) || 0} color="var(--stat-amber)" hint="View pending claims" onClick={() => navigate('/voucher-history?status=pending')} trend={{ data: dashboardData.trend?.submitted, label: 'Claims raised per week' }} alert={waitingAlert} />
                    <KpiCard index={2} label="Approved Invoices" value={Number(dashboardData.approvedInvoices) || 0} color="var(--stat-emerald)" hint="View approved claims" onClick={() => navigate('/voucher-history?status=approved')} trend={{ data: dashboardData.trend?.approved, label: 'Claims approved per week' }} />
                </div>

                {/* One section at a time. Badges carry what needs attention without opening the tab. */}
                <div className="dash-tabs">
                    <GlassTabs label="Dashboard sections" value={activeTab} onChange={setTab} tabs={tabs} />
                </div>

                {activeTab === 'overview' && (
                    <div key="overview" className="dash-pane">
                        <LowPoStrip pos={poBudget} onJump={jumpToPo} />
                <div className="dxp-row dxp-row--overview">
                    <div className="dxp-col">
                        <DuesSplitPanel vendorDues={dashboardData.vendorDues} />
                        <TopVendorsPanel vendorDues={dashboardData.vendorDues} />
                    </div>
                    <RecentActivityPanel events={dashboardData.recentActivity} onOpen={(q) => navigate(`/voucher-history?q=${encodeURIComponent(q)}`)} />
                </div>

                    </div>
                )}

                {activeTab === 'invoices' && (
                    <div key="invoices" className="dash-pane">
                {canViewAssignedInvoices && assignedInvoices.length > 0 && (
                    <section className="glass-card dxp" aria-label="Assigned invoices">
                        <PanelHead
                            icon={FileText}
                            title={isAdmin ? 'All assigned invoices' : 'Invoices assigned to you'}
                            sub={`${openInvoices} waiting for a voucher${lateInvoices > 0 ? ` · ${lateInvoices} late` : ''}`}
                        />

                        <div className="table-container table-scroll">
                            <table className="table jcc-rows">
                                <thead>
                                    <tr>
                                        <th>Invoice No</th>
                                        <th>PO Number</th>
                                        <th>Vendor</th>
                                        <SortTh k="amount" sort={assignedSort.sort} onSort={assignedSort.requestSort}>Amount</SortTh>
                                        <SortTh k="date" sort={assignedSort.sort} onSort={assignedSort.requestSort}>Date</SortTh>
                                        <SortTh k="age" sort={assignedSort.sort} onSort={assignedSort.requestSort}>Waiting</SortTh>
                                        <th>Assigned By</th>
                                        {isAdmin && <th>Assigned To</th>}
                                        <th style={{ textAlign: 'center', width: '240px' }}>Action</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {displayedAssignedInvoices.map((invoice) => (
                                        <tr key={invoice.id || invoice.invoice_number}>
                                            <td style={{ fontWeight: 600 }}>{invoice.invoice_number}</td>
                                            <td>{invoice.po_number || '-'}</td>
                                            <td>{invoice.vendor_name}</td>
                                            <td>₹{invoice.amount?.toLocaleString()}</td>
                                            <td>{formatDate(invoice.invoice_date)}</td>
                                            <td><AgeChip invoice={invoice} /></td>
                                            <td>{invoice.assigned_by_name || invoice.uploader_name || '-'}</td>
                                            {isAdmin && <td>{invoice.assigned_to_name || invoice.assigned_to || '-'}</td>}
                                            <td style={{ width: '240px', minWidth: '240px', verticalAlign: 'middle', textAlign: 'center', paddingRight: '1.25rem' }}>
                                                {isAssignedToCurrentUser(invoice) ? (
                                                    <div style={actionGroupStyle}>
                                                        {invoice.status !== 'voucher_created' && (
                                                            <button
                                                                className="btn btn-sm btn-primary"
                                                                onClick={() => navigate('/create-voucher', { state: { invoiceData: invoice } })}
                                                            >
                                                                Create Voucher
                                                            </button>
                                                        )}
                                                        <button
                                                            style={trackButtonStyle}
                                                            onClick={() => handleTrackAssignment(invoice)}
                                                        >
                                                            Track Assignment
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <button
                                                        style={trackButtonStyle}
                                                        onClick={() => handleTrackAssignment(invoice)}
                                                    >
                                                        Track Assignment
                                                    </button>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {hasMoreAssignedInvoices && (
                            <div style={{ marginTop: '0.85rem', display: 'flex', justifyContent: 'center' }}>
                                <button
                                    className="btn btn-sm btn-outline"
                                    onClick={() => setShowAllAssignedInvoices((prev) => !prev)}
                                >
                                    {showAllAssignedInvoices ? 'Show Less' : `Show More (${assignedInvoices.length - DEFAULT_ASSIGNED_INVOICES_LIMIT} more)`}
                                </button>
                            </div>
                        )}
                    </section>
                )}

                    </div>
                )}

                {activeTab === 'vendors' && (
                    <div key="vendors" className="dash-pane">
                <section className="glass-card dxp" aria-label="Vendor dues breakdown">
                    <PanelHead icon={Wallet} title="Vendor dues breakdown" sub={`${filteredVendorDues.length} ${filteredVendorDues.length === 1 ? 'entry' : 'entries'}`}>
                        <Select
                            className="input-field"
                            style={{ width: 'auto', background: 'var(--surface)', border: '1px solid #CCC' }}
                            value={filter}
                            onChange={(e) => setFilter(e.target.value)}
                        >
                            <option value="all">All Vendors</option>
                            <option value="pending">Pending Only</option>
                            <option value="approved">Approved Only</option>
                        </Select>
                    </PanelHead>

                    {duesTotal > 0 && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '1.75rem 2.5rem', flexWrap: 'wrap', marginBottom: 'var(--spacing-lg, 1.25rem)' }}>
                            {/* Keyed by the filter so the ring re-lights (and the bars regrow) each time it changes. */}
                            <TickRing
                                key={filter}
                                slices={duesSlices}
                                centerLabel={duesCenterLabel}
                                formatValue={rupees}
                                formatCenter={formatCompactINR}
                            />

                            {/* The space beside the ring: what the dues shown are made of. */}
                            <div style={{ flex: '1 1 320px', minWidth: '280px' }}>
                                <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '0.35rem' }}>{holdersTitle}</div>
                                <ul key={`holders-${filter}`} className="dx-holders">
                                    {holders.slice(0, HOLDERS_SHOWN).map((h, i) => (
                                        <li key={h.key} className="dx-holder dx-rise" style={{ '--i': i }}>
                                            <span className="dx-holder-avatar" style={{ background: h.approved ? 'var(--stat-emerald)' : 'var(--stat-amber)' }} aria-hidden="true">
                                                {(h.owner.trim()[0] || '?').toUpperCase()}
                                            </span>
                                            <span className="dx-holder-main">
                                                <span className="dx-holder-name">{h.owner}</span>
                                                <span className="dx-holder-sub">
                                                    {h.approved ? 'Approved' : 'Pending'} · {h.count} {h.count === 1 ? 'entry' : 'entries'}
                                                    {!h.approved && h.oldestMs != null && ` · ${daysOf(h.oldestMs)}d since last update`}
                                                </span>
                                            </span>
                                            <span className="dx-holder-amount dx-mono">{rupees(h.total)}</span>
                                        </li>
                                    ))}
                                </ul>
                                {holders.length > HOLDERS_SHOWN && (
                                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>+ {holders.length - HOLDERS_SHOWN} more</div>
                                )}
                            </div>
                        </div>
                    )}

                    <div className="table-container table-scroll">
                        <table className="table jcc-rows">
                            <thead>
                                <tr>
                                    <SortTh k="vendor" sort={vendorSort.sort} onSort={vendorSort.requestSort}>Vendor Name</SortTh>
                                    <SortTh k="dues" sort={vendorSort.sort} onSort={vendorSort.requestSort}>Total Dues</SortTh>
                                    <SortTh k="status" sort={vendorSort.sort} onSort={vendorSort.requestSort}>Status</SortTh>
                                    <th>Approved/Pending With</th>
                                    <th>Approval Time</th>
                                    <SortTh k="updated" sort={vendorSort.sort} onSort={vendorSort.requestSort}>Last Updated</SortTh>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredVendorDues.length === 0 ? (
                                    <tr>
                                        <td colSpan="6" style={{ padding: 0 }}><EmptyState icon="inbox" title="No vendor dues found" compact /></td>
                                    </tr>
                                ) : (
                                    (showAllVendors ? vendorSort.rows : vendorSort.rows.slice(0, TABLE_ROWS)).map((vendor) => (
                                        <tr key={`${vendor.vendor_name}-${vendor.last_updated || 'na'}`}>
                                            <td style={{ fontWeight: 600 }}>{vendor.vendor_name}</td>
                                            <td>₹{vendor.total_dues.toLocaleString()}</td>
                                            <td>
                                                <span className={`status-pill ${vendor.status === 'approved' ? 'status-pill-approved' : 'status-pill-pending'}`}>
                                                    {vendor.status}
                                                </span>
                                            </td>
                                            <td>{getApprovalOwner(vendor)}</td>
                                            <td>{getApprovalTime(vendor)}</td>
                                            <td className="text-muted">{formatDate(vendor.last_updated)}</td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                    {vendorSort.rows.length > TABLE_ROWS && (
                        <div className="dash-more">
                            <button type="button" className="btn btn-sm btn-outline" onClick={() => setShowAllVendors((v) => !v)}>
                                {showAllVendors ? 'Show less' : `Show all ${vendorSort.rows.length}`}
                            </button>
                        </div>
                    )}
                </section>

                    </div>
                )}

                {activeTab === 'pos' && (
                    <div key="pos" className="dash-pane">
                <section className="glass-card dxp" aria-label="PO budget tracking">
                    <PanelHead icon={ClipboardList} title="PO budget tracking" sub={`${poBudget.length} open ${poBudget.length === 1 ? 'PO' : 'POs'}`} />

                    <LowPoStrip pos={poBudget} onJump={jumpToPo} />

                    <div className="table-container table-scroll">
                        <table className="table jcc-rows">
                            <thead>
                                <tr>
                                    <SortTh k="po" sort={poSort.sort} onSort={poSort.requestSort}>PO Number</SortTh>
                                    <SortTh k="vendor" sort={poSort.sort} onSort={poSort.requestSort}>Vendor</SortTh>
                                    <SortTh k="total" sort={poSort.sort} onSort={poSort.requestSort}>Total Amount</SortTh>
                                    <SortTh k="used" sort={poSort.sort} onSort={poSort.requestSort}>Gross Amount</SortTh>
                                    <SortTh k="remaining" sort={poSort.sort} onSort={poSort.requestSort}>Remaining Amount</SortTh>
                                    <SortTh k="util" sort={poSort.sort} onSort={poSort.requestSort} style={{ width: '200px' }}>Utilization</SortTh>
                                </tr>
                            </thead>
                            <tbody>
                                {poBudget.length === 0 ? (
                                    <tr>
                                        <td colSpan="6" style={{ padding: 0 }}><EmptyState icon="inbox" title="No PO budget data available" compact /></td>
                                    </tr>
                                ) : (
                                    (showAllPos ? poSort.rows : poSort.rows.slice(0, TABLE_ROWS)).map((po, rowIndex) => (
                                        <tr key={po.poNumber || `po-${po.totalAmount}-${po.usedAmount}`} data-po={po.poNumber}>
                                            <td style={{ fontWeight: 600, color: 'var(--text-strong)' }}>{po.poNumber}</td>
                                            {/* vendorName was already selected and returned by
                                                /api/dashboard/po-budget — the table just never
                                                rendered it. An em dash for the POs that predate
                                                the field rather than an empty cell. */}
                                            <td>{po.vendorName || '—'}</td>
                                            <td>₹{po.totalAmount.toLocaleString()}</td>
                                            <td style={{ color: 'var(--text-muted)' }}>₹{po.usedAmount.toLocaleString()}</td>
                                            <td style={{
                                                color: po.remainingAmount > 0 ? '#10B981' : '#EF4444',
                                                fontWeight: 600
                                            }}>
                                                ₹{po.remainingAmount.toLocaleString()}
                                            </td>
                                            <td>
                                                <UtilizationMeter
                                                    value={Number(po.utilizationPercent) || 0}
                                                    label={`PO ${po.poNumber} utilisation`}
                                                    detail={`₹${po.usedAmount.toLocaleString()} of ₹${po.totalAmount.toLocaleString()} used · ₹${po.remainingAmount.toLocaleString()} left`}
                                                    delay={Math.min(rowIndex, 10) * 45}
                                                />
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                    {poSort.rows.length > TABLE_ROWS && (
                        <div className="dash-more">
                            <button type="button" className="btn btn-sm btn-outline" onClick={() => setShowAllPos((v) => !v)}>
                                {showAllPos ? 'Show less' : `Show all ${poSort.rows.length}`}
                            </button>
                        </div>
                    )}
                </section>
                    </div>
                )}

                {selectedTrackedInvoice && (
                    <InvoiceDetailsDialog
                        invoice={selectedTrackedInvoice}
                        history={invoiceHistories[selectedTrackedInvoice.id]}
                        historyLoading={loadingHistoryId === selectedTrackedInvoice.id}
                        onLoadHistory={loadInvoiceHistory}
                        onClose={closeTrackModal}
                        onPrev={handleOpenPrevTrackedInvoice}
                        onNext={handleOpenNextTrackedInvoice}
                        hasPrev={hasPrevTrackedInvoice}
                        hasNext={hasNextTrackedInvoice}
                        onShare={shareTextValue}
                    />
                )}
            </div>
        </div>
    );
};

export default DashboardPage;

import React, { useState, useEffect, useCallback } from 'react';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import KpiCard from '../components/KpiCard';
import TickRing from '../components/charts/TickRing';
import BarList from '../components/charts/BarList';
import PageSkeleton from '../components/PageSkeleton';
import EmptyState from '../components/EmptyState';
import PageHero from '../components/PageHero';
import { ChartColumn } from 'lucide-react';

// Status → label + accent, ordered along the workflow.
const STATUS_META = [
    { key: 'submitted', label: 'Pending Verification', color: 'var(--stat-blue)' },
    { key: 'returned', label: 'Returned', color: 'var(--stat-orange)' },
    { key: 'rejected', label: 'Rejected', color: 'var(--stat-red)' },
    { key: 'accepted', label: 'In Queue', color: 'var(--stat-teal)' },
    { key: 'assigned', label: 'Assigned', color: 'var(--stat-indigo)' },
    { key: 'printing', label: 'Printing', color: 'var(--stat-purple)' },
    { key: 'paused', label: 'Paused', color: 'var(--stat-amber)' },
    { key: 'printing_completed', label: 'Printed', color: 'var(--stat-sky)' },
    { key: 'ready_for_collection', label: 'Ready', color: 'var(--stat-green)' },
    { key: 'awaiting_receipt', label: 'Awaiting Receipt', color: 'var(--stat-amber)' },
    { key: 'proof_review', label: 'Proof Review', color: 'var(--stat-blue)' },
    { key: 'rework_requested', label: 'Rework Pending', color: 'var(--stat-orange)' },
    { key: 'rework_printing', label: 'Rework Printing', color: 'var(--stat-purple)' },
    { key: 'completed', label: 'Completed', color: 'var(--stat-green-strong)' },
    { key: 'recalled', label: 'Recalled', color: 'var(--text-muted)' },
    { key: 'draft', label: 'Draft', color: 'var(--text-muted)' },
    { key: 'cancelled', label: 'Cancelled', color: 'var(--text-faint)' },
];

const PrintReportsPage = () => {
    const { getToken } = useAuth();
    const [stats, setStats] = useState(null);
    const [loading, setLoading] = useState(true);

    const fetchStats = useCallback(async () => {
        try {
            const res = await fetch('/api/jobs/stats', {
                headers: { Authorization: `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() },
            });
            if (res.ok) setStats(await res.json());
        } catch (e) {
            console.error('stats fetch failed', e);
        } finally {
            setLoading(false);
        }
    }, [getToken]);

    useEffect(() => {
        fetchStats();
        const interval = setInterval(fetchStats, 30000);
        return () => clearInterval(interval);
    }, [fetchStats]);

    if (loading) {
        return <PageSkeleton kpis={5} rows={6} />;
    }

    const byStatus = {};
    (stats?.byStatus || []).forEach((r) => { byStatus[r.status] = r.c; });
    const total = stats?.total ?? Object.values(byStatus).reduce((a, b) => a + b, 0);
    const isCoordinatorView = stats?.scope === 'all';

    const activeInPipeline = ['submitted', 'accepted', 'assigned', 'printing', 'paused', 'printing_completed', 'ready_for_collection', 'awaiting_receipt', 'proof_review', 'rework_requested', 'rework_printing']
        .reduce((sum, k) => sum + (byStatus[k] || 0), 0);

    // The ring groups the per-status counts into four honest buckets; anything the page does
    // not know about lands in "Other" so the ring always adds up to the real total.
    const sumOf = (keys) => keys.reduce((sum, k) => sum + (byStatus[k] || 0), 0);
    const ringSlices = [
        { key: 'pipeline', label: 'In pipeline', value: activeInPipeline, color: 'var(--stat-purple)' },
        { key: 'completed', label: 'Completed', value: sumOf(['completed']), color: 'var(--stat-green-strong)' },
        { key: 'attention', label: 'Returned / rejected', value: sumOf(['returned', 'rejected']), color: 'var(--stat-orange)' },
        { key: 'closed', label: 'Recalled / draft / cancelled', value: sumOf(['recalled', 'draft', 'cancelled']), color: 'var(--text-muted)' },
    ];
    const ringKnown = ringSlices.reduce((sum, s) => sum + s.value, 0);
    if (total > ringKnown) ringSlices.push({ key: 'other', label: 'Other', value: total - ringKnown, color: 'var(--stat-sky)' });

    const barRows = STATUS_META.filter((s) => (byStatus[s.key] || 0) > 0).map((s) => {
        const count = byStatus[s.key] || 0;
        return {
            key: s.key,
            label: s.label,
            value: count,
            color: s.color,
            detail: (
                <>
                    <strong>{s.label}</strong>
                    <div>{count} {count === 1 ? 'job' : 'jobs'} · {Math.round((count / Math.max(1, total)) * 100)}% of all</div>
                </>
            ),
        };
    });

    const summaryCards = [
        { label: 'Total Jobs', value: total, color: 'var(--stat-navy)' },
        { label: 'In Pipeline', value: activeInPipeline, color: 'var(--stat-purple)' },
        { label: 'Pending Verification', value: byStatus.submitted || 0, color: 'var(--stat-blue)' },
        { label: 'In Queue', value: byStatus.accepted || 0, color: 'var(--stat-teal)' },
        { label: 'Completed', value: byStatus.completed || 0, color: 'var(--stat-green-strong)' },
    ];

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={ChartColumn} title="Printing Reports"
                    sub={isCoordinatorView ? 'Overview of all printing jobs, workload, and turnaround' : 'Your printing job summary'} />

                {/* Summary cards */}
                <div className="card-grid mb-xl" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1rem', marginBottom: 'var(--spacing-xl)' }}>
                    {summaryCards.map((c, i) => (
                        <KpiCard key={c.label} index={i} label={c.label} value={c.value} color={c.color} />
                    ))}
                </div>

                {/* Status breakdown */}
                <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                    <h3 style={{ marginTop: 0, color: 'var(--text-strong)' }}>Jobs by Status</h3>
                    {total === 0 ? (
                        <p className="text-muted" style={{ margin: 0 }}>No jobs yet.</p>
                    ) : (
                        <>
                            <div style={{ marginBottom: '1.5rem' }}>
                                <TickRing slices={ringSlices} centerLabel="Total jobs" />
                            </div>
                            <BarList rows={barRows} />
                        </>
                    )}
                </div>

                {isCoordinatorView && (
                    <>
                        {/* Turnaround */}
                        <div className="card-grid mb-xl" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem', marginBottom: 'var(--spacing-xl)' }}>
                            <KpiCard index={0} label="Avg. time to verify" color="var(--stat-blue)"
                                value={stats?.turnaround?.avg_verify_hrs != null ? `${stats.turnaround.avg_verify_hrs} h` : '—'} />
                            <KpiCard index={1} label="Avg. total turnaround" color="var(--stat-green-strong)"
                                value={stats?.turnaround?.avg_total_hrs != null ? `${stats.turnaround.avg_total_hrs} h` : '—'} />
                            <KpiCard index={2} label="Jobs completed" color="var(--stat-green-strong)"
                                value={Number(stats?.turnaround?.completed_count) || 0} />
                        </div>

                        {/* Operator workload */}
                        <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                            <h3 style={{ marginTop: 0, color: 'var(--text-strong)' }}>Operator Workload</h3>
                            <div className="table-container">
                                <table className="table">
                                    <thead>
                                        <tr><th>Operator</th><th>Active Jobs</th><th>Completed</th></tr>
                                    </thead>
                                    <tbody>
                                        {(stats?.operators || []).length === 0 ? (
                                            <tr><td colSpan="3" style={{ padding: 0 }}><EmptyState icon="inbox" title="No operators configured." compact /></td></tr>
                                        ) : stats.operators.map((o) => (
                                            <tr key={o.id}>
                                                <td style={{ fontWeight: 600 }}>{o.name}</td>
                                                <td><span style={{ fontWeight: 700, color: o.active > 0 ? '#7C3AED' : '#94A3B8' }}>{o.active}</span></td>
                                                <td>{o.completed}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Location stats */}
                        <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                            <h3 style={{ marginTop: 0, color: 'var(--text-strong)' }}>Jobs by Location</h3>
                            <div className="table-container">
                                <table className="table">
                                    <thead>
                                        <tr><th>Location</th><th>Jobs</th></tr>
                                    </thead>
                                    <tbody>
                                        {(stats?.locationStats || []).length === 0 ? (
                                            <tr><td colSpan="2" style={{ padding: 0 }}><EmptyState icon="inbox" title="No data yet." compact /></td></tr>
                                        ) : stats.locationStats.map((l) => (
                                            <tr key={l.location}>
                                                <td style={{ fontWeight: 600 }}>{l.location}</td>
                                                <td>{l.c}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Department stats */}
                        <div className="glass-card">
                            <h3 style={{ marginTop: 0, color: 'var(--text-strong)' }}>Jobs by Department</h3>
                            <div className="table-container">
                                <table className="table">
                                    <thead>
                                        <tr><th>Department</th><th>Jobs</th></tr>
                                    </thead>
                                    <tbody>
                                        {(stats?.departmentStats || []).length === 0 ? (
                                            <tr><td colSpan="2" style={{ padding: 0 }}><EmptyState icon="inbox" title="No data yet." compact /></td></tr>
                                        ) : stats.departmentStats.map((d) => (
                                            <tr key={d.department}>
                                                <td style={{ fontWeight: 600 }}>{d.department}</td>
                                                <td>{d.c}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};

export default PrintReportsPage;

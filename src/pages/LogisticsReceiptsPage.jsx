import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useDialog } from '../components/DialogProvider';
import PageSkeleton from '../components/PageSkeleton';
import PageHero from '../components/PageHero';
import EmptyState from '../components/EmptyState';
import { useAuth } from '../contexts/AuthContext';
import { useLogisticsApi, toQuery, formatDateTime } from '../utils/useLogisticsApi';
import { getLogisticsAccess } from '../utils/logisticsAccess';
import { ClipboardCheck } from 'lucide-react';

// Receipt confirmation: everything on its way to you that has not been fully confirmed yet.
const LogisticsReceiptsPage = () => {
    const api = useLogisticsApi();
    const dialog = useDialog();
    const { user } = useAuth();
    const access = getLogisticsAccess(user);
    const [rows, setRows] = useState([]);
    const [q, setQ] = useState('');
    const [loading, setLoading] = useState(true);

    const load = useCallback(async () => {
        try { setRows(await api(`/dispatches${toQuery({ awaiting: '1', q: q.trim() })}`)); }
        catch (e) { await dialog.alert(e.message, { title: 'Error', variant: 'error' }); }
        finally { setLoading(false); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [q]);
    useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);

    if (loading) return <PageSkeleton layout="list" />;
    const overdue = rows.filter((d) => d.is_overdue).length;

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={ClipboardCheck} title="Receipt Confirmation"
                    sub={access.isManager ? 'Everything in transit that has not been fully confirmed.' : 'Deliveries on their way to your location. Open one to confirm what arrived.'}
                    stats={[{ label: 'Waiting', value: rows.length, tone: rows.length ? 'warn' : undefined }, { label: 'Overdue', value: overdue, tone: overdue ? 'bad' : undefined }]} />
                <div className="glass-card">
                    <div className="input-group" style={{ maxWidth: 360 }}>
                        <input className="input-field" placeholder="Search by transfer ID, dispatch no., challan, vehicle…" value={q} onChange={(e) => setQ(e.target.value)} />
                    </div>
                    <div className="table-container lgx-sticky">
                        <table className="table">
                            <thead><tr><th>Transfer</th><th>Dispatched</th><th>From</th><th>To</th><th>Sent</th><th>Outstanding</th><th>Expected</th><th /></tr></thead>
                            <tbody>
                                {rows.length === 0 ? (
                                    <tr><td colSpan="8" style={{ padding: 0 }}><EmptyState icon="check" title="Nothing waiting for confirmation" hint="New deliveries will appear here." compact /></td></tr>
                                ) : rows.map((d) => (
                                    <tr key={d.id}>
                                        <td className="dx-mono" style={{ fontWeight: 600 }}>{d.transfer_no || d.dispatch_no}{d.dispatch_type === 'return' && <span className="badge badge-info" style={{ marginLeft: 6 }}>Return</span>}</td>
                                        <td>{formatDateTime(d.dispatched_at)}</td><td>{d.from_location_name}</td><td>{d.to_location_name}</td>
                                        <td>{d.total_qty_sent}</td>
                                        <td className={d.receipt_count ? 'lgx-warn' : ''}>{d.total_outstanding}{d.receipt_count ? ' (part received)' : ''}</td>
                                        <td className={d.is_overdue ? 'lgx-bad' : ''}>{d.expected_delivery_date || '—'}{d.is_overdue ? ' · overdue' : ''}</td>
                                        <td><Link className="btn btn-sm btn-primary" to={`/logistics/transfers/${d.id}`}>Open &amp; confirm</Link></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default LogisticsReceiptsPage;

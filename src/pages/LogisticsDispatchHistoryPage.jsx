import React, { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useDialog } from '../components/DialogProvider';
import PageSkeleton from '../components/PageSkeleton';
import { IconPlus, IconDownload } from '../components/DxIcons';
import { playFx } from '../utils/depthFx';
import { useStatusFlips, flipClass } from '../utils/useStatusFlips';
import { useAuth } from '../contexts/AuthContext';
import {
    useLogisticsApi, useLogisticsDownload, useLocationsApi, toQuery,
    STATUS_LABELS, statusBadgeClass, formatDateTime,
} from '../utils/useLogisticsApi';
import { getLogisticsAccess } from '../utils/logisticsAccess';
import Select from '../components/Select';
import EmptyState from '../components/EmptyState';
import PageHero from '../components/PageHero';
import DatePicker from '../components/DatePicker';
import { Truck } from 'lucide-react';

const TypeBadge = ({ type }) => (
    type === 'return' ? <span className="badge badge-info" style={{ marginLeft: '0.4rem' }}>Return</span> : null
);

const LogisticsDispatchHistoryPage = () => {
    const api = useLogisticsApi();
    const download = useLogisticsDownload();
    const getLocations = useLocationsApi();
    const dialog = useDialog();
    const { user } = useAuth();
    const access = getLogisticsAccess(user);
    const homeId = Number(access.homeLocationId) || null;
    // Pills flip in when a dispatch changed status since this person last looked.
    const [flips, recordStatuses] = useStatusFlips(`lgx-seen-${user?.id ?? 'anon'}`);

    const [rows, setRows] = useState([]);
    const [items, setItems] = useState([]);
    const [locations, setLocations] = useState([]);
    const [loading, setLoading] = useState(true);
    const [params] = useSearchParams();
    const [filters, setFilters] = useState({ status: params.get('status') || '', dispatch_type: '', to_location_id: '', item_id: '', q: '', date_from: '', date_to: '', overdue: params.get('overdue') || '' });

    // No deps on purpose: the dialog context value changes every provider render.
    const load = async (f = filters) => {
        try {
            const data = await api(`/dispatches${toQuery(f)}`);
            setRows(data);
            recordStatuses(data);
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        (async () => {
            try {
                // Items and the destination filter are manager-only; a receiver is already
                // scoped to their own site by the server.
                if (access.isManager) {
                    const [i, l] = await Promise.all([api('/items?all=1'), getLocations()]);
                    setItems(i); setLocations(l);
                }
            } catch { /* filters just stay empty */ }
        })();
        load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const setFilter = (patch) => {
        const next = { ...filters, ...patch };
        setFilters(next);
        // Dropdowns apply immediately; the free-text search waits for Enter / the button.
        if (!('q' in patch)) load(next);
    };

    const run = async (fn) => {
        try { await fn(); } catch (e) { await dialog.alert(e.message, { title: 'Error', variant: 'error' }); }
    };

    // The tick only appears once the file has actually downloaded.
    const exportExcel = (button) => run(async () => {
        await download(`/export/dispatches${toQuery(filters)}`, { fallbackName: 'dispatches.xlsx' });
        playFx(button);
    });
    if (loading) {
        return <PageSkeleton layout="list" />;
    }

    const isIncomingForMe = (d) => d.status === 'in_transit' && (access.isManager || d.to_location_id === homeId);

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={Truck} title={access.isManager ? 'Dispatches' : 'Incoming & Returns'}
                    stats={[
                        { label: 'Shown', value: rows.length },
                        { label: 'Overdue', value: rows.filter((d) => d.is_overdue).length, tone: rows.some((d) => d.is_overdue) ? 'bad' : undefined },
                        { label: 'In transit', value: rows.filter((d) => d.status === 'in_transit').length, tone: rows.some((d) => d.status === 'in_transit') ? 'warn' : undefined },
                        { label: 'Open issues', value: rows.filter((d) => d.open_discrepancies > 0).length, tone: rows.some((d) => d.open_discrepancies > 0) ? 'bad' : undefined },
                    ]} sub={access.isManager || access.isAuditor
                    ? 'Everything sent out, and whether it has arrived.'
                    : 'Deliveries coming to your location, and returns you have sent. Confirm what arrives.'}>
                    {access.isManager && <Link to="/logistics/dispatch/new" className="btn btn-primary dx-fx dx-fx-plus"><IconPlus /> New Dispatch</Link>}
                    <Link to="/logistics/return/new" className="btn btn-outline">Return Goods</Link>
                    <button className="btn btn-outline dx-fx dx-fx-download" onClick={(e) => exportExcel(e.currentTarget)}><IconDownload /> Export Excel</button>
                </PageHero>

                <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                    <div className="pt-chips" style={{ marginBottom: '0.9rem' }}>
                        {[['', 'All'], ...Object.entries(STATUS_LABELS)].map(([k, label]) => (
                            <button key={k || 'all'} type="button" className={`pt-chip${filters.status === k ? ' is-active' : ''}`} onClick={() => setFilter({ status: k })}>{label}</button>
                        ))}
                    </div>
                    <div className="pt-filters" style={{ marginBottom: 0 }}>
                        <div className="input-group" style={{ flex: '1 1 130px', marginBottom: 0 }}>
                            <label className="input-label">Type</label>
                            <Select className="input-field" value={filters.dispatch_type} onChange={(e) => setFilter({ dispatch_type: e.target.value })}>
                                <option value="">All</option>
                                <option value="dispatch">Dispatches</option>
                                <option value="return">Returns</option>
                            </Select>
                        </div>
                        {access.isManager && (
                            <>
                                <div className="input-group" style={{ flex: '1 1 160px', marginBottom: 0 }}>
                                    <label className="input-label">Destination</label>
                                    <Select className="input-field" value={filters.to_location_id} onChange={(e) => setFilter({ to_location_id: e.target.value })}>
                                        <option value="">All</option>
                                        {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                                    </Select>
                                </div>
                                <div className="input-group" style={{ flex: '1 1 180px', marginBottom: 0 }}>
                                    <label className="input-label">Item</label>
                                    <Select className="input-field" value={filters.item_id} onChange={(e) => setFilter({ item_id: e.target.value })}>
                                        <option value="">All</option>
                                        {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                                    </Select>
                                </div>
                            </>
                        )}
                        <div className="input-group" style={{ flex: '0 1 150px', marginBottom: 0 }}>
                            <label className="input-label">From date</label>
                            <DatePicker value={filters.date_from} onChange={(e) => setFilter({ date_from: e.target.value })} />
                        </div>
                        <div className="input-group" style={{ flex: '0 1 150px', marginBottom: 0 }}>
                            <label className="input-label">To date</label>
                            <DatePicker value={filters.date_to} onChange={(e) => setFilter({ date_to: e.target.value })} />
                        </div>
                        <div className="input-group" style={{ flex: '1 1 180px', marginBottom: 0 }}>
                            <label className="input-label">Search</label>
                            <input className="input-field" value={filters.q} placeholder="No., vehicle, driver…"
                                onChange={(e) => setFilter({ q: e.target.value })}
                                onBlur={() => load()}
                                onKeyDown={(e) => { if (e.key === 'Enter') load(); }} />
                        </div>
                        </div>
                    {(filters.status || filters.overdue || filters.dispatch_type || filters.to_location_id || filters.item_id || filters.q || filters.date_from || filters.date_to) && (
                        <div style={{ marginTop: '0.75rem' }}>
                            <button type="button" className="btn btn-sm btn-outline"
                                onClick={() => { const cleared = { status: '', dispatch_type: '', to_location_id: '', item_id: '', q: '', date_from: '', date_to: '', overdue: '' }; setFilters(cleared); load(cleared); }}>Clear filters</button>
                        </div>
                    )}
                </div>

                <div className="glass-card">
                    <div className="table-container lgx-sticky">
                        <table className="table">
                            <thead>
                                <tr><th>Transfer</th><th>Date</th><th>From</th><th>To</th><th>Items</th><th>Qty sent</th><th>Vehicle</th><th>Status</th><th></th></tr>
                            </thead>
                            <tbody>
                                {rows.length === 0 ? (
                                    <tr><td colSpan="9" style={{ padding: 0 }}><EmptyState icon="inbox" title="No dispatches found" hint="Try different filters, or send something new." action={access.isManager ? { label: 'New Dispatch', to: '/logistics/dispatch/new' } : undefined} /></td></tr>
                                ) : rows.map((d) => (
                                    <tr key={d.id}>
                                        <td className="dx-mono" style={{ fontWeight: 600 }}><Link to={`/logistics/transfers/${d.id}`}>{d.transfer_no || d.dispatch_no}</Link><TypeBadge type={d.dispatch_type} /></td>
                                        <td>{formatDateTime(d.dispatched_at)}</td>
                                        <td>{d.from_location_name}</td>
                                        <td>{d.to_location_name}</td>
                                        <td>{d.line_count}</td>
                                        <td>
                                            {d.total_qty_sent}
                                            {d.status === 'in_transit' && d.receipt_count > 0 && (
                                                <span style={{ color: 'var(--stat-amber)', fontSize: '0.8rem' }}> ({d.total_outstanding} outstanding)</span>
                                            )}
                                        </td>
                                        <td>{d.vehicle_no || '—'}</td>
                                        <td><span className={`${statusBadgeClass(d.status)}${flips[d.id] === d.status ? ` ${flipClass(d.status)}` : ''}`}>{STATUS_LABELS[d.status]}</span>
                                            {d.is_overdue ? <span className="badge badge-danger" style={{ marginLeft: 4 }}>Overdue</span> : null}
                                            {d.open_discrepancies > 0 && <span className="badge badge-danger" style={{ marginLeft: 4 }} title="Open discrepancies">{d.open_discrepancies} issue{d.open_discrepancies > 1 ? 's' : ''}</span>}</td>
                                        <td><Link className="btn btn-sm btn-outline" to={`/logistics/transfers/${d.id}`}>{isIncomingForMe(d) ? 'Open / Receive' : 'View'}</Link></td>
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

export default LogisticsDispatchHistoryPage;

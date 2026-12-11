import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useDialog } from '../components/DialogProvider';
import PageSkeleton from '../components/PageSkeleton';
import CountUp from '../components/CountUp';
import { IconPlus, IconDownload } from '../components/DxIcons';
import { playFx } from '../utils/depthFx';
import { useLogisticsApi, useLogisticsDownload, movementLabel, formatDateTime } from '../utils/useLogisticsApi';
import Heatmap from '../components/charts/Heatmap';
import LinearGauge from '../components/charts/LinearGauge';
import TrendChart from '../components/charts/TrendChart';
import ChartLoading from '../components/charts/ChartLoading';
import EmptyState from '../components/EmptyState';
import { useSortable, SortTh } from '../utils/useSortable';
import PageHero from '../components/PageHero';
import { Boxes } from 'lucide-react';

const HEATMAP_ROWS = 12;

const STOCK_SORT = {
    item: (s) => s.name,
    category: (s) => s.category,
    onHand: (s) => s.on_hand,
    inTransit: (s) => s.in_transit,
};

// SQLite's datetime('now') is UTC without a zone marker (same rule as formatDateTime).
const toMs = (value) => new Date(String(value).includes('T') ? value : `${String(value).replace(' ', 'T')}Z`).getTime();

// Running balance across all locations, oldest first, from the (newest-first) ledger.
// Anchored to today's on-hand, so it is right even when the ledger window is truncated:
// the balance before the first movement shown is on_hand minus everything shown.
const balanceSeries = (ledger, onHand) => {
    const asc = [...ledger].reverse();
    let running = onHand - asc.reduce((sum, m) => sum + m.qty_delta, 0);
    return asc
        .map((m) => {
            running += m.qty_delta;
            return { t: toMs(m.created_at), v: running, note: movementLabel(m) };
        })
        .filter((p) => Number.isFinite(p.t));
};

// Stock gauge colour: red at/below the reorder level, amber within 50% above it, else green.
const stockTone = (s) => {
    const have = s.on_hand + s.in_transit;
    if (have <= s.reorder_level) return 'var(--stat-red)';
    if (have <= s.reorder_level * 1.5) return 'var(--stat-amber)';
    return 'var(--stat-emerald)';
};

// A KPI tile: rises in turn (--i), tilts under the pointer, and counts up to its value.
const StatTile = ({ label, value, tone, index, onClick, active, hint }) => (
    <div className={`metric-card dx-tilt dx-rise${onClick ? ' lg-tile-link' : ''}${active ? ' is-active' : ''}`}
         style={{ flex: '1 1 180px', textAlign: 'center', '--i': index }}
         {...(onClick ? { role: 'button', tabIndex: 0, onClick, title: hint, onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } } } : {})}>
        <span className="dx-glare" aria-hidden="true" />
        <CountUp
            className="dx-mono"
            value={value}
            style={{ display: 'block', fontSize: '2rem', fontWeight: 700, color: tone || 'var(--text-strong)' }}
        />
        <div style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>{label}</div>
    </div>
);

const LogisticsDashboardPage = () => {
    const api = useLogisticsApi();
    const download = useLogisticsDownload();
    const dialog = useDialog();

    const [stock, setStock] = useState([]);
    const [pending, setPending] = useState([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [view, setView] = useState('all'); // all | low | road
    const lowOnly = view === 'low';
    const onRoadOnly = view === 'road';
    const jump = (id) => requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));

    const [ledgerItem, setLedgerItem] = useState(null);
    const [ledger, setLedger] = useState([]);
    const [ledgerLoading, setLedgerLoading] = useState(false);

    useEffect(() => {
        (async () => {
            try {
                const [s, d] = await Promise.all([api('/stock'), api('/dispatches?status=in_transit')]);
                // On this page "on hand" means usable stock; quarantined and reserved show beside it.
                setStock(s.map((x) => ({ ...x, on_hand: x.usable })));
                setPending(d);
            } catch (e) {
                await dialog.alert(e.message, { title: 'Error', variant: 'error' });
            } finally {
                setLoading(false);
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        return stock.filter((s) =>
            (!lowOnly || s.low) && (!onRoadOnly || s.in_transit > 0)
            && (!q || s.name.toLowerCase().includes(q) || (s.category || '').toLowerCase().includes(q)));
    }, [stock, search, lowOnly, onRoadOnly]);

    const stockSort = useSortable(filtered, STOCK_SORT);
    const lowCount = stock.filter((s) => s.low).length;
    const inTransitUnits = stock.reduce((sum, s) => sum + s.in_transit, 0);

    // Heatmap: the items with the most stock held at sites × the locations holding any.
    const heat = useMemo(() => {
        const withLocations = stock.filter((s) => s.locations.length > 0);
        const rows = [...withLocations].sort((a, b) => b.on_hand - a.on_hand).slice(0, HEATMAP_ROWS)
            .map((s) => ({ key: s.item_id, label: s.name, unit: s.unit, byLoc: new Map(s.locations.map((l) => [l.location_id, l.qty])), on_hand: s.on_hand }));
        const colMap = new Map();
        withLocations.forEach((s) => s.locations.forEach((l) => colMap.set(l.location_id, l.location_name)));
        const cols = [...colMap].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label));
        return { rows, cols, total: withLocations.length };
    }, [stock]);

    const balance = useMemo(
        () => (ledgerItem ? balanceSeries(ledger, ledgerItem.on_hand) : []),
        [ledger, ledgerItem],
    );

    const exportStock = async (button) => {
        try {
            await download('/export/stock', { fallbackName: 'stock.xlsx' });
            playFx(button);
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        }
    };

    const openLedger = async (item) => {
        setLedgerItem(item);
        setLedger([]);
        setLedgerLoading(true);
        try {
            setLedger(await api(`/ledger?item_id=${item.item_id}&bucket=usable&limit=200`));
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        } finally {
            setLedgerLoading(false);
        }
    };

    if (loading) {
        return <PageSkeleton layout="dashboard" />;
    }

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={Boxes} title="Stock Overview" sub="What you hold, where it is, and what is on the road.">
                    <Link to="/logistics/dispatch/new" className="btn btn-primary dx-fx dx-fx-plus"><IconPlus /> New Dispatch</Link>
                    <Link to="/logistics/stock-in" className="btn btn-outline">Stock In</Link>
                    <Link to="/logistics/reports" className="btn btn-outline">Reports</Link>
                    <button className="btn btn-outline dx-fx dx-fx-download" onClick={(e) => exportStock(e.currentTarget)}><IconDownload /> Export Excel</button>
                </PageHero>

                <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: 'var(--spacing-xl)' }}>
                    <StatTile index={0} label="Items tracked" value={stock.length} />
                    <StatTile index={1} label="Low on stock" value={lowCount} tone={lowCount ? 'var(--stat-red)' : undefined}
                              onClick={lowCount ? () => { setView('low'); jump('lg-stock'); } : undefined} active={view === 'low'} hint="Show only low items" />
                    <StatTile index={2} label="In transit now" value={pending.length} tone={pending.length ? 'var(--stat-amber)' : undefined}
                              onClick={pending.length ? () => jump('lg-awaiting') : undefined} hint="Jump to what is awaiting receipt" />
                    <StatTile index={3} label="Units on the road" value={inTransitUnits}
                              onClick={inTransitUnits ? () => { setView('road'); jump('lg-stock'); } : undefined} active={view === 'road'} hint="Show items that are on the road" />
                </div>

                {pending.length > 0 && (
                    <div id="lg-awaiting" className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                        <h3 style={{ marginTop: 0, color: 'var(--text-strong)' }}>Awaiting receipt (dispatches &amp; returns)</h3>
                        <div className="table-container">
                            <table className="table">
                                <thead><tr><th>Number</th><th>Sent</th><th>From</th><th>To</th><th>Qty</th><th>Vehicle</th></tr></thead>
                                <tbody>
                                    {pending.map((d) => (
                                        <tr key={d.id}>
                                            <td>
                                                <Link to="/logistics/dispatches" className="dx-mono" style={{ fontWeight: 600 }}>{d.dispatch_no}</Link>
                                                {d.dispatch_type === 'return' && <span className="badge badge-info" style={{ marginLeft: '0.4rem' }}>Return</span>}
                                            </td>
                                            <td>{formatDateTime(d.dispatched_at)}</td>
                                            <td>{d.from_location_name}</td>
                                            <td>{d.to_location_name}</td>
                                            <td>{d.total_qty_sent}</td>
                                            <td>{d.vehicle_no || '—'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {heat.rows.length > 0 && heat.cols.length > 0 && (
                    <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                        <h3 style={{ marginTop: 0, marginBottom: '0.25rem', color: 'var(--text-strong)' }}>Where it is</h3>
                        <p style={{ margin: '0 0 1rem', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                            Units held at each location. Shading is relative to the most of that item held anywhere.
                            {heat.total > HEATMAP_ROWS && ` Showing the ${HEATMAP_ROWS} items with the most stock.`}
                        </p>
                        <Heatmap
                            caption="Stock by item and location"
                            rowHeader="Item"
                            rows={heat.rows}
                            cols={heat.cols}
                            get={(rowKey, colKey) => heat.rows.find((r) => r.key === rowKey)?.byLoc.get(colKey)}
                            describe={(row, col, v) => (
                                <>
                                    <strong>{row.label}</strong>
                                    <div>{col.label}: {v > 0 ? `${v.toLocaleString('en-IN')} ${row.unit}` : 'none held'}</div>
                                    {v > 0 && row.on_hand > 0 && <div className="ch-tip-note">{Math.round((v / row.on_hand) * 100)}% of the {row.on_hand.toLocaleString('en-IN')} {row.unit} on hand</div>}
                                </>
                            )}
                        />
                    </div>
                )}

                <div id="lg-stock" className="glass-card">
                    <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '1rem' }}>
                        <h3 style={{ margin: 0, color: 'var(--text-strong)', flex: '1 1 auto' }}>Current stock</h3>
                        <input className="input-field" style={{ maxWidth: '240px' }} placeholder="Search item or category…" value={search} onChange={(e) => setSearch(e.target.value)} />
                        <div className="pt-chips">
                            {[['all', 'All', stock.length], ['low', 'Low stock', lowCount], ['road', 'On the road', stock.filter((x) => x.in_transit > 0).length]].map(([k, label, n]) => (
                                <button key={k} type="button" className={`pt-chip${view === k ? ' is-active' : ''}`} onClick={() => setView(k)}>{label} ({n})</button>
                            ))}
                        </div>
                    </div>
                    <div className="table-container">
                        <table className="table">
                            <thead>
                                <tr>
                                    <SortTh k="item" sort={stockSort.sort} onSort={stockSort.requestSort}>Item</SortTh>
                                    <SortTh k="category" sort={stockSort.sort} onSort={stockSort.requestSort}>Category</SortTh>
                                    <SortTh k="onHand" sort={stockSort.sort} onSort={stockSort.requestSort}>On hand</SortTh>
                                    <SortTh k="inTransit" sort={stockSort.sort} onSort={stockSort.requestSort}>In transit</SortTh>
                                    <th>Where it is</th><th></th>
                                </tr>
                            </thead>
                            <tbody>
                                {filtered.length === 0 ? (
                                    <tr><td colSpan="6" style={{ padding: 0 }}>
                                        {stock.length === 0
                                            ? <EmptyState icon="box" title="No items yet." hint="Add your first item to start tracking stock." action={{ label: 'Add an item', to: '/logistics/items' }} />
                                            : <EmptyState icon="search" title="Nothing matches." hint="Try a different search or clear the low-stock filter." compact />}
                                    </td></tr>
                                ) : stockSort.rows.map((s) => (
                                    <tr key={s.item_id}>
                                        <td style={{ fontWeight: 600 }}>
                                            {s.name}
                                            {s.low && <span className="badge badge-danger" style={{ marginLeft: '0.5rem' }}>Low</span>}
                                        </td>
                                        <td>{s.category || '—'}</td>
                                        <td style={{ fontWeight: 700 }}>
                                            {s.on_hand} <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>{s.unit}</span>
                                            {(s.reserved > 0 || s.quarantined > 0) && (
                                                <div style={{ fontWeight: 400, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                                                    {s.reserved > 0 && <span>{s.reserved} reserved</span>}
                                                    {s.reserved > 0 && s.quarantined > 0 && ' · '}
                                                    {s.quarantined > 0 && <span style={{ color: 'var(--stat-amber)' }}>{s.quarantined} quarantined</span>}
                                                </div>
                                            )}
                                            {s.reorder_level > 0 && (
                                                <div style={{ marginTop: '0.3rem', minWidth: '96px', maxWidth: '140px' }} title={`Reorder level: ${s.reorder_level} ${s.unit}`}>
                                                    <LinearGauge
                                                        value={s.on_hand + s.in_transit}
                                                        max={Math.max(s.reorder_level * 2, s.on_hand + s.in_transit, 1)}
                                                        marker={s.reorder_level}
                                                        color={stockTone(s)}
                                                        height={6}
                                                        label={`${s.name}: ${s.on_hand + s.in_transit} against a reorder level of ${s.reorder_level}`}
                                                    />
                                                </div>
                                            )}
                                        </td>
                                        <td>{s.in_transit > 0 ? <span className="badge badge-warning">{s.in_transit} {s.unit}</span> : '—'}</td>
                                        <td style={{ fontSize: '0.88rem' }}>
                                            {s.locations.length === 0 ? '—' : s.locations.map((l) => `${l.location_name}: ${l.qty}`).join(' · ')}
                                        </td>
                                        <td><button className="btn btn-sm btn-outline" onClick={() => openLedger(s)}>History</button></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            {ledgerItem && (
                <div className="app-modal-backdrop" onClick={() => setLedgerItem(null)}>
                    <div className="app-modal app-modal-lg" onClick={(e) => e.stopPropagation()}>
                        <h2 className="app-modal-title">{ledgerItem.name} — movement history</h2>
                        {ledgerLoading ? <ChartLoading label="Loading movements…" height={220} /> : (
                            <>
                            {balance.length >= 2 && (
                                <div style={{ marginBottom: '1rem' }}>
                                    <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginBottom: '0.25rem' }}>
                                        {ledgerItem.unit} on hand over time, all locations
                                        {ledger.length >= 200 && ' (latest 200 movements)'}
                                    </div>
                                    <TrendChart
                                        points={balance}
                                        unit={ledgerItem.unit}
                                        ariaLabel={`${ledgerItem.name}: balance over time, now ${ledgerItem.on_hand} ${ledgerItem.unit}`}
                                    />
                                </div>
                            )}
                            <div className="table-container">
                                <table className="table">
                                    <thead><tr><th>When</th><th>Event</th><th>Location</th><th>Change</th><th>Ref / note</th><th>By</th></tr></thead>
                                    <tbody>
                                        {ledger.length === 0 ? (
                                            <tr><td colSpan="6" style={{ padding: 0 }}><EmptyState icon="inbox" title="No movements yet." compact /></td></tr>
                                        ) : ledger.map((m) => (
                                            <tr key={m.id}>
                                                <td>{formatDateTime(m.created_at)}</td>
                                                <td>{movementLabel(m)}</td>
                                                <td>{m.location_name}</td>
                                                <td style={{ fontWeight: 700, color: m.qty_delta > 0 ? 'var(--stat-green-strong)' : 'var(--stat-red)' }}>
                                                    {m.qty_delta > 0 ? `+${m.qty_delta}` : m.qty_delta}
                                                </td>
                                                <td style={{ fontSize: '0.88rem' }}>{[m.dispatch_no || m.reference, m.note].filter(Boolean).join(' — ') || '—'}</td>
                                                <td>{m.created_by_name || '—'}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            </>
                        )}
                        <div className="app-modal-actions">
                            <button className="btn" onClick={() => setLedgerItem(null)}>Close</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default LogisticsDashboardPage;

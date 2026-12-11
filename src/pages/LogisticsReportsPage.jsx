import React, { useState, useEffect, useMemo } from 'react';
import { useDialog } from '../components/DialogProvider';
import { IconDownload, IconReset } from '../components/DxIcons';
import GlassTabs from '../components/GlassTabs';
import BarList from '../components/charts/BarList';
import { playFx, afterFx } from '../utils/depthFx';
import {
    useLogisticsApi, useLogisticsDownload, useLocationsApi, toQuery,
    MOVEMENT_LABELS, movementLabel, formatDateTime,
} from '../utils/useLogisticsApi';
import Select from '../components/Select';
import EmptyState from '../components/EmptyState';
import PageHero from '../components/PageHero';
import DatePicker from '../components/DatePicker';
import { format, subDays } from 'date-fns';
import LogisticsReportCentre from '../components/LogisticsReportCentre';
import { ChartColumn } from 'lucide-react';

const EMPTY = { date_from: '', date_to: '', location_id: '', item_id: '', movement_type: '' };

const LogisticsReportsPage = () => {
    const api = useLogisticsApi();
    const download = useLogisticsDownload();
    const getLocations = useLocationsApi();
    const dialog = useDialog();

    const [tab, setTab] = useState('distribution');
    const [items, setItems] = useState([]);
    const [locations, setLocations] = useState([]);
    const [draft, setDraft] = useState(EMPTY);        // what the inputs show
    const [applied, setApplied] = useState(EMPTY);    // what the table was built from
    const [rows, setRows] = useState([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        (async () => {
            try {
                const [i, l] = await Promise.all([api('/items?all=1'), getLocations()]);
                setItems(i); setLocations(l);
            } catch (e) {
                await dialog.alert(e.message, { title: 'Error', variant: 'error' });
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Rebuild whenever the tab or the APPLIED filters change. The inputs only commit on
    // "Apply", so typing a date does not fire a query per keystroke.
    useEffect(() => {
        if (tab === 'more') return undefined;
        let cancelled = false;
        (async () => {
            setLoading(true);
            try {
                const path = tab === 'distribution'
                    ? `/reports/distribution${toQuery(applied)}`
                    : `/ledger${toQuery({ ...applied, limit: '500' })}`;
                const data = await api(path);
                if (!cancelled) setRows(data);
            } catch (e) {
                if (!cancelled) { setRows([]); await dialog.alert(e.message, { title: 'Error', variant: 'error' }); }
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tab, applied]);

    const exportExcel = async (button) => {
        try {
            await download(`/export/${tab}${toQuery(applied)}`, { fallbackName: `${tab}.xlsx` });
            playFx(button);
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        }
    };

    const totals = tab === 'distribution'
        ? rows.reduce((t, r) => ({ delivered: t.delivered + r.delivered, returned: t.returned + r.returned, net: t.net + r.net }), { delivered: 0, returned: 0, net: 0 })
        : null;

    // Units now with each site (delivered minus returned), biggest first. Mixed units add up
    // the same way the table's total row does ("all units").
    const siteBars = useMemo(() => {
        if (tab !== 'distribution') return [];
        const bySite = new Map();
        rows.forEach((r) => {
            const s = bySite.get(r.location_id) || { key: r.location_id, label: r.location_name, delivered: 0, returned: 0, net: 0 };
            s.delivered += r.delivered; s.returned += r.returned; s.net += r.net;
            bySite.set(r.location_id, s);
        });
        return [...bySite.values()]
            .filter((s) => s.net > 0)
            .sort((a, b) => b.net - a.net)
            .slice(0, 12)
            .map((s) => ({
                key: s.key,
                label: s.label,
                value: s.net,
                color: 'var(--stat-blue)',
                detail: (
                    <>
                        <strong>{s.label}</strong>
                        <div>{s.net.toLocaleString('en-IN')} with the site</div>
                        <div className="ch-tip-note">{s.delivered.toLocaleString('en-IN')} delivered · {s.returned.toLocaleString('en-IN')} returned</div>
                    </>
                ),
            }));
    }, [rows, tab]);

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={ChartColumn} title="Reports" sub="Where the goods went, and the full history behind every number.">
                    {tab !== 'more' && <button className="btn btn-outline dx-fx dx-fx-download" onClick={(e) => exportExcel(e.currentTarget)}><IconDownload /> Export Excel</button>}
                </PageHero>

                <div style={{ marginBottom: '1rem' }}>
                    <GlassTabs
                        label="Report type"
                        value={tab}
                        onChange={setTab}
                        tabs={[{ key: 'distribution', label: 'Site-wise distribution' }, { key: 'ledger', label: 'Ledger' }, { key: 'more', label: 'More reports' }]}
                    />
                </div>

                {tab === 'more' ? <LogisticsReportCentre /> : (<>
                <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                    <div className="pt-filters" style={{ marginBottom: 0 }}>
                        <div className="input-group" style={{ flex: '0 1 170px', marginBottom: 0 }}>
                            <label className="input-label">From date</label>
                            <DatePicker value={draft.date_from} onChange={(e) => setDraft({ ...draft, date_from: e.target.value })} />
                        </div>
                        <div className="input-group" style={{ flex: '0 1 170px', marginBottom: 0 }}>
                            <label className="input-label">To date</label>
                            <DatePicker value={draft.date_to} onChange={(e) => setDraft({ ...draft, date_to: e.target.value })} />
                        </div>
                        <div className="input-group" style={{ flex: '1 1 170px', marginBottom: 0 }}>
                            <label className="input-label">{tab === 'distribution' ? 'Site' : 'Location'}</label>
                            <Select className="input-field" value={draft.location_id} onChange={(e) => setDraft({ ...draft, location_id: e.target.value })}>
                                <option value="">All</option>
                                {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                            </Select>
                        </div>
                        <div className="input-group" style={{ flex: '1 1 190px', marginBottom: 0 }}>
                            <label className="input-label">Item</label>
                            <Select className="input-field" value={draft.item_id} onChange={(e) => setDraft({ ...draft, item_id: e.target.value })}>
                                <option value="">All</option>
                                {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                            </Select>
                        </div>
                        {tab === 'ledger' && (
                            <div className="input-group" style={{ flex: '1 1 170px', marginBottom: 0 }}>
                                <label className="input-label">Event</label>
                                <Select className="input-field" value={draft.movement_type} onChange={(e) => setDraft({ ...draft, movement_type: e.target.value })}>
                                    <option value="">All</option>
                                    {Object.entries(MOVEMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                                </Select>
                            </div>
                        )}
                        <button className="btn btn-primary" onClick={() => setApplied(draft)}>Apply</button>
                        {/* The arrow spins one full turn, THEN the filters clear (no delay under reduced motion). */}
                        <button
                            className="btn btn-outline dx-fx dx-fx-reset"
                            onClick={(e) => { playFx(e.currentTarget); afterFx(() => { setDraft(EMPTY); setApplied(EMPTY); }); }}
                        ><IconReset /> Clear</button>
                    </div>
                    <div className="pt-chips" style={{ marginTop: '0.75rem' }}>
                        {[[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days']].map(([d, label]) => (
                            <button key={d} type="button" className="pt-chip"
                                onClick={() => { const next = { ...draft, date_from: format(subDays(new Date(), d), 'yyyy-MM-dd'), date_to: format(new Date(), 'yyyy-MM-dd') }; setDraft(next); setApplied(next); }}>{label}</button>
                        ))}
                    </div>
                    {tab === 'distribution' && (
                        <p style={{ margin: '0.75rem 0 0', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                            Counts only goods that actually arrived (by receipt date). “Net with site” is delivered minus returned.
                        </p>
                    )}
                </div>

                {!loading && tab === 'distribution' && siteBars.length > 0 && (
                    <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                        <h3 style={{ marginTop: 0, color: 'var(--text-strong)' }}>Units with each site</h3>
                        <BarList rows={siteBars} labelWidth={180} valueWidth={56} formatValue={(v) => v.toLocaleString('en-IN')} />
                    </div>
                )}

                <div className="glass-card">
                    {loading ? (
                        <div role="status" aria-label="Loading">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="dx-skel" style={{ height: '1rem', width: `${95 - i * 8}%`, margin: '0.9rem 0' }} />)}</div>
                    ) : tab === 'distribution' ? (
                        <div className="table-container">
                            <table className="table">
                                <thead><tr><th>Site</th><th>Item</th><th>Delivered</th><th>Returned</th><th>Net with site</th></tr></thead>
                                <tbody>
                                    {rows.length === 0 ? (
                                        <tr><td colSpan="5" style={{ padding: 0 }}><EmptyState icon="search" title="No received deliveries match." compact /></td></tr>
                                    ) : rows.map((r) => (
                                        <tr key={`${r.location_id}:${r.item_id}`}>
                                            <td style={{ fontWeight: 600 }}>{r.location_name}</td>
                                            <td>{r.item_name}</td>
                                            <td>{r.delivered} {r.unit}</td>
                                            <td>{r.returned > 0 ? `${r.returned} ${r.unit}` : '—'}</td>
                                            <td style={{ fontWeight: 700 }}>{r.net} {r.unit}</td>
                                        </tr>
                                    ))}
                                </tbody>
                                {rows.length > 0 && (
                                    <tfoot>
                                        <tr style={{ fontWeight: 700 }}>
                                            <td colSpan="2">Total (all units)</td>
                                            <td>{totals.delivered}</td><td>{totals.returned}</td><td>{totals.net}</td>
                                        </tr>
                                    </tfoot>
                                )}
                            </table>
                        </div>
                    ) : (
                        <div className="table-container">
                            <table className="table">
                                <thead><tr><th>When</th><th>Item</th><th>Location</th><th>Event</th><th>Change</th><th>Ref / note</th><th>By</th></tr></thead>
                                <tbody>
                                    {rows.length === 0 ? (
                                        <tr><td colSpan="7" style={{ padding: 0 }}><EmptyState icon="search" title="No movements match." compact /></td></tr>
                                    ) : rows.map((m) => (
                                        <tr key={m.id}>
                                            <td>{formatDateTime(m.created_at)}</td>
                                            <td>{m.item_name}</td>
                                            <td>{m.location_name}</td>
                                            <td>{movementLabel(m)}</td>
                                            <td style={{ fontWeight: 700, color: m.qty_delta > 0 ? 'var(--stat-green-strong)' : 'var(--stat-red)' }}>{m.qty_delta > 0 ? `+${m.qty_delta}` : m.qty_delta} {m.unit}</td>
                                            <td style={{ fontSize: '0.88rem' }}>{[m.dispatch_no || m.reference, m.note].filter(Boolean).join(' — ') || '—'}</td>
                                            <td>{m.created_by_name || '—'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            {rows.length >= 500 && <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Showing the latest 500 — narrow the filters or export to Excel for everything.</p>}
                        </div>
                    )}
                </div>
            </>)}
            </div>
        </div>
    );
};

export default LogisticsReportsPage;

import React, { useState, useEffect, useCallback } from 'react';
import { useDialog } from './DialogProvider';
import Select from './Select';
import DatePicker from './DatePicker';
import EmptyState from './EmptyState';
import { useLogisticsApi, useLogisticsDownload, useLocationsApi, toQuery, formatDateTime } from '../utils/useLogisticsApi';

// Every logistics report that is built from one generic endpoint: { title, columns, rows }.
// The same filters feed the screen and the Excel export, so the file always matches.
const KINDS = [
    ['stock_summary', 'Stock summary'], ['stock_by_location', 'Stock by location'], ['low_stock', 'Low stock'],
    ['grn', 'Goods receipts (GRN)'], ['dispatches', 'Material dispatches'], ['transfers', 'Transfers'],
    ['pending_receipts', 'Pending receipts'], ['overdue', 'Overdue deliveries'], ['shortages', 'Shortages'], ['damage', 'Damage'],
    ['returns', 'Returns'], ['item_movement', 'Item movement history'], ['user_activity', 'User activity'],
];

const cell = (col, v) => {
    if (v === null || v === undefined || v === '') return '—';
    if (col.type === 'datetime') return formatDateTime(v);
    return String(v).replace(/_/g, ' ');
};

const LogisticsReportCentre = () => {
    const api = useLogisticsApi();
    const download = useLogisticsDownload();
    const getLocations = useLocationsApi();
    const dialog = useDialog();
    const [kind, setKind] = useState('stock_summary');
    const [f, setF] = useState({ date_from: '', date_to: '', location_id: '', item_id: '', q: '' });
    const [items, setItems] = useState([]);
    const [locations, setLocations] = useState([]);
    const [data, setData] = useState({ columns: [], rows: [] });
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        (async () => { try { const [i, l] = await Promise.all([api('/items?all=1'), getLocations()]); setItems(i); setLocations(l); } catch { /* filters stay empty */ } })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const load = useCallback(async () => {
        if (kind === 'item_movement' && !f.item_id) { setData({ columns: [], rows: [] }); setLoading(false); return; }
        setLoading(true);
        try { setData(await api(`/report/${kind}${toQuery(f)}`)); }
        catch (e) { setData({ columns: [], rows: [] }); await dialog.alert(e.message, { title: 'Error', variant: 'error' }); }
        finally { setLoading(false); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [kind, f.date_from, f.date_to, f.location_id, f.item_id]);
    useEffect(() => { load(); }, [load]);

    return (
        <div className="glass-card">
            <div className="pt-filters">
                <div className="input-group" style={{ flex: '1 1 230px', marginBottom: 0 }}><label className="input-label">Report</label>
                    <Select className="input-field" value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
                <div className="input-group" style={{ flex: '0 1 150px', marginBottom: 0 }}><label className="input-label">From</label><DatePicker value={f.date_from} onChange={(e) => setF({ ...f, date_from: e.target.value })} /></div>
                <div className="input-group" style={{ flex: '0 1 150px', marginBottom: 0 }}><label className="input-label">To</label><DatePicker value={f.date_to} onChange={(e) => setF({ ...f, date_to: e.target.value })} /></div>
                <div className="input-group" style={{ flex: '1 1 160px', marginBottom: 0 }}><label className="input-label">Location</label>
                    <Select className="input-field" value={f.location_id} onChange={(e) => setF({ ...f, location_id: e.target.value })}><option value="">All</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></div>
                {kind === 'item_movement' && (
                    <div className="input-group" style={{ flex: '1 1 200px', marginBottom: 0 }}><label className="input-label">Item *</label>
                        <Select className="input-field" value={f.item_id} onChange={(e) => setF({ ...f, item_id: e.target.value })}><option value="">Choose…</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select></div>
                )}
                <button className="btn btn-outline" style={{ alignSelf: 'flex-end' }} disabled={kind === 'item_movement' && !f.item_id}
                    onClick={() => download(`/export-report/${kind}${toQuery(f)}`, { fallbackName: `${kind}.xlsx` }).catch((e) => dialog.alert(e.message, { title: 'Error', variant: 'error' }))}>Export Excel</button>
            </div>
            <p className="lgx-muted">{loading ? 'Loading…' : `${data.rows.length} row${data.rows.length === 1 ? '' : 's'}`}</p>
            <div className="table-container lgx-sticky-head">
                <table className="table">
                    <thead><tr>{data.columns.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
                    <tbody>
                        {!loading && data.rows.length === 0 ? (
                            <tr><td colSpan={Math.max(data.columns.length, 1)} style={{ padding: 0 }}><EmptyState icon="search" title={kind === 'item_movement' && !f.item_id ? 'Choose an item' : 'Nothing to report'} hint="Adjust the filters." compact /></td></tr>
                        ) : data.rows.map((r, i) => (
                            <tr key={i}>{data.columns.map((c) => <td key={c.key}>{cell(c, r[c.key])}</td>)}</tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default LogisticsReportCentre;

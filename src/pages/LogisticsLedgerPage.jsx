import React, { useState, useEffect, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useDialog } from '../components/DialogProvider';
import PageSkeleton from '../components/PageSkeleton';
import PageHero from '../components/PageHero';
import EmptyState from '../components/EmptyState';
import Select from '../components/Select';
import DatePicker from '../components/DatePicker';
import { useAuth } from '../contexts/AuthContext';
import { useLogisticsApi, useLogisticsDownload, useLocationsApi, toQuery, MOVEMENT_LABELS, BUCKET_LABELS, formatDateTime } from '../utils/useLogisticsApi';
import { getLogisticsAccess } from '../utils/logisticsAccess';
import { ScrollText } from 'lucide-react';

// The stock ledger: every change to every balance, oldest facts never edited. Corrections are new rows.
const REVERSIBLE = ['stock_in', 'adjustment', 'damage'];

const LogisticsLedgerPage = () => {
    const api = useLogisticsApi();
    const download = useLogisticsDownload();
    const getLocations = useLocationsApi();
    const dialog = useDialog();
    const { user } = useAuth();
    const access = getLogisticsAccess(user);
    const [params] = useSearchParams();
    const [rows, setRows] = useState([]);
    const [items, setItems] = useState([]);
    const [locations, setLocations] = useState([]);
    const [loading, setLoading] = useState(true);
    const [f, setF] = useState({ item_id: params.get('item_id') || '', location_id: '', movement_type: '', bucket: '', date_from: '', date_to: '', q: '' });

    const load = useCallback(async (filters) => {
        try { setRows(await api(`/ledger${toQuery({ ...filters, limit: 500 })}`)); }
        catch (e) { await dialog.alert(e.message, { title: 'Error', variant: 'error' }); }
        finally { setLoading(false); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        (async () => { try { const [i, l] = await Promise.all([api('/items?all=1'), getLocations()]); setItems(i); setLocations(l); } catch { /* filters stay empty */ } })();
        load(f);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const set = (patch) => { const next = { ...f, ...patch }; setF(next); if (!('q' in patch)) load(next); };

    const reverse = async (m) => {
        const reason = await dialog.prompt(`Reverse this entry (${MOVEMENT_LABELS[m.movement_type]}, ${m.qty_delta > 0 ? '+' : ''}${m.qty_delta} ${m.unit})? It will not be deleted — an opposite entry is posted. Give the reason:`, { title: 'Reverse entry' });
        if (!reason || !String(reason).trim()) return;
        try { await api(`/ledger/${m.id}/reverse`, { method: 'POST', body: { reason } }); await load(f); }
        catch (e) { await dialog.alert(e.message, { title: 'Error', variant: 'error' }); }
    };

    if (loading) return <PageSkeleton layout="list" />;

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={ScrollText} title="Stock Ledger" sub="Every stock change, in order, with the balance after it. Entries are never edited or deleted."
                    stats={[{ label: 'Shown', value: rows.length }]}>
                    <button className="btn btn-outline" onClick={() => download(`/export/ledger${toQuery(f)}`, { fallbackName: 'ledger.xlsx' }).catch((e) => dialog.alert(e.message, { title: 'Error', variant: 'error' }))}>Export Excel</button>
                </PageHero>
                <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                    <div className="pt-filters" style={{ marginBottom: 0 }}>
                        <div className="input-group" style={{ flex: '1 1 200px', marginBottom: 0 }}><label className="input-label">Item</label>
                            <Select className="input-field" value={f.item_id} onChange={(e) => set({ item_id: e.target.value })}><option value="">All</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select></div>
                        <div className="input-group" style={{ flex: '1 1 170px', marginBottom: 0 }}><label className="input-label">Location</label>
                            <Select className="input-field" value={f.location_id} onChange={(e) => set({ location_id: e.target.value })}><option value="">All</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></div>
                        <div className="input-group" style={{ flex: '1 1 190px', marginBottom: 0 }}><label className="input-label">Transaction type</label>
                            <Select className="input-field" value={f.movement_type} onChange={(e) => set({ movement_type: e.target.value })}><option value="">All</option>{Object.entries(MOVEMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
                        <div className="input-group" style={{ flex: '1 1 140px', marginBottom: 0 }}><label className="input-label">Stock type</label>
                            <Select className="input-field" value={f.bucket} onChange={(e) => set({ bucket: e.target.value })}><option value="">All</option>{Object.entries(BUCKET_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
                        <div className="input-group" style={{ flex: '0 1 150px', marginBottom: 0 }}><label className="input-label">From</label><DatePicker value={f.date_from} onChange={(e) => set({ date_from: e.target.value })} /></div>
                        <div className="input-group" style={{ flex: '0 1 150px', marginBottom: 0 }}><label className="input-label">To</label><DatePicker value={f.date_to} onChange={(e) => set({ date_to: e.target.value })} /></div>
                        <div className="input-group" style={{ flex: '1 1 180px', marginBottom: 0 }}><label className="input-label">Search</label>
                            <input className="input-field" value={f.q} placeholder="Reference, transfer, note…" onChange={(e) => setF({ ...f, q: e.target.value })} onBlur={() => load(f)} onKeyDown={(e) => { if (e.key === 'Enter') load(f); }} /></div>
                    </div>
                </div>
                <div className="glass-card">
                    <div className="table-container lgx-sticky">
                        <table className="table">
                            <thead><tr><th>When</th><th>Item</th><th>Location</th><th>Event</th><th>Stock</th><th>Change</th><th>Balance</th><th>Reference</th><th>By</th><th /></tr></thead>
                            <tbody>
                                {rows.length === 0 ? <tr><td colSpan="10" style={{ padding: 0 }}><EmptyState icon="search" title="No entries" hint="Try different filters." compact /></td></tr>
                                    : rows.map((m) => (
                                        <tr key={m.id} style={m.reversed ? { opacity: 0.55 } : undefined}>
                                            <td>{formatDateTime(m.created_at)}</td><td>{m.item_name}</td><td>{m.location_name}</td>
                                            <td>{MOVEMENT_LABELS[m.movement_type] || m.movement_type}{m.reversed ? ' (reversed)' : ''}{m.note && <div className="lgx-muted">{m.note}</div>}</td>
                                            <td><span className="lgx-pill">{BUCKET_LABELS[m.bucket]}</span></td>
                                            <td className={m.qty_delta > 0 ? 'lgx-good' : 'lgx-bad'}>{m.qty_delta > 0 ? '+' : ''}{m.qty_delta} {m.unit}</td>
                                            <td className="dx-mono">{m.new_balance ?? '—'}</td>
                                            <td>{m.dispatch_id ? <Link to={`/logistics/transfers/${m.dispatch_id}`}>{m.transfer_no || m.dispatch_no}</Link> : m.txn_ref || m.reference || '—'}</td>
                                            <td>{m.created_by_name || '—'}</td>
                                            <td>{access.isManager && REVERSIBLE.includes(m.movement_type) && !m.reversed && !m.grn_id && <button className="btn btn-sm btn-outline" onClick={() => reverse(m)}>Reverse</button>}</td>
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

export default LogisticsLedgerPage;

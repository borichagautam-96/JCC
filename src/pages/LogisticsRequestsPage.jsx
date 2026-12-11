import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useDialog } from '../components/DialogProvider';
import PageSkeleton from '../components/PageSkeleton';
import PageHero from '../components/PageHero';
import EmptyState from '../components/EmptyState';
import GlassTabs from '../components/GlassTabs';
import Select from '../components/Select';
import DatePicker from '../components/DatePicker';
import { useAuth } from '../contexts/AuthContext';
import {
    useLogisticsApi, useLocationsApi, newIdempotencyKey, REQUEST_STATUS_LABELS, requestBadgeClass, formatDateTime,
} from '../utils/useLogisticsApi';
import { getLogisticsAccess } from '../utils/logisticsAccess';
import { ClipboardList } from 'lucide-react';

const blank = () => ({ item_id: '', qty: '' });

const LogisticsRequestsPage = () => {
    const api = useLogisticsApi();
    const getLocations = useLocationsApi();
    const dialog = useDialog();
    const { user } = useAuth();
    const access = getLogisticsAccess(user);
    const homeId = Number(access.homeLocationId) || null;
    const [params, setParams] = useSearchParams();

    const [rows, setRows] = useState([]);
    const [items, setItems] = useState([]);
    const [locations, setLocations] = useState([]);
    const [loading, setLoading] = useState(true);
    const [tab, setTab] = useState(params.get('open') === '1' ? 'open' : access.canApprove ? 'submitted' : 'mine');
    const [q, setQ] = useState(params.get('q') || '');
    const [showForm, setShowForm] = useState(params.get('new') === '1');
    const [detail, setDetail] = useState(null);
    const [approve, setApprove] = useState({});
    const [busy, setBusy] = useState(false);

    // New request form
    const [form, setForm] = useState({ requesting_location_id: homeId ? String(homeId) : '', source_location_id: '', department: '', required_date: '', priority: 'normal', purpose: '', remarks: '' });
    const [lines, setLines] = useState([blank()]);
    const [avail, setAvail] = useState([]);
    const idem = useRef(newIdempotencyKey());

    const load = useCallback(async () => {
        try {
            const query = new URLSearchParams();
            if (tab === 'mine') query.set('mine', '1');
            else if (tab === 'open') query.set('open', '1');
            else if (tab !== 'all') query.set('status', tab);
            if (q.trim()) query.set('q', q.trim());
            setRows(await api(`/requests?${query.toString()}`));
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        } finally {
            setLoading(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tab, q]);

    useEffect(() => { load(); }, [load]);
    useEffect(() => {
        (async () => {
            try { const [i, l] = await Promise.all([api('/items'), getLocations()]); setItems(i); setLocations(l); } catch { /* form simply stays empty */ }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // What the chosen warehouse can promise right now.
    useEffect(() => {
        if (!form.source_location_id) { setAvail([]); return; }
        api(`/location-stock/${form.source_location_id}`).then(setAvail).catch(() => setAvail([]));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [form.source_location_id]);

    const availOf = (itemId) => avail.find((a) => String(a.item_id) === String(itemId))?.qty ?? 0;
    const run = async (fn) => { try { await fn(); } catch (e) { await dialog.alert(e.message, { title: 'Error', variant: 'error' }); } };

    const submit = () => run(async () => {
        const clean = lines.filter((l) => l.item_id || l.qty);
        if (!form.source_location_id) { await dialog.alert('Choose the warehouse to request from.', { title: 'Missing warehouse', variant: 'warning' }); return; }
        if (!form.purpose.trim()) { await dialog.alert('Say what the material is for.', { title: 'Missing purpose', variant: 'warning' }); return; }
        if (!clean.length || clean.some((l) => !l.item_id || !(Number(l.qty) > 0))) { await dialog.alert('Each line needs an item and a quantity.', { title: 'Check the lines', variant: 'warning' }); return; }
        setBusy(true);
        try {
            const res = await api('/requests', {
                method: 'POST', idempotencyKey: idem.current,
                body: { ...form, requesting_location_id: Number(form.requesting_location_id) || undefined, source_location_id: Number(form.source_location_id), lines: clean.map((l) => ({ item_id: Number(l.item_id), qty: Number(l.qty) })) },
            });
            idem.current = newIdempotencyKey();
            const short = (res.availability || []).filter((a) => a.requested > a.available);
            await dialog.alert(`${res.message}${short.length ? '\n\nNote: the warehouse currently has less than you asked for on some lines. The approver may approve a smaller quantity.' : ''}`, { title: 'Submitted', variant: 'success' });
            setShowForm(false); setLines([blank()]); setForm((f) => ({ ...f, purpose: '', remarks: '', required_date: '' }));
            setParams({}); setTab('mine'); await load();
        } finally { setBusy(false); }
    });

    const open = (id) => run(async () => {
        const r = await api(`/requests/${id}`);
        setDetail(r);
        setApprove(Object.fromEntries(r.lines.map((l) => [l.id, String(Math.min(l.qty_requested, l.available_now))])));
    });

    const doApprove = () => run(async () => {
        setBusy(true);
        try {
            await api(`/requests/${detail.id}/approve`, { method: 'POST', body: { lines: detail.lines.map((l) => ({ line_id: l.id, qty_approved: Number(approve[l.id]) || 0 })) } });
            setDetail(null); await load();
        } finally { setBusy(false); }
    });
    const doReject = () => run(async () => {
        const why = await dialog.prompt('Why is this request being rejected?', { title: 'Reject request' });
        if (!why || !String(why).trim()) return;
        setBusy(true);
        try { await api(`/requests/${detail.id}/reject`, { method: 'POST', body: { remarks: why } }); setDetail(null); await load(); } finally { setBusy(false); }
    });
    const doCancel = () => run(async () => {
        if (!await dialog.confirm('Cancel this request? Any stock reserved for it is released.', { title: 'Cancel request', variant: 'danger' })) return;
        setBusy(true);
        try { await api(`/requests/${detail.id}/cancel`, { method: 'POST', body: {} }); setDetail(null); await load(); } finally { setBusy(false); }
    });

    if (loading) return <PageSkeleton layout="list" />;

    const mayAct = detail && detail.status === 'submitted' && access.canApprove && detail.requested_by !== user?.id;
    const mayCancel = detail && ['submitted', 'approved', 'partially_dispatched'].includes(detail.status) && (access.isManager || detail.requested_by === user?.id);
    const pending = rows.filter((r) => r.status === 'submitted').length;
    const tabs = [
        ...(access.canApprove ? [{ key: 'submitted', label: 'Needs approval' }] : []),
        { key: 'open', label: 'Open' }, { key: 'mine', label: 'My requests' }, { key: 'all', label: 'All' },
    ];

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={ClipboardList} title="Material Requests" sub="Ask the warehouse for stock. Approved quantities are reserved for you, so nobody else can take them."
                    stats={[{ label: 'Shown', value: rows.length }, { label: 'Awaiting approval', value: pending, tone: pending ? 'warn' : undefined }]}>
                    {access.canRequest && <button className="btn btn-primary" onClick={() => setShowForm((v) => !v)}>{showForm ? 'Close form' : '+ New request'}</button>}
                </PageHero>

                {showForm && (
                    <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                        <h3 className="lgx-h">New material request</h3>
                        <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                            <div className="input-group" style={{ flex: '1 1 220px' }}>
                                <label className="input-label">For location *</label>
                                {access.isManager ? (
                                    <Select className="input-field" value={form.requesting_location_id} onChange={(e) => setForm({ ...form, requesting_location_id: e.target.value })}>
                                        <option value="">Select…</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                                    </Select>
                                ) : <input className="input-field" disabled value={locations.find((l) => l.id === homeId)?.name || 'Your location'} />}
                            </div>
                            <div className="input-group" style={{ flex: '1 1 220px' }}>
                                <label className="input-label">Request from (warehouse) *</label>
                                <Select className="input-field" value={form.source_location_id} onChange={(e) => { setForm({ ...form, source_location_id: e.target.value }); setLines([blank()]); }}>
                                    <option value="">Select…</option>{locations.filter((l) => l.id !== homeId).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                                </Select>
                            </div>
                            <div className="input-group" style={{ flex: '1 1 180px' }}>
                                <label className="input-label">Department / team</label>
                                <input className="input-field" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} />
                            </div>
                            <div className="input-group" style={{ flex: '1 1 150px' }}>
                                <label className="input-label">Required by</label>
                                <DatePicker value={form.required_date} onChange={(e) => setForm({ ...form, required_date: e.target.value })} />
                            </div>
                            <div className="input-group" style={{ flex: '1 1 140px' }}>
                                <label className="input-label">Priority</label>
                                <Select className="input-field" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                                    {['low', 'normal', 'high', 'urgent'].map((p) => <option key={p} value={p}>{p}</option>)}
                                </Select>
                            </div>
                        </div>
                        <div className="input-group">
                            <label className="input-label">Purpose *</label>
                            <input className="input-field" value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} placeholder="What is this for?" />
                        </div>
                        <div className="lg-lines">
                            <div className="lg-lines-head"><span>Item</span><span>Quantity</span><span /></div>
                            {lines.map((l, i) => (
                                <div key={i} className="lg-line">
                                    <Select className="input-field" value={l.item_id} onChange={(e) => setLines((p) => p.map((x, j) => (j === i ? { ...x, item_id: e.target.value } : x)))}>
                                        <option value="">Select item…</option>
                                        {items.map((it) => <option key={it.id} value={it.id}>{it.name}{form.source_location_id ? ` (${availOf(it.id)} available)` : ''}</option>)}
                                    </Select>
                                    <div className="lg-qty">
                                        <input className="input-field" type="number" min="0" step="any" value={l.qty} aria-label="Quantity"
                                            onChange={(e) => setLines((p) => p.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))}
                                            style={l.item_id && Number(l.qty) > availOf(l.item_id) ? { borderColor: 'var(--stat-amber)' } : undefined} />
                                    </div>
                                    <button type="button" className="btn btn-sm btn-outline lg-remove" disabled={lines.length === 1} aria-label="Remove this line" onClick={() => setLines((p) => p.filter((_, j) => j !== i))}>✕</button>
                                    {l.item_id && Number(l.qty) > availOf(l.item_id) && <span className="lg-warn">The warehouse has {availOf(l.item_id)} available now — the approver may approve less.</span>}
                                </div>
                            ))}
                        </div>
                        <button className="btn btn-sm btn-outline" onClick={() => setLines((p) => [...p, blank()])}>+ Add another item</button>
                        <div className="input-group" style={{ marginTop: '1rem' }}>
                            <label className="input-label">Remarks</label>
                            <input className="input-field" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
                        </div>
                        <div className="lg-actions">
                            <button className={`btn btn-primary${busy ? ' is-loading' : ''}`} onClick={submit} disabled={busy}>Submit request</button>
                            <button className="btn btn-outline" onClick={() => setShowForm(false)} disabled={busy}>Cancel</button>
                        </div>
                    </div>
                )}

                <div className="glass-card">
                    <div className="lgx-tabs"><GlassTabs label="Requests" value={tab} onChange={setTab} tabs={tabs} /></div>
                    <div className="input-group" style={{ maxWidth: 320 }}>
                        <input className="input-field" placeholder="Search request no., purpose…" value={q} onChange={(e) => setQ(e.target.value)} />
                    </div>
                    <div className="table-container lgx-sticky">
                        <table className="table">
                            <thead><tr><th>Request</th><th>Date</th><th>For ← from</th><th>By</th><th>Priority</th><th title="Requested / approved / sent">Qty (req · appr · sent)</th><th>Status</th><th /></tr></thead>
                            <tbody>
                                {rows.length === 0 ? (
                                    <tr><td colSpan="8" style={{ padding: 0 }}><EmptyState icon="inbox" title="No requests here" hint="Nothing matches this view." compact /></td></tr>
                                ) : rows.map((r) => (
                                    <tr key={r.id}>
                                        <td className="dx-mono" style={{ fontWeight: 600 }}>{r.request_no}</td>
                                        <td>{formatDateTime(r.created_at)}</td>
                                        <td>{r.requesting_location_name} <span className="lgx-muted">← {r.source_location_name}</span></td><td>{r.requested_by_name}</td>
                                        <td><span className={`lgx-pill ${r.priority === 'urgent' ? 'is-bad' : r.priority === 'high' ? 'is-warn' : ''}`}>{r.priority}</span></td>
                                        <td>{r.total_requested} · {r.total_approved || '—'} · {r.total_dispatched || '—'}</td>
                                        <td><span className={requestBadgeClass(r.status)}>{REQUEST_STATUS_LABELS[r.status]}</span></td>
                                        <td style={{ whiteSpace: 'nowrap' }}>
                                            <button className="btn btn-sm btn-outline" onClick={() => open(r.id)}>{r.status === 'submitted' && access.canApprove && r.requested_by !== user?.id ? 'Review' : 'View'}</button>
                                            {access.isManager && ['approved', 'partially_dispatched'].includes(r.status) && <Link className="btn btn-sm btn-primary" style={{ marginLeft: 6 }} to={`/logistics/dispatch/new?request=${r.id}`}>Dispatch</Link>}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            {detail && (
                <div className="app-modal-backdrop" onClick={() => setDetail(null)}>
                    <div className="app-modal app-modal-lg" onClick={(e) => e.stopPropagation()}>
                        <h2 className="app-modal-title">{detail.request_no} <span className={requestBadgeClass(detail.status)} style={{ marginLeft: 8, verticalAlign: 'middle' }}>{REQUEST_STATUS_LABELS[detail.status]}</span></h2>
                        <div className="lgx-grid" style={{ marginBottom: '1rem' }}>
                            <div><b>For:</b> {detail.requesting_location_name}</div><div><b>From:</b> {detail.source_location_name}</div>
                            <div><b>Requested by:</b> {detail.requested_by_name}</div><div><b>Priority:</b> {detail.priority}</div>
                            <div><b>Required by:</b> {detail.required_date || '—'}</div><div><b>Department:</b> {detail.department || '—'}</div>
                            <div style={{ gridColumn: '1 / -1' }}><b>Purpose:</b> {detail.purpose}</div>
                            {detail.remarks && <div style={{ gridColumn: '1 / -1' }}><b>Remarks:</b> {detail.remarks}</div>}
                            {detail.approved_by_name && <div style={{ gridColumn: '1 / -1' }}><b>{detail.status === 'rejected' ? 'Rejected' : 'Approved'} by:</b> {detail.approved_by_name} · {formatDateTime(detail.approved_at)}{detail.approver_remarks ? ` — ${detail.approver_remarks}` : ''}</div>}
                        </div>
                        <div className="table-container lgx-sticky-head">
                            <table className="table">
                                <thead><tr><th>Item</th><th>Requested</th><th>Available now</th><th>{mayAct ? 'Approve' : 'Approved'}</th><th>Sent</th></tr></thead>
                                <tbody>
                                    {detail.lines.map((l) => (
                                        <tr key={l.id}>
                                            <td>{l.item_name}</td><td>{l.qty_requested} {l.unit}</td>
                                            <td className={l.available_now < l.qty_requested ? 'lgx-warn' : ''}>{l.available_now}</td>
                                            <td>{mayAct
                                                ? <input className="input-field" type="number" min="0" max={Math.min(l.qty_requested, l.available_now)} step="any" style={{ maxWidth: 100 }} value={approve[l.id] ?? ''} onChange={(e) => setApprove({ ...approve, [l.id]: e.target.value })} />
                                                : l.qty_approved || '—'}</td>
                                            <td>{l.qty_dispatched || '—'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        {detail.dispatches?.length > 0 && <p className="lgx-muted">Dispatches: {detail.dispatches.map((d) => <Link key={d.id} to={`/logistics/transfers/${d.id}`} style={{ marginRight: 8 }}>{d.transfer_no || d.dispatch_no}</Link>)}</p>}
                        <div className="app-modal-actions">
                            {mayAct && <button className={`btn btn-primary${busy ? ' is-loading' : ''}`} disabled={busy} onClick={doApprove}>Approve &amp; reserve stock</button>}
                            {mayAct && <button className="btn btn-outline" disabled={busy} onClick={doReject} style={{ color: 'var(--dx-danger-text)' }}>Reject</button>}
                            {mayCancel && <button className="btn btn-outline" disabled={busy} onClick={doCancel}>Cancel request</button>}
                            <button className="btn" onClick={() => setDetail(null)}>Close</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default LogisticsRequestsPage;

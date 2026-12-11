import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useDialog } from '../components/DialogProvider';
import PageSkeleton from '../components/PageSkeleton';
import PageHero from '../components/PageHero';
import EmptyState from '../components/EmptyState';
import GlassTabs from '../components/GlassTabs';
import Select from '../components/Select';
import DatePicker from '../components/DatePicker';
import { useAuth } from '../contexts/AuthContext';
import { useLogisticsApi, useLocationsApi, useLogisticsFile, newIdempotencyKey, formatDateTime } from '../utils/useLogisticsApi';
import { getLogisticsAccess } from '../utils/logisticsAccess';
import { PackagePlus } from 'lucide-react';

const blankLine = () => ({ item_id: '', qty_ordered: '', qty_received: '', qty_rejected: '', qty_damaged: '' });
const num = (v) => (v === '' || v === undefined ? 0 : Number(v));

// Goods receipt (GRN) and the expected deliveries (purchase orders) it is checked against.
const LogisticsGrnPage = () => {
    const api = useLogisticsApi();
    const getLocations = useLocationsApi();
    const openFile = useLogisticsFile();
    const dialog = useDialog();
    const { user } = useAuth();
    const access = getLogisticsAccess(user);
    const [params, setParams] = useSearchParams();

    const [tab, setTab] = useState(params.get('new') === '1' ? 'new' : 'grn');
    const [grns, setGrns] = useState([]);
    const [incoming, setIncoming] = useState([]);
    const [items, setItems] = useState([]);
    const [locations, setLocations] = useState([]);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [q, setQ] = useState(params.get('q') || '');
    const [detail, setDetail] = useState(null);
    const [docs, setDocs] = useState([]);
    const [vendorHints, setVendorHints] = useState([]);
    const [poHints, setPoHints] = useState([]);
    const idem = useRef(newIdempotencyKey());

    const [form, setForm] = useState({ location_id: '', incoming_id: '', vendor_name: '', po_number: '', invoice_no: '', challan_no: '', received_date: new Date().toISOString().slice(0, 10), remarks: '' });
    const [lines, setLines] = useState([blankLine()]);
    const [po, setPo] = useState({ vendor_name: '', po_number: '', expected_date: '', notes: '' });
    const [poLines, setPoLines] = useState([{ item_id: '', qty_ordered: '' }]);

    const load = useCallback(async () => {
        try {
            const [g, inc] = await Promise.all([api(`/grn${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`), api('/grn/incoming')]);
            setGrns(g); setIncoming(inc);
        } catch (e) { await dialog.alert(e.message, { title: 'Error', variant: 'error' }); } finally { setLoading(false); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [q]);
    useEffect(() => { load(); }, [load]);
    useEffect(() => {
        (async () => {
            try {
                const [i, l] = await Promise.all([api('/items'), getLocations()]);
                setItems(i); setLocations(l);
                setForm((f) => (f.location_id ? f : { ...f, location_id: String(l.find((x) => /central|warehouse|store/i.test(x.name))?.id || '') }));
            } catch { /* forms stay empty */ }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const hint = async (kind, value) => {
        if (value.trim().length < 2) return;
        try {
            const rows = await api(`/grn/${kind === 'vendor' ? 'vendors' : 'purchase-orders'}?q=${encodeURIComponent(value.trim())}`);
            (kind === 'vendor' ? setVendorHints : setPoHints)(rows);
        } catch { /* hints are a convenience */ }
    };

    const run = async (fn) => { try { await fn(); } catch (e) { await dialog.alert(e.message, { title: 'Error', variant: 'error' }); } };
    const itemOf = (id) => items.find((i) => String(i.id) === String(id));

    // Choosing an expected delivery fills in vendor, PO and what was ordered.
    const pickIncoming = (id) => run(async () => {
        if (!id) { setForm((f) => ({ ...f, incoming_id: '' })); return; }
        const x = await api(`/grn/incoming/${id}`);
        setForm((f) => ({ ...f, incoming_id: String(x.id), vendor_name: x.vendor_name, po_number: x.po_number || '' }));
        setLines(x.lines.map((l) => ({ item_id: String(l.item_id), qty_ordered: String(l.qty_ordered), qty_received: String(l.qty_pending), qty_rejected: '', qty_damaged: '' })));
    });

    const saveGrn = () => run(async () => {
        const clean = lines.filter((l) => l.item_id || l.qty_received);
        if (!form.location_id) { await dialog.alert('Choose the receiving location.', { title: 'Missing location', variant: 'warning' }); return; }
        if (!form.vendor_name.trim()) { await dialog.alert('Enter the vendor.', { title: 'Missing vendor', variant: 'warning' }); return; }
        if (!clean.length || clean.some((l) => !l.item_id || !(num(l.qty_received) > 0))) { await dialog.alert('Each line needs an item and the quantity received.', { title: 'Check the lines', variant: 'warning' }); return; }
        const bad = clean.find((l) => num(l.qty_rejected) + num(l.qty_damaged) > num(l.qty_received));
        if (bad) { await dialog.alert(`${itemOf(bad.item_id)?.name}: rejected + damaged is more than received.`, { title: 'Check the lines', variant: 'warning' }); return; }
        if (!await dialog.confirm('Post this goods receipt? Accepted stock is added to the warehouse and the entry cannot be edited afterwards.', { title: 'Post GRN' })) return;
        setBusy(true);
        try {
            const res = await api('/grn', {
                method: 'POST', idempotencyKey: idem.current,
                body: {
                    ...form, location_id: Number(form.location_id), incoming_id: form.incoming_id ? Number(form.incoming_id) : undefined,
                    lines: clean.map((l) => ({ item_id: Number(l.item_id), qty_ordered: l.qty_ordered === '' ? undefined : Number(l.qty_ordered), qty_received: num(l.qty_received), qty_rejected: num(l.qty_rejected), qty_damaged: num(l.qty_damaged) })),
                },
            });
            idem.current = newIdempotencyKey();
            await dialog.alert(res.message, { title: 'Goods received', variant: 'success' });
            setLines([blankLine()]); setForm((f) => ({ ...f, incoming_id: '', po_number: '', invoice_no: '', challan_no: '', remarks: '', vendor_name: '' }));
            setParams({}); setTab('grn'); await load();
        } finally { setBusy(false); }
    });

    const savePo = () => run(async () => {
        const clean = poLines.filter((l) => l.item_id || l.qty_ordered);
        if (!po.vendor_name.trim() || !clean.length || clean.some((l) => !l.item_id || !(num(l.qty_ordered) > 0))) { await dialog.alert('Enter the vendor and each item with the ordered quantity.', { title: 'Incomplete', variant: 'warning' }); return; }
        setBusy(true);
        try {
            const res = await api('/grn/incoming', { method: 'POST', body: { ...po, lines: clean.map((l) => ({ item_id: Number(l.item_id), qty_ordered: Number(l.qty_ordered) })) } });
            await dialog.alert(res.message, { title: 'Recorded', variant: 'success' });
            setPo({ vendor_name: '', po_number: '', expected_date: '', notes: '' }); setPoLines([{ item_id: '', qty_ordered: '' }]); setTab('expected'); await load();
        } finally { setBusy(false); }
    });

    const openDetail = (id) => run(async () => {
        setDetail(await api(`/grn/${id}`));
        setDocs(await api(`/attachments?entity_type=grn&entity_id=${id}`));
    });
    const upload = (file) => run(async () => {
        if (!file) return;
        const fd = new FormData();
        fd.append('entity_type', 'grn'); fd.append('entity_id', String(detail.id)); fd.append('kind', 'grn_document'); fd.append('file', file);
        await api('/attachments', { method: 'POST', formData: fd });
        setDocs(await api(`/attachments?entity_type=grn&entity_id=${detail.id}`));
    });

    if (loading) return <PageSkeleton layout="list" />;
    const canWrite = access.isManager;
    const openIncoming = incoming.filter((x) => ['open', 'partial'].includes(x.status));
    const tabs = [{ key: 'grn', label: 'Goods receipts' }, { key: 'expected', label: 'Expected deliveries', count: openIncoming.length || undefined },
        ...(canWrite ? [{ key: 'new', label: 'Receive goods' }, { key: 'po', label: 'Record an order' }] : [])];

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={PackagePlus} title="Goods Receipt (GRN)" sub="Check what a vendor delivered against what was ordered. Only accepted goods become usable stock."
                    stats={[{ label: 'GRNs', value: grns.length }, { label: 'Open orders', value: openIncoming.length, tone: openIncoming.some((x) => x.is_overdue) ? 'bad' : undefined }]} />
                <div className="lgx-tabs"><GlassTabs label="Goods receipt" value={tab} onChange={setTab} tabs={tabs} /></div>

                {tab === 'grn' && (
                    <div className="glass-card">
                        <div className="input-group" style={{ maxWidth: 340 }}><input className="input-field" placeholder="Search GRN, vendor, PO, invoice, challan…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
                        <div className="table-container lgx-sticky">
                            <table className="table">
                                <thead><tr><th>GRN</th><th>Received</th><th>Vendor</th><th>PO</th><th>Invoice</th><th>Location</th><th>Received</th><th>Accepted</th><th>Rejected / damaged</th><th /></tr></thead>
                                <tbody>
                                    {grns.length === 0 ? <tr><td colSpan="10" style={{ padding: 0 }}><EmptyState icon="inbox" title="No goods receipts yet" hint="Post one when a vendor delivers." compact /></td></tr>
                                        : grns.map((g) => (
                                            <tr key={g.id}>
                                                <td className="dx-mono" style={{ fontWeight: 600 }}>{g.grn_no}</td><td>{g.received_date}</td><td>{g.vendor_name}</td><td>{g.po_number || '—'}</td><td>{g.invoice_no || '—'}</td>
                                                <td>{g.location_name}</td><td>{g.total_received}</td><td className="lgx-good">{g.total_accepted}</td><td className={g.total_problem ? 'lgx-warn' : ''}>{g.total_problem || 0}</td>
                                                <td><button className="btn btn-sm btn-outline" onClick={() => openDetail(g.id)}>View</button></td>
                                            </tr>
                                        ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {tab === 'expected' && (
                    <div className="glass-card">
                        <div className="table-container lgx-sticky">
                            <table className="table">
                                <thead><tr><th>Ref</th><th>Vendor</th><th>PO</th><th>Expected</th><th>Ordered</th><th>Received</th><th>Status</th><th /></tr></thead>
                                <tbody>
                                    {incoming.length === 0 ? <tr><td colSpan="8" style={{ padding: 0 }}><EmptyState icon="inbox" title="No expected deliveries" hint="Record an order so receipts can be checked against it." compact /></td></tr>
                                        : incoming.map((x) => (
                                            <tr key={x.id}>
                                                <td className="dx-mono" style={{ fontWeight: 600 }}>{x.ref_no}</td><td>{x.vendor_name}</td><td>{x.po_number || '—'}</td>
                                                <td className={x.is_overdue ? 'lgx-bad' : ''}>{x.expected_date || '—'}{x.is_overdue ? ' (overdue)' : ''}</td><td>{x.total_ordered}</td><td>{x.total_received}</td>
                                                <td><span className={`badge ${x.status === 'closed' ? 'badge-success' : x.status === 'cancelled' ? 'badge-danger' : 'badge-warning'}`}>{x.status}</span></td>
                                                <td>{canWrite && ['open', 'partial'].includes(x.status) && <button className="btn btn-sm btn-primary" onClick={() => { setTab('new'); pickIncoming(x.id); }}>Receive</button>}</td>
                                            </tr>
                                        ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {tab === 'po' && canWrite && (
                    <div className="glass-card">
                        <h3 className="lgx-h">Record an order (expected delivery)</h3>
                        <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                            <div className="input-group" style={{ flex: '1 1 220px' }}><label className="input-label">Vendor *</label>
                                <input className="input-field" list="lg-vendors" value={po.vendor_name} onChange={(e) => { setPo({ ...po, vendor_name: e.target.value }); hint('vendor', e.target.value); }} /></div>
                            <div className="input-group" style={{ flex: '1 1 180px' }}><label className="input-label">Purchase order</label>
                                <input className="input-field" list="lg-pos" value={po.po_number} onChange={(e) => { setPo({ ...po, po_number: e.target.value }); hint('po', e.target.value); }} /></div>
                            <div className="input-group" style={{ flex: '1 1 160px' }}><label className="input-label">Expected delivery</label>
                                <DatePicker value={po.expected_date} onChange={(e) => setPo({ ...po, expected_date: e.target.value })} /></div>
                        </div>
                        <div className="lg-lines">
                            <div className="lg-lines-head"><span>Item</span><span>Ordered quantity</span><span /></div>
                            {poLines.map((l, i) => (
                                <div key={i} className="lg-line">
                                    <Select className="input-field" value={l.item_id} onChange={(e) => setPoLines((p) => p.map((x, j) => (j === i ? { ...x, item_id: e.target.value } : x)))}>
                                        <option value="">Select item…</option>{items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
                                    </Select>
                                    <div className="lg-qty"><input className="input-field" type="number" min="0" step="any" value={l.qty_ordered} onChange={(e) => setPoLines((p) => p.map((x, j) => (j === i ? { ...x, qty_ordered: e.target.value } : x)))} /></div>
                                    <button type="button" className="btn btn-sm btn-outline lg-remove" disabled={poLines.length === 1} onClick={() => setPoLines((p) => p.filter((_, j) => j !== i))}>✕</button>
                                </div>
                            ))}
                        </div>
                        <button className="btn btn-sm btn-outline" onClick={() => setPoLines((p) => [...p, { item_id: '', qty_ordered: '' }])}>+ Add item</button>
                        <div className="lg-actions"><button className={`btn btn-primary${busy ? ' is-loading' : ''}`} disabled={busy} onClick={savePo}>Save order</button></div>
                    </div>
                )}

                {tab === 'new' && canWrite && (
                    <div className="glass-card">
                        <h3 className="lgx-h">Receive goods</h3>
                        <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                            <div className="input-group" style={{ flex: '1 1 240px' }}><label className="input-label">Against expected delivery</label>
                                <Select className="input-field" value={form.incoming_id} onChange={(e) => pickIncoming(e.target.value)}>
                                    <option value="">None — receive without an order</option>
                                    {openIncoming.map((x) => <option key={x.id} value={x.id}>{x.ref_no} — {x.vendor_name}{x.po_number ? ` (PO ${x.po_number})` : ''}</option>)}
                                </Select></div>
                            <div className="input-group" style={{ flex: '1 1 220px' }}><label className="input-label">Received at *</label>
                                <Select className="input-field" value={form.location_id} onChange={(e) => setForm({ ...form, location_id: e.target.value })}>
                                    <option value="">Select…</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                                </Select></div>
                            <div className="input-group" style={{ flex: '1 1 150px' }}><label className="input-label">Received date</label>
                                <DatePicker value={form.received_date} onChange={(e) => setForm({ ...form, received_date: e.target.value })} /></div>
                        </div>
                        <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                            <div className="input-group" style={{ flex: '1 1 220px' }}><label className="input-label">Vendor *</label>
                                <input className="input-field" list="lg-vendors" value={form.vendor_name} disabled={!!form.incoming_id} onChange={(e) => { setForm({ ...form, vendor_name: e.target.value }); hint('vendor', e.target.value); }} /></div>
                            <div className="input-group" style={{ flex: '1 1 160px' }}><label className="input-label">Purchase order</label>
                                <input className="input-field" list="lg-pos" value={form.po_number} onChange={(e) => { setForm({ ...form, po_number: e.target.value }); hint('po', e.target.value); }} /></div>
                            <div className="input-group" style={{ flex: '1 1 160px' }}><label className="input-label">Invoice no.</label>
                                <input className="input-field" value={form.invoice_no} onChange={(e) => setForm({ ...form, invoice_no: e.target.value })} /></div>
                            <div className="input-group" style={{ flex: '1 1 160px' }}><label className="input-label">Delivery challan no.</label>
                                <input className="input-field" value={form.challan_no} onChange={(e) => setForm({ ...form, challan_no: e.target.value })} /></div>
                        </div>
                        <datalist id="lg-vendors">{vendorHints.map((v) => <option key={v.id} value={v.vendor_name} />)}</datalist>
                        <datalist id="lg-pos">{poHints.map((p) => <option key={p.id} value={p.po_number}>{p.vendor_name}</option>)}</datalist>

                        <div className="lgx-rcv-wrap">
                            <table className="lgx-rcv">
                                <thead><tr><th>Item</th><th>Ordered</th><th>Received</th><th>Rejected</th><th>Damaged</th><th>Accepted</th><th /></tr></thead>
                                <tbody>
                                    {lines.map((l, i) => {
                                        const set = (patch) => setLines((p) => p.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                                        const accepted = Math.round((num(l.qty_received) - num(l.qty_rejected) - num(l.qty_damaged)) * 1000) / 1000;
                                        return (
                                            <tr key={i}>
                                                <td className="item"><Select className="input-field" value={l.item_id} disabled={!!form.incoming_id} onChange={(e) => set({ item_id: e.target.value })}>
                                                    <option value="">Select item…</option>{items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}</Select></td>
                                                <td><input className="input-field" type="number" min="0" step="any" value={l.qty_ordered} disabled={!!form.incoming_id} onChange={(e) => set({ qty_ordered: e.target.value })} /></td>
                                                <td><input className="input-field" type="number" min="0" step="any" value={l.qty_received} onChange={(e) => set({ qty_received: e.target.value })} /></td>
                                                <td><input className="input-field" type="number" min="0" step="any" value={l.qty_rejected} onChange={(e) => set({ qty_rejected: e.target.value })} /></td>
                                                <td><input className="input-field" type="number" min="0" step="any" value={l.qty_damaged} onChange={(e) => set({ qty_damaged: e.target.value })} /></td>
                                                <td style={{ fontWeight: 700 }} className={accepted < 0 ? 'lgx-bad' : 'lgx-good'}>{l.qty_received === '' ? '—' : accepted}</td>
                                                <td><button type="button" className="btn btn-sm btn-outline" disabled={lines.length === 1 || !!form.incoming_id} onClick={() => setLines((p) => p.filter((_, j) => j !== i))}>✕</button></td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        {!form.incoming_id && <button className="btn btn-sm btn-outline" style={{ marginTop: 8 }} onClick={() => setLines((p) => [...p, blankLine()])}>+ Add item</button>}
                        <p className="lgx-muted">Accepted goods become usable stock. Damaged goods go to quarantine and open a discrepancy. Rejected goods are recorded here but never enter stock.</p>
                        <div className="input-group"><label className="input-label">Remarks</label><input className="input-field" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></div>
                        <div className="lg-actions"><button className={`btn btn-primary${busy ? ' is-loading' : ''}`} disabled={busy} onClick={saveGrn}>Post goods receipt</button></div>
                    </div>
                )}
            </div>

            {detail && (
                <div className="app-modal-backdrop" onClick={() => setDetail(null)}>
                    <div className="app-modal app-modal-lg" onClick={(e) => e.stopPropagation()}>
                        <h2 className="app-modal-title">{detail.grn_no}</h2>
                        <div className="lgx-grid" style={{ marginBottom: '1rem' }}>
                            <div><b>Vendor:</b> {detail.vendor_name}</div><div><b>PO:</b> {detail.po_number || '—'}</div><div><b>Invoice:</b> {detail.invoice_no || '—'}</div>
                            <div><b>Challan:</b> {detail.challan_no || '—'}</div><div><b>Location:</b> {detail.location_name}</div><div><b>Received:</b> {detail.received_date} by {detail.received_by_name || '—'}</div>
                            {detail.incoming_ref && <div><b>Order:</b> {detail.incoming_ref}</div>}<div><b>Posted:</b> {formatDateTime(detail.created_at)}</div>
                            {detail.remarks && <div style={{ gridColumn: '1 / -1' }}><b>Remarks:</b> {detail.remarks}</div>}
                        </div>
                        <div className="table-container lgx-sticky-head"><table className="table">
                            <thead><tr><th>Item</th><th>Ordered</th><th>Received</th><th>Accepted</th><th>Rejected</th><th>Damaged</th></tr></thead>
                            <tbody>{detail.lines.map((l) => <tr key={l.id}><td>{l.item_name}</td><td>{l.qty_ordered ?? '—'}</td><td>{l.qty_received}</td><td className="lgx-good">{l.qty_accepted}</td><td>{l.qty_rejected}</td><td>{l.qty_damaged}</td></tr>)}</tbody>
                        </table></div>
                        <h4 className="lgx-h" style={{ marginTop: '1rem' }}>Documents</h4>
                        {docs.length === 0 && <p className="lgx-muted">None attached.</p>}
                        {docs.map((a) => <div key={a.id} className="lgx-doc"><span className="grow">{a.original_name}</span><button className="btn btn-sm btn-outline" onClick={() => run(() => openFile(`/attachments/${a.id}/file`))}>Open</button></div>)}
                        {canWrite && <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(e) => { upload(e.target.files[0]); e.target.value = ''; }} />}
                        <div className="app-modal-actions"><button className="btn" onClick={() => setDetail(null)}>Close</button></div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default LogisticsGrnPage;

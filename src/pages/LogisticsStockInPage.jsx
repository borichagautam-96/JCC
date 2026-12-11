import React, { useState, useEffect } from 'react';
import { useDialog } from '../components/DialogProvider';
import PageSkeleton from '../components/PageSkeleton';
import { IconSave } from '../components/DxIcons';
import { playFx } from '../utils/depthFx';
import { useLogisticsApi, useLocationsApi } from '../utils/useLogisticsApi';
import Select from '../components/Select';
import PageHero from '../components/PageHero';
import GlassTabs from '../components/GlassTabs';
import EmptyState from '../components/EmptyState';
import { SectionHead } from '../components/ClaimFormParts';
import { PackagePlus } from 'lucide-react';

const blankLine = () => ({ item_id: '', qty: '' });

const LogisticsStockInPage = () => {
    const api = useLogisticsApi();
    const getLocations = useLocationsApi();
    const dialog = useDialog();

    const [items, setItems] = useState([]);
    const [locations, setLocations] = useState([]);
    const [loading, setLoading] = useState(true);

    // Stock in
    const [locationId, setLocationId] = useState('');
    const [reference, setReference] = useState('');
    const [note, setNote] = useState('');
    const [lines, setLines] = useState([blankLine()]);

    // Adjustment
    const [adj, setAdj] = useState({ kind: 'adjustment', item_id: '', location_id: '', qty: '', note: '' });
    const [busy, setBusy] = useState(false);
    const [mode, setMode] = useState('receive'); // receive | adjust

    // No deps on purpose — see LogisticsItemsPage: the dialog context changes identity on
    // every provider render and would re-trigger this load whenever an alert opens.
    const load = async () => {
        try {
            const [i, l] = await Promise.all([api('/items'), getLocations()]);
            setItems(i);
            setLocations(l);
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        } finally {
            setLoading(false);
        }
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { load(); }, []);

    const setLine = (idx, patch) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

    const submitStockIn = async (button) => {
        const clean = lines.filter((l) => l.item_id || l.qty);
        if (!locationId) { await dialog.alert('Choose where the stock is being received.', { title: 'Missing location', variant: 'warning' }); return; }
        if (clean.length === 0 || clean.some((l) => !l.item_id || !(Number(l.qty) > 0))) {
            await dialog.alert('Each line needs an item and a quantity above zero.', { title: 'Check the lines', variant: 'warning' });
            return;
        }
        setBusy(true);
        try {
            const data = await api('/stock-in', {
                method: 'POST',
                body: { location_id: Number(locationId), reference, note, lines: clean.map((l) => ({ item_id: Number(l.item_id), qty: Number(l.qty) })) },
            });
            playFx(button);
            await dialog.alert(data.message, { title: 'Stock added', variant: 'success' });
            setLines([blankLine()]); setReference(''); setNote('');
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        } finally {
            setBusy(false);
        }
    };

    const submitAdjustment = async (button) => {
        if (!adj.item_id || !adj.location_id || !adj.qty || !adj.note.trim()) {
            await dialog.alert('Choose an item and location, enter a quantity, and give a reason.', { title: 'Incomplete', variant: 'warning' });
            return;
        }
        setBusy(true);
        try {
            await api('/adjustments', {
                method: 'POST',
                body: { kind: adj.kind, item_id: Number(adj.item_id), location_id: Number(adj.location_id), qty: Number(adj.qty), note: adj.note },
            });
            playFx(button);
            await dialog.alert('Stock updated.', { title: 'Done', variant: 'success' });
            setAdj({ kind: 'adjustment', item_id: '', location_id: '', qty: '', note: '' });
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        } finally {
            setBusy(false);
        }
    };

    if (loading) {
        return <PageSkeleton layout="form" />;
    }

    const unitOf = (id) => items.find((i) => String(i.id) === String(id))?.unit || '';

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={PackagePlus} title="Stock In / Adjust" sub="Record goods you have received, or correct the count after a stock-take." />

                {items.length === 0 && (
                    <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                        <EmptyState icon="box" title="No items exist yet" hint="Add the things you keep stock of first, then come back to receive them." action={{ label: 'Go to Items', to: '/logistics/items' }} compact />
                    </div>
                )}

                <div style={{ marginBottom: '1rem' }}>
                    <GlassTabs label="What do you want to do" value={mode} onChange={setMode}
                        tabs={[{ key: 'receive', label: 'Receive stock' }, { key: 'adjust', label: 'Adjust or write off' }]} />
                </div>

                {mode === 'receive' && (
                <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                    <SectionHead n={1} title="Receive Stock" hint="Goods that arrived from a supplier" />
                    <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                        <div className="input-group" style={{ flex: '1 1 220px' }}>
                            <label className="input-label">Received at <span style={{ color: 'var(--stat-red)' }}>*</span></label>
                            <Select className="input-field" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                                <option value="">Select location…</option>
                                {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                            </Select>
                        </div>
                        <div className="input-group" style={{ flex: '2 1 260px' }}>
                            <label className="input-label">Supplier / invoice reference</label>
                            <input className="input-field" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. ABC Stationers — INV-2231" />
                        </div>
                    </div>

                    <div className="lg-lines" style={{ marginTop: '0.5rem' }}>
                        <div className="lg-lines-head"><span>Item</span><span>Quantity</span><span /></div>
                        {lines.map((line, idx) => (
                            <div key={idx} className="lg-line">
                                <Select className="input-field" value={line.item_id} onChange={(e) => setLine(idx, { item_id: e.target.value })}>
                                    <option value="">Select item…</option>
                                    {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                                </Select>
                                <input className="input-field" type="number" min="1" value={line.qty} placeholder={unitOf(line.item_id) || 'Qty'}
                                    aria-label={`Quantity${unitOf(line.item_id) ? ` (${unitOf(line.item_id)})` : ''}`}
                                    onChange={(e) => setLine(idx, { qty: e.target.value })} />
                                <button type="button" className="btn btn-sm btn-outline lg-remove" disabled={lines.length === 1} aria-label="Remove this line"
                                    onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}>✕</button>
                            </div>
                        ))}
                    </div>
                    <button className="btn btn-sm btn-outline" onClick={() => setLines((prev) => [...prev, blankLine()])}>+ Add another item</button>

                    <div className="input-group" style={{ marginTop: '1rem' }}>
                        <label className="input-label">Note</label>
                        <input className="input-field" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
                    </div>
                    <button className="btn btn-primary dx-fx dx-fx-save" onClick={(e) => submitStockIn(e.currentTarget)} disabled={busy || items.length === 0}><IconSave /> Add to stock</button>
                </div>
                )}

                {mode === 'adjust' && (
                <div className="glass-card">
                    <SectionHead n={1} title="Adjust or Write Off" hint="Fix a count or remove damaged goods — a reason is always recorded" />
                    <p style={{ marginTop: 0, color: 'var(--text-muted)', fontSize: '0.9rem' }}>
                        Use <strong>Stock-take correction</strong> to fix a count (enter a negative number to reduce).
                        Use <strong>Damaged / lost</strong> to write goods off. A reason is always required.
                    </p>
                    <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                        <div className="input-group" style={{ flex: '1 1 190px' }}>
                            <label className="input-label">Type</label>
                            <Select className="input-field" value={adj.kind} onChange={(e) => setAdj({ ...adj, kind: e.target.value })}>
                                <option value="adjustment">Stock-take correction</option>
                                <option value="damage">Damaged / lost</option>
                            </Select>
                        </div>
                        <div className="input-group" style={{ flex: '2 1 220px' }}>
                            <label className="input-label">Item</label>
                            <Select className="input-field" value={adj.item_id} onChange={(e) => setAdj({ ...adj, item_id: e.target.value })}>
                                <option value="">Select item…</option>
                                {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                            </Select>
                        </div>
                        <div className="input-group" style={{ flex: '1 1 190px' }}>
                            <label className="input-label">Location</label>
                            <Select className="input-field" value={adj.location_id} onChange={(e) => setAdj({ ...adj, location_id: e.target.value })}>
                                <option value="">Select location…</option>
                                {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                            </Select>
                        </div>
                        <div className="input-group" style={{ flex: '0 1 130px' }}>
                            <label className="input-label">{adj.kind === 'damage' ? 'Quantity lost' : 'Change (+/−)'}</label>
                            <input className="input-field" type="number" value={adj.qty} onChange={(e) => setAdj({ ...adj, qty: e.target.value })} />
                        </div>
                    </div>
                    <div className="input-group">
                        <label className="input-label">Reason <span style={{ color: 'var(--stat-red)' }}>*</span></label>
                        <input className="input-field" value={adj.note} onChange={(e) => setAdj({ ...adj, note: e.target.value })} placeholder="e.g. Physical count on 26 Nov was 12 short" />
                    </div>
                    <button className="btn btn-primary dx-fx dx-fx-save" onClick={(e) => submitAdjustment(e.currentTarget)} disabled={busy}><IconSave /> Apply</button>
                </div>
                )}
            </div>
        </div>
    );
};

export default LogisticsStockInPage;

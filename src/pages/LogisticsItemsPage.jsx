import React, { useState, useEffect } from 'react';
import { useDialog } from '../components/DialogProvider';
import PageSkeleton from '../components/PageSkeleton';
import { IconPlus, IconSave } from '../components/DxIcons';
import { playFx } from '../utils/depthFx';
import { Link } from 'react-router-dom';
import { useLogisticsApi, useLocationsApi, newIdempotencyKey } from '../utils/useLogisticsApi';
import Select from '../components/Select';
import FlashValue from '../components/FlashValue';
import EmptyState from '../components/EmptyState';
import PageHero from '../components/PageHero';
import { Package } from 'lucide-react';

// The unit is a LABEL, so it is chosen from a list — a number can never be typed into it by mistake.
// (A unit an item already has stays selectable even if it is not in this list.)
const UNITS = ['pcs', 'box', 'pack', 'set', 'pair', 'bag', 'bottle', 'carton', 'roll', 'ream', 'kg', 'g', 'litre', 'ml', 'metre'];
const UnitSelect = ({ value, onChange }) => (
    <Select className="input-field" value={value} onChange={(e) => onChange(e.target.value)}>
        {[...new Set([...UNITS, ...(value ? [value] : [])])].map((u) => <option key={u} value={u}>{u}</option>)}
    </Select>
);

const EMPTY = { name: '', item_code: '', category: '', unit: 'pcs', reorder_level: '0', min_stock_level: '0', qty_decimals: '0', description: '', manufacturer: '', model: '', sku: '' };

const LogisticsItemsPage = () => {
    const api = useLogisticsApi();
    const getLocations = useLocationsApi();
    const dialog = useDialog();
    const [items, setItems] = useState([]);
    const [stock, setStock] = useState({});          // item_id -> { usable, locations: [...] }
    const [locations, setLocations] = useState([]);
    const [opening, setOpening] = useState({ qty: '', location_id: '' });   // optional stock entered with a new item
    const [setting, setSetting] = useState(null);     // the item whose stock is being set
    const [stockForm, setStockForm] = useState({ location_id: '', new_qty: '', note: '' });
    const [stockBusy, setStockBusy] = useState(false);
    const idem = React.useRef(newIdempotencyKey());
    const [loading, setLoading] = useState(true);
    const [form, setForm] = useState(EMPTY);
    const [busy, setBusy] = useState(false);
    const [search, setSearch] = useState('');
    const [show, setShow] = useState('all'); // all | active | inactive
    const [baseline, setBaseline] = useState({}); // id -> what is saved, to know which rows have unsaved edits
    const fieldsOf = (i) => JSON.stringify([i.name, i.item_code || '', i.category || '', i.unit, String(i.reorder_level), String(i.min_stock_level ?? 0), String(i.qty_decimals ?? 0), i.description || '']);

    // Deliberately no deps: the dialog context value is a fresh object on every provider
    // render, so depending on it would reload (and re-alert) every time an alert opens.
    const load = async () => {
        try {
            const [list, st, locs] = await Promise.all([api('/items?all=1'), api('/stock'), getLocations()]);
            setStock(Object.fromEntries(st.map((x) => [x.item_id, x])));
            setLocations(locs);
            setItems(list);
            setBaseline(Object.fromEntries(list.map((i) => [i.id, fieldsOf(i)])));
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        } finally {
            setLoading(false);
        }
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { load(); }, []);

    const addItem = async () => {
        if (!form.name.trim()) {
            await dialog.alert('Item name is required.', { title: 'Missing name', variant: 'warning' });
            return;
        }
        setBusy(true);
        try {
            const qty = Number(opening.qty);
            if (opening.qty !== '' && (!Number.isFinite(qty) || qty < 0)) {
                await dialog.alert('Opening stock must be zero or more.', { title: 'Check the quantity', variant: 'warning' });
                return;
            }
            if (qty > 0 && !opening.location_id) {
                await dialog.alert('Choose where the opening stock is held.', { title: 'Missing location', variant: 'warning' });
                return;
            }
            const created = await api('/items', { method: 'POST', body: form });
            // Opening stock goes through the same ledger entry as "Set stock", so it is traceable too.
            if (qty > 0) {
                await api(`/items/${created.id}/set-stock`, {
                    method: 'POST', idempotencyKey: newIdempotencyKey(),
                    body: { location_id: Number(opening.location_id), new_qty: qty, note: 'Opening stock (entered when the item was created)' },
                });
            }
            setForm(EMPTY);
            setOpening({ qty: '', location_id: opening.location_id });
            await load();
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        } finally {
            setBusy(false);
        }
    };

    const saveItem = async (item, patch = {}, button = null) => {
        try {
            await api(`/items/${item.id}`, { method: 'PUT', body: { ...item, ...patch } });
            await load();
            playFx(button);
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        }
    };

    // Where to set the stock: the place that already holds most of it, else the first location.
    const openSetStock = (item) => {
        const held = [...(stock[item.id]?.locations || [])].sort((a, b) => b.usable - a.usable)[0];
        const loc = held?.location_id || locations[0]?.id || '';
        setSetting(item);
        setStockForm({ location_id: String(loc), new_qty: String(held ? held.usable : 0), note: '' });
        idem.current = newIdempotencyKey();
    };
    const currentAt = (itemId, locId) => (stock[itemId]?.locations || []).find((l) => String(l.location_id) === String(locId))?.usable || 0;

    const submitSetStock = async () => {
        if (!stockForm.location_id) { await dialog.alert('Choose the location.', { title: 'Missing location', variant: 'warning' }); return; }
        if (stockForm.new_qty === '' || Number(stockForm.new_qty) < 0) { await dialog.alert('Enter the new quantity (zero or more).', { title: 'Missing quantity', variant: 'warning' }); return; }
        if (!stockForm.note.trim()) { await dialog.alert('Give a short reason, e.g. "Stock-take" or "Opening stock".', { title: 'Reason needed', variant: 'warning' }); return; }
        setStockBusy(true);
        try {
            const res = await api(`/items/${setting.id}/set-stock`, {
                method: 'POST', idempotencyKey: idem.current,
                body: { location_id: Number(stockForm.location_id), new_qty: Number(stockForm.new_qty), note: stockForm.note },
            });
            setSetting(null);
            await load();
            await dialog.alert(res.message, { title: 'Stock updated', variant: 'success' });
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        } finally {
            setStockBusy(false);
        }
    };

    const edit = (id, field, value) =>
        setItems((prev) => prev.map((i) => (i.id === id ? { ...i, [field]: value } : i)));

    if (loading) {
        return <PageSkeleton layout="list" />;
    }

    const q = search.trim().toLowerCase();
    const visible = items.filter((i) => (show === 'all' || (show === 'active' ? i.active : !i.active))
        && (!q || `${i.name} ${i.category || ''} ${i.item_code || ''}`.toLowerCase().includes(q)));

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={Package} title="Items" sub="Things you keep stock of. To change HOW MANY you hold, use Stock In / Adjust — not this page. Set a reorder level to be warned when stock runs low."
                    stats={[{ label: 'Active', value: items.filter((i) => i.active).length, tone: 'good' }, { label: 'Inactive', value: items.filter((i) => !i.active).length }]} />

                <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                    <h3 style={{ marginTop: 0, color: 'var(--text-strong)' }}>Add Item</h3>
                    <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                        <div className="input-group" style={{ flex: '2 1 220px' }}>
                            <label className="input-label">Name <span style={{ color: 'var(--stat-red)' }}>*</span></label>
                            <input className="input-field" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Ball Pen (Blue)" />
                        </div>
                        <div className="input-group" style={{ flex: '1 1 140px' }}>
                            <label className="input-label">Item code</label>
                            <input className="input-field" value={form.item_code} onChange={(e) => setForm({ ...form, item_code: e.target.value })} placeholder="e.g. STN-0001" />
                        </div>
                        <div className="input-group" style={{ flex: '1 1 150px' }}>
                            <label className="input-label">Category</label>
                            <input className="input-field" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="e.g. Stationery" />
                        </div>
                        <div className="input-group" style={{ flex: '0 1 110px' }}>
                            <label className="input-label" title="What it is counted in. Stock quantity is set later with Set stock.">Counted in</label>
                            <UnitSelect value={form.unit} onChange={(unit) => setForm({ ...form, unit })} />
                        </div>
                        <div className="input-group" style={{ flex: '0 1 130px' }}>
                            <label className="input-label">Reorder level</label>
                            <input className="input-field" type="number" min="0" value={form.reorder_level} onChange={(e) => setForm({ ...form, reorder_level: e.target.value })} />
                        </div>
                        <div className="input-group" style={{ flex: '0 1 130px' }}>
                            <label className="input-label">Minimum stock</label>
                            <input className="input-field" type="number" min="0" step="any" value={form.min_stock_level} onChange={(e) => setForm({ ...form, min_stock_level: e.target.value })} />
                        </div>
                        <div className="input-group" style={{ flex: '0 1 130px' }}>
                            <label className="input-label" title="0 = whole units only (pens). 2 = e.g. 12.50 kg.">Decimal places</label>
                            <input className="input-field" type="number" min="0" max="3" value={form.qty_decimals} onChange={(e) => setForm({ ...form, qty_decimals: e.target.value })} />
                        </div>
                        <div className="input-group" style={{ flex: '2 1 240px' }}>
                            <label className="input-label">Description</label>
                            <input className="input-field" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                        </div>
                        <div className="input-group" style={{ flex: '0 1 150px' }}>
                            <label className="input-label" title="Optional. How many you hold right now.">Opening stock</label>
                            <input className="input-field" type="number" min="0" step="any" value={opening.qty} placeholder="0" onChange={(e) => setOpening({ ...opening, qty: e.target.value })} />
                        </div>
                        <div className="input-group" style={{ flex: '1 1 160px' }}>
                            <label className="input-label">At location</label>
                            <Select className="input-field" value={opening.location_id} onChange={(e) => setOpening({ ...opening, location_id: e.target.value })}>
                                <option value="">Choose…</option>
                                {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                            </Select>
                        </div>
                        <button className={`btn btn-primary dx-fx dx-fx-plus${busy ? ' is-loading' : ''}`} onClick={addItem} disabled={busy} style={{ marginBottom: '2px' }}><IconPlus /> Add</button>
                    </div>
                </div>

                <div className="glass-card">
                    <div className="pt-filters" style={{ marginBottom: '0.9rem', alignItems: 'center' }}>
                        <input className="input-field premium-search-field" style={{ flex: '1 1 240px' }} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or category…" />
                        <div className="pt-chips">
                            {[['all', 'All', items.length], ['active', 'Active', items.filter((i) => i.active).length], ['inactive', 'Inactive', items.filter((i) => !i.active).length]].map(([k, label, n]) => (
                                <button key={k} type="button" className={`pt-chip${show === k ? ' is-active' : ''}`} onClick={() => setShow(k)}>{label} ({n})</button>
                            ))}
                        </div>
                    </div>
                    <div className="table-container lgx-sticky">
                        <table className="table">
                            <thead>
                                <tr><th>Code</th><th>Name</th><th>Category</th><th title="What it is counted in (pcs, kg, box). It does not change how many you hold.">Counted in</th><th title="How many you hold. Click Set stock to change it.">Stock on hand</th><th>Reorder level</th><th>Minimum</th><th>Decimals</th><th>Status</th><th style={{ textAlign: 'center' }}>Actions</th></tr>
                            </thead>
                            <tbody>
                                {items.length === 0 ? (
                                    <tr><td colSpan="10" style={{ padding: 0 }}><EmptyState icon="inbox" title="No items yet. Add one above." compact /></td></tr>
                                ) : visible.length === 0 ? (
                                    <tr><td colSpan="10" style={{ padding: 0 }}><EmptyState icon="search" title="No items match." hint="Try another search or filter." compact /></td></tr>
                                ) : visible.map((item) => (
                                    <tr key={item.id} style={{ opacity: item.active ? 1 : 0.55 }}>
                                        <td><input className="input-field" style={{ maxWidth: '120px' }} value={item.item_code || ''} onChange={(e) => edit(item.id, 'item_code', e.target.value)} /></td>
                                        <td><input className="input-field" style={{ minWidth: '180px' }} value={item.name} onChange={(e) => edit(item.id, 'name', e.target.value)} /></td>
                                        <td><input className="input-field" style={{ maxWidth: '160px' }} value={item.category || ''} onChange={(e) => edit(item.id, 'category', e.target.value)} /></td>
                                        <td style={{ minWidth: 110 }}><UnitSelect value={item.unit} onChange={(unit) => edit(item.id, 'unit', unit)} /></td>
                                        <td style={{ whiteSpace: 'nowrap' }}>
                                            <b title={(stock[item.id]?.locations || []).map((l) => `${l.location_name}: ${l.usable}`).join('\n') || 'No stock recorded'}><FlashValue value={stock[item.id]?.usable ?? 0} /></b>{' '}
                                            <span style={{ color: 'var(--text-muted)' }}>{item.unit}</span>
                                            {item.active ? <div><button type="button" className={`btn btn-sm ${(stock[item.id]?.usable ?? 0) === 0 ? 'btn-primary' : 'btn-outline'}`} style={{ marginTop: 4 }} onClick={() => openSetStock(item)}>{(stock[item.id]?.usable ?? 0) === 0 ? 'Add stock' : 'Set stock'}</button></div> : null}
                                        </td>
                                        <td><input className="input-field" type="number" min="0" step="any" style={{ maxWidth: '110px' }} value={item.reorder_level} onChange={(e) => edit(item.id, 'reorder_level', e.target.value)} /></td>
                                        <td><input className="input-field" type="number" min="0" step="any" style={{ maxWidth: '100px' }} value={item.min_stock_level ?? 0} onChange={(e) => edit(item.id, 'min_stock_level', e.target.value)} /></td>
                                        <td><input className="input-field" type="number" min="0" max="3" style={{ maxWidth: '70px' }} value={item.qty_decimals ?? 0} onChange={(e) => edit(item.id, 'qty_decimals', e.target.value)} /></td>
                                        <td>
                                            <span className={`badge ${item.active ? 'badge-success' : 'badge-danger'}`}>{item.active ? 'Active' : 'Inactive'}</span>
                                        </td>
                                        <td style={{ textAlign: 'center' }}>
                                            <div style={{ display: 'flex', gap: '0.4rem', justifyContent: 'center', flexWrap: 'wrap' }}>
                                                {baseline[item.id] !== fieldsOf(item)
                                                    ? <button className="btn btn-sm btn-primary dx-fx dx-fx-save" onClick={(e) => saveItem(item, {}, e.currentTarget)}><IconSave /> Save changes</button>
                                                    : <span className="pt-count" style={{ alignSelf: 'center', minWidth: 96 }}>✓ Saved</span>}
                                                <button className="btn btn-sm btn-outline" onClick={() => saveItem(item, { active: item.active ? 0 : 1 })}>
                                                    {item.active ? 'Deactivate' : 'Activate'}
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
            {setting && (() => {
                const now = currentAt(setting.id, stockForm.location_id);
                const target = Number(stockForm.new_qty);
                const diff = Number.isFinite(target) && stockForm.new_qty !== '' ? Math.round((target - now) * 1000) / 1000 : null;
                return (
                    <div className="app-modal-backdrop" onClick={() => setSetting(null)}>
                        <div className="app-modal app-modal-md" onClick={(e) => e.stopPropagation()}>
                            <h2 className="app-modal-title">Set stock — {setting.name}</h2>
                            <p className="lgx-muted" style={{ marginTop: 0 }}>Say how many there should be. The difference is recorded in the stock ledger (who, when, why), and the dashboard updates straight away.</p>
                            <div className="input-group">
                                <label className="input-label">Location</label>
                                <Select className="input-field" value={stockForm.location_id} onChange={(e) => setStockForm({ ...stockForm, location_id: e.target.value, new_qty: String(currentAt(setting.id, e.target.value)) })}>
                                    {locations.map((l) => <option key={l.id} value={l.id}>{l.name} (now {currentAt(setting.id, l.id)} {setting.unit})</option>)}
                                </Select>
                            </div>
                            <div className="input-group">
                                <label className="input-label">New quantity ({setting.unit})</label>
                                <input className="input-field" type="number" min="0" step={Number(setting.qty_decimals) > 0 ? 'any' : '1'} autoFocus value={stockForm.new_qty} onChange={(e) => setStockForm({ ...stockForm, new_qty: e.target.value })} />
                                {diff !== null && (
                                    <div className="lgx-muted" style={{ marginTop: 4 }}>
                                        {diff === 0 ? 'No change.' : <>Currently <b>{now}</b> → will be <b>{target}</b> ({diff > 0 ? '+' : ''}{diff} {setting.unit})</>}
                                    </div>
                                )}
                            </div>
                            <div className="input-group">
                                <label className="input-label">Reason *</label>
                                <input className="input-field" value={stockForm.note} onChange={(e) => setStockForm({ ...stockForm, note: e.target.value })} placeholder="e.g. Stock-take, opening stock, correction" />
                            </div>
                            <p className="lgx-muted">For a vendor delivery use <Link to="/logistics/grn?new=1">Goods Receipt (GRN)</Link> so the vendor, PO and invoice are recorded.</p>
                            <div className="app-modal-actions">
                                <button className={`btn btn-primary${stockBusy ? ' is-loading' : ''}`} disabled={stockBusy || diff === 0} onClick={submitSetStock}>Update stock</button>
                                <button className="btn" onClick={() => setSetting(null)}>Cancel</button>
                            </div>
                        </div>
                    </div>
                );
            })()}
        </div>
    );
};

export default LogisticsItemsPage;

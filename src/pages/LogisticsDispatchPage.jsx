import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useDialog } from '../components/DialogProvider';
import PageSkeleton from '../components/PageSkeleton';
import { IconSend } from '../components/DxIcons';
import { playFx } from '../utils/depthFx';
import { useAuth } from '../contexts/AuthContext';
import { useLogisticsApi, useLocationsApi, formatDateTime, newIdempotencyKey } from '../utils/useLogisticsApi';
import { getLogisticsAccess } from '../utils/logisticsAccess';
import Select from '../components/Select';
import PageHero from '../components/PageHero';
import { SectionHead } from '../components/ClaimFormParts';
import DatePicker from '../components/DatePicker';
import { Send } from 'lucide-react';

const blankLine = () => ({ item_id: '', qty: '' });

// One form for both directions. mode="dispatch": store -> site (managers). mode="return":
// site -> store, which a site receiver may raise from their own location.
const LogisticsDispatchPage = ({ mode = 'dispatch' }) => {
    const isReturn = mode === 'return';
    const api = useLogisticsApi();
    const getLocations = useLocationsApi();
    const dialog = useDialog();
    const navigate = useNavigate();
    const { user } = useAuth();
    const access = getLogisticsAccess(user);
    // A receiver can only send FROM their own location, so it is fixed for them.
    const fromLocked = isReturn && !access.isManager;

    const [locations, setLocations] = useState([]);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);

    const [fromId, setFromId] = useState(fromLocked ? access.homeLocationId : '');
    const [toId, setToId] = useState('');
    const [siteStock, setSiteStock] = useState([]);   // items with stock at the source
    const [stockLoading, setStockLoading] = useState(false);
    const [originals, setOriginals] = useState([]);   // deliveries this return could be against
    const [returnOf, setReturnOf] = useState('');
    const [params] = useSearchParams();
    const requestParam = params.get('request');
    const [request, setRequest] = useState(null);      // the approved request this dispatch fulfils
    // Where it goes: a company location, or someone outside (a customer, a vendor, anyone else).
    const [destType, setDestType] = useState('location');
    const [dest, setDest] = useState({ dest_name: '', dest_org: '', dest_contact: '', dest_phone: '', dest_email: '', dest_address: '' });
    const [sourceType, setSourceType] = useState('location');   // returns only: goods coming back from outside
    const [extName, setExtName] = useState('');
    const [returnReason, setReturnReason] = useState('');
    const [expected, setExpected] = useState('');
    const [transportRef, setTransportRef] = useState('');
    const [challanNo, setChallanNo] = useState('');
    const idemKey = useRef(newIdempotencyKey());          // one key per form: a double click posts once
    const [vehicleNo, setVehicleNo] = useState('');
    const [driverName, setDriverName] = useState('');
    const [transporter, setTransporter] = useState('');
    const [remarks, setRemarks] = useState('');
    const [lines, setLines] = useState([blankLine()]);

    useEffect(() => {
        (async () => {
            try {
                setLocations(await getLocations());
            } catch (e) {
                await dialog.alert(e.message, { title: 'Error', variant: 'error' });
            } finally {
                setLoading(false);
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Raised from an approved request: route and quantities are fixed by it.
    useEffect(() => {
        if (!requestParam) return;
        (async () => {
            try {
                const r = await api(`/requests/${requestParam}`);
                if (!['approved', 'partially_dispatched'].includes(r.status)) throw new Error('That request is not approved for dispatch.');
                setRequest(r);
                setFromId(String(r.source_location_id));
                setToId(String(r.requesting_location_id));
                setRemarks(`For request ${r.request_no}`);
            } catch (e) {
                await dialog.alert(e.message, { title: 'Request', variant: 'error' });
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [requestParam]);

    // Whenever the source changes, load what it actually holds — the only stock that can
    // be sent — and (for a return) the deliveries it has received.
    useEffect(() => {
        setLines([blankLine()]);
        setReturnOf('');
        if (!fromId) { setSiteStock([]); setOriginals([]); return undefined; }
        if (request) { /* keep the request's lines; they are re-set once stock arrives */ }
        let cancelled = false;
        (async () => {
            setStockLoading(true);
            try {
                const stock = await api(`/location-stock/${fromId}`);
                if (!cancelled) setSiteStock(stock);
                if (isReturn) {
                    const done = await api(`/dispatches?status=received&dispatch_type=dispatch&to_location_id=${fromId}`);
                    if (!cancelled) setOriginals(done);
                }
            } catch (e) {
                if (!cancelled) await dialog.alert(e.message, { title: 'Error', variant: 'error' });
            } finally {
                if (!cancelled) setStockLoading(false);
            }
        })();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fromId]);

    useEffect(() => {
        if (!request || !siteStock.length) return;
        setLines(request.lines.filter((l) => l.qty_remaining > 0).map((l) => ({ item_id: String(l.item_id), qty: String(l.qty_remaining) })));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [request, siteStock]);

    const externalSource = isReturn && sourceType !== 'location';
    const [allItems, setAllItems] = useState([]);
    useEffect(() => {
        if (!externalSource || allItems.length) return;
        api('/items').then((rows) => setAllItems(rows.map((i) => ({ item_id: i.id, name: i.name, unit: i.unit, qty: Infinity })))).catch(() => {});
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [externalSource]);
    const pool = externalSource ? allItems : siteStock;
    const availableOf = (itemId) => pool.find((s) => String(s.item_id) === String(itemId))?.qty || 0;
    const itemOf = (itemId) => pool.find((s) => String(s.item_id) === String(itemId));
    const setLine = (idx, patch) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

    const submit = async (button) => {
        if ((!externalSource && !fromId) || (externalSource && !extName.trim())) { await dialog.alert('Say where the goods are leaving from.', { title: 'Missing source', variant: 'warning' }); return; }
        if (destType === 'location' ? !toId : !dest.dest_name.trim()) { await dialog.alert(destType === 'location' ? 'Choose where the goods are going.' : 'Enter the recipient name.', { title: 'Missing destination', variant: 'warning' }); return; }
        if (destType === 'location' && fromId === toId) { await dialog.alert('Source and destination must be different.', { title: 'Check locations', variant: 'warning' }); return; }
        const clean = lines.filter((l) => l.item_id || l.qty);
        if (clean.length === 0 || clean.some((l) => !l.item_id || !(Number(l.qty) > 0))) {
            await dialog.alert('Each line needs an item and a quantity above zero.', { title: 'Check the lines', variant: 'warning' });
            return;
        }
        const over = request ? [] : clean.filter((l) => Number(l.qty) > availableOf(l.item_id));
        if (over.length) {
            const text = over.map((l) => `${itemOf(l.item_id)?.name}: asking ${l.qty}, only ${availableOf(l.item_id)} here`).join('\n');
            await dialog.alert(text, { title: 'Not enough stock', variant: 'warning' });
            return;
        }
        const toName = destType === 'location' ? locations.find((l) => String(l.id) === String(toId))?.name : dest.dest_name;
        const ok = await dialog.confirm(
            `${isReturn ? 'Send back' : 'Dispatch'} ${clean.length} item(s) to ${toName}? Stock will show as in transit until it is received.`,
            { title: isReturn ? 'Confirm return' : 'Confirm dispatch' }
        );
        if (!ok) return;

        // The plane flies once the form has passed every check and the person has said yes.
        playFx(button);
        setBusy(true);
        try {
            const data = await api('/dispatches', {
                method: 'POST',
                idempotencyKey: idemKey.current,
                body: {
                    type: mode,
                    request_id: request?.id,
                    return_of_dispatch_id: returnOf ? Number(returnOf) : undefined,
                    return_reason: returnReason || undefined,
                    source_type: externalSource ? sourceType : 'location', from_name: externalSource ? extName : undefined,
                    from_location_id: externalSource ? undefined : Number(fromId),
                    dest_type: destType, to_location_id: destType === 'location' ? Number(toId) : undefined, ...(destType === 'location' ? {} : dest),
                    expected_delivery_date: expected || undefined, transport_ref: transportRef, challan_no: challanNo || undefined,
                    vehicle_no: vehicleNo, driver_name: driverName, transporter, remarks,
                    lines: clean.map((l) => ({ item_id: Number(l.item_id), qty: Number(l.qty) })),
                },
            });
            idemKey.current = newIdempotencyKey();
            await dialog.alert(data.message, { title: data.status === 'requested' ? 'Sent for approval' : isReturn ? 'Return sent' : 'Dispatched', variant: 'success' });
            navigate(data.id ? `/logistics/transfers/${data.id}` : '/logistics/dispatches');
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        } finally {
            setBusy(false);
        }
    };

    if (loading) {
        return <PageSkeleton layout="form" />;
    }

    const fromName = locations.find((l) => String(l.id) === String(fromId))?.name;

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={Send} title={isReturn ? 'Return Goods' : 'New Dispatch'} sub={isReturn
                    ? 'Send surplus or unwanted goods back. The receiving location confirms what arrives.'
                    : 'Send goods from one location to another. The destination confirms what arrives.'} />

                <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                    <SectionHead n={1} title="Route" hint={isReturn ? 'Where the goods are now and where they go back to' : 'Where the goods leave from and where they are going'} />
                    {request && <p className="lg-sub" style={{ marginTop: 0 }}>Fulfilling request <b>{request.request_no}</b> — route and quantities come from the approved request, and its reserved stock is used.</p>}
                    <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                        {isReturn && access.isManager && (
                            <div className="input-group" style={{ flex: '1 1 180px' }}>
                                <label className="input-label">Goods are coming from</label>
                                <Select className="input-field" value={sourceType} onChange={(e) => { setSourceType(e.target.value); setFromId(''); }}>
                                    <option value="location">A company location</option>
                                    <option value="customer">A customer</option>
                                    <option value="vendor">A vendor</option>
                                    <option value="external">Someone else</option>
                                </Select>
                            </div>
                        )}
                        <div className="input-group" style={{ flex: '1 1 220px' }}>
                            <label className="input-label">From <span style={{ color: 'var(--stat-red)' }}>*</span></label>
                            {fromLocked ? (
                                <input className="input-field" value={locations.find((l) => String(l.id) === String(fromId))?.name || 'Your location'} disabled />
                            ) : externalSource ? (
                                <input className="input-field" value={extName} onChange={(e) => setExtName(e.target.value)} placeholder="Name of the customer / vendor" />
                            ) : (
                                <Select className="input-field" value={fromId} onChange={(e) => setFromId(e.target.value)} disabled={!!request}>
                                    <option value="">Select source…</option>
                                    {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                                </Select>
                            )}
                        </div>
                        {access.isManager && !request && (
                            <div className="input-group" style={{ flex: '1 1 180px' }}>
                                <label className="input-label">Going to</label>
                                <Select className="input-field" value={destType} onChange={(e) => setDestType(e.target.value)}>
                                    <option value="location">A company location</option>
                                    <option value="customer">A customer</option>
                                    <option value="vendor">A vendor</option>
                                    <option value="external">Someone else</option>
                                </Select>
                            </div>
                        )}
                        {destType === 'location' && (
                            <div className="input-group" style={{ flex: '1 1 220px' }}>
                                <label className="input-label">To <span style={{ color: 'var(--stat-red)' }}>*</span></label>
                                <Select className="input-field" value={toId} onChange={(e) => setToId(e.target.value)} disabled={!!request}>
                                    <option value="">Select destination…</option>
                                    {locations.filter((l) => String(l.id) !== String(fromId)).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                                </Select>
                            </div>
                        )}
                        {isReturn && (
                            <div className="input-group" style={{ flex: '1 1 200px' }}>
                                <label className="input-label">Reason</label>
                                <Select className="input-field" value={returnReason} onChange={(e) => setReturnReason(e.target.value)}>
                                    <option value="">Choose…</option>
                                    <option value="excess">Excess material</option>
                                    <option value="damaged">Damaged material</option>
                                    <option value="vendor_return">Return to vendor</option>
                                    <option value="customer_return">Customer return</option>
                                    <option value="other">Other</option>
                                </Select>
                            </div>
                        )}
                        {isReturn && !externalSource && (
                            <div className="input-group" style={{ flex: '1 1 260px' }}>
                                <label className="input-label">Returning against (optional)</label>
                                <Select className="input-field" value={returnOf} onChange={(e) => setReturnOf(e.target.value)} disabled={!fromId}>
                                    <option value="">Not linked to a delivery</option>
                                    {originals.map((d) => (
                                        <option key={d.id} value={d.id}>{d.dispatch_no} — {formatDateTime(d.received_at)}</option>
                                    ))}
                                </Select>
                            </div>
                        )}
                    </div>
                    {destType !== 'location' && (
                        <>
                            <p className="lg-sub">Recipient <span>(the delivery is only complete when they acknowledge it)</span></p>
                            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                                {[['dest_name', 'Name *', 'Receiver / contact person'], ['dest_org', 'Organisation', ''], ['dest_phone', 'Phone', ''], ['dest_email', 'Email', 'For the acknowledgement link']].map(([k, label, ph]) => (
                                    <div key={k} className="input-group" style={{ flex: '1 1 200px' }}>
                                        <label className="input-label">{label}</label>
                                        <input className="input-field" value={dest[k]} placeholder={ph} onChange={(e) => setDest({ ...dest, [k]: e.target.value })} />
                                    </div>
                                ))}
                                <div className="input-group" style={{ flex: '1 1 100%' }}>
                                    <label className="input-label">Delivery address</label>
                                    <input className="input-field" value={dest.dest_address} onChange={(e) => setDest({ ...dest, dest_address: e.target.value })} />
                                </div>
                            </div>
                        </>
                    )}
                    <p className="lg-sub">Transport details <span>(optional — fill in whatever you know)</span></p>
                    <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                        <div className="input-group" style={{ flex: '1 1 160px' }}>
                            <label className="input-label">Vehicle no.</label>
                            <input className="input-field" value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value)} placeholder="e.g. MH12 AB 1234" />
                        </div>
                        <div className="input-group" style={{ flex: '1 1 160px' }}>
                            <label className="input-label">Driver</label>
                            <input className="input-field" value={driverName} onChange={(e) => setDriverName(e.target.value)} />
                        </div>
                        <div className="input-group" style={{ flex: '1 1 160px' }}>
                            <label className="input-label">Transporter / courier</label>
                            <input className="input-field" value={transporter} onChange={(e) => setTransporter(e.target.value)} />
                        </div>
                        <div className="input-group" style={{ flex: '1 1 160px' }}>
                            <label className="input-label">Tracking / transport ref.</label>
                            <input className="input-field" value={transportRef} onChange={(e) => setTransportRef(e.target.value)} />
                        </div>
                        <div className="input-group" style={{ flex: '1 1 160px' }}>
                            <label className="input-label">Expected delivery</label>
                            <DatePicker value={expected} onChange={(e) => setExpected(e.target.value)} />
                        </div>
                        <div className="input-group" style={{ flex: '1 1 160px' }}>
                            <label className="input-label">Challan no. (blank = automatic)</label>
                            <input className="input-field" value={challanNo} onChange={(e) => setChallanNo(e.target.value)} />
                        </div>
                    </div>
                </div>

                <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                    <SectionHead n={2} title="Items" hint={fromId ? `Stock available at ${fromName || 'the source'}` : 'Choose the source first to see how much stock is available there.'} />
                    {fromId && !externalSource && !stockLoading && siteStock.length === 0 && (
                        <p style={{ color: 'var(--hub-amber-icon)', marginTop: 0 }}>{fromName || 'This location'} has no stock to send.</p>
                    )}
                    <div className="lg-lines">
                        <div className="lg-lines-head"><span>Item</span><span>Quantity</span><span /></div>
                        {lines.map((line, idx) => {
                            const item = itemOf(line.item_id);
                            const avail = availableOf(line.item_id);
                            const tooMany = line.item_id && Number(line.qty) > avail && !request;
                            return (
                                <div key={idx} className="lg-line">
                                    <Select className="input-field" value={line.item_id} onChange={(e) => setLine(idx, { item_id: e.target.value })} disabled={!fromId && !externalSource}>
                                        <option value="">Select item…</option>
                                        {pool.map((s) => (
                                            <option key={s.item_id} value={s.item_id}>{s.name}{Number.isFinite(s.qty) ? ` (${s.qty} available)` : ''}</option>
                                        ))}
                                    </Select>
                                    <div className="lg-qty">
                                        <input className="input-field" type="number" min="0" step="any" value={line.qty} placeholder={item ? item.unit : 'Qty'}
                                            aria-label={`Quantity${item ? ` (${item.unit})` : ''}`}
                                            onChange={(e) => setLine(idx, { qty: e.target.value })}
                                            style={tooMany ? { borderColor: 'var(--stat-red)' } : undefined} />
                                        {item && Number.isFinite(avail) && <button type="button" className="lg-max" onClick={() => setLine(idx, { qty: String(avail) })} title="Use everything available">Max {avail}</button>}
                                    </div>
                                    <button type="button" className="btn btn-sm btn-outline lg-remove" disabled={lines.length === 1} aria-label="Remove this line"
                                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}>✕</button>
                                    {tooMany && !request && <span className="lg-warn">Only {avail} available here</span>}
                                </div>
                            );
                        })}
                    </div>
                    <button className="btn btn-sm btn-outline" onClick={() => setLines((prev) => [...prev, blankLine()])} disabled={(!fromId && !externalSource) || !!request}>+ Add another item</button>

                    <div className="input-group" style={{ marginTop: '1rem' }}>
                        <label className="input-label">Remarks</label>
                        <input className="input-field" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder={isReturn ? 'e.g. Surplus after the exam' : 'Optional'} />
                    </div>
                    <div className="lg-actions">
                        <button className="btn btn-primary dx-fx dx-fx-send" onClick={(e) => submit(e.currentTarget)} disabled={busy}><IconSend /> {isReturn ? 'Send return' : 'Dispatch'}</button>
                        <button type="button" className="btn btn-outline" onClick={() => navigate('/logistics/dispatches')} disabled={busy}>Cancel</button>
                        {(() => {
                            const filled = lines.filter((l) => l.item_id && Number(l.qty) > 0);
                            const units = filled.reduce((n, l) => n + Number(l.qty), 0);
                            const toName = locations.find((l) => String(l.id) === String(toId))?.name;
                            return filled.length > 0
                                ? <span className="lg-summary">{filled.length} item{filled.length === 1 ? '' : 's'} · {units.toLocaleString('en-IN')} units{toName ? ` → ${toName}` : ''}</span>
                                : null;
                        })()}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default LogisticsDispatchPage;

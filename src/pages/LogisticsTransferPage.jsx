import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useDialog } from '../components/DialogProvider';
import PageSkeleton from '../components/PageSkeleton';
import PageHero from '../components/PageHero';
import TransferProgress from '../components/TransferProgress';
import Select from '../components/Select';
import { useAuth } from '../contexts/AuthContext';
import {
    useLogisticsApi, useLogisticsDownload, useLogisticsFile, newIdempotencyKey, STATUS_LABELS, statusBadgeClass, formatDateTime, DISCREPANCY_LABELS,
} from '../utils/useLogisticsApi';
import { getLogisticsAccess } from '../utils/logisticsAccess';
import { Truck } from 'lucide-react';

const FIELDS = [['accepted', 'Accepted'], ['damaged', 'Damaged'], ['rejected', 'Rejected'], ['incorrect', 'Wrong item'], ['missing', 'Missing']];
const DOC_KINDS = [['delivery_proof', 'Delivery proof'], ['acknowledgement', 'Signed acknowledgement'], ['photo', 'Photograph'], ['challan', 'Challan'], ['other', 'Other']];
const blankRow = () => Object.fromEntries(FIELDS.map(([k]) => [k, '']));

const LogisticsTransferPage = () => {
    const { id } = useParams();
    const api = useLogisticsApi();
    const download = useLogisticsDownload();
    const openFile = useLogisticsFile();
    const dialog = useDialog();
    const { user, getToken } = useAuth();
    const access = getLogisticsAccess(user);
    const homeId = Number(access.homeLocationId) || null;

    const [d, setD] = useState(null);
    const [timeline, setTimeline] = useState([]);
    const [receipts, setReceipts] = useState([]);
    const [docs, setDocs] = useState([]);
    const [discrepancies, setDiscrepancies] = useState([]);
    const [qr, setQr] = useState('');
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [rows, setRows] = useState({});
    const [remarks, setRemarks] = useState('');
    const [proof, setProof] = useState([]);
    const [docKind, setDocKind] = useState('delivery_proof');
    const [ack, setAck] = useState(null);
    const [ackEmail, setAckEmail] = useState('');
    const idem = useRef(newIdempotencyKey());

    const load = useCallback(async () => {
        try {
            const [h, tl, rc, dc, ds] = await Promise.all([
                api(`/dispatches/${id}`), api(`/dispatches/${id}/timeline`), api(`/dispatches/${id}/receipts`),
                api(`/attachments?entity_type=dispatch&entity_id=${id}`), api(`/discrepancies?dispatch_id=${id}`).catch(() => []),
            ]);
            setD(h); setTimeline(tl); setReceipts(rc); setDocs(dc); setDiscrepancies(ds);
            setRows(Object.fromEntries(h.lines.map((l) => [l.id, blankRow()])));
        } catch (e) {
            await dialog.alert(e.message, { title: 'Error', variant: 'error' });
        } finally {
            setLoading(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id]);

    useEffect(() => { load(); }, [load]);

    // The QR is an image behind authentication, so it is fetched with the token and shown from a blob.
    useEffect(() => {
        let url = '';
        (async () => {
            try {
                const res = await fetch(`/api/logistics/dispatches/${id}/qr.png`, { headers: { Authorization: `Bearer ${getToken()}` } });
                if (res.ok) { url = URL.createObjectURL(await res.blob()); setQr(url); }
            } catch { /* the QR is a convenience */ }
        })();
        return () => { if (url) URL.revokeObjectURL(url); };
    }, [id, getToken]);

    const run = async (fn) => { try { await fn(); } catch (e) { await dialog.alert(e.message, { title: 'Error', variant: 'error' }); } };

    if (loading) return <PageSkeleton layout="detail" />;
    if (!d) return null;

    const inTransit = d.status === 'in_transit';
    const external = d.dest_type !== 'location';
    const canReceive = inTransit && (access.isManager || (!external && d.to_location_id === homeId && access.isReceiver));
    const canCancel = ['in_transit', 'requested'].includes(d.status) && (access.isManager || d.created_by === user?.id);
    const canDecide = d.status === 'requested' && access.canApprove && d.created_by !== user?.id;
    const readOnly = access.isAuditor && !access.isManager;

    const setCell = (lineId, key, value) => setRows((prev) => ({ ...prev, [lineId]: { ...prev[lineId], [key]: value } }));

    const post = async (full) => run(async () => {
        const lines = full ? [] : d.lines.map((l) => ({ line_id: l.id, ...Object.fromEntries(FIELDS.map(([k]) => [k, Number(rows[l.id]?.[k]) || 0])) }));
        const problem = lines.some((l) => l.damaged || l.rejected || l.incorrect || l.missing);
        if (problem && !remarks.trim()) { await dialog.alert('Please add a remark explaining the damaged, rejected, wrong or missing quantity.', { title: 'Remark needed', variant: 'warning' }); return; }
        if (!full && !lines.some((l) => FIELDS.some(([k]) => l[k] > 0))) { await dialog.alert('Enter at least one quantity.', { title: 'Nothing to confirm', variant: 'warning' }); return; }
        const sure = await dialog.confirm(full ? 'Confirm that EVERYTHING still outstanding has arrived in good condition?' : 'Post this confirmation? It cannot be edited afterwards.', { title: 'Confirm receipt' });
        if (!sure) return;
        setBusy(true);
        try {
            const res = await api(`/dispatches/${id}/receive`, { method: 'POST', idempotencyKey: idem.current, body: { full, lines, remarks } });
            // Delivery proof goes with this confirmation.
            for (const file of proof) {
                const fd = new FormData();
                fd.append('entity_type', 'receipt'); fd.append('entity_id', String(res.receiptId)); fd.append('kind', 'delivery_proof'); fd.append('file', file);
                await api('/attachments', { method: 'POST', formData: fd });
            }
            idem.current = newIdempotencyKey();
            setProof([]); setRemarks('');
            await dialog.alert(res.message, { title: res.complete ? 'Received' : 'Partly received', variant: 'success' });
            await load();
        } finally { setBusy(false); }
    });

    const decide = (action) => run(async () => {
        let remarksText = '';
        if (action === 'reject') {
            remarksText = await dialog.prompt('Why is this return being rejected?', { title: 'Reject return' });
            if (!remarksText || !String(remarksText).trim()) return;
        }
        setBusy(true);
        try {
            await api(`/dispatches/${id}/${action}`, { method: 'POST', body: { remarks: remarksText } });
            await load();
        } finally { setBusy(false); }
    });

    const cancel = () => run(async () => {
        const reason = await dialog.prompt('Why is this being cancelled? The goods will return to the source stock.', { title: 'Cancel' });
        if (!reason || !String(reason).trim()) return;
        setBusy(true);
        try { await api(`/dispatches/${id}/cancel`, { method: 'POST', body: { reason } }); await load(); } finally { setBusy(false); }
    });

    const upload = (file) => run(async () => {
        if (!file) return;
        const fd = new FormData();
        fd.append('entity_type', 'dispatch'); fd.append('entity_id', String(id)); fd.append('kind', docKind); fd.append('file', file);
        await api('/attachments', { method: 'POST', formData: fd });
        await load();
    });

    const makeLink = () => run(async () => {
        const res = await api(`/dispatches/${id}/ack-link`, { method: 'POST', body: { recipient_email: ackEmail || undefined } });
        setAck(res);
    });

    const tone = (e) => (/completed/i.test(e.action) ? 'is-done' : /cancel|reject/i.test(e.action) ? 'is-bad' : '');

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={Truck} title={d.transfer_no || d.dispatch_no}
                    sub={`${d.from_location_name || '—'} → ${d.to_location_name || '—'}`}
                    stats={[
                        { label: 'Sent', value: d.total_qty_sent },
                        { label: 'Accepted', value: d.total_qty_received, tone: 'good' },
                        { label: 'Outstanding', value: d.total_outstanding, tone: d.total_outstanding > 0 ? 'warn' : undefined },
                        ...(d.open_discrepancies ? [{ label: 'Open issues', value: d.open_discrepancies, tone: 'bad' }] : []),
                    ]}>
                    <button className="btn btn-outline" onClick={() => run(() => download(`/dispatches/${d.id}/challan`, { open: true }))}>Challan (PDF)</button>
                    <Link to="/logistics/dispatches" className="btn btn-outline">Back</Link>
                </PageHero>

                <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)', paddingBottom: '0.5rem' }}>
                    <TransferProgress d={d} />
                </div>

                <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                    <div style={{ display: 'flex', gap: '1.25rem', alignItems: 'flex-start', flexWrap: 'wrap' }}>
                        <div style={{ flex: '1 1 480px' }}>
                            <h3 className="lgx-h">
                                {d.dispatch_no}
                                <span className={statusBadgeClass(d.status)}>{STATUS_LABELS[d.status]}</span>
                                {d.dispatch_type === 'return' && <span className="badge badge-info">Return</span>}
                                {d.is_overdue ? <span className="badge badge-danger">Overdue</span> : null}
                            </h3>
                            <div className="lgx-grid">
                                <div><b>Transfer ID:</b> {d.transfer_no || '—'}</div>
                                <div><b>Challan:</b> {d.challan_no || '—'}</div>
                                <div><b>Dispatched:</b> {formatDateTime(d.dispatched_at)}{d.created_by_name ? ` by ${d.created_by_name}` : ''}</div>
                                <div><b>Expected:</b> {d.expected_delivery_date || '—'}</div>
                                {d.request_no && <div><b>Request:</b> <Link to={`/logistics/requests?q=${d.request_no}`}>{d.request_no}</Link></div>}
                                {d.approved_by_name && <div><b>Approved by:</b> {d.approved_by_name}</div>}
                                {d.delivered_at && <div><b>Completed:</b> {formatDateTime(d.delivered_at)}</div>}
                                {external && <div><b>Recipient:</b> {[d.dest_name, d.dest_org].filter(Boolean).join(', ')}</div>}
                                {external && (d.dest_contact || d.dest_phone) && <div><b>Contact:</b> {[d.dest_contact, d.dest_phone].filter(Boolean).join(' · ')}</div>}
                                {external && d.dest_address && <div style={{ gridColumn: '1 / -1' }}><b>Address:</b> {d.dest_address}</div>}
                                <div><b>Vehicle:</b> {d.vehicle_no || '—'}</div>
                                <div><b>Driver:</b> {d.driver_name || '—'}</div>
                                <div><b>Transporter:</b> {[d.transporter, d.transport_ref].filter(Boolean).join(' · ') || '—'}</div>
                                {d.return_reason && <div><b>Return reason:</b> {d.return_reason.replace('_', ' ')}</div>}
                                {d.return_of_dispatch_no && <div><b>Return against:</b> {d.return_of_dispatch_no}</div>}
                                {d.remarks && <div style={{ gridColumn: '1 / -1' }}><b>Remarks:</b> {d.remarks}</div>}
                                {d.approver_remarks && <div style={{ gridColumn: '1 / -1' }}><b>Approver remarks:</b> {d.approver_remarks}</div>}
                            </div>
                        </div>
                        {qr && (
                            <div style={{ textAlign: 'center' }}>
                                <img className="lgx-qr" src={qr} alt={`QR code for ${d.transfer_no || d.dispatch_no}`} />
                                <div className="lgx-muted">Scan to open this transfer<br />(sign-in required)</div>
                            </div>
                        )}
                    </div>

                    {(canDecide || canCancel) && (
                        <div className="lg-actions" style={{ marginTop: '1rem' }}>
                            {canDecide && <button className={`btn btn-primary${busy ? ' is-loading' : ''}`} disabled={busy} onClick={() => decide('approve')}>Approve return</button>}
                            {canDecide && <button className="btn btn-outline" disabled={busy} onClick={() => decide('reject')} style={{ color: 'var(--dx-danger-text)' }}>Reject</button>}
                            {canCancel && <button className="btn btn-outline" disabled={busy} onClick={cancel} style={{ color: 'var(--dx-danger-text)' }}>Cancel {d.status === 'requested' ? 'request' : 'dispatch'}</button>}
                        </div>
                    )}
                </div>

                <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                    <h3 className="lgx-h">Items</h3>
                    <div className="table-container lgx-sticky-head">
                        <table className="table">
                            <thead><tr><th>Item</th><th>Sent</th><th>Accepted</th><th>Damaged</th><th>Rejected</th><th>Wrong item</th><th>Missing</th><th>Outstanding</th></tr></thead>
                            <tbody>
                                {d.lines.map((l) => (
                                    <tr key={l.id}>
                                        <td>{l.item_name}</td>
                                        <td>{l.qty_sent} {l.unit}</td>
                                        <td className="lgx-good">{l.qty_received || 0}</td>
                                        <td className={l.qty_damaged ? 'lgx-warn' : ''}>{l.qty_damaged || 0}</td>
                                        <td className={l.qty_rejected ? 'lgx-warn' : ''}>{l.qty_rejected || 0}</td>
                                        <td className={l.qty_incorrect ? 'lgx-warn' : ''}>{l.qty_incorrect || 0}</td>
                                        <td className={l.qty_missing ? 'lgx-bad' : ''}>{l.qty_missing || 0}</td>
                                        <td style={{ fontWeight: 600 }}>{l.qty_outstanding}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>

                {canReceive && (
                    <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                        <h3 className="lgx-h">Confirm receipt {external && <span className="lgx-muted">(on behalf of the recipient)</span>}</h3>
                        <p className="lgx-muted" style={{ marginTop: 0 }}>
                            Count what actually arrived. Anything you leave blank stays <b>in transit</b> — it is not treated as missing unless you say so.
                            You can confirm in several parts.
                        </p>
                        <div className="lgx-rcv-wrap">
                            <table className="lgx-rcv">
                                <thead><tr><th>Item</th><th>Outstanding</th>{FIELDS.map(([k, label]) => <th key={k}>{label}</th>)}</tr></thead>
                                <tbody>
                                    {d.lines.filter((l) => l.qty_outstanding > 0).map((l) => (
                                        <tr key={l.id}>
                                            <td className="item">{l.item_name}</td>
                                            <td>{l.qty_outstanding} {l.unit}</td>
                                            {FIELDS.map(([k, label]) => (
                                                <td key={k}>
                                                    <input className="input-field" type="number" min="0" step="any" aria-label={`${label} — ${l.item_name}`}
                                                        value={rows[l.id]?.[k] ?? ''} onChange={(e) => setCell(l.id, k, e.target.value)} />
                                                </td>
                                            ))}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        <div className="input-group" style={{ marginTop: '1rem' }}>
                            <label className="input-label">Remarks (required for damaged, rejected, wrong or missing)</label>
                            <input className="input-field" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="e.g. Two cartons crushed in transit" />
                        </div>
                        <div className="input-group">
                            <label className="input-label">Delivery proof / photographs (optional — PDF, PNG, JPG, WEBP up to 10 MB)</label>
                            <input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(e) => setProof([...e.target.files])} />
                        </div>
                        <div className="lg-actions">
                            <button className={`btn btn-primary${busy ? ' is-loading' : ''}`} disabled={busy} onClick={() => post(true)}>Confirm full receipt</button>
                            <button className="btn btn-outline" disabled={busy} onClick={() => post(false)}>Confirm these quantities</button>
                        </div>
                    </div>
                )}

                {discrepancies.length > 0 && (
                    <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                        <h3 className="lgx-h">Discrepancies <Link to="/logistics/discrepancies" className="lgx-muted">manage →</Link></h3>
                        <div className="table-container lgx-sticky-head">
                            <table className="table">
                                <thead><tr><th>Ref</th><th>Kind</th><th>Item</th><th>Qty</th><th>Status</th><th>Resolution</th></tr></thead>
                                <tbody>
                                    {discrepancies.map((x) => (
                                        <tr key={x.id}>
                                            <td className="dx-mono">{x.discrepancy_no}</td>
                                            <td>{DISCREPANCY_LABELS[x.kind]}</td>
                                            <td>{x.item_name}</td>
                                            <td>{x.qty} {x.unit}</td>
                                            <td><span className={`badge ${x.status === 'open' ? 'badge-danger' : 'badge-success'}`}>{x.status}</span></td>
                                            <td>{x.resolution ? `${x.resolution.replace('_', ' ')}${x.resolution_note ? ` — ${x.resolution_note}` : ''}` : '—'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                <div className="lgx-two">
                    <div className="glass-card">
                        <h3 className="lgx-h">Timeline</h3>
                        <ol className="lgx-tl">
                            {timeline.map((e, i) => (
                                <li key={i} className={tone(e)}>
                                    <div className="when">{formatDateTime(e.at)}{e.by ? ` · ${e.by}` : ''}</div>
                                    <div className="what">{e.action}</div>
                                    {e.quantity && <div className="meta">{e.quantity}</div>}
                                    {e.remarks && <div className="meta">“{e.remarks}”</div>}
                                </li>
                            ))}
                        </ol>
                        {receipts.length > 1 && <p className="lgx-muted">{receipts.length} separate confirmations were recorded for this delivery.</p>}
                    </div>

                    <div style={{ display: 'grid', gap: 'var(--spacing-xl)' }}>
                        <div className="glass-card">
                            <h3 className="lgx-h">Documents</h3>
                            {docs.length === 0 && <p className="lgx-muted" style={{ marginTop: 0 }}>No documents yet.</p>}
                            {docs.map((a) => (
                                <div key={a.id} className="lgx-doc">
                                    <span className="grow" title={a.original_name}>{a.original_name}</span>
                                    <span className="lgx-pill">{a.kind.replace('_', ' ')}</span>
                                    <button className="btn btn-sm btn-outline" onClick={() => run(() => openFile(`/attachments/${a.id}/file`))}>Open</button>
                                </div>
                            ))}
                            {!readOnly && (
                                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.75rem' }}>
                                    <Select className="input-field" value={docKind} onChange={(e) => setDocKind(e.target.value)} style={{ maxWidth: 200 }}>
                                        {DOC_KINDS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                                    </Select>
                                    <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(e) => { upload(e.target.files[0]); e.target.value = ''; }} />
                                </div>
                            )}
                        </div>

                        {access.isManager && external && inTransit && (
                            <div className="glass-card">
                                <h3 className="lgx-h">Acknowledgement link</h3>
                                <p className="lgx-muted" style={{ marginTop: 0 }}>
                                    Lets the recipient confirm delivery without an account. It works once, expires, and needs the challan number from the paperwork.
                                </p>
                                <div className="input-group">
                                    <label className="input-label">Email it to</label>
                                    <input className="input-field" type="email" value={ackEmail} placeholder={d.dest_email || 'recipient@company.com'} onChange={(e) => setAckEmail(e.target.value)} />
                                </div>
                                <button className="btn btn-outline" onClick={makeLink}>Create link</button>
                                {ack && (
                                    <div style={{ marginTop: '0.75rem' }}>
                                        <div className="lgx-link">{ack.url}</div>
                                        <p className="lgx-muted">Shown once — copy it now. Expires {formatDateTime(ack.expires_at)}.{ack.emailed ? ' An email is queued.' : ''}</p>
                                        <button className="btn btn-sm btn-outline" onClick={() => navigator.clipboard?.writeText(ack.url)}>Copy</button>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default LogisticsTransferPage;

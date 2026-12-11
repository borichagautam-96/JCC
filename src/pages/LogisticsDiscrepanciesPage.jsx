import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useDialog } from '../components/DialogProvider';
import PageSkeleton from '../components/PageSkeleton';
import PageHero from '../components/PageHero';
import EmptyState from '../components/EmptyState';
import GlassTabs from '../components/GlassTabs';
import Select from '../components/Select';
import { useAuth } from '../contexts/AuthContext';
import { useLogisticsApi, DISCREPANCY_LABELS, formatDateTime } from '../utils/useLogisticsApi';
import { getLogisticsAccess } from '../utils/logisticsAccess';
import { TriangleAlert } from 'lucide-react';

// Shortages and damage found on receipt. They stay open until a manager says what happened.
const OUTCOMES = {
    missing: [['written_off', 'Confirmed lost — write off'], ['recovered', 'Found — add to usable stock']],
    other: [['released', 'Passed inspection — release to usable stock'], ['written_off', 'Scrap — write off from quarantine']],
};

const LogisticsDiscrepanciesPage = () => {
    const api = useLogisticsApi();
    const dialog = useDialog();
    const { user } = useAuth();
    const access = getLogisticsAccess(user);
    const [rows, setRows] = useState([]);
    const [tab, setTab] = useState('open');
    const [loading, setLoading] = useState(true);
    const [target, setTarget] = useState(null);
    const [action, setAction] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        try { setRows(await api(`/discrepancies${tab === 'all' ? '' : `?status=${tab}`}`)); }
        catch (e) { await dialog.alert(e.message, { title: 'Error', variant: 'error' }); }
        finally { setLoading(false); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tab]);
    useEffect(() => { load(); }, [load]);

    const choices = target ? OUTCOMES[target.kind === 'missing' ? 'missing' : 'other'] : [];
    const resolve = async () => {
        setBusy(true);
        try {
            await api(`/discrepancies/${target.id}/resolve`, { method: 'POST', body: { action, note } });
            setTarget(null); setAction(''); setNote(''); await load();
        } catch (e) { await dialog.alert(e.message, { title: 'Error', variant: 'error' }); } finally { setBusy(false); }
    };

    if (loading) return <PageSkeleton layout="list" />;
    const open = rows.filter((r) => r.status === 'open').length;

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={TriangleAlert} title="Discrepancies" sub="Shortages and damage found on delivery. Nothing is written off silently — each one is reconciled here."
                    stats={[{ label: 'Open', value: open, tone: open ? 'bad' : undefined }, { label: 'Shown', value: rows.length }]} />
                <div className="glass-card">
                    <div className="lgx-tabs"><GlassTabs label="Status" value={tab} onChange={setTab} tabs={[{ key: 'open', label: 'Open' }, { key: 'resolved', label: 'Resolved' }, { key: 'all', label: 'All' }]} /></div>
                    <div className="table-container lgx-sticky">
                        <table className="table">
                            <thead><tr><th>Ref</th><th>Kind</th><th>Item</th><th>Qty</th><th>Location</th><th>Source</th><th>Raised</th><th>Status</th><th /></tr></thead>
                            <tbody>
                                {rows.length === 0 ? <tr><td colSpan="9" style={{ padding: 0 }}><EmptyState icon="check" title="No discrepancies" hint="Deliveries are arriving as expected." compact /></td></tr>
                                    : rows.map((x) => (
                                        <tr key={x.id}>
                                            <td className="dx-mono" style={{ fontWeight: 600 }}>{x.discrepancy_no}</td>
                                            <td><span className={`lgx-pill ${x.kind === 'missing' ? 'is-bad' : 'is-warn'}`}>{DISCREPANCY_LABELS[x.kind]}</span></td>
                                            <td>{x.item_name}</td><td>{x.qty} {x.unit}</td><td>{x.location_name || '—'}</td>
                                            <td>{x.dispatch_id ? <Link to={`/logistics/transfers/${x.dispatch_id}`}>{x.transfer_no || x.dispatch_no}</Link> : x.grn_no || '—'}</td>
                                            <td>{formatDateTime(x.created_at)}<div className="lgx-muted">{x.note}</div></td>
                                            <td>{x.status === 'open' ? <span className="badge badge-danger">Open</span>
                                                : <span title={x.resolution_note}><span className="badge badge-success">{x.resolution.replace('_', ' ')}</span><div className="lgx-muted">{x.resolved_by_name}</div></span>}</td>
                                            <td>{x.status === 'open' && access.isManager && <button className="btn btn-sm btn-outline" onClick={() => { setTarget(x); setAction(''); setNote(''); }}>Resolve</button>}</td>
                                        </tr>
                                    ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            {target && (
                <div className="app-modal-backdrop" onClick={() => setTarget(null)}>
                    <div className="app-modal app-modal-md" onClick={(e) => e.stopPropagation()}>
                        <h2 className="app-modal-title">Resolve {target.discrepancy_no}</h2>
                        <p>{target.qty} {target.unit} of <b>{target.item_name}</b> — {DISCREPANCY_LABELS[target.kind].toLowerCase()}.</p>
                        <div className="input-group"><label className="input-label">Outcome *</label>
                            <Select className="input-field" value={action} onChange={(e) => setAction(e.target.value)}>
                                <option value="">Choose…</option>{choices.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                            </Select></div>
                        <div className="input-group"><label className="input-label">What happened? *</label>
                            <input className="input-field" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Carrier confirmed the box was lost…" /></div>
                        <div className="app-modal-actions">
                            <button className={`btn btn-primary${busy ? ' is-loading' : ''}`} disabled={busy || !action || !note.trim()} onClick={resolve}>Resolve</button>
                            <button className="btn" onClick={() => setTarget(null)}>Cancel</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default LogisticsDiscrepanciesPage;

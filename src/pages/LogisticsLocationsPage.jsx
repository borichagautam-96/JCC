import React, { useState, useEffect } from 'react';
import { useDialog } from '../components/DialogProvider';
import PageSkeleton from '../components/PageSkeleton';
import PageHero from '../components/PageHero';
import Select from '../components/Select';
import { useAuth } from '../contexts/AuthContext';
import { useLogisticsApi, LOCATION_TYPE_LABELS } from '../utils/useLogisticsApi';
import { getLogisticsAccess } from '../utils/logisticsAccess';
import { Warehouse } from 'lucide-react';

// The logistics view of the shared location master: what kind of place it is, where, and who is
// responsible. Names and codes are managed once, in the main Locations screen.
const LogisticsLocationsPage = () => {
    const api = useLogisticsApi();
    const dialog = useDialog();
    const { user } = useAuth();
    const access = getLogisticsAccess(user);
    const [rows, setRows] = useState([]);
    const [people, setPeople] = useState([]);
    const [edit, setEdit] = useState(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);

    const load = async () => {
        try {
            setRows(await api('/locations'));
            if (access.isManager) setPeople(await api('/people'));
        } catch (e) { await dialog.alert(e.message, { title: 'Error', variant: 'error' }); } finally { setLoading(false); }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { load(); }, []);

    const save = async () => {
        setBusy(true);
        try { await api(`/locations/${edit.id}`, { method: 'PUT', body: edit }); setEdit(null); await load(); }
        catch (e) { await dialog.alert(e.message, { title: 'Error', variant: 'error' }); } finally { setBusy(false); }
    };

    if (loading) return <PageSkeleton layout="list" />;

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={Warehouse} title="Locations" sub="Warehouses, stores, departments and project sites. Names and codes come from the shared location list." />
                <div className="glass-card">
                    <div className="table-container lgx-sticky">
                        <table className="table">
                            <thead><tr><th>Location</th><th>Code</th><th>Type</th><th>Address</th><th>Responsible</th><th>Contact</th><th /></tr></thead>
                            <tbody>
                                {rows.map((l) => (
                                    <tr key={l.id} style={l.active ? undefined : { opacity: 0.55 }}>
                                        <td style={{ fontWeight: 600 }}>{l.name}{!l.active && ' (inactive)'}</td><td>{l.code || '—'}</td>
                                        <td>{LOCATION_TYPE_LABELS[l.location_type] || '—'}</td><td>{l.address || '—'}</td><td>{l.responsible_name || '—'}</td>
                                        <td>{[l.contact_person, l.contact_phone].filter(Boolean).join(' · ') || '—'}</td>
                                        <td>{access.isManager && <button className="btn btn-sm btn-outline" onClick={() => setEdit({ ...l })}>Edit</button>}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
            {edit && (
                <div className="app-modal-backdrop" onClick={() => setEdit(null)}>
                    <div className="app-modal app-modal-md" onClick={(e) => e.stopPropagation()}>
                        <h2 className="app-modal-title">{edit.name}</h2>
                        <div className="input-group"><label className="input-label">Type</label>
                            <Select className="input-field" value={edit.location_type || ''} onChange={(e) => setEdit({ ...edit, location_type: e.target.value })}>
                                {Object.entries(LOCATION_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
                        <div className="input-group"><label className="input-label">Address</label><input className="input-field" value={edit.address || ''} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /></div>
                        <div className="input-group"><label className="input-label">Responsible person</label>
                            <Select className="input-field" value={edit.responsible_user_id || ''} onChange={(e) => setEdit({ ...edit, responsible_user_id: e.target.value })}>
                                <option value="">None</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></div>
                        <div className="input-group"><label className="input-label">Contact person</label><input className="input-field" value={edit.contact_person || ''} onChange={(e) => setEdit({ ...edit, contact_person: e.target.value })} /></div>
                        <div className="input-group"><label className="input-label">Contact phone</label><input className="input-field" value={edit.contact_phone || ''} onChange={(e) => setEdit({ ...edit, contact_phone: e.target.value })} /></div>
                        <div className="app-modal-actions"><button className={`btn btn-primary${busy ? ' is-loading' : ''}`} disabled={busy} onClick={save}>Save</button><button className="btn" onClick={() => setEdit(null)}>Cancel</button></div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default LogisticsLocationsPage;

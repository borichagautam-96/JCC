import React, { useState, useEffect, useCallback } from 'react';
import { useDialog } from '../components/DialogProvider';
import PageSkeleton from '../components/PageSkeleton';
import PageHero from '../components/PageHero';
import EmptyState from '../components/EmptyState';
import GlassTabs from '../components/GlassTabs';
import Select from '../components/Select';
import { useAuth } from '../contexts/AuthContext';
import { useLogisticsApi, toQuery, formatDateTime } from '../utils/useLogisticsApi';
import { getLogisticsAccess } from '../utils/logisticsAccess';
import { Bell } from 'lucide-react';

// Email and Microsoft Teams notifications: what was queued, what failed, who gets what.
// Credentials live in server settings — nothing secret is shown or stored here.
const LogisticsNotificationsPage = () => {
    const api = useLogisticsApi();
    const dialog = useDialog();
    const { user } = useAuth();
    const access = getLogisticsAccess(user);
    const [tab, setTab] = useState(access.isStaff ? 'history' : 'prefs');
    const [history, setHistory] = useState({ rows: [], counts: {} });
    const [filter, setFilter] = useState({ status: '', channel: '' });
    const [rules, setRules] = useState([]);
    const [prefs, setPrefs] = useState([]);
    const [status, setStatus] = useState({ teams_configured: false, email_sender: '' });
    const [sender, setSender] = useState('');
    const [testTo, setTestTo] = useState('');
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);

    const run = async (fn, ok) => {
        setBusy(true);
        try { const r = await fn(); if (ok) await dialog.alert(typeof ok === 'function' ? ok(r) : ok, { title: 'Done', variant: 'success' }); return r; }
        catch (e) { await dialog.alert(e.message, { title: 'Error', variant: 'error' }); return null; }
        finally { setBusy(false); }
    };

    const loadHistory = useCallback(async () => {
        if (!access.isStaff) return;
        try { setHistory(await api(`/notifications${toQuery(filter)}`)); } catch (e) { await dialog.alert(e.message, { title: 'Error', variant: 'error' }); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [filter]);

    useEffect(() => { loadHistory(); }, [loadHistory]);
    useEffect(() => {
        (async () => {
            try {
                setPrefs(await api('/notifications/preferences'));
                if (access.isStaff) {
                    const [r, s] = await Promise.all([api('/notifications/rules'), api('/notifications/status')]);
                    setRules(r); setStatus(s); setSender(s.email_sender || '');
                }
            } catch (e) { await dialog.alert(e.message, { title: 'Error', variant: 'error' }); } finally { setLoading(false); }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    if (loading) return <PageSkeleton layout="list" />;
    const c = history.counts || {};
    const setRule = (event, patch) => setRules((p) => p.map((r) => (r.event_type === event ? { ...r, ...patch } : r)));
    const tabs = [...(access.isStaff ? [{ key: 'history', label: 'History' }, { key: 'rules', label: 'Rules & recipients' }] : []), { key: 'prefs', label: 'My preferences' }];

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={Bell} title="Notifications" sub="Email and Microsoft Teams messages for logistics events. A failed message never affects stock, and is retried."
                    stats={access.isStaff ? [{ label: 'Sent', value: c.sent || 0, tone: 'good' }, { label: 'Pending', value: c.pending || 0, tone: c.pending ? 'warn' : undefined }, { label: 'Failed', value: c.failed || 0, tone: c.failed ? 'bad' : undefined }] : undefined}>
                    {access.isManager && <button className="btn btn-outline" disabled={busy} onClick={() => run(() => api('/notifications/send-now', { method: 'POST', body: {} }).then(async (r) => { await loadHistory(); return r; }), (r) => `Sent ${r.sent}, retrying ${r.retry}, failed ${r.failed}.`)}>Send queued now</button>}
                </PageHero>
                {access.isStaff && (
                    <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                        <div className="lgx-grid">
                            <div><b>Email:</b> sent from <span className="dx-mono">{status.email_sender || 'the server default'}</span></div>
                            <div><b>Microsoft Teams:</b> {status.teams_configured ? <span className="lgx-good">webhook configured</span> : <span className="lgx-warn">not configured — set LOGISTICS_TEAMS_WEBHOOK_URL on the server</span>}</div>
                        </div>
                    </div>
                )}
                <div className="lgx-tabs"><GlassTabs label="Notifications" value={tab} onChange={setTab} tabs={tabs} /></div>

                {tab === 'history' && (
                    <div className="glass-card">
                        <div className="pt-filters">
                            <div className="input-group" style={{ flex: '0 1 170px', marginBottom: 0 }}><label className="input-label">Status</label>
                                <Select className="input-field" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })}><option value="">All</option>{['pending', 'sent', 'failed', 'skipped'].map((s) => <option key={s} value={s}>{s}</option>)}</Select></div>
                            <div className="input-group" style={{ flex: '0 1 170px', marginBottom: 0 }}><label className="input-label">Channel</label>
                                <Select className="input-field" value={filter.channel} onChange={(e) => setFilter({ ...filter, channel: e.target.value })}><option value="">All</option><option value="email">Email</option><option value="teams">Teams</option></Select></div>
                        </div>
                        <div className="table-container lgx-sticky">
                            <table className="table">
                                <thead><tr><th>When</th><th>Event</th><th>Channel</th><th>Subject</th><th>To</th><th>Status</th><th>Tries</th><th /></tr></thead>
                                <tbody>
                                    {history.rows.length === 0 ? <tr><td colSpan="8" style={{ padding: 0 }}><EmptyState icon="inbox" title="Nothing queued yet" hint="Notifications appear here as events happen." compact /></td></tr>
                                        : history.rows.map((n) => (
                                            <tr key={n.id}>
                                                <td>{formatDateTime(n.created_at)}</td><td>{n.event_type.replace(/_/g, ' ')}</td><td>{n.channel}</td>
                                                <td>{n.subject}{n.last_error && <div className="lgx-bad" style={{ fontSize: '0.8rem' }}>{n.last_error}</div>}</td>
                                                <td className="lgx-muted">{n.to_addrs ? JSON.parse(n.to_addrs).join(', ') : '—'}</td>
                                                <td><span className={`lgx-pill ${n.status === 'failed' ? 'is-bad' : n.status === 'sent' ? 'is-good' : n.status === 'pending' ? 'is-warn' : ''}`}>{n.status}</span></td>
                                                <td>{n.attempts}</td>
                                                <td>{access.isManager && ['failed', 'skipped'].includes(n.status) && <button className="btn btn-sm btn-outline" disabled={busy} onClick={() => run(() => api(`/notifications/${n.id}/retry`, { method: 'POST', body: {} }).then(loadHistory))}>Retry</button>}</td>
                                            </tr>
                                        ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {tab === 'rules' && access.isStaff && (
                    <div className="glass-card">
                        {access.isManager && (
                            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                                <div className="input-group" style={{ flex: '1 1 260px', marginBottom: 0 }}><label className="input-label">Sender address</label>
                                    <div style={{ display: 'flex', gap: 6 }}><input className="input-field" value={sender} onChange={(e) => setSender(e.target.value)} placeholder="logistics@company.com" />
                                        <button className="btn btn-outline" disabled={busy} onClick={() => run(() => api('/notifications/sender', { method: 'PUT', body: { email_sender: sender } }), 'Sender saved.')}>Save</button></div></div>
                                <div className="input-group" style={{ flex: '1 1 260px', marginBottom: 0 }}><label className="input-label">Send a test</label>
                                    <div style={{ display: 'flex', gap: 6 }}><input className="input-field" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="you@company.com" />
                                        <button className="btn btn-outline" disabled={busy} onClick={() => run(() => api('/notifications/test', { method: 'POST', body: { channel: 'email', to: testTo } }), 'Test email sent.')}>Email</button>
                                        <button className="btn btn-outline" disabled={busy} onClick={() => run(() => api('/notifications/test', { method: 'POST', body: { channel: 'teams' } }), 'Test sent to Teams.')}>Teams</button></div></div>
                            </div>
                        )}
                        <p className="lgx-muted">The people directly involved (requester, dispatcher, destination storekeepers, managers) are notified automatically. Add anyone else below.</p>
                        <div className="table-container lgx-sticky">
                            <table className="table">
                                <thead><tr><th>Event</th><th>Email</th><th>Teams</th><th>Teams channel</th><th>Extra recipients</th><th>CC</th><th /></tr></thead>
                                <tbody>
                                    {rules.map((r) => (
                                        <tr key={r.event_type}>
                                            <td>{r.label}</td>
                                            <td><input type="checkbox" disabled={!access.isManager} checked={!!r.email_enabled} onChange={(e) => setRule(r.event_type, { email_enabled: e.target.checked ? 1 : 0 })} /></td>
                                            <td><input type="checkbox" disabled={!access.isManager} checked={!!r.teams_enabled} onChange={(e) => setRule(r.event_type, { teams_enabled: e.target.checked ? 1 : 0 })} /></td>
                                            <td><input className="input-field" style={{ width: 110 }} disabled={!access.isManager} value={r.teams_channel || ''} placeholder="default" onChange={(e) => setRule(r.event_type, { teams_channel: e.target.value })} /></td>
                                            <td><input className="input-field" style={{ minWidth: 190 }} disabled={!access.isManager} value={r.extra_to || ''} placeholder="a@x.com, b@x.com" onChange={(e) => setRule(r.event_type, { extra_to: e.target.value })} /></td>
                                            <td><input className="input-field" style={{ minWidth: 150 }} disabled={!access.isManager} value={r.extra_cc || ''} onChange={(e) => setRule(r.event_type, { extra_cc: e.target.value })} /></td>
                                            <td>{access.isManager && <button className="btn btn-sm btn-outline" disabled={busy} onClick={() => run(() => api(`/notifications/rules/${r.event_type}`, { method: 'PUT', body: r }), 'Saved.')}>Save</button>}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {tab === 'prefs' && (
                    <div className="glass-card">
                        <p className="lgx-muted" style={{ marginTop: 0 }}>Choose which logistics events email you. In-app alerts always appear.</p>
                        {prefs.map((p) => (
                            <label key={p.event_type} style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', padding: '0.4rem 0', cursor: 'pointer' }}>
                                <input type="checkbox" checked={!!p.email_enabled} onChange={(e) => setPrefs((all) => all.map((x) => (x.event_type === p.event_type ? { ...x, email_enabled: e.target.checked ? 1 : 0 } : x)))} />
                                <span>{p.label}</span>
                            </label>
                        ))}
                        <div className="lg-actions"><button className={`btn btn-primary${busy ? ' is-loading' : ''}`} disabled={busy} onClick={() => run(() => api('/notifications/preferences', { method: 'PUT', body: { preferences: prefs } }), 'Preferences saved.')}>Save preferences</button></div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default LogisticsNotificationsPage;

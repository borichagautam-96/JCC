import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDialog } from '../components/DialogProvider';
import PageSkeleton from '../components/PageSkeleton';
import PageHero from '../components/PageHero';
import CountUp from '../components/CountUp';
import EmptyState from '../components/EmptyState';
import GlassTabs from '../components/GlassTabs';
import FlashValue from '../components/FlashValue';
import { useAuth } from '../contexts/AuthContext';
import { useLogisticsApi, MOVEMENT_LABELS, STATUS_LABELS, statusBadgeClass, DISCREPANCY_LABELS, formatDateTime } from '../utils/useLogisticsApi';
import { getLogisticsAccess } from '../utils/logisticsAccess';
import { LayoutDashboard } from 'lucide-react';

// The operational dashboard: what needs attention today, then where the stock is.
const Card = ({ label, value, to, tone }) => (
    <Link to={to} className={`metric-card dx-tilt dx-rise lgx-card${tone ? ` is-${tone}` : ''}`}>
        <span className="dx-glare" aria-hidden="true" />
        <span className="n"><CountUp value={value} /></span>
        <span className="l">{label}</span>
    </Link>
);

const Section = ({ title, to, linkText = 'View all', empty, children, count }) => (
    <div className="glass-card">
        <h3 className="lgx-h">{title}{count > 0 && <span className="lgx-pill">{count}</span>}{to && <Link to={to} className="lgx-muted" style={{ marginLeft: 'auto' }}>{linkText} →</Link>}</h3>
        {React.Children.count(children) === 0 || (Array.isArray(children) && children.length === 0)
            ? <p className="lgx-muted" style={{ margin: 0 }}>{empty}</p> : <ul className="lgx-list">{children}</ul>}
    </div>
);

const LogisticsHomePage = () => {
    const api = useLogisticsApi();
    const dialog = useDialog();
    const navigate = useNavigate();
    const { user } = useAuth();
    const access = getLogisticsAccess(user);
    const [data, setData] = useState(null);
    const [q, setQ] = useState('');
    // Which part of the dashboard is showing; remembered for the session so it is where you left it.
    const [tab, setTab] = useState(() => { try { return sessionStorage.getItem('lg-home-tab') || 'overview'; } catch { return 'overview'; } });
    const pickTab = (key) => { setTab(key); try { sessionStorage.setItem('lg-home-tab', key); } catch { /* not remembered */ } };
    const [hits, setHits] = useState([]);
    const timer = useRef(null);

    useEffect(() => {
        const load = async (quiet) => {
            try { setData(await api('/dashboard')); } catch (e) { if (!quiet) await dialog.alert(e.message, { title: 'Error', variant: 'error' }); }
        };
        load(false);
        // Coming back to this tab (after receiving a delivery or setting stock elsewhere): refresh quietly,
        // and the changed figures flash so you can see what moved.
        const onShow = () => { if (document.visibilityState === 'visible') load(true); };
        document.addEventListener('visibilitychange', onShow);
        return () => document.removeEventListener('visibilitychange', onShow);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const onSearch = (value) => {
        setQ(value);
        clearTimeout(timer.current);
        if (value.trim().length < 2) { setHits([]); return; }
        timer.current = setTimeout(async () => {
            try { setHits(await api(`/search?q=${encodeURIComponent(value.trim())}`)); } catch { setHits([]); }
        }, 250);
    };

    if (!data) return <PageSkeleton layout="dashboard" />;
    const t = data.totals;
    const site = data.scope === 'location';

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={LayoutDashboard} title="Logistics Dashboard" sub={site ? 'Your location: what is coming, what is waiting, what needs a decision.' : 'What needs attention, and where the stock is.'}>
                    {access.canRequest && <Link to="/logistics/requests?new=1" className="btn btn-primary">+ Material request</Link>}
                    {access.isManager && <Link to="/logistics/dispatch/new" className="btn btn-outline">New dispatch</Link>}
                    {access.isManager && <Link to="/logistics/grn?new=1" className="btn btn-outline">Receive goods (GRN)</Link>}
                </PageHero>

                <div className="lgx-search">
                    <input className="input-field" value={q} onChange={(e) => onSearch(e.target.value)} placeholder="Search item, GRN, PO, transfer, challan, vendor, location, recipient…" aria-label="Search logistics" />
                    {hits.length > 0 && (
                        <div className="lgx-hits" role="listbox">
                            {hits.map((h, i) => (
                                <a key={i} href={h.link} onClick={(e) => { e.preventDefault(); setHits([]); setQ(''); navigate(h.link); }}>
                                    <span className="t">{h.type}</span><span><b>{h.title}</b><br /><span className="lgx-muted">{h.subtitle}</span></span>
                                </a>
                            ))}
                        </div>
                    )}
                </div>

                <div className="lgx-cards">
                    {!site && <Card label="Items" value={t.items} to="/logistics/stock" />}
                    <Card label="Pending receipts" value={t.pending_receipts} to="/logistics/receipts" tone={t.pending_receipts ? 'warn' : undefined} />
                    <Card label="Requests to approve" value={t.pending_requests} to="/logistics/requests" tone={t.pending_requests ? 'warn' : undefined} />
                    <Card label="Awaiting dispatch" value={t.awaiting_dispatch} to="/logistics/requests?open=1" />
                    <Card label="Open discrepancies" value={t.open_discrepancies} to="/logistics/discrepancies" tone={t.open_discrepancies ? 'bad' : undefined} />
                    <Card label="Overdue deliveries" value={t.overdue} to="/logistics/dispatches?overdue=1" tone={t.overdue ? 'bad' : undefined} />
                    {!site && <Card label="Low stock" value={t.low_stock} to="/logistics/stock" tone={t.low_stock ? 'bad' : undefined} />}
                    {t.pending_returns > 0 && <Card label="Returns to approve" value={t.pending_returns} to="/logistics/dispatches?status=requested" tone="warn" />}
                </div>

                <div className="lgx-tabs">
                    <GlassTabs label="Dashboard sections" value={tab} onChange={pickTab} tabs={[
                        { key: 'overview', label: 'Stock' },
                        { key: 'work', label: 'Requests & transfers', badge: (t.pending_requests + t.pending_receipts) ? { text: String(t.pending_requests + t.pending_receipts), tone: 'amber' } : undefined },
                        { key: 'issues', label: 'Issues', badge: (t.overdue + t.open_discrepancies + (site ? 0 : t.low_stock)) ? { text: String(t.overdue + t.open_discrepancies + (site ? 0 : t.low_stock)), tone: 'red' } : undefined },
                        { key: 'activity', label: 'Activity' },
                    ]} />
                </div>

                {tab === 'overview' && (<>
                <div className="glass-card" style={{ marginBottom: 'var(--spacing-xl)' }}>
                    <h3 className="lgx-h">Stock by item{!site && <Link to="/logistics/stock" className="lgx-muted" style={{ marginLeft: 'auto' }}>Full stock overview →</Link>}</h3>
                    {data.items.length === 0 ? <p className="lgx-muted" style={{ margin: 0 }}>No stock recorded yet.</p> : (
                        <div className="table-container">
                            <table className="table">
                                <thead><tr><th>Item</th><th>Available</th><th>Reserved</th><th>In transit</th><th>Quarantined</th></tr></thead>
                                <tbody>
                                    {data.items.map((i) => (
                                        <tr key={i.item_id}>
                                            <td style={{ fontWeight: 600 }}><Link to={`/logistics/ledger?item_id=${i.item_id}`}>{i.name}</Link>{i.item_code ? <span className="lgx-muted"> · {i.item_code}</span> : null}{i.low ? <span className="badge badge-danger" style={{ marginLeft: 6 }}>Low</span> : null}</td>
                                            <td style={{ fontWeight: 700, fontSize: '1.05rem' }}><FlashValue value={i.available}>{i.available.toLocaleString('en-IN')}</FlashValue> <span className="lgx-muted">{i.unit}</span></td>
                                            <td>{i.reserved ? `${i.reserved.toLocaleString('en-IN')} ${i.unit}` : '—'}</td>
                                            <td className={i.in_transit ? 'lgx-warn' : ''}>{i.in_transit ? `${i.in_transit.toLocaleString('en-IN')} ${i.unit}` : '—'}</td>
                                            <td className={i.quarantined ? 'lgx-warn' : ''}>{i.quarantined ? `${i.quarantined.toLocaleString('en-IN')} ${i.unit}` : '—'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>

                {!site && data.locations.length > 0 && (
                    <div className="glass-card" style={{ marginTop: 'var(--spacing-xl)' }}>
                        <h3 className="lgx-h">Location-wise inventory</h3>
                        <div className="table-container">
                            <table className="table">
                                <thead><tr><th>Location</th><th>Item</th><th>Usable</th><th>Reserved</th><th>Available</th><th>Quarantined</th></tr></thead>
                                <tbody>
                                    {data.locations.map((l) => (
                                        <tr key={`${l.location_id}-${l.item_id}`}>
                                            <td>{l.location_name}</td><td>{l.item_name}</td>
                                            <td>{l.usable} <span className="lgx-muted">{l.unit}</span></td><td>{l.reserved || '—'}</td>
                                            <td style={{ fontWeight: 700 }}>{l.available} <span className="lgx-muted" style={{ fontWeight: 400 }}>{l.unit}</span></td>
                                            <td className={l.quarantined ? 'lgx-warn' : ''}>{l.quarantined || '—'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
                {data.locations.length === 0 && data.recent_movements.length === 0 && (
                    <div className="glass-card" style={{ marginTop: 'var(--spacing-xl)' }}>
                        <EmptyState icon="box" title="No stock recorded yet" hint="Receive goods against a purchase order to get started." compact />
                    </div>
                )}
                </>)}
                {tab === 'work' && (
                <div className="lgx-sections">
                    <Section title="Pending material requests" to="/logistics/requests" empty="Nothing waiting.">
                        {data.pending_requests.map((r) => (
                            <li key={r.id}><span><Link to={`/logistics/requests?q=${r.request_no}`}>{r.request_no}</Link><br /><span className="sub">{r.requesting_location_name} · {r.requested_by_name}</span></span>
                                <span><span className={`lgx-pill ${r.priority === 'urgent' ? 'is-bad' : r.priority === 'high' ? 'is-warn' : ''}`}>{r.priority}</span></span></li>
                        ))}
                    </Section>
                    <Section title="Incoming transfers" to="/logistics/receipts" linkText="Confirm receipts" empty="Nothing on its way here.">
                        {data.incoming.map((d) => (
                            <li key={d.id}><span><Link to={`/logistics/transfers/${d.id}`}>{d.transfer_no || d.dispatch_no}</Link><br /><span className="sub">from {d.from_name} · {d.qty} units</span></span>
                                <span className="sub">{d.expected_delivery_date ? `due ${d.expected_delivery_date}` : ''}</span></li>
                        ))}
                    </Section>
                    <Section title="Outgoing dispatches" to="/logistics/dispatches?status=in_transit" empty="Nothing in transit from here.">
                        {data.outgoing.map((d) => (
                            <li key={d.id}><span><Link to={`/logistics/transfers/${d.id}`}>{d.transfer_no || d.dispatch_no}</Link><br /><span className="sub">to {d.to_name} · {d.qty} units</span></span>
                                <span className={statusBadgeClass(d.status)}>{STATUS_LABELS[d.status]}</span></li>
                        ))}
                    </Section>
                </div>
                )}
                {tab === 'issues' && (
                <div className="lgx-sections">
                    <Section title="Overdue deliveries" to="/logistics/dispatches?overdue=1" empty="Everything is on time.">
                        {data.overdue_list.map((d) => (
                            <li key={d.id}><span><Link to={`/logistics/transfers/${d.id}`}>{d.transfer_no || d.dispatch_no}</Link><br /><span className="sub">to {d.to_name}</span></span>
                                <span className="lgx-bad">due {d.expected_delivery_date}</span></li>
                        ))}
                    </Section>
                    <Section title="Delivery discrepancies" to="/logistics/discrepancies" empty="No open discrepancies.">
                        {data.discrepancies.map((x) => (
                            <li key={x.id}><span>{x.item_name}<br /><span className="sub">{x.location_name || '—'}{x.transfer_no ? ` · ${x.transfer_no}` : ''}</span></span>
                                <span className="lgx-warn">{x.qty} {DISCREPANCY_LABELS[x.kind].toLowerCase()}</span></li>
                        ))}
                    </Section>
                    {!site && (
                        <Section title="Low-stock alerts" to="/logistics/stock" empty="Nothing is below its reorder level.">
                            {data.low_stock.map((i) => (
                                <li key={i.item_id}><span>{i.name}<br /><span className="sub">reorder at {i.reorder_level}</span></span>
                                    <span className="lgx-bad">{i.usable} {i.unit}{i.in_transit ? ` (+${i.in_transit} on road)` : ''}</span></li>
                            ))}
                        </Section>
                    )}
                </div>
                )}
                {tab === 'activity' && (
                <div className="lgx-sections">
                    <Section title="Recent stock movements" to={access.isStaff ? '/logistics/ledger' : undefined} linkText="Full ledger" empty="No movements yet.">
                        {data.recent_movements.map((m) => (
                            <li key={m.id}><span>{MOVEMENT_LABELS[m.movement_type] || m.movement_type}{m.bucket !== 'usable' ? ` (${m.bucket})` : ''}<br />
                                <span className="sub">{m.item_name} · {m.location_name} · {formatDateTime(m.created_at)}</span></span>
                                <span className={m.qty_delta > 0 ? 'lgx-good' : 'lgx-bad'}>{m.qty_delta > 0 ? '+' : ''}{m.qty_delta} {m.unit}</span></li>
                        ))}
                    </Section>
                    {access.isStaff && (
                        <Section title="Recent notifications" to="/logistics/notifications" empty="No notifications sent yet.">
                            {data.notifications.map((n) => (
                                <li key={n.id}><span>{n.subject}<br /><span className="sub">{n.channel} · {formatDateTime(n.created_at)}</span></span>
                                    <span className={`lgx-pill ${n.status === 'failed' ? 'is-bad' : n.status === 'sent' ? 'is-good' : 'is-warn'}`}>{n.status}</span></li>
                            ))}
                        </Section>
                    )}
                </div>
                )}
            </div>
        </div>
    );
};

export default LogisticsHomePage;

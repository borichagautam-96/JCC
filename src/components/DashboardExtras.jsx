import React, { useMemo, useState } from 'react';
import { Activity, ChartPie, CircleCheck, CircleX, MessageCircleQuestionMark, Send, TriangleAlert, Undo2, Users } from 'lucide-react';
import BarList from './charts/BarList';
import TickRing from './charts/TickRing';
import { formatCompactINR } from './charts/chartKit';
import GlassTabs from './GlassTabs';
import EmptyState from './EmptyState';
import { daysSince, formatDate, msSince } from '../utils/datetime';

// The dashboard's extra panels. They only DISPLAY what the page already loaded:
//   TopVendorsPanel     who is owed the most (from /api/dashboard/summary -> vendorDues)
//   RecentActivityPanel what happened lately  (summary -> recentActivity)
//   LowPoStrip          POs that have used 80%+ of their budget (/api/dashboard/po-budget)
//   AgeChip             how long an assigned invoice has been waiting
// Styles: styles/dashextras.css.

// The header every dashboard section shares: an icon chip, a title, a one-line summary, and (optionally)
// a control on the right, such as a filter.
export const PanelHead = ({ icon: Icon, title, sub, children }) => (
    <header className="dxp-head">
        <span className="dxp-chip" aria-hidden="true"><Icon size={17} /></span>
        <div className="dxp-titles">
            <h3 className="dxp-title">{title}</h3>
            {sub && <p className="dxp-sub">{sub}</p>}
        </div>
        {children}
    </header>
);

const rupees = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

/* ------------------------------------------------------------------ Dues split */

// Approved vs pending dues as a ring: the one picture of "where the money stands" for the Overview.
export const DuesSplitPanel = ({ vendorDues }) => {
    const rows = Array.isArray(vendorDues) ? vendorDues : [];
    const sum = (pick) => rows.filter(pick).reduce((n, d) => n + (Number(d.total_dues) || 0), 0);
    const approved = sum((d) => d.status === 'approved');
    const pending = sum((d) => d.status !== 'approved');
    return (
        <section className="glass-card dxp" aria-label="Dues split">
            <PanelHead icon={ChartPie} title="Dues split" sub="Approved and pending, in rupees" />
            {approved + pending === 0 ? (
                <EmptyState icon="inbox" title="No dues yet" compact />
            ) : (
                <div className="dxp-ring">
                    <TickRing
                        slices={[
                            { key: 'pending', label: 'Pending approval', value: pending, color: 'var(--stat-amber)' },
                            { key: 'approved', label: 'Approved', value: approved, color: 'var(--stat-emerald)' },
                        ]}
                        centerLabel="Total dues"
                        formatValue={rupees}
                        formatCenter={formatCompactINR}
                    />
                </div>
            )}
        </section>
    );
};

/* ------------------------------------------------------------------ Top vendors */

const TOP_N = 6;

export const TopVendorsPanel = ({ vendorDues }) => {
    const [tab, setTab] = useState('approved');

    // One row per vendor (names are matched ignoring case/spacing), approved and pending kept apart.
    const vendors = useMemo(() => {
        const map = new Map();
        (Array.isArray(vendorDues) ? vendorDues : []).forEach((d) => {
            const name = String(d.vendor_name || '').trim();
            if (!name) return;
            const key = name.toLowerCase();
            const v = map.get(key) || { key, name, approved: 0, pending: 0, count: 0 };
            const amount = Number(d.total_dues) || 0;
            if (d.status === 'approved') v.approved += amount; else v.pending += amount;
            v.count += 1;
            map.set(key, v);
        });
        return [...map.values()];
    }, [vendorDues]);

    const ranked = vendors.filter((v) => v[tab] > 0).sort((a, b) => b[tab] - a[tab]);
    const shown = ranked.slice(0, TOP_N);
    const color = tab === 'approved' ? 'var(--stat-emerald)' : 'var(--stat-amber)';
    const rows = shown.map((v) => ({
        key: v.key,
        label: v.name,
        value: v[tab],
        color,
        detail: (
            <span>
                <strong>{v.name}</strong><br />
                Approved {rupees(v.approved)} · Pending {rupees(v.pending)}
            </span>
        ),
    }));

    return (
        <section className="glass-card dxp" aria-label="Top vendors by dues">
            <header className="dxp-head">
                <span className="dxp-chip" aria-hidden="true"><Users size={17} /></span>
                <div className="dxp-titles">
                    <h3 className="dxp-title">Top vendors by dues</h3>
                    <p className="dxp-sub">{ranked.length > TOP_N ? `Top ${TOP_N} of ${ranked.length} vendors` : `${ranked.length} ${ranked.length === 1 ? 'vendor' : 'vendors'}`}</p>
                </div>
                <GlassTabs
                    label="Dues status"
                    value={tab}
                    onChange={setTab}
                    tabs={[{ key: 'approved', label: 'Approved' }, { key: 'pending', label: 'Pending' }]}
                />
            </header>
            {rows.length === 0
                ? <EmptyState icon="inbox" title={tab === 'approved' ? 'No approved dues yet' : 'Nothing pending'} compact />
                : <BarList key={tab} rows={rows} labelWidth={150} valueWidth={68} formatValue={formatCompactINR} />}
            {ranked.length > 1 && (() => {
                const all = ranked.reduce((n, v) => n + v[tab], 0);
                const top = ranked.slice(0, Math.min(3, ranked.length)).reduce((n, v) => n + v[tab], 0);
                const pct = all > 0 ? Math.round((top / all) * 100) : 0;
                return (
                    <p className="dxp-foot">
                        <span>Top {Math.min(3, ranked.length)} hold <strong>{pct}%</strong> of {tab} dues</span>
                        <span className="dxp-foot-total dx-mono">{formatCompactINR(all)} in total</span>
                    </p>
                );
            })()}
        </section>
    );
};

/* ------------------------------------------------------------------ Recent activity */

const EVENTS = {
    submitted: { icon: Send, verb: 'submitted', color: 'var(--stat-blue)' },
    approved: { icon: CircleCheck, verb: 'approved', color: 'var(--stat-emerald)' },
    rejected: { icon: CircleX, verb: 'rejected', color: 'var(--stat-red)' },
    info: { icon: MessageCircleQuestionMark, verb: 'asked for info on', color: 'var(--stat-amber)' },
    recalled: { icon: Undo2, verb: 'recalled', color: 'var(--stat-purple)' },
};

const ACTIVITY_SHOWN = 6;

const ago = (value) => {
    const ms = msSince(value);
    if (ms === null) return '';
    const min = Math.floor(ms / 60000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min}m ago`;
    const h = Math.floor(min / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.floor(h / 24);
    return d < 7 ? `${d}d ago` : formatDate(value);
};

export const RecentActivityPanel = ({ events, onOpen }) => {
    const list = (Array.isArray(events) ? events : []).slice(0, ACTIVITY_SHOWN);
    return (
        <section className="glass-card dxp" aria-label="Recent activity">
            <header className="dxp-head">
                <span className="dxp-chip" aria-hidden="true"><Activity size={17} /></span>
                <div className="dxp-titles">
                    <h3 className="dxp-title">Recent activity</h3>
                    <p className="dxp-sub">Latest movement on claims</p>
                </div>
            </header>
            {list.length === 0 ? (
                <EmptyState icon="inbox" title="No recent activity yet" hint="Claims being submitted, approved or sent back will show up here." compact />
            ) : (
                <ul className="dxa-list">
                    {list.map((e, i) => {
                        const meta = EVENTS[e.type] || EVENTS.submitted;
                        const Icon = meta.icon;
                        const target = e.jccNumber || e.vendor;
                        return (
                            <li key={e.key} className="dxa-item" style={{ '--c': meta.color, '--i': i }}>
                                <button type="button" className="dxa-btn" disabled={!target} onClick={() => target && onOpen(target)}>
                                    <span className="dxa-icon" aria-hidden="true"><Icon size={15} /></span>
                                    <span className="dxa-main">
                                        <span className="dxa-line"><strong>{e.who}</strong> {meta.verb} {e.jccNumber && <span className="dxa-ref dx-mono">{e.jccNumber}</span>}</span>
                                        <span className="dxa-sub">{[e.vendor, e.amount != null ? rupees(e.amount) : null].filter(Boolean).join(' · ') || ' '}</span>
                                    </span>
                                    <time className="dxa-time" dateTime={e.at}>{ago(e.at)}</time>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
};

/* ------------------------------------------------------------------ POs running low */

const LOW_AT = 80;
const LOW_SHOWN = 6;

export const LowPoStrip = ({ pos, onJump }) => {
    const low = (Array.isArray(pos) ? pos : [])
        .filter((p) => Number(p.utilizationPercent) >= LOW_AT)
        .sort((a, b) => Number(b.utilizationPercent) - Number(a.utilizationPercent));
    if (low.length === 0) return null;
    const over = low.filter((p) => p.remainingAmount <= 0).length;

    return (
        <div className="lowpo" role="group" aria-label="Purchase orders running low">
            <div className="lowpo-head">
                <span className="lowpo-icon" aria-hidden="true"><TriangleAlert size={16} /></span>
                <span className="lowpo-title">{low.length} {low.length === 1 ? 'PO is' : 'POs are'} running low</span>
                <span className="lowpo-sub">{LOW_AT}% or more of the budget is used{over > 0 ? ` · ${over} fully used` : ''}</span>
            </div>
            <div className="lowpo-chips">
                {low.slice(0, LOW_SHOWN).map((p, i) => {
                    const gone = p.remainingAmount <= 0;
                    return (
                        <button
                            key={p.poNumber}
                            type="button"
                            className="lowpo-chip"
                            style={{ '--c': gone ? 'var(--stat-red)' : 'var(--stat-amber)', '--i': i }}
                            onClick={() => onJump(p.poNumber)}
                            title={`Show ${p.poNumber} in the table`}
                        >
                            <span className="lowpo-chip-top">
                                <strong>{p.poNumber}</strong>
                                <span className="lowpo-pct dx-mono">{Math.round(Number(p.utilizationPercent))}%</span>
                            </span>
                            <span className="lowpo-chip-vendor">{p.vendorName || '—'}</span>
                            <span className="lowpo-chip-left">{gone ? (p.remainingAmount < 0 ? `Over by ${rupees(Math.abs(p.remainingAmount))}` : 'Fully used') : `${rupees(p.remainingAmount)} left`}</span>
                        </button>
                    );
                })}
                {low.length > LOW_SHOWN && <span className="lowpo-more">+ {low.length - LOW_SHOWN} more in the table</span>}
            </div>
        </div>
    );
};

/* ------------------------------------------------------------------ Age of an assigned invoice */

export const STALE_DAYS = 7;
export const LATE_DAYS = 14;

// Whole days an invoice has been waiting for its voucher, or null once the voucher exists.
export const invoiceWaitDays = (invoice) => (invoice.status === 'voucher_created' ? null : daysSince(invoice.assigned_at || invoice.created_at));

export const AgeChip = ({ invoice }) => {
    if (invoice.status === 'voucher_created') return <span className="age-chip is-done">Voucher created</span>;
    const days = invoiceWaitDays(invoice);
    if (days === null) return <span className="age-chip is-none">—</span>;
    const tone = days >= LATE_DAYS ? 'is-late' : days >= STALE_DAYS ? 'is-stale' : 'is-fresh';
    const label = days <= 0 ? 'Today' : days === 1 ? '1 day' : `${days} days`;
    return <span className={`age-chip ${tone}`} title={`Assigned ${formatDate(invoice.assigned_at || invoice.created_at)}`}>{label}</span>;
};

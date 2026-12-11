import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import LogoutButton from '../components/LogoutButton';
import ThemeToggle from '../components/ThemeToggle';
import DxBackdrop from '../components/DxBackdrop';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import { ArrowRight, ChevronDown, CircleCheck, ClipboardCheck, Clock, FileText, Plus, Printer, ShoppingCart, Truck } from 'lucide-react';
import { getLogisticsAccess } from '../utils/logisticsAccess';
import { prefersReducedMotion } from '../utils/depthFx';
import { readRecentPages } from '../utils/recentPages';

// Post-login landing. The modules (JCC, Printing, Logistics, a buyer's POs) are kept visually and
// navigationally separate — pick one here and the sidebar scopes to that module.
//
// Each module card says whether anything is waiting for THIS person (read from the same endpoints the
// module's own screens use, never invented), offers the two or three jobs people start most, and can be
// opened with its number key.
const PRINTING_ENABLED = import.meta.env.VITE_ENABLE_PRINTING === 'true';

// How long the leaving transition plays before we actually navigate. It is two beats: the
// chosen tile lifts and glows while the others settle away (0-260ms), then the whole hub
// dissolves (from ~220ms). The destination fades in on its own. (Matches .dx-hub-* in depth.css.)
const LEAVE_MS = 520;

const roleLabel = (role) => String(role || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const greeting = (date) => {
    const h = date.getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

// Which module a remembered page belongs to (for the little tag on the "continue" row).
const moduleTag = (path) => {
    if (path.startsWith('/logistics')) return 'Logistics';
    if (path.startsWith('/job-') || path.startsWith('/print-')) return 'Printing';
    if (path === '/my-pos') return 'Purchase orders';
    return 'JCC';
};

const authHeaders = (getToken) => ({ Authorization: `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() });

// What is waiting, as { n, text, detail } — or null when it could not be read (then no line is shown).
// `n` is the number that needs the person; `detail` is the breakdown under it.
const readJson = async (url, getToken) => {
    const res = await fetch(url, { headers: authHeaders(getToken) });
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
};

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const loaders = {
    jcc: async (getToken) => {
        const p = await readJson('/api/jcc/pending-actions', getToken);
        const parts = [
            [Number(p.toApprove) || 0, 'to approve'],
            [Number(p.needsMyInput) || 0, 'to answer'],
            [Number(p.rejected) || 0, 'to fix'],
        ].filter(([n]) => n > 0);
        const n = parts.reduce((s, [c]) => s + c, 0);
        return { n, toApprove: Number(p.toApprove) || 0, text: n === 1 ? '1 thing needs you' : `${n} things need you`, detail: parts.slice(0, 3).map(([c, t]) => `${c} ${t}`).join(' · ') };
    },
    printing: async (getToken) => {
        const s = await readJson('/api/jobs/stats', getToken);
        const by = Object.fromEntries((s.byStatus || []).map((r) => [r.status, Number(r.c) || 0]));
        if (s.scope === 'all') return { n: by.submitted || 0, text: `${plural(by.submitted || 0, 'job', 'jobs')} to verify`, detail: by.accepted ? `${by.accepted} in the queue` : '' };
        if (s.scope === 'operator') return { n: by.assigned || 0, text: `${plural(by.assigned || 0, 'job', 'jobs')} to print`, detail: by.printing ? `${by.printing} printing now` : '' };
        return { n: by.returned || 0, text: `${plural(by.returned || 0, 'job', 'jobs')} to correct`, detail: by.draft ? `${plural(by.draft, 'draft', 'drafts')}` : '' };
    },
    logistics: async (getToken, ctx) => {
        const rows = await readJson('/api/logistics/dispatches?status=in_transit', getToken);
        if (ctx.isManager) return { n: rows.length, text: `${rows.length} in transit`, detail: '', neutral: true };
        const mine = rows.filter((d) => !ctx.homeLocationId || String(d.to_location_id) === ctx.homeLocationId);
        return { n: mine.length, text: `${plural(mine.length, 'delivery', 'deliveries')} to confirm`, detail: '' };
    },
    buyer: async (getToken) => {
        const rows = await readJson('/api/jcc/buyer/claims', getToken);
        const n = rows.filter((c) => ['approved', 'processed'].includes(c.status) && String(c.buyer_ack_status || 'pending').toLowerCase() === 'pending').length;
        return { n, text: `${plural(n, 'claim', 'claims')} to confirm`, detail: '' };
    },
};

// A module tile. Module scope on purpose: defined inside HubPage it would be a NEW component type
// on every render, so React would unmount and remount every tile each time state changed — wiping
// the very transition we are trying to play.
//
// The card is an article with ONE stretched "open" button (the title) and separate quick-action
// buttons above it, so no button sits inside another. `dx-tilt` + the glare span give the
// pointer-driven tilt (see utils/depthFx.js); only the icon chip parallaxes, never the copy.
const Card = ({ id, tone, leaving, onGo, icon, title, subtitle, accent, shortcut, status, statusLoading, actions }) => {
    const stateClass = leaving ? (leaving.id === id ? ' dx-chosen' : ' dx-recede') : '';
    const caughtUp = status && status.n === 0 && !status.neutral;
    return (
        <article
            className={`lg-module-card dx-tilt hub-card${stateClass}`}
            // The whole card opens the module. The title button (with its stretched overlay) stays for keyboard and
            // screen-reader users, but the overlay does not reach every part of the card (the icon row, the gaps, the
            // bottom strip), so a click anywhere else on the card is caught here. Quick-action chips and the title
            // button handle their own clicks.
            onClick={(event) => { if (!event.target.closest('button, a, kbd')) onGo(event, id, tone); }}
            style={{ '--card-glow': accent.glow, '--hub-icon-bg': accent.iconBg, '--hub-icon': accent.iconColor }}
        >
            <span className="dx-glare" aria-hidden="true" />
            <div className="hub-card-top">
                <div className="dx-parallax hub-icon" aria-hidden="true">{icon}</div>
                {shortcut && <kbd className="hub-key" aria-hidden="true" title={`Press ${shortcut} to open`}>{shortcut}</kbd>}
            </div>

            <div className="hub-card-main">
                <h2 className="hub-card-title">
                    <button type="button" className="hub-open" onClick={(event) => onGo(event, id, tone)} aria-disabled={!!leaving} aria-keyshortcuts={shortcut}>
                        {title}
                    </button>
                </h2>
                <p className="hub-card-sub">{subtitle}</p>

                {statusLoading && !status && <span className="hub-status is-loading" aria-hidden="true" />}
                {status && (
                    <span className={`hub-status${caughtUp ? ' is-clear' : status.neutral ? ' is-neutral' : ' is-todo'}`} role="status">
                        {caughtUp ? <><CircleCheck size={14} aria-hidden="true" /> All caught up</> : status.text}
                        {!caughtUp && status.detail && <span className="hub-status-detail">{status.detail}</span>}
                    </span>
                )}
            </div>

            <div className="hub-card-foot">
                {actions.length > 0 && (
                    <div className="hub-actions">
                        {actions.map((a) => (
                            <button key={a.to} type="button" className="hub-chip" onClick={() => a.onGo(a.to)} aria-disabled={!!leaving}>
                                {a.plus && <Plus size={13} aria-hidden="true" />}{a.label}
                            </button>
                        ))}
                    </div>
                )}
                <span className="hub-go" aria-hidden="true">Open <ArrowRight size={15} /></span>
            </div>
        </article>
    );
};

const ACCENTS = {
    purple: {
        border: 'var(--hub-purple-border)',
        bg: 'var(--surface)',
        iconBg: 'var(--hub-purple-icon-bg)',
        iconColor: 'var(--hub-purple-icon)',
        title: 'var(--hub-purple-title)',
        glow: 'var(--hub-purple-glow)',
    },
    amber: {
        border: 'var(--hub-amber-border)',
        bg: 'var(--surface)',
        iconBg: 'var(--hub-amber-icon-bg)',
        iconColor: 'var(--hub-amber-icon)',
        title: 'var(--hub-amber-title)',
        glow: 'var(--hub-amber-glow)',
    },
    blue: {
        border: 'var(--hub-blue-border)',
        bg: 'var(--surface)',
        iconBg: 'var(--hub-blue-icon-bg)',
        iconColor: 'var(--hub-blue-icon)',
        title: 'var(--hub-blue-title)',
        glow: 'var(--hub-blue-glow)',
    },
};

// Who you are, and Sign out: one small menu instead of a red button on every visit.
const UserMenu = ({ user }) => {
    const [open, setOpen] = useState(false);
    const [pos, setPos] = useState({ top: 0, right: 0 });
    const btnRef = useRef(null);
    const popRef = useRef(null);

    const toggle = () => {
        if (!open) {
            const r = btnRef.current?.getBoundingClientRect();
            if (r) setPos({ top: Math.round(r.bottom + 10), right: Math.max(8, Math.round(window.innerWidth - r.right)) });
        }
        setOpen((v) => !v);
    };

    useEffect(() => {
        if (!open) return undefined;
        const onDown = (e) => { if (!btnRef.current?.contains(e.target) && !popRef.current?.contains(e.target)) setOpen(false); };
        const onKey = (e) => { if (e.key === 'Escape') { setOpen(false); btnRef.current?.focus(); } };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
    }, [open]);

    const initial = (user?.name || user?.email || '?').trim().charAt(0).toUpperCase();
    return (
        <>
            <button ref={btnRef} type="button" className="hub-user" onClick={toggle} aria-haspopup="menu" aria-expanded={open}>
                <span className="hub-avatar" aria-hidden="true">{initial}</span>
                <span className="hub-user-text">
                    <span className="hub-user-name">{user?.name || 'Account'}</span>
                    <span className="hub-user-role">{roleLabel(user?.role)}</span>
                </span>
                <ChevronDown size={15} aria-hidden="true" className="hub-user-chev" />
            </button>
            {open && createPortal(
                <div ref={popRef} className="hub-menu" role="menu" aria-label="Account" style={{ top: pos.top, right: pos.right }}>
                    <div className="hub-menu-head">
                        <span className="hub-avatar is-lg" aria-hidden="true">{initial}</span>
                        <div>
                            <div className="hub-menu-name">{user?.name || 'Account'}</div>
                            {user?.email && <div className="hub-menu-email">{user.email}</div>}
                            <span className="hub-menu-role">{roleLabel(user?.role)}</span>
                        </div>
                    </div>
                    <LogoutButton variant="crimson" label="Sign out" />
                </div>,
                document.body,
            )}
        </>
    );
};

const HubPage = () => {
    const navigate = useNavigate();
    const { user, getToken } = useAuth();

    // The chosen tile lifts and glows, the others settle away, the hub dissolves — and only then
    // do we navigate. null = idle.
    const [leaving, setLeaving] = useState(null);
    const timerRef = useRef(0);
    useEffect(() => () => window.clearTimeout(timerRef.current), []);

    const go = (to) => {
        if (leaving) return;
        if (prefersReducedMotion()) { navigate(to); return; }
        setLeaving({ to });
        timerRef.current = window.setTimeout(() => navigate(to), LEAVE_MS);
    };

    // Logistics is off until a deployment enables it. Managers (and admins) get the
    // overview; site receivers land straight on their incoming deliveries. Mirrors
    // resolveAccess on the server.
    const logistics = getLogisticsAccess(user);
    const canLogistics = logistics.hasAccess;

    // Printing access is decided by module flags (independent of the JCC role).
    const isCoord = Number(user?.is_printer_coordinator) === 1;
    const isOp = Number(user?.is_printer_operator) === 1;
    const canRequest = ['initiator', 'user', 'admin'].includes(user?.role);
    // A manager or final approver may raise printing work like anyone else, and the
    // server already lets them see every job (canViewJob in server/routes/jobs.js).
    // Only the frontend was hiding the module from them.
    const isOversight = ['manager', 'final_approver'].includes(user?.role);
    // The whole module is off until a deployment enables it, so JCC can go live before
    // the printing side is ready. Everyone's printing flags stay in the database — turn
    // the variable on and those people get their screens back with no re-configuration.
    const canPrint = PRINTING_ENABLED && (canRequest || isCoord || isOp || isOversight);
    // A buyer's home is their own POs. They have no claims to raise and no jobs to
    // print, so neither existing card fits.
    const isBuyerRole = user?.role === 'buyer';
    const isApprover = ['manager', 'final_approver', 'coordinator', 'admin'].includes(user?.role);
    // Land each person on their natural printing home.
    const printingLanding =
        canRequest || isOversight ? '/job-history'
            : isCoord ? '/print-coordinator'
                : isOp ? '/print-operator'
                    : '/job-history';

    // The modules this person has, in order. Each carries its own quick actions (only what their role may do).
    const modules = useMemo(() => {
        const list = [];
        if (canPrint) {
            const actions = [];
            if (canRequest) actions.push({ to: '/job-creation', label: 'New job', plus: true });
            actions.push({ to: '/job-history', label: 'My jobs' });
            if (isCoord) actions.push({ to: '/print-coordinator', label: 'Verify jobs' });
            else if (isOp) actions.push({ to: '/print-operator', label: 'My queue' });
            list.push({
                key: 'printing', to: printingLanding, tone: 'purple', icon: <Printer size={30} />, title: 'Printing Request',
                subtitle: 'Create and track printing jobs — documents, specs, and coordinator verification.',
                actions: actions.slice(0, 3),
            });
        }
        if (canLogistics) {
            list.push({
                key: 'logistics', to: logistics.home, tone: 'amber', icon: <Truck size={30} />, title: 'Logistics',
                subtitle: logistics.isManager
                    ? 'Stock of pens, books, bags and more — and what has been dispatched to each location.'
                    : 'Deliveries coming to your location. Confirm what arrives and send surplus back.',
                actions: logistics.isManager
                    ? [{ to: '/logistics/dispatch/new', label: 'New dispatch', plus: true }, { to: '/logistics/dispatches', label: 'Dispatches' }]
                    : [{ to: '/logistics/dispatches', label: 'Dispatches' }, { to: '/logistics/return/new', label: 'Return goods' }],
            });
        }
        if (isBuyerRole) {
            list.push({
                key: 'buyer', to: '/my-pos', tone: 'blue', icon: <ShoppingCart size={30} />, title: 'My Purchase Orders',
                subtitle: 'Your POs, what has been charged against them, and claims awaiting your confirmation.',
                actions: [],
            });
        }
        // A buyer has no claims to raise, so the JCC module is not theirs.
        if (!isBuyerRole) {
            const actions = [];
            if (canRequest) actions.push({ to: '/create-voucher', label: 'New claim', plus: true });
            actions.push({ to: '/voucher-history', label: 'Claim history' });
            if (isApprover) actions.push({ to: '/coordinator', label: 'Pending approvals' });
            list.push({
                key: 'jcc', to: '/', tone: 'blue', icon: <FileText size={30} />, title: 'JCC',
                subtitle: 'Raise and track completion claims / vouchers, approvals, and payments.',
                actions: actions.slice(0, 3),
            });
        }
        return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [canPrint, canLogistics, isBuyerRole, canRequest, isCoord, isOp, isApprover, printingLanding, logistics.home, logistics.isManager]);

    // What is waiting in each module. A module whose count cannot be read just shows no line.
    const [status, setStatus] = useState({});
    const [statusLoading, setStatusLoading] = useState(true);
    useEffect(() => {
        let alive = true;
        const ctx = { isManager: logistics.isManager, homeLocationId: logistics.homeLocationId };
        setStatusLoading(true);
        Promise.all(modules.map(async (m) => {
            try { return [m.key, await loaders[m.key](getToken, ctx)]; } catch { return [m.key, null]; }
        })).then((pairs) => {
            if (!alive) return;
            setStatus(Object.fromEntries(pairs.filter(([, v]) => v)));
            setStatusLoading(false);
        });
        return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [modules]);

    // 1, 2, 3 … open the cards in order (never while typing, never with a modifier key).
    useEffect(() => {
        const onKey = (e) => {
            if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
            const t = e.target;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
            const n = Number(e.key);
            if (Number.isInteger(n) && n >= 1 && n <= modules.length) { e.preventDefault(); go(modules[n - 1].to); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [modules, leaving]);

    const now = useMemo(() => new Date(), []);
    // Managers and final approvers: the row leads with "Approve claims" (one click to the screen that has the
    // Approve / Reject buttons, with how many are waiting) instead of the invoice-assigning pages.
    const recent = useMemo(() => {
        const list = readRecentPages();
        if (!isOversight) return list.slice(0, 4);
        const skip = new Set(['/assigned-invoices', '/upload', '/coordinator']);
        return list.filter((r) => !skip.has(r.to)).slice(0, 3);
    }, [isOversight]);
    const toApprove = status.jcc?.toApprove || 0;

    const tile = (m) => ({
        id: m.to,
        tone: m.tone,
        leaving: leaving ? { id: leaving.to } : null,
        onGo: () => go(m.to),
        accent: ACCENTS[m.tone],
    });

    return (
        <div
            className={`dx-page dx-stage dx-hub-in${leaving ? ' dx-hub-leaving' : ''}`}
            style={{
                minHeight: '100vh',
                display: 'flex',
                flexDirection: 'column',
                background: 'var(--hub-bg)',
            }}
        >
            <DxBackdrop />

            {/* Everything the person reads rises in together on arrival and dissolves together on
                the way out; the backdrop stays put behind it. */}
            <div className="dx-hub-content" style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                {/* Top bar: the mark, the theme switch, and who you are */}
                <div className="hub-bar">
                    <div className="hub-brand">
                        <img src="/infloai-mark.svg" alt="InFloAI" style={{ height: '34px', width: '34px', borderRadius: '10px' }} />
                        <span>InFloAI</span>
                    </div>
                    <div className="hub-bar-right">
                        <ThemeToggle />
                        <UserMenu user={user} />
                    </div>
                </div>

                {/* Centered chooser */}
                <div className="hub-center">
                    <h1 className="hub-hello">
                        {greeting(now)}{user?.name ? `, ${user.name}` : ''}
                    </h1>
                    <p className="hub-date">
                        {now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
                        {user?.role ? ` · ${roleLabel(user.role)}` : ''}
                    </p>
                    <p className="hub-ask">What would you like to do today?</p>

                    <div className="hub-grid">
                        {modules.map((m, i) => (
                            <Card
                                key={m.key}
                                {...tile(m)}
                                icon={m.icon}
                                title={m.title}
                                subtitle={m.subtitle}
                                shortcut={modules.length > 1 ? String(i + 1) : undefined}
                                status={status[m.key]}
                                statusLoading={statusLoading}
                                actions={m.actions.map((a) => ({ ...a, onGo: go }))}
                            />
                        ))}
                    </div>

                    {(recent.length > 0 || isOversight) && (
                        <section className="hub-recent" aria-label="Continue where you left off">
                            <h2 className="hub-recent-title"><Clock size={15} aria-hidden="true" /> Continue where you left off</h2>
                            <div className="hub-recent-row">
                                {isOversight && (
                                    <button type="button" className={`hub-recent-item is-approve${toApprove > 0 ? ' has-count' : ''}`} onClick={() => go('/coordinator')} aria-disabled={!!leaving}>
                                        <ClipboardCheck size={16} aria-hidden="true" />
                                        <span className="hub-recent-name">Approve claims</span>
                                        {toApprove > 0
                                            ? <span className="hub-recent-count">{toApprove} waiting</span>
                                            : <span className="hub-recent-tag">JCC</span>}
                                    </button>
                                )}
                                {recent.map((r) => (
                                    <button key={r.to} type="button" className="hub-recent-item" onClick={() => go(r.to)} aria-disabled={!!leaving}>
                                        <span className="hub-recent-name">{r.title}</span>
                                        <span className="hub-recent-tag">{moduleTag(r.to)}</span>
                                    </button>
                                ))}
                            </div>
                        </section>
                    )}
                </div>
            </div>
        </div>
    );
};

export default HubPage;

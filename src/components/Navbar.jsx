import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import LogoutButton from './LogoutButton';
import { useSlidePill } from '../utils/slidePill';
import {
    LayoutDashboard, Upload, FileText, PlusSquare, History, Laptop, RefreshCcw, CheckSquare, Users,
    ReceiptText, Building2, MessageSquareText, Activity, Printer, Home, BarChart3, MapPin, Receipt,
    ShoppingCart, Truck, Package, PackagePlus, ClipboardList, Undo2, Warehouse, PanelLeftClose, PanelLeftOpen,
    ClipboardCheck, ScrollText, TriangleAlert, Bell, Boxes,
} from 'lucide-react';
import { getLogisticsAccess, LOGISTICS_ENABLED } from '../utils/logisticsAccess';

const SHOW_ADMIN_LOGS = import.meta.env.VITE_SHOW_ADMIN_LOGS === 'true';
const ENABLE_ASSET_MODULE = import.meta.env.VITE_ENABLE_ASSET_MODULE === 'true';
const ENABLE_FEEDBACK_MODULE = import.meta.env.VITE_ENABLE_FEEDBACK === 'true';

// Matches VITE_ENABLE_PRINTING in App.jsx and HubPage.jsx: the printing module is
// off unless a deployment turns it on.
const PRINTING_ENABLED = import.meta.env.VITE_ENABLE_PRINTING === 'true';

const INTRO_FLAG = 'dx-sidebar-intro';

// A real link, so Tab reaches it and Enter opens it. The current page carries
// aria-current="page" — that attribute is what the slide pill (and the icon pop) key off.
// aria-label is always set: when the rail is collapsed the visible label is hidden, and the
// icon alone would leave the link with no accessible name.
const NavItem = ({ to, icon: Icon, label, active, collapsed, onNavigate }) => (
    <Link
        to={to}
        className="sb-item"
        aria-current={active ? 'page' : undefined}
        aria-label={label}
        onClick={onNavigate}
    >
        <span className="sb-icon"><Icon size={18} strokeWidth={2} aria-hidden="true" /></span>
        <span className="sb-label">{label}</span>
    </Link>
);

const Section = ({ children }) => <div className="sb-section">{children}</div>;

// The sidebar. `isOpen` means expanded on desktop (collapsed to a 74px icon rail when false)
// and "drawer showing" on small screens.
const Navbar = ({ isOpen, onToggle, onOpenTeam, onNavigate }) => {
    const { user } = useAuth();
    const location = useLocation();

    const isActive = (path) => location.pathname === path;
    const collapsed = !isOpen;

    const asideRef = useRef(null);
    const navRef = useRef(null);
    const pillRef = useRef(null);
    const hoverPillRef = useRef(null);
    useSlidePill({ rootRef: navRef, pillRef, hoverPillRef, itemSelector: '.sb-item' });

    // The collapsed rail shows only icons, so hovering (or tabbing to) one grows its name out to the
    // side. It is one element in a portal, not a tooltip per item: it glides from one item to the
    // next, and the sidebar's own scrolling can never clip it.
    const [fly, setFly] = useState({ label: '', y: 0, x: 0, on: false, fresh: true });
    useEffect(() => {
        const nav = navRef.current;
        if (!nav || !collapsed) { setFly((f) => (f.on ? { ...f, on: false } : f)); return undefined; }
        const show = (e) => {
            const el = e.target.closest?.('.sb-item');
            if (!el || window.innerWidth < 768) return;
            const r = el.getBoundingClientRect();
            setFly((f) => ({ label: el.getAttribute('aria-label') || '', y: Math.round(r.top + r.height / 2), x: Math.round(r.right + 12), on: true, fresh: !f.on }));
        };
        const hide = (e) => {
            if (e?.relatedTarget?.closest?.('.sb-item')) return; // moving to the next item: stay, and glide
            setFly((f) => (f.on ? { ...f, on: false } : f));
        };
        nav.addEventListener('pointerover', show);
        nav.addEventListener('focusin', show);
        nav.addEventListener('pointerout', hide);
        nav.addEventListener('focusout', hide);
        nav.addEventListener('scroll', hide, { passive: true });
        return () => {
            nav.removeEventListener('pointerover', show);
            nav.removeEventListener('focusin', show);
            nav.removeEventListener('pointerout', hide);
            nav.removeEventListener('focusout', hide);
            nav.removeEventListener('scroll', hide);
        };
    }, [collapsed]);

    // Intro on sign-in: brand, then every entry, then the user card, slide/fade in top to
    // bottom. Plays once per sign-in (the flag is cleared at sign-out), never on a reload or
    // a route change.
    useEffect(() => {
        const aside = asideRef.current;
        if (!aside) return;
        let seen = false;
        try { seen = sessionStorage.getItem(INTRO_FLAG) === '1'; } catch { /* storage blocked */ }
        if (seen || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        try { sessionStorage.setItem(INTRO_FLAG, '1'); } catch { /* storage blocked */ }

        const parts = aside.querySelectorAll('.sb-brand, .sb-section, .sb-item, .sb-usercard');
        parts.forEach((el, i) => el.style.setProperty('--i', String(i)));
        aside.classList.add('sidebar-intro');
        // Deliberately not cleared on unmount: React's dev double-mount would otherwise cancel
        // the removal and leave the class on for good.
        window.setTimeout(() => aside.classList.remove('sidebar-intro'), 400 + parts.length * 55 + 500);
    }, []);

    // Which module are we in? Printing paths get the printing sidebar; everything
    // else gets the JCC sidebar. This keeps the two sections visually separate.
    // With the module off there are no printing routes to be on, so the printing section
    // of the sidebar never renders.
    const isPrinting = PRINTING_ENABLED
        && (location.pathname.startsWith('/job-') || location.pathname.startsWith('/print-'));
    // Printing capability comes from the module flags only. A JCC role — admin
    // included — does not imply it; an admin who needs these screens grants
    // themselves the flag in User Management.
    // Logistics has its own sidebar, like printing: everything under /logistics.
    const isLogistics = LOGISTICS_ENABLED && location.pathname.startsWith('/logistics');
    const logistics = getLogisticsAccess(user);
    const isOperator = Number(user?.is_printer_operator) === 1;
    const isPrintCoordinator = Number(user?.is_printer_coordinator) === 1;
    // Rates and cost annexures are finance-adjacent rather than an operational queue,
    // and the API (canViewRates) already answers an admin. Mirror that here so the
    // link isn't hidden from someone the server would serve. Deliberately narrower
    // than the coordinator queues, which stay on the module flag alone.
    // Operators reach it as well: they correct cost annexures against the card.
    const canViewRates = isPrintCoordinator || isOperator || user?.role === 'admin';
    // Matches REQUESTOR_ROLES on the server: managers and final approvers raise their
    // own printing work too, so they get My Printing Jobs / New Printing Job.
    const canRequestPrint = ['initiator', 'user', 'admin', 'manager', 'final_approver'].includes(user?.role);

    // One place to build an item, so every entry gets the same behaviour.
    const item = (to, icon, label) => (
        <NavItem key={to} to={to} icon={icon} label={label} active={isActive(to)} collapsed={collapsed} onNavigate={onNavigate} />
    );

    return (
        <aside
            ref={asideRef}
            className={`sb ${isOpen ? 'is-open' : 'is-collapsed'}`}
            aria-label="Main navigation"
        >
            <div className="sb-brand">
                <div className="sb-brand-row">
                    <div className="sb-brand-main">
                        <img src="/infloai-mark.svg" alt="InFloAI logo" className="sb-logo" />
                        <h2 className="sb-title">InFloAI</h2>
                    </div>
                    <button
                        type="button"
                        className="sb-collapse"
                        onClick={onToggle}
                        aria-label={isOpen ? 'Collapse sidebar' : 'Expand sidebar'}
                        title={isOpen ? 'Collapse sidebar' : 'Expand sidebar'}
                    >
                        {isOpen ? <PanelLeftClose size={17} aria-hidden="true" /> : <PanelLeftOpen size={17} aria-hidden="true" />}
                    </button>
                </div>
                {onOpenTeam && (
                    <button type="button" className="sb-dev" onClick={onOpenTeam}>
                        Developed by Development Team (D&amp;T)
                    </button>
                )}
            </div>

            <nav className="sb-nav" ref={navRef} aria-label="Pages">
                {/* The two pills belong to the bar, not to any item. */}
                <span className="glass-pill glass-pill--hover" ref={hoverPillRef} data-visible="0" aria-hidden="true" />
                <span className="glass-pill glass-pill--nav" ref={pillRef} data-visible="0" aria-hidden="true" />

                {item('/hub', Home, 'Home / Switch Module')}

                {isLogistics ? (
                    <>
                        <Section>Logistics</Section>
                        {item('/logistics', LayoutDashboard, 'Dashboard')}
                        {logistics.isStaff && item('/logistics/stock', Boxes, 'Stock Overview')}
                        {(logistics.canRequest || logistics.canApprove || logistics.isAuditor) && item('/logistics/requests', ClipboardList, 'Material Requests')}
                        {logistics.isStaff && item('/logistics/grn', PackagePlus, 'Goods Receipt (GRN)')}
                        {logistics.isManager && item('/logistics/dispatch/new', Truck, 'New Dispatch')}
                        {(logistics.isManager || logistics.isReceiver) && item('/logistics/receipts', ClipboardCheck, 'Receipt Confirmation')}
                        {item('/logistics/dispatches', Truck, logistics.isManager || logistics.isAuditor ? 'Dispatches' : 'Incoming & Returns')}
                        {(logistics.isManager || logistics.isReceiver) && item('/logistics/return/new', Undo2, 'Return Goods')}
                        {(logistics.isManager || logistics.isReceiver || logistics.isAuditor) && item('/logistics/discrepancies', TriangleAlert, 'Discrepancies')}
                        {logistics.isReceiver && !logistics.isManager && item('/logistics/my-stock', Warehouse, 'Site Stock')}
                        {logistics.isManager && item('/logistics/stock-in', PackagePlus, 'Stock In / Adjust')}
                        {logistics.isManager && item('/logistics/items', Package, 'Items')}
                        {logistics.isStaff && item('/logistics/locations', Warehouse, 'Locations')}
                        {logistics.isStaff && item('/logistics/ledger', ScrollText, 'Stock Ledger')}
                        {logistics.isStaff && item('/logistics/reports', BarChart3, 'Reports')}
                        {item('/logistics/notifications', Bell, 'Notifications')}
                    </>
                ) : isPrinting ? (
                    <>
                        <Section>Printing</Section>
                        {canRequestPrint && (
                            <>
                                {item('/job-history', Printer, 'My Printing Jobs')}
                                {item('/job-creation', PlusSquare, 'New Printing Job')}
                            </>
                        )}
                        {/* Sits directly under New Printing Job as requested, but gated on the
                            coordinator flag: rate cards and cross-department spend are not for
                            every requestor. */}
                        {canViewRates && item('/print-cost', Receipt, 'Printing Cost')}
                        {isPrintCoordinator && item('/print-coordinator', CheckSquare, 'Coordinator')}
                        {isPrintCoordinator && item('/print-history', History, 'Job History')}
                        {isPrintCoordinator && item('/print-reports', BarChart3, 'Reports')}
                        {isPrintCoordinator && item('/print-logs', Activity, 'Activity Log')}
                        {isOperator && item('/print-operator', Printer, 'Operator')}
                    </>
                ) : (
                    <>
                        {/* A buyer owns POs, not claims. Dropping them into the JCC section would
                            offer Assign Invoice, Create Request and the rest — none of which they
                            can use, and all of which the server would refuse. */}
                        {user?.role === 'buyer' ? (
                            <>
                                <Section>Purchasing</Section>
                                {item('/my-pos', ShoppingCart, 'My Purchase Orders')}
                            </>
                        ) : (
                            <>
                                <Section>JCC</Section>
                                {item('/', LayoutDashboard, 'Dashboard')}

                                {(user?.role === 'vendor' || user?.role === 'admin' || user?.role === 'initiator' || user?.role === 'user')
                                    && item('/upload', Upload, 'Assign Invoice')}

                                {['initiator', 'user', 'admin'].includes(user?.role)
                                    && item('/assigned-invoices', FileText, 'Assigned Invoices')}

                                {(user?.role === 'initiator' || user?.role === 'user' || user?.role === 'admin')
                                    && item('/create-voucher', PlusSquare, 'Create Request')}

                                {item('/voucher-history', History, 'Claim History')}
                                {item('/track-claims', Activity, 'Track Claims')}

                                {user?.role === 'admin' && ENABLE_ASSET_MODULE && (
                                    <>
                                        {item('/assets', Laptop, 'Asset Tracker')}
                                        {item('/return-tracker', RefreshCcw, 'Asset Management')}
                                    </>
                                )}

                                {['admin', 'manager', 'coordinator', 'final_approver', 'initiator', 'user'].includes(user?.role)
                                    && item('/monthly-vouchers', ReceiptText, 'Monthly Claims')}

                                {(user?.role === 'manager' || user?.role === 'final_approver')
                                    && item('/coordinator', CheckSquare, 'Pending Approvals')}

                                {user?.role === 'admin' && (
                                    <>
                                        <Section>Admin Section</Section>
                                        {item('/purchase-orders', ReceiptText, 'PO Management')}
                                        {item('/vendors', Building2, 'Vendor Management')}
                                        {item('/locations', MapPin, 'Location Management')}
                                        {item('/user-management', Users, 'User Management')}
                                        {ENABLE_FEEDBACK_MODULE && item('/admin-feedback', MessageSquareText, 'Feedback Inbox')}
                                        {SHOW_ADMIN_LOGS && item('/admin-logs', Activity, 'Admin Logs')}
                                    </>
                                )}
                            </>
                        )}
                    </>
                )}
            </nav>

            {/* SOP / Help link is hidden for now.
                It pointed at a single /sop page regardless of module, so opening it
                from Printing dropped the user into the JCC sidebar. To restore it,
                re-add an item here with module-aware targets — e.g. /sop for JCC and
                /printing-sop for Printing — using the same `isPrinting` check the
                nav above uses. The route and SOPPage component are left intact. */}

            <div className="sb-footer">
                <div className="sb-usercard">
                    <div className="sb-avatar" aria-hidden="true">{user?.name?.charAt(0)?.toUpperCase() || 'A'}</div>
                    <div className="sb-usertext">
                        <p className="sb-username">{user?.name || 'Admin'}</p>
                        <p className="sb-userrole">{(user?.role || 'Admin').replace('_', ' ')}</p>
                    </div>
                </div>
                <LogoutButton variant="glass" label="Sign Out" />
            </div>
            {collapsed && createPortal(
                <div
                    className="rail-fly"
                    data-on={fly.on ? '1' : '0'}
                    data-fresh={fly.fresh ? '1' : '0'}
                    aria-hidden="true"
                    style={{ transform: `translate3d(${fly.x}px, ${fly.y}px, 0) translateY(-50%)` }}
                >
                    {fly.label}
                </div>,
                document.body,
            )}
        </aside>
    );
};

export default Navbar;

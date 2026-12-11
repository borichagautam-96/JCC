import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Menu } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

// The phone navigation: a floating bar at the bottom with the four things people reach for most in
// the current module, plus "More" for the full menu. The page you are on rises out of the bar as
// a bubble, and the bar's edge curves around it (the "notch"); moving to another page, the bubble
// glides across.
//
// It does not keep its own list of pages. It reads the links the sidebar has ALREADY decided to
// show this person (the sidebar is in the page even while its drawer is closed), so a role never
// gets a shortcut to something it cannot open, and a new menu item needs no change here. What it
// adds is only the choice of which four to put first, per module (PRIORITY below).
//
// Visible below 768px only (see styles/navextras.css); above that the sidebar does this job.

const PRIORITY = {
    jcc: ['/', '/create-voucher', '/voucher-history', '/coordinator', '/track-claims', '/monthly-vouchers', '/assigned-invoices', '/upload'],
    printing: ['/job-history', '/job-creation', '/print-coordinator', '/print-operator', '/print-cost', '/print-reports'],
    logistics: ['/logistics', '/logistics/requests', '/logistics/receipts', '/logistics/dispatches', '/logistics/dispatch/new', '/logistics/grn', '/logistics/stock', '/logistics/discrepancies', '/logistics/return/new', '/logistics/my-stock', '/logistics/reports'],
};

// The sidebar's labels are written for a 260px column; four slots on a phone need shorter ones.
const SHORT = {
    'Dashboard': 'Home',
    'Create Request': 'Create',
    'Claim History': 'History',
    'Track Claims': 'Track',
    'Pending Approvals': 'Approvals',
    'Monthly Claims': 'Monthly',
    'Assigned Invoices': 'Assigned',
    'Assign Invoice': 'Assign',
    'My Printing Jobs': 'My jobs',
    'New Printing Job': 'New job',
    'Printing Cost': 'Cost',
    'Stock Overview': 'Stock',
    'Material Requests': 'Requests',
    'Receipt Confirmation': 'Receipts',
    'Goods Receipt (GRN)': 'GRN',
    'Discrepancies': 'Issues',
    'Stock Ledger': 'Ledger',
    'New Dispatch': 'Dispatch',
    'Stock In / Adjust': 'Stock in',
    'Return Goods': 'Returns',
    'Incoming & Returns': 'Incoming',
    'Site Stock': 'My stock',
    'My Purchase Orders': 'My POs',
};

const moduleOf = (pathname) => {
    if (pathname.startsWith('/logistics')) return 'logistics';
    if (pathname.startsWith('/job-') || pathname.startsWith('/print-')) return 'printing';
    return 'jcc';
};

// Slots in the bar: pages + More. A phone fits four pages; the wider floating layout on desktop fits six.
const slotsFor = (floating) => (floating ? 7 : 5);

const MobileDock = ({ onMore, floating = false, pos = 'bottom' }) => {
    const SLOTS = slotsFor(floating);
    const { pathname } = useLocation();
    const { user } = useAuth();
    const [items, setItems] = useState([]);

    // Read the sidebar's links after each navigation / sign-in (it renders in the same commit).
    useEffect(() => {
        const links = Array.from(document.querySelectorAll('.sb-nav a.sb-item'))
            .map((a) => ({
                to: a.getAttribute('href') || '/',
                label: a.getAttribute('aria-label') || a.textContent.trim(),
                icon: a.querySelector('.sb-icon')?.innerHTML || '',
            }))
            .filter((l) => l.to !== '/hub');
        const picked = [];
        PRIORITY[moduleOf(pathname)].forEach((to) => {
            const found = links.find((l) => l.to === to);
            if (found && picked.length < SLOTS - 1) picked.push(found);
        });
        links.forEach((l) => { if (picked.length < SLOTS - 1 && !picked.includes(l)) picked.push(l); });
        // On a page that is not one of the four (say Reports), take over the last slot so the bar
        // still shows where you are: the bubble is always on something.
        const here = links.find((l) => l.to === pathname);
        if (here && !picked.includes(here) && picked.length === SLOTS - 1) picked[picked.length - 1] = here;
        setItems(picked);
    }, [pathname, user?.id, user?.role, SLOTS]);

    if (items.length === 0) return null;

    const active = items.findIndex((i) => i.to === pathname);
    const slots = items.length + 1;
    // Where the bubble and the notch sit: the middle of the active slot.
    const x = active >= 0 ? `${((active + 0.5) / slots) * 100}%` : '-80px';

    return (
        <nav className="md-dock" data-pos={floating ? pos : 'bottom'} aria-label="Quick navigation" style={{ '--nx': x, '--slots': slots }}>
            <span className="md-shadow" aria-hidden="true" />
            <span className="md-bar" aria-hidden="true" />
            <span className={`md-bubble${active < 0 ? ' is-off' : ''}`} aria-hidden="true">
                {/* Re-created for each page, so its animations (stretch, icon spin, landing ring) replay. */}
                <span key={`fx-${active}`} className="md-bubble-fx">
                    <span className="md-bubble-icon" dangerouslySetInnerHTML={{ __html: active >= 0 ? items[active].icon : '' }} />
                    <span className="md-ring" />
                </span>
            </span>
            <ul className="md-items">
                {items.map((it, i) => (
                    <li key={it.to} className="md-slot">
                        <Link
                            to={it.to}
                            className={`md-item${i === active ? ' is-active' : ''}`}
                            aria-label={it.label}
                            aria-current={i === active ? 'page' : undefined}
                        >
                            <span className="md-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: it.icon }} />
                            <span className="md-label">{SHORT[it.label] || it.label}</span>
                        </Link>
                    </li>
                ))}
                <li className="md-slot">
                    <button type="button" className="md-item" onClick={onMore} aria-label="More: open the full menu">
                        <span className="md-icon" aria-hidden="true"><Menu size={20} strokeWidth={2} /></span>
                        <span className="md-label">More</span>
                    </button>
                </li>
            </ul>
        </nav>
    );
};

export default MobileDock;

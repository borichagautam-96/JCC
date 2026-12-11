import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { MessageSquarePlus, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import Navbar from './Navbar';
import NotificationBell from './NotificationBell';
import TeamModal from './TeamModal';
import GlobalSearch from './GlobalSearch';
import ThemeToggle from './ThemeToggle';
import { recordRecentPage } from '../utils/recentPages';
import DxBackdrop from './DxBackdrop';
import MobileDock from './MobileDock';
import NavStyleSwitch from './NavStyleSwitch';
import { useModalBehaviour } from '../utils/useModalBehaviour';
import { prefersReducedMotion } from '../utils/depthFx';

// Routes where the full app shell (sidebar, header, notifications) should NOT be rendered
// even if the user is authenticated. This prevents API calls that can cause redirect loops
// for users who haven't yet completed their profile.
// '/login' is here for a reason beyond "no sidebar on the sign-in page": the instant a session is
// committed the user exists while the route is still /login, for the one render before the
// router sends them on. Without this the whole shell (sidebar and all) would flash on screen
// between the sign-in fade-out and the hub, and its one-time intro would be used up unseen.
const SHELL_BYPASS_ROUTES = new Set(['/complete-profile', '/hub', '/login']);

const SHOW_ADMIN_LOGS = import.meta.env.VITE_SHOW_ADMIN_LOGS === 'true';
const ENABLE_FEEDBACK_MODULE = import.meta.env.VITE_ENABLE_FEEDBACK === 'true';

// Exported so the Feedback form can name the page a report is about.
export const pageTitleMap = {
  '/': 'Dashboard',
  '/upload': 'Assign Invoice',
  '/assigned-invoices': 'Assigned Invoices',
  '/create-voucher': 'Create Request',
  '/voucher-history': 'Claim History',
  '/my-pos': 'My Purchase Orders',
  '/job-creation': 'Create Printing Job',
  '/job-edit': 'Edit Printing Request',
  '/job-history': 'My Printing Jobs',
  '/print-coordinator': 'Printing Coordinator',
  '/print-operator': 'Printer Operator',
  '/print-cost': 'Printing Cost',
  '/print-reports': 'Printing Reports',
  '/print-history': 'Job History',
  '/print-logs': 'Printing Activity Log',
  '/logistics': 'Logistics Dashboard',
  '/logistics/stock': 'Logistics — Stock Overview',
  '/logistics/requests': 'Material Requests',
  '/logistics/grn': 'Goods Receipt (GRN)',
  '/logistics/receipts': 'Receipt Confirmation',
  '/logistics/discrepancies': 'Discrepancies',
  '/logistics/ledger': 'Stock Ledger',
  '/logistics/notifications': 'Logistics Notifications',
  '/logistics/locations': 'Logistics Locations',
  '/logistics/dispatch/new': 'New Dispatch',
  '/logistics/dispatches': 'Dispatches',
  '/logistics/stock-in': 'Stock In / Adjust',
  '/logistics/items': 'Logistics Items',
  '/logistics/return/new': 'Return Goods',
  '/logistics/reports': 'Logistics Reports',
  '/logistics/my-stock': 'Site Stock',
  '/track-claims': 'Track Claims',
  '/assets': 'Asset Tracker',
  '/return-tracker': 'Asset Management',
  '/coordinator': 'Pending Approvals',
  '/purchase-orders': 'PO Management',
  '/vendors': 'Vendor Management',
  '/locations': 'Location Management',
  '/feedback': 'Feedback',
  '/admin-feedback': 'Feedback Inbox',
  '/user-management': 'User Management',
  '/admin-logs': 'Admin Logs',
  '/customers': 'Customers',
  '/projects': 'Projects',
  '/letters/incoming': 'Incoming Letters',
  '/letters/templates': 'Letter Templates',
  '/sop': 'Help & SOP',
};

const resolvePageTitle = (pathname) => {
  if (!SHOW_ADMIN_LOGS && pathname === '/admin-logs') return 'Dashboard';
  if (!ENABLE_FEEDBACK_MODULE && (pathname === '/feedback' || pathname === '/admin-feedback')) return 'Dashboard';
  if (pageTitleMap[pathname]) return pageTitleMap[pathname];
  if (pathname.startsWith('/letters/incoming/')) return 'Letter Detail';
  // /job-edit/:jobId carries an id, so the exact-match table above never hits it.
  if (pathname.startsWith('/job-edit/')) return 'Edit Printing Request';
  if (pathname.startsWith('/logistics/transfers/')) return 'Transfer';
  return 'InFloAI';
};

const AppShell = ({ user, children }) => {
  const location = useLocation();
  // Scroll lock, focus handling and Escape-to-close for every modal on every page.
  useModalBehaviour();
  // Remember where you have been, for the hub's "continue where you left off" row.
  React.useEffect(() => {
    if (SHELL_BYPASS_ROUTES.has(location.pathname)) return;
    const title = resolvePageTitle(location.pathname);
    if (title && title !== 'InFloAI') recordRecentPage(location.pathname, title);
  }, [location.pathname]);
  // On desktop the sidebar is either expanded (260px) or a 74px icon rail; on a phone it is a
  // drawer that starts closed. Wide screens start expanded, narrower laptops start as the
  // rail (so wide tables are not squeezed), and whatever the user chooses is remembered.
  const isMobileWidth = () => typeof window !== 'undefined' && window.innerWidth < 768;
  const [isSidebarOpen, setIsSidebarOpen] = React.useState(() => {
    // A saved "open" from desktop must never greet a phone with the drawer covering the page.
    if (isMobileWidth()) return false;
    try {
      const saved = localStorage.getItem('sidebar_open');
      if (saved !== null) return saved === 'true';
    } catch { /* storage unavailable — fall through to the width rule */ }
    return typeof window === 'undefined' ? true : window.innerWidth >= 1440;
  });

  React.useEffect(() => {
    // Only the desktop choice is worth remembering; opening the drawer on a phone is not it.
    if (isMobileWidth()) return;
    try { localStorage.setItem('sidebar_open', String(isSidebarOpen)); } catch { /* ignore */ }
  }, [isSidebarOpen]);

  // Layout: 'sidebar' (full menu), 'rail' (icons; names grow on hover) and 'floating' (a floating
  // bar of the main pages; the sidebar becomes a drawer opened from "More"). The first two are the
  // sidebar's open/closed state; floating is its own flag, remembered on this device.
  const [navFloating, setNavFloating] = React.useState(() => {
    try { return localStorage.getItem('nav_floating') === 'true'; } catch { return false; }
  });
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  // Where the floating bar sits on desktop: top (under the header), left, right or bottom.
  const [dockPos, setDockPos] = React.useState(() => {
    try { const v = localStorage.getItem('nav_dock_pos'); if (['top', 'left', 'right', 'bottom'].includes(v)) return v; } catch { /* ignore */ }
    return 'top';
  });
  React.useEffect(() => {
    try { localStorage.setItem('nav_dock_pos', dockPos); } catch { /* ignore */ }
  }, [dockPos]);
  React.useEffect(() => {
    try { localStorage.setItem('nav_floating', String(navFloating)); } catch { /* ignore */ }
    if (!navFloating) setDrawerOpen(false);
  }, [navFloating]);
  const navIsOpen = navFloating ? drawerOpen : isSidebarOpen;
  const navMode = navFloating ? 'floating' : (isSidebarOpen ? 'sidebar' : 'rail');
  const changeNavMode = (mode) => {
    if (mode === 'floating') { setNavFloating(true); return; }
    setNavFloating(false);
    setIsSidebarOpen(mode === 'sidebar');
  };

  const toggleSidebar = React.useCallback(
    () => (navFloating ? setDrawerOpen((prev) => !prev) : setIsSidebarOpen((prev) => !prev)),
    [navFloating],
  );
  const closeDrawerOnPhone = React.useCallback(() => {
    if (navFloating) setDrawerOpen(false);
    else if (isMobileWidth()) setIsSidebarOpen(false);
  }, [navFloating]);

  // Floating layout: Escape closes the drawer.
  React.useEffect(() => {
    if (!navFloating || !drawerOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.dx-sel-pop, .dp-pop, .lg-dialog-overlay, .app-modal-backdrop')) setDrawerOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navFloating, drawerOpen]);

  // Page EXIT. Clicking an in-app link first fades the current page out (130ms), then the SAME click is
  // replayed so the link behaves exactly as it always did (router state, onClick handlers and all).
  // Skipped for: modifier/middle clicks, new-tab and download links, other origins, the page you are
  // already on, and reduced motion. A safety timer drops the fade if navigation never happens.
  React.useEffect(() => {
    let replaying = null;
    const onClick = (e) => {
      if (replaying && e.target.closest?.('a[href]') === replaying) { replaying = null; return; }
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest?.('a[href]');
      if (!a || a.target || a.hasAttribute('download') || a.getAttribute('aria-disabled') === 'true') return;
      let url;
      try { url = new URL(a.href, window.location.href); } catch { return; }
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      const el = routeRef.current;
      if (!el || prefersReducedMotion() || typeof el.animate !== 'function' || exitRef.current) return;
      e.preventDefault();
      const run = el.animate(
        [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-6px)' }],
        { duration: 130, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' },
      );
      exitRef.current = run;
      const rescue = window.setTimeout(() => { if (exitRef.current === run) { run.cancel(); exitRef.current = null; } }, 900);
      run.onfinish = () => {
        window.clearTimeout(rescue);
        replaying = a;
        a.click();
        // If the page did not change (a redirect back, a guard), do not leave it faded out.
        window.setTimeout(() => { if (exitRef.current === run) { run.cancel(); exitRef.current = null; } }, 1200);
      };
      run.oncancel = () => window.clearTimeout(rescue);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  // Ctrl/Cmd + B toggles the sidebar. Ignored while typing: in a text field it is a
  // formatting shortcut, and the sidebar should never move under someone mid-sentence.
  React.useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'b') return;
      const t = e.target;
      const typing = t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
      if (typing) return;
      e.preventDefault();
      toggleSidebar();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleSidebar]);
  const [isTeamOpen, setIsTeamOpen] = React.useState(false);

  // One short fade-and-rise for every page change. Pages that carry `.page-shell` already do
  // this themselves (depth.css), so those are skipped rather than animated twice. It runs on
  // the wrapper with the Web Animations API: nothing is re-mounted, no React state changes, and
  // it leaves no transform behind afterwards (a leftover one would trap position: fixed modals).
  const routeRef = React.useRef(null);
  const prevPathRef = React.useRef(null);
  const exitRef = React.useRef(null);   // the page-exit animation in flight, if any
  React.useLayoutEffect(() => {
    // The new page is in: drop the exit's held "invisible" state before anything else.
    if (exitRef.current) { exitRef.current.cancel(); exitRef.current = null; }
    const prev = prevPathRef.current;
    prevPathRef.current = location.pathname;
    const el = routeRef.current;
    if (!el || prev === null || prev === location.pathname || SHELL_BYPASS_ROUTES.has(prev)) return undefined;
    if (prefersReducedMotion() || typeof el.animate !== 'function') return undefined;
    if (el.querySelector('.page-shell')) return undefined;
    const run = el.animate(
      [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
      { duration: 360, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
    return () => run.cancel();
  }, [location.pathname]);

  const globalFooter = (
    <footer className="">
      
    </footer>
  );

  if (!user || SHELL_BYPASS_ROUTES.has(location.pathname)) {
    return (
      <div className="app-global-layout">
        <div className="app-global-content">{children}</div>
        {globalFooter}
      </div>
    );
  }

  return (
    <div
      className={`app-global-layout dx-shell min-h-screen bg-slate-50 text-slate-900${navFloating ? ` nav-floating nav-pos-${dockPos}` : ''}`}
      style={{ '--sb-w': navFloating ? '0px' : (isSidebarOpen ? '260px' : '74px') }}
    >
      <Navbar
        isOpen={navIsOpen}
        onToggle={toggleSidebar}
        onOpenTeam={() => setIsTeamOpen(true)}
        onNavigate={closeDrawerOnPhone}
      />
      {/* Phones only (see .sb-scrim): tapping outside the drawer closes it. */}
      {navIsOpen && <div className={`sb-scrim${navFloating ? ' is-floating' : ''}`} onClick={closeDrawerOnPhone} aria-hidden="true" />}
      {/* The floating bar of the module's main pages + More: always on a phone, and on desktop in the
          'floating' layout (CSS decides; see styles/navextras.css). */}
      <MobileDock floating={navFloating} pos={dockPos} onMore={() => (navFloating ? setDrawerOpen(true) : setIsSidebarOpen(true))} />

      <div className="app-global-content">
        <header className="app-navbar">
          <div className="navbar-left">
            <button
              type="button"
              onClick={toggleSidebar}
              className="nav-glass-btn"
              style={{ width: 38, padding: 0 }}
              aria-label={navFloating ? (drawerOpen ? 'Close menu' : 'Open menu') : (isSidebarOpen ? 'Collapse sidebar' : 'Expand sidebar')}
              aria-expanded={navIsOpen}
              title={navFloating ? 'Open the full menu (Ctrl+B)' : 'Toggle sidebar (Ctrl+B)'}
            >
              {navIsOpen ? <PanelLeftClose size={18} aria-hidden="true" /> : <PanelLeftOpen size={18} aria-hidden="true" />}
            </button>
            <h1 className="navbar-title">{resolvePageTitle(location.pathname)}</h1>
          </div>
          <div className="navbar-right">
            <NavStyleSwitch mode={navMode} onChange={changeNavMode} dockPos={dockPos} onDockPos={setDockPos} />
            {/* The theme switch is the first thing on the right. */}
            <ThemeToggle />
            <GlobalSearch />
            {ENABLE_FEEDBACK_MODULE && (
              <Link
                to="/feedback"
                state={{ sourcePath: location.pathname }}
                className="nav-glass-btn"
                aria-label="Feedback"
              >
                <MessageSquarePlus size={16} aria-hidden="true" />
                <span className="hidden md:inline">Feedback</span>
              </Link>
            )}
            <NotificationBell />
          </div>
        </header>

        {/* Every screen inside the shell (JCC, Printing, Logistics, admin) carries the depth/glass
            treatment: aurora + pointer-lit grid behind the content, glass panels, raised
            buttons. It is purely CSS-scoped to .dx-page, so the Hub, Login and Complete-profile
            screens (which render without the shell) are handled on their own. */}
        <main className="min-h-[calc(100vh-4rem)] dx-page">
          <DxBackdrop />
          <div ref={routeRef} className="dx-route">{children}</div>
        </main>
      </div>

      {globalFooter}

      <TeamModal isOpen={isTeamOpen} onClose={() => setIsTeamOpen(false)} />
    </div>
  );
};

export default AppShell;

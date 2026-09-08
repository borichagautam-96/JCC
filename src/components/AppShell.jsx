import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { MessageSquarePlus } from 'lucide-react';
import Navbar from './Navbar';
import NotificationBell from './NotificationBell';
import TeamModal from './TeamModal';
import GlobalSearch from './GlobalSearch';
import ThemeToggle from './ThemeToggle';

// Routes where the full app shell (sidebar, header, notifications) should NOT be rendered
// even if the user is authenticated. This prevents API calls that can cause redirect loops
// for users who haven't yet completed their profile.
const SHELL_BYPASS_ROUTES = new Set(['/complete-profile', '/hub']);

const SHOW_ADMIN_LOGS = import.meta.env.VITE_SHOW_ADMIN_LOGS === 'true';
const ENABLE_FEEDBACK_MODULE = import.meta.env.VITE_ENABLE_FEEDBACK === 'true';

const pageTitleMap = {
  '/': 'Dashboard',
  '/upload': 'Upload Invoice',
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
  return 'InFloAI';
};

const AppShell = ({ user, children }) => {
  const location = useLocation();
  // The sidebar is a fixed 18rem. On a 1280px laptop that is 22% of the screen
  // gone before any content is drawn, which is what pushes wide tables into
  // clipping. Start collapsed on narrow screens, and remember whatever the user
  // chooses so the decision is theirs from then on.
  const [isSidebarOpen, setIsSidebarOpen] = React.useState(() => {
    try {
      const saved = localStorage.getItem('sidebar_open');
      if (saved !== null) return saved === 'true';
    } catch { /* storage unavailable — fall through to the width rule */ }
    return typeof window === 'undefined' ? true : window.innerWidth >= 1440;
  });

  React.useEffect(() => {
    try { localStorage.setItem('sidebar_open', String(isSidebarOpen)); } catch { /* ignore */ }
  }, [isSidebarOpen]);
  const [isTeamOpen, setIsTeamOpen] = React.useState(false);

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
    <div className="app-global-layout min-h-screen bg-slate-50 text-slate-900">
      <Navbar isOpen={isSidebarOpen} onOpenTeam={() => setIsTeamOpen(true)} />

      <div className={`app-global-content ${isSidebarOpen ? 'md:ml-72' : 'md:ml-0'}`}>
        <header className="lg-glass-bar sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200 bg-white px-4 md:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setIsSidebarOpen((prev) => !prev)}
              className={`hamburger-btn ${isSidebarOpen ? 'is-active' : ''}`}
              aria-label="Toggle sidebar"
              aria-expanded={isSidebarOpen}
            >
              <span className="hamburger-box" aria-hidden="true">
                <span className="hamburger-bar"></span>
                <span className="hamburger-bar"></span>
                <span className="hamburger-bar"></span>
              </span>
            </button>
            <div>
              <h1 className="m-0 text-base font-semibold text-slate-900 md:text-lg">
                {resolvePageTitle(location.pathname)}
              </h1>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <GlobalSearch />
            {ENABLE_FEEDBACK_MODULE && (
              <Link
                to="/feedback"
                state={{ sourcePath: location.pathname }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                <MessageSquarePlus size={16} />
                <span className="hidden md:inline">Feedback</span>
              </Link>
            )}
            <ThemeToggle />
            <NotificationBell />
          </div>
        </header>

        <main className="min-h-[calc(100vh-4rem)]">{children}</main>
      </div>

      {globalFooter}

      <TeamModal isOpen={isTeamOpen} onClose={() => setIsTeamOpen(false)} />
    </div>
  );
};

export default AppShell;

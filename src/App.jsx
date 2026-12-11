import React, { useEffect, useRef } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth, getDeviceId } from './contexts/AuthContext';
import { DialogProvider } from './components/DialogProvider';
import LoginPage from './pages/LoginPage';
import VendorUploadPage from './pages/VendorUploadPage';
import CoordinatorPage from './pages/CoordinatorPage';
import DashboardPage from './pages/DashboardPage';
import BuyerPortalPage from './pages/BuyerPortalPage';
import VoucherRequestPage from './pages/VoucherRequestPage';
import VoucherHistoryPage from './pages/VoucherHistoryPage';
import JobCreationPage from './pages/JobCreationPage';
import JobHistoryPage from './pages/JobHistoryPage';
import PrintCoordinatorPage from './pages/PrintCoordinatorPage';
import PrintOperatorPage from './pages/PrintOperatorPage';
import PrintReportsPage from './pages/PrintReportsPage';
import PrintJobHistoryPage from './pages/PrintJobHistoryPage';
import PrintLogsPage from './pages/PrintLogsPage';
import LocationManagementPage from './pages/LocationManagementPage';
import HubPage from './pages/HubPage';
import TrackClaimsPage from './pages/TrackClaimsPage';
import UserManagementPage from './pages/UserManagementPage';
import CompleteProfilePage from './pages/CompleteProfilePage';
import CustomerManagementPage from './pages/CustomerManagementPage';
import AssignedInvoicesPage from './pages/AssignedInvoicesPage';
import ProjectManagementPage from './pages/ProjectManagementPage';
import IncomingLettersPage from './pages/IncomingLettersPage';
import LetterDetailPage from './pages/LetterDetailPage';

import LetterTemplatesPage from './pages/LetterTemplatesPage';
import PurchaseOrderPage from './pages/PurchaseOrderPage';
import VendorManagementPage from './pages/VendorManagementPage';
import AssetTrackerPage from './pages/AssetTrackerPage';
import ReturnTrackerPage from './pages/ReturnTrackerPage';
import MonthlyVoucherTrackingPage from './pages/MonthlyVoucherTrackingPage';
import AdminLogsPage from './pages/AdminLogsPage';
import FeedbackPage from './pages/FeedbackPage';
import AdminFeedbackPage from './pages/AdminFeedbackPage';
import SOPPage from './pages/SOPPage';
import ApprovalLinkPage from './pages/ApprovalLinkPage';
import PrintingCostPage from './pages/PrintingCostPage';
import LogisticsDashboardPage from './pages/LogisticsDashboardPage';
import LogisticsItemsPage from './pages/LogisticsItemsPage';
import LogisticsStockInPage from './pages/LogisticsStockInPage';
import LogisticsDispatchPage from './pages/LogisticsDispatchPage';
import LogisticsDispatchHistoryPage from './pages/LogisticsDispatchHistoryPage';
import LogisticsReportsPage from './pages/LogisticsReportsPage';
import LogisticsSiteStockPage from './pages/LogisticsSiteStockPage';
import LogisticsHomePage from './pages/LogisticsHomePage';
import LogisticsTransferPage from './pages/LogisticsTransferPage';
import LogisticsRequestsPage from './pages/LogisticsRequestsPage';
import LogisticsGrnPage from './pages/LogisticsGrnPage';
import LogisticsReceiptsPage from './pages/LogisticsReceiptsPage';
import LogisticsDiscrepanciesPage from './pages/LogisticsDiscrepanciesPage';
import LogisticsLedgerPage from './pages/LogisticsLedgerPage';
import LogisticsNotificationsPage from './pages/LogisticsNotificationsPage';
import LogisticsLocationsPage from './pages/LogisticsLocationsPage';
import LogisticsAckPage from './pages/LogisticsAckPage';

import AppShell from './components/AppShell';

const SHOW_ADMIN_LOGS = import.meta.env.VITE_SHOW_ADMIN_LOGS === 'true';
const ENABLE_ASSET_MODULE = import.meta.env.VITE_ENABLE_ASSET_MODULE === 'true';
const ENABLE_FEEDBACK_MODULE = import.meta.env.VITE_ENABLE_FEEDBACK === 'true';
// The printing module ships with the code but stays off until a deployment enables it,
// so the JCC side can go live on its own. Off by default: a server that forgets the
// variable hides the module rather than exposing one that is not in service yet.
const PRINTING_ENABLED = import.meta.env.VITE_ENABLE_PRINTING === 'true';
// Logistics follows the same rule: the routes do not exist unless the build enables it.
const LOGISTICS_ENABLED = import.meta.env.VITE_ENABLE_LOGISTICS === 'true';
const LG_SITE = ['is_logistics_manager', 'is_logistics_receiver'];
const LG_ALL_ROLES = ['approver', 'auditor', 'requester'];

const ProtectedRoute = ({ children, allowedRoles, requireFlag, requireAnyFlag, allowAdmin = false, allowRoles, orLogisticsRoles }) => {
    const { user, loading } = useAuth();
    const location = useLocation();

    if (loading) {
        return (
            <div className="flex items-center justify-center" style={{ minHeight: '100vh' }}>
                <div className="spinner"></div>
            </div>
        );
    }

    if (!user) {
        return <Navigate to="/login" />;
    }

    const isCompleteProfilePage = location.pathname === '/complete-profile';
    const isProfileCompleted = Number(user?.profile_completed ?? 0) === 1;

    if (!isProfileCompleted && !isCompleteProfilePage) {
        return <Navigate to="/complete-profile" replace />;
    }

    if (isCompleteProfilePage && isProfileCompleted) {
        return <Navigate to="/hub" replace />;
    }

    if (allowedRoles && !allowedRoles.includes(user.role)) {
        return <Navigate to="/" />;
    }

    // Printing-module screens are gated on the module flag, not the JCC role.
    // Hiding a sidebar link is not access control — without this, any signed-in
    // user could reach /print-coordinator by typing the URL.
    // `allowAdmin` is for screens the API already serves to an admin — the rate master
    // and cost annexures. Without it the flag check locks an admin out of a page the
    // server would happily return, which is a dead end rather than a policy.
    // Operational queues (Coordinator, Operator) deliberately do NOT set it: those
    // belong to whoever holds the module flag, admin or not.
    // requireAnyFlag: the screen belongs to more than one printing role — costing is
    // read and corrected by coordinators and operators alike.
    // allowRoles: a JCC role the API serves a NARROWER slice of the same screen to —
    // a manager reaches the cost register but only sees their own team's jobs. The
    // server enforces the narrowing; this only stops the router bouncing them first.
    const anyFlagOk = !requireAnyFlag || requireAnyFlag.some((f) => Number(user?.[f]) === 1);
    const roleOk = Array.isArray(allowRoles)
        && allowRoles.map((r) => String(r).toLowerCase()).includes(String(user.role || '').toLowerCase());
    // Logistics has extra roles (approver, auditor, requester) that are not numeric flags.
    const logisticsRoleOk = Array.isArray(orLogisticsRoles)
        && String(user?.logistics_roles || '').split(',').some((r) => orLogisticsRoles.includes(r.trim().toLowerCase()));
    const flagOk = ((!requireFlag || Number(user?.[requireFlag]) === 1) && anyFlagOk)
        || (allowAdmin && user.role === 'admin')
        || roleOk
        || logisticsRoleOk;
    if (!flagOk) {
        return <Navigate to="/hub" replace />;
    }

    return children;
};

const AppContent = () => {
    const { user, getToken } = useAuth();
    const location = useLocation();
    const screenStartRef = useRef(Date.now());
    const prevPathRef = useRef(location.pathname);

    useEffect(() => {
        if (!user) return;
        if (Number(user?.profile_completed ?? 1) !== 1) return;

        const token = getToken();
        if (!token) return;

        const logActivity = async (payload) => {
            try {
                await fetch('/api/users/activity', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${token}`,
                        'X-Device-ID': getDeviceId(),
                    },
                    body: JSON.stringify(payload),
                });
            } catch (error) {
                console.warn('Failed to log user activity:', error);
            }
        };

        const now = Date.now();
        const prevPath = prevPathRef.current;
        const spentMs = Math.max(0, now - screenStartRef.current);

        if (prevPath && prevPath !== location.pathname) {
            logActivity({
                eventName: 'screen.exit',
                module: 'frontend',
                screen: prevPath,
                durationMs: spentMs,
                metadata: { nextScreen: location.pathname },
            });
        }

        logActivity({
            eventName: 'screen.view',
            module: 'frontend',
            screen: location.pathname,
            metadata: { fromScreen: prevPath },
        });

        prevPathRef.current = location.pathname;
        screenStartRef.current = now;
    }, [location.pathname, user, getToken]);

    useEffect(() => {
        if (!user) return undefined;
        if (Number(user?.profile_completed ?? 1) !== 1) return undefined;
        const token = getToken();
        if (!token) return undefined;

        const handleBeforeUnload = () => {
            const spentMs = Math.max(0, Date.now() - screenStartRef.current);
            fetch('/api/users/activity', {
                method: 'POST',
                keepalive: true,
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                    'X-Device-ID': getDeviceId(),
                },
                body: JSON.stringify({
                    eventName: 'screen.exit',
                    module: 'frontend',
                    screen: prevPathRef.current,
                    durationMs: spentMs,
                    metadata: { reason: 'beforeunload' },
                }),
            }).catch(() => {});
        };

        globalThis.addEventListener('beforeunload', handleBeforeUnload);
        return () => globalThis.removeEventListener('beforeunload', handleBeforeUnload);
    }, [user, getToken]);

    return (
        <AppShell user={user}>
                    <Routes>
                        <Route
                            path="/login"
                            element={user ? <Navigate to={Number(user?.profile_completed ?? 0) === 1 ? "/hub" : "/complete-profile"} replace /> : <LoginPage />}
                        />

                        {/* One-click approval from an email. Public on purpose: the signed
                            token in the URL is the credential, and the approver is usually
                            coming straight from their mail client with no portal session. */}
                        <Route path="/approve/:token" element={<ApprovalLinkPage />} />
                        {/* External recipients confirm a delivery here without an account. */}
                        {LOGISTICS_ENABLED && <Route path="/ack/:token" element={<LogisticsAckPage />} />}

                        <Route
                            path="/complete-profile"
                            element={
                                <ProtectedRoute>
                                    <CompleteProfilePage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/hub"
                            element={
                                <ProtectedRoute>
                                    <HubPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/"
                            element={
                                <ProtectedRoute>
                                    <DashboardPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/upload"
                            element={
                                <ProtectedRoute allowedRoles={['initiator', 'user', 'admin']}>
                                    <VendorUploadPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/coordinator"
                            element={
                                <ProtectedRoute allowedRoles={['manager', 'admin', 'final_approver']}>
                                    <CoordinatorPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/assigned-invoices"
                            element={
                                <ProtectedRoute allowedRoles={['initiator', 'user', 'admin']}>
                                    <AssignedInvoicesPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/voucher"
                            element={
                                <ProtectedRoute allowedRoles={['initiator', 'user', 'admin']}>
                                    <VoucherRequestPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/create-voucher"
                            element={
                                <ProtectedRoute allowedRoles={['initiator', 'user', 'admin']}>
                                    <VoucherRequestPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/voucher-history"
                            element={
                                <ProtectedRoute>
                                    <VoucherHistoryPage />
                                </ProtectedRoute>
                            }
                        />

                        {PRINTING_ENABLED && (
                          <>
                        <Route
                            path="/job-creation"
                            element={
                                <ProtectedRoute allowedRoles={['initiator', 'user', 'admin', 'manager', 'final_approver']}>
                                    <JobCreationPage />
                                </ProtectedRoute>
                            }
                        />

                        {/* Correcting a returned or recalled request. Same component —
                            the fields and validation are identical — but its own URL, so
                            the address bar and page title say "edit" rather than
                            "job-creation / Create Printing Job", which read like the
                            request was about to be raised a second time. */}
                        <Route
                            path="/job-edit/:jobId"
                            element={
                                <ProtectedRoute allowedRoles={['initiator', 'user', 'admin', 'manager', 'final_approver']}>
                                    <JobCreationPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/job-history"
                            element={
                                <ProtectedRoute allowedRoles={['initiator', 'user', 'admin', 'manager', 'final_approver']}>
                                    <JobHistoryPage />
                                </ProtectedRoute>
                            }
                        />

                        {/* Printing screens are gated on the module flags (is_printer_coordinator /
                            is_printer_operator), not the JCC role. The guard is here as well as on
                            the server: hiding a sidebar link never stopped anyone typing the URL. */}
                        <Route
                            path="/print-coordinator"
                            element={
                                <ProtectedRoute requireFlag="is_printer_coordinator">
                                    <PrintCoordinatorPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/print-operator"
                            element={
                                <ProtectedRoute requireFlag="is_printer_operator">
                                    <PrintOperatorPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/print-cost"
                            element={
                                <ProtectedRoute requireAnyFlag={['is_printer_coordinator', 'is_printer_operator']}
                                                allowAdmin allowRoles={['manager']}>
                                    <PrintingCostPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/print-history"
                            element={
                                <ProtectedRoute requireFlag="is_printer_coordinator">
                                    <PrintJobHistoryPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/print-reports"
                            element={
                                <ProtectedRoute requireFlag="is_printer_coordinator">
                                    <PrintReportsPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/print-logs"
                            element={
                                <ProtectedRoute requireFlag="is_printer_coordinator">
                                    <PrintLogsPage />
                                </ProtectedRoute>
                            }
                        />
                          </>
                        )}

                        {/* Logistics. Each screen lists who may open it; the server enforces the same rules.
                            manager (or admin) · receiver (a site storekeeper) · approver · auditor · requester. */}
                        {LOGISTICS_ENABLED && (
                            <>
                                <Route path="/logistics" element={
                                    <ProtectedRoute requireAnyFlag={LG_SITE} orLogisticsRoles={LG_ALL_ROLES} allowAdmin>
                                        <LogisticsHomePage />
                                    </ProtectedRoute>
                                } />
                                <Route path="/logistics/stock" element={
                                    <ProtectedRoute requireFlag="is_logistics_manager" orLogisticsRoles={['auditor']} allowAdmin>
                                        <LogisticsDashboardPage />
                                    </ProtectedRoute>
                                } />
                                <Route path="/logistics/items" element={
                                    <ProtectedRoute requireFlag="is_logistics_manager" allowAdmin>
                                        <LogisticsItemsPage />
                                    </ProtectedRoute>
                                } />
                                <Route path="/logistics/stock-in" element={
                                    <ProtectedRoute requireFlag="is_logistics_manager" allowAdmin>
                                        <LogisticsStockInPage />
                                    </ProtectedRoute>
                                } />
                                <Route path="/logistics/grn" element={
                                    <ProtectedRoute requireFlag="is_logistics_manager" orLogisticsRoles={['auditor']} allowAdmin>
                                        <LogisticsGrnPage />
                                    </ProtectedRoute>
                                } />
                                <Route path="/logistics/ledger" element={
                                    <ProtectedRoute requireFlag="is_logistics_manager" orLogisticsRoles={['auditor']} allowAdmin>
                                        <LogisticsLedgerPage />
                                    </ProtectedRoute>
                                } />
                                <Route path="/logistics/locations" element={
                                    <ProtectedRoute requireFlag="is_logistics_manager" orLogisticsRoles={['auditor']} allowAdmin>
                                        <LogisticsLocationsPage />
                                    </ProtectedRoute>
                                } />
                                <Route path="/logistics/dispatch/new" element={
                                    <ProtectedRoute requireFlag="is_logistics_manager" allowAdmin>
                                        <LogisticsDispatchPage mode="dispatch" />
                                    </ProtectedRoute>
                                } />
                                <Route path="/logistics/reports" element={
                                    <ProtectedRoute requireFlag="is_logistics_manager" orLogisticsRoles={['auditor']} allowAdmin>
                                        <LogisticsReportsPage />
                                    </ProtectedRoute>
                                } />
                                <Route path="/logistics/requests" element={
                                    <ProtectedRoute requireAnyFlag={LG_SITE} orLogisticsRoles={LG_ALL_ROLES} allowAdmin>
                                        <LogisticsRequestsPage />
                                    </ProtectedRoute>
                                } />
                                <Route path="/logistics/receipts" element={
                                    <ProtectedRoute requireAnyFlag={LG_SITE} allowAdmin>
                                        <LogisticsReceiptsPage />
                                    </ProtectedRoute>
                                } />
                                <Route path="/logistics/discrepancies" element={
                                    <ProtectedRoute requireAnyFlag={LG_SITE} orLogisticsRoles={['auditor']} allowAdmin>
                                        <LogisticsDiscrepanciesPage />
                                    </ProtectedRoute>
                                } />
                                <Route path="/logistics/notifications" element={
                                    <ProtectedRoute requireAnyFlag={LG_SITE} orLogisticsRoles={LG_ALL_ROLES} allowAdmin>
                                        <LogisticsNotificationsPage />
                                    </ProtectedRoute>
                                } />
                                <Route path="/logistics/transfers/:id" element={
                                    <ProtectedRoute requireAnyFlag={LG_SITE} orLogisticsRoles={LG_ALL_ROLES} allowAdmin>
                                        <LogisticsTransferPage />
                                    </ProtectedRoute>
                                } />
                                {/* Shared with site receivers, who are scoped to their own
                                    location by the server. */}
                                <Route path="/logistics/dispatches" element={
                                    <ProtectedRoute requireAnyFlag={LG_SITE} orLogisticsRoles={['auditor', 'approver']} allowAdmin>
                                        <LogisticsDispatchHistoryPage />
                                    </ProtectedRoute>
                                } />
                                <Route path="/logistics/return/new" element={
                                    <ProtectedRoute requireAnyFlag={LG_SITE} allowAdmin>
                                        <LogisticsDispatchPage mode="return" />
                                    </ProtectedRoute>
                                } />
                                <Route path="/logistics/my-stock" element={
                                    <ProtectedRoute requireAnyFlag={LG_SITE} allowAdmin>
                                        <LogisticsSiteStockPage />
                                    </ProtectedRoute>
                                } />
                            </>
                        )}

                        {/* Buyer portal. Their own POs and the claims booked against
                            them — scoped server-side by buyer_email, so the route guard
                            is a convenience and not the security boundary. */}
                        <Route
                            path="/my-pos"
                            element={
                                <ProtectedRoute allowedRoles={['buyer', 'admin']}>
                                    <BuyerPortalPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/track-claims"
                            element={
                                <ProtectedRoute>
                                    <TrackClaimsPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/user-management"
                            element={
                                <ProtectedRoute allowedRoles={['admin']}>
                                    <UserManagementPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/customers"
                            element={
                                <ProtectedRoute allowedRoles={['admin', 'coordinator', 'manager']}>
                                    <CustomerManagementPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/projects"
                            element={
                                <ProtectedRoute allowedRoles={['admin', 'coordinator', 'manager']}>
                                    <ProjectManagementPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/letters/incoming"
                            element={
                                <ProtectedRoute allowedRoles={['admin', 'coordinator', 'manager']}>
                                    <IncomingLettersPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/letters/incoming/:id"
                            element={
                                <ProtectedRoute allowedRoles={['admin', 'coordinator', 'manager']}>
                                    <LetterDetailPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/letters/templates"
                            element={
                                <ProtectedRoute allowedRoles={['admin', 'coordinator', 'manager']}>
                                    <LetterTemplatesPage />
                                </ProtectedRoute>
                            }
                        />

                        <Route path="/purchase-orders" element={
                            <ProtectedRoute allowedRoles={['admin', 'manager', 'coordinator']}>
                                <PurchaseOrderPage />
                            </ProtectedRoute>
                        } />

                        <Route path="/vendors" element={
                            <ProtectedRoute allowedRoles={['admin']}>
                                <VendorManagementPage />
                            </ProtectedRoute>
                        } />

                        <Route path="/locations" element={
                            <ProtectedRoute allowedRoles={['admin']}>
                                <LocationManagementPage />
                            </ProtectedRoute>
                        } />

                        <Route path="/assets" element={
                            ENABLE_ASSET_MODULE ? (
                                <ProtectedRoute allowedRoles={['admin']}>
                                    <AssetTrackerPage />
                                </ProtectedRoute>
                            ) : (
                                <Navigate to="/" replace />
                            )
                        } />

                        <Route path="/return-tracker" element={
                            ENABLE_ASSET_MODULE ? (
                                <ProtectedRoute allowedRoles={['admin']}>
                                    <ReturnTrackerPage />
                                </ProtectedRoute>
                            ) : (
                                <Navigate to="/" replace />
                            )
                        } />

                        <Route path="/feedback" element={
                            ENABLE_FEEDBACK_MODULE ? (
                                <ProtectedRoute>
                                    <FeedbackPage />
                                </ProtectedRoute>
                            ) : (
                                <Navigate to="/" replace />
                            )
                        } />

                        <Route path="/admin-feedback" element={
                            ENABLE_FEEDBACK_MODULE ? (
                                <ProtectedRoute allowedRoles={['admin']}>
                                    <AdminFeedbackPage />
                                </ProtectedRoute>
                            ) : (
                                <Navigate to="/" replace />
                            )
                        } />

                        {SHOW_ADMIN_LOGS && (
                            <Route path="/admin-logs" element={
                                <ProtectedRoute allowedRoles={['admin']}>
                                    <AdminLogsPage />
                                </ProtectedRoute>
                            } />
                        )}

                        <Route path="/monthly-vouchers" element={
                            <ProtectedRoute allowedRoles={['admin', 'manager', 'coordinator', 'final_approver', 'initiator', 'user']}>
                                <MonthlyVoucherTrackingPage />
                            </ProtectedRoute>
                        } />

                        <Route path="/sop" element={
                            <ProtectedRoute>
                                <SOPPage />
                            </ProtectedRoute>
                        } />
                    </Routes>
        </AppShell>
    );
};

function App() {
    return (
        <DialogProvider>
            <AuthProvider>
                <AppContent />
            </AuthProvider>
        </DialogProvider>
    );
}

export default App;

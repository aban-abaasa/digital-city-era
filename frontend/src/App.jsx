import React, { useEffect, Suspense, lazy } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { ToastContainer } from 'react-toastify';
import { AuthProvider } from '@/contexts/AuthContext';
import { AppProvider } from '@/contexts/AppContext';
import { ThemeProvider } from '@/contexts/ThemeContext';
import ErrorBoundary from '@/components/ErrorBoundary';
import AdminProtectedRoute from '@/components/AdminProtectedRoute';
import RoleProtectedRoute from '@/components/RoleProtectedRoute';
import ClockSkewNotification from '@/components/ClockSkewNotification';
import CountryGate from '@/components/CountryGate';
import ScrollToTop from '@/components/ScrollToTop';
import HiddenDecoyLinks from '@/components/security/HiddenDecoyLinks';
import { getCachedAuthUserId, getCachedIdentity } from '@/services/posOfflineCache';

// Reopen an installed app in the last verified user's workspace instead of
// briefly showing the public landing page or login screen. The cached role is
// only used for routing; the portal guard still controls access.
const CACHED_WORKSPACE_ROUTES = {
  admin: '/admin-portal',
  manager: '/manager-portal',
  cashier: '/cashier-portal',
  employee: '/cashier-portal',
  supplier: '/supplier-portal',
  customer: '/customer-dashboard',
};

const getSavedWorkspaceStartRoute = () => {
  // A phone can stay connected to Wi-Fi while its internet connection is
  // down, so navigator.onLine is not a reliable reason to show the landing
  // page. A previously verified account should reopen its saved workspace.
  const identity = getCachedIdentity();
  const storedUserId = getCachedAuthUserId();
  if (!identity?.userId || (storedUserId && storedUserId !== identity.userId)) return null;
  return CACHED_WORKSPACE_ROUTES[identity.role] || null;
};

const getLocalLandingRoute = () => {
  const session = getLocalStaffSession();
  if (!session) return '/local-staff-login';
  return '/local-home';
};

// Portals are separate lazily-loaded pages (see utils/portalPages.js)
import { PORTAL_LOADERS } from '@/utils/portalPages';
import PortalPageFallback from '@/components/PortalPageFallback';
const AdminPortal = lazy(PORTAL_LOADERS.admin);
const ManagerPortal = lazy(PORTAL_LOADERS.manager);
// Cashier and employee routes intentionally share the exact same UX.
const CashierPortal = lazy(PORTAL_LOADERS.cashier);
const EmployeePortal = CashierPortal;
const SupplierPortal = lazy(PORTAL_LOADERS.supplier);
const CustomerDashboard = lazy(PORTAL_LOADERS.customer);

// Route pages are loaded only when visited. Keeping these large pages out of
// the entry chunk is especially important on phones and on the LAN edition.
const ChatWidget = lazy(() => import('@/components/ChatWidget'));
const CustomerLogin = lazy(() => import('@/pages/CustomerLogin'));
const ForgotPassword = lazy(() => import('@/pages/ForgotPassword'));
const ResetPassword = lazy(() => import('@/pages/ResetPassword'));
const EmployeeAuth = lazy(() => import('@/pages/EmployeeAuth'));
const SupplierAuth = lazy(() => import('@/pages/SupplierAuth'));
const SupermartkeraLanding = lazy(() => import('@/pages/SupermartkeraLanding'));
const AdminAuth = lazy(() => import('@/pages/AdminAuth'));
const Register = lazy(() => import('@/pages/Register'));
const ApplyPage = lazy(() => import('@/pages/ApplyPage'));
const AuthCallback = lazy(() => import('@/pages/AuthCallback'));
const DecoyPortal = lazy(() => import('@/pages/DecoyPortal'));
const PaymentDashboard = lazy(() => import('@/components/PaymentDashboard'));
const Products = lazy(() => import('@/pages/Products'));
const Sales = lazy(() => import('@/pages/Sales'));
const Customers = lazy(() => import('@/pages/Customers'));
const Employees = lazy(() => import('@/pages/Employees'));
const Suppliers = lazy(() => import('@/pages/Suppliers'));
const Inventory = lazy(() => import('@/pages/Inventory'));
const Reports = lazy(() => import('@/pages/Reports'));
const POS = lazy(() => import('@/pages/POS'));
const CustomerPayment = lazy(() => import('@/pages/CustomerPayment'));
const CustomerDelivery = lazy(() => import('@/pages/CustomerDelivery'));
const ICANWalletPage = lazy(() => import('@/pages/ICANWalletPage'));
const UnifiedProfilePage = lazy(() => import('@/pages/UnifiedProfilePage'));
const DevPanel = lazy(() => import('@/pages/DevPanel'));
const InvoicePublicPage = lazy(() => import('@/pages/InvoicePublicPage'));
const ReceiptApprovePage = lazy(() => import('@/pages/ReceiptApprovePage'));
const PayRequestPublicPage = lazy(() => import('@/pages/PayRequestPublicPage'));
const MobileCardPayPage = lazy(() => import('@/pages/MobileCardPayPage'));
const BusinessLocalServerSetup = lazy(() => import('@/pages/BusinessLocalServerSetup'));
const LocalStaffLogin = lazy(() => import('@/pages/LocalStaffLogin'));
const LocalBusinessStaffPage = lazy(() => import('@/pages/LocalBusinessStaffPage'));
const LocalHome = lazy(() => import('@/pages/LocalHome'));
const LocalInventory = lazy(() => import('@/pages/LocalInventory'));
const LocalSupplierInventory = lazy(() => import('@/pages/LocalSupplierInventory'));
const LocalAdminPortal = lazy(() => import('@/pages/LocalAdminPortal'));
const LocalReports = lazy(() => import('@/pages/LocalReports'));
import { supabaseConfig } from '@/services/supabase';
import { getLocalStaffSession } from '@/services/localBusinessStaffService';

// Styles
import 'react-toastify/dist/ReactToastify.css';

const LocalBusinessRouteGate = ({ children }) => {
  const location = useLocation();
  if (!supabaseConfig.localBusinessServer) return children;

  const pathname = location.pathname.replace(/\/+$/, '') || '/';
  if (supabaseConfig.supplierCompanyId && ['/supplier', '/supplier-portal'].includes(pathname)) {
    return <Navigate to="/supplier-local-inventory" replace />;
  }
  if (supabaseConfig.businessType === 'supplier_company') {
    const supplierRoutes = new Set([
      '/',
      '/local-staff-login',
      '/local-home',
      '/business-local-server',
      '/local-staff',
      '/supplier-local-inventory',
    ]);
    if (supplierRoutes.has(pathname)) return children;
    const session = getLocalStaffSession();
    return <Navigate to={session?.user ? '/local-home' : '/local-staff-login'} replace />;
  }
  // Local Admin and Reports pages have local implementations below. Keep all
  // routes reachable so internet or cloud-Supabase failures never hide the
  // local workspace.
  return children;
};

// ============================================================
// CRITICAL: Prevent redirect to Farm Agent
// Set app context immediately on app load
// ============================================================
(() => {
  // This runs BEFORE anything else in the app
  localStorage.setItem('current_app', 'supermartkera');
  localStorage.setItem('app_load_time', Date.now().toString());
  
  // Clear any Farm Agent session data that might cause redirect
  localStorage.removeItem('farm_agent_session');
  localStorage.removeItem('farm_agent_user');
  sessionStorage.removeItem('farm_agent_session');
  
  console.log('✅ [APP] Supermartkera context set. Farm Agent redirect prevention enabled.');

  // ============================================================
  // Referral capture — remember ?ref=CODE from a shared referral link so
  // it can be redeemed once the visitor actually signs in (see
  // referralService.consumePendingReferralCode, called from
  // CustomerDashboard). Runs on every page load since a referral link can
  // land on the landing page, /register, or anywhere else.
  // ============================================================
  const refCode = new URLSearchParams(window.location.search).get('ref');
  if (refCode) {
    try {
      localStorage.setItem('pending_referral_code', JSON.stringify({ code: refCode.trim().toUpperCase(), savedAt: Date.now() }));
      console.log('🎁 [APP] Referral code captured:', refCode);
    } catch {
      // Storage unavailable — referral capture is best-effort.
    }
  }

  // ============================================================
  // CRITICAL: Handle OAuth callback BEFORE React Router loses the hash
  // ============================================================
  if (window.location.hash.includes('access_token=')) {
    // A Supabase password-recovery link carries the same access_token=...
    // hash shape as an OAuth callback, distinguished only by type=recovery.
    // Routing it to /auth/callback would sign the user straight into their
    // dashboard, skipping the reset-password form entirely.
    const isRecoveryLink = window.location.hash.includes('type=recovery');
    const targetPath = isRecoveryLink ? '/reset-password' : '/auth/callback';
    console.log(isRecoveryLink ? '🔑 [APP] Password recovery token detected in URL hash!' : '🔑 [APP] OAuth token detected in URL hash!');

    // If we're not already on the right page, redirect while PRESERVING the hash
    if (window.location.pathname !== targetPath) {
      console.log('🔄 [APP] Redirecting to', targetPath, 'with auth hash preserved');
      // Use window.location to preserve the hash
      window.location.href = targetPath + window.location.hash;
    }
  }
})();

function App() {
  // Validate if current URL is allowed for admin access
  // Only allow admin routes from hash-based navigation: /#admin
  const isAdminAccessAllowed = () => {
    const hash = window.location.hash;
    const pathname = window.location.pathname;
    
    // Only allow admin if:
    // 1. Hash is #admin or #/admin (hash routing for admin)
    // 2. OR pathname includes /admin (direct navigation to /admin-login, /admin-portal, etc.)
    return hash === '#admin' || hash === '#/admin' || pathname.includes('/admin');
  };

  // CRITICAL: Monitor for any redirect attempts away from Supermartkera
  useEffect(() => {
    const monitorRedirects = () => {
      const currentUrl = window.location.href.toLowerCase();
      
      // If we somehow ended up on Farm Agent specifically, redirect back
      if (currentUrl.includes('farm-agent.vercel.app')) {
        console.warn('🚨 ALERT: Detected redirect to Farm Agent!', currentUrl);
        console.log('🔄 Redirecting back to Supermartkera...');

        const protocol = window.location.protocol;
        const host = window.location.host;
        window.location.href = `${protocol}//${host}/login`;
      }
    };
    
    // Check on mount and set interval to monitor
    monitorRedirects();
  }, []);

  // Redirect if hash is #admin to proper admin login route
  useEffect(() => {
    if (window.location.hash === '#admin') {
      window.location.hash = '#/admin-login';
    }
  }, []);

  // Simple admin access check
  const checkAdminAccess = () => {
    const isAdminRoute = isAdminAccessAllowed();
    return isAdminRoute;
  };

  // Set admin mode based on URL
  useEffect(() => {
    const setAdminMode = () => {
      try {
        const isAdmin = checkAdminAccess();
        
        if (isAdmin) {
          // Set admin flag only if on actual admin routes
          localStorage.setItem('adminKey', 'true');
        } else {
          // Clear admin flag when not on admin routes
          localStorage.removeItem('adminKey');
        }
      } catch (error) {
        console.log('Admin mode setup:', error);
      }
    };
    setAdminMode();
  }, [window.location.search, window.location.hash, window.location.pathname]);

  const isAdmin = checkAdminAccess();
  const savedWorkspaceStartRoute = getSavedWorkspaceStartRoute();

  // Check for OAuth callback tokens in URL hash
  const hasOAuthToken = window.location.hash.includes('access_token=');

  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AuthProvider>
          <AppProvider>
            <ClockSkewNotification />
            <div className={`app-container ${isAdmin ? 'admin-mode' : 'standard-mode'}`}>
              <HiddenDecoyLinks />
              <ScrollToTop />
              <CountryGate>
              <Suspense fallback={<PortalPageFallback />}>
              <LocalBusinessRouteGate>
              <Routes>
              {/* Main landing with portal selection - but check for OAuth callback first */}
              <Route 
                path="/" 
                element={
                  // If OAuth token in hash, redirect to the appropriate auth page
                    supabaseConfig.localBusinessServer
                    ? <Navigate to={getLocalLandingRoute()} replace />
                    : hasOAuthToken
                    ? <Navigate to="/auth/callback" replace />
                    : window.location.hash === '#admin' || window.location.hash === '#/admin' 
                      ? <Navigate to="/admin-login" replace /> 
                      : savedWorkspaceStartRoute
                        ? <Navigate to={savedWorkspaceStartRoute} replace />
                        : <SupermartkeraLanding />
                } 
              />

              <Route path="/login" element={<CustomerLogin />} />
              <Route path="/decoy-portal" element={<DecoyPortal />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/register" element={<Register />} />
              <Route path="/auth/callback" element={<AuthCallback />} />
              <Route path="/customer-login" element={<Navigate to="/login" replace />} />
              <Route path="/dashboard" element={<Navigate to="/customer-dashboard" replace />} />
              
              {/* Admin authentication routes - always accessible.
                  Sign-in is single (one account, one /login) per the
                  supermarkera account model — role differences come from
                  the `role` column an admin sets, not a separate login
                  page per role. UnifiedAuth.jsx duplicated /login's whole
                  flow (including the same missing-signInWithPassword bug,
                  fixed 2026-07-15) for no real reason; these routes now
                  just redirect to the one real sign-in/signup surface. */}
              <Route path="/admin-login" element={<Navigate to="/login" replace />} />
              <Route path="/admin-auth" element={<AdminAuth />} />
              <Route path="/admin-setup" element={<AdminAuth />} />
              <Route path="/admin-signup" element={<Navigate to="/register?tab=admin" replace />} />
              <Route path="/admin" element={<Navigate to="/admin-login" replace />} />

              {/* Shared authentication routes — see note above; managers
                  and cashiers don't self-register at all (an admin
                  promotes an existing account), so their old "signup"
                  routes go to the generic /register rather than a
                  nonexistent manager/cashier tab. */}
              <Route path="/manager-login" element={<Navigate to="/login" replace />} />
              <Route path="/manager-auth" element={<Navigate to="/login" replace />} />
              <Route path="/manager-signup" element={<Navigate to="/register" replace />} />
              <Route path="/cashier-login" element={<Navigate to="/login" replace />} />
              <Route path="/cashier-auth" element={<Navigate to="/login" replace />} />
              <Route path="/cashier-signup" element={<Navigate to="/register" replace />} />
              <Route path="/employee-login" element={<EmployeeAuth />} />
              <Route path="/employee-auth" element={<EmployeeAuth />} />
              <Route path="/employee-signup" element={<EmployeeAuth />} />
              <Route path="/supplier-login" element={<SupplierAuth />} />
              <Route path="/supplier-auth" element={<SupplierAuth />} />
              <Route path="/supplier-signup" element={<SupplierAuth />} />
              {/* Public application form for suppliers, mybodaguy, manager, cashier */}
              <Route path="/apply/:supermarketId" element={<ApplyPage />} />
              <Route path="/apply" element={<ApplyPage />} />

              {/* Public invoice/receipt page — opened by an invoice's QR
                  code or a shared link. No login required to view; only the
                  sale's cashier or that store's admin/manager can collect
                  payment from it (enforced server-side, see
                  collect_invoice_payment() in ADD_PUBLIC_INVOICE_QR_ACCESS.sql). */}
              <Route path="/invoice/:transactionId" element={<InvoicePublicPage />} />

              {/* Staff receipt approval — opened by the QR code on a customer's shop
                  receipt. Staff sign in; only that store's staff can approve
                  (enforced server-side in approve_receipt()). */}
              <Route path="/receipt-approve/:token" element={<ReceiptApprovePage />} />

              {/* Public IcanEra Wallet payment-request page — opened by a
                  "Receive Money" QR code or shared link. Viewable by anyone;
                  paying still requires a signed-in wallet (see
                  PayRequestPublicPage.jsx). */}
              <Route path="/pay/:paymentCode" element={<PayRequestPublicPage />} />

              {/* Public "pay this sale" page for IcanEra Mobile / Card — opened from the till's QR, a WhatsApp/SMS
                  link or a wallet-inbox request. Mobile Money / card need no account; a signed-in IcanEra
                  wallet pays with no fee (see MobileCardPayPage.jsx). */}
              <Route path="/mobile-pay/:txRef" element={<MobileCardPayPage />} />
              
              {/* Admin routes - protected, require authentication */}
              <Route 
                path="/admin-portal" 
                element={
                  supabaseConfig.localBusinessServer
                    ? <LocalAdminPortal />
                    : <AdminProtectedRoute><AdminPortal /></AdminProtectedRoute>
                } 
              />
              <Route 
                path="/system-admin" 
                element={
                  supabaseConfig.localBusinessServer
                    ? <LocalAdminPortal />
                    : <AdminProtectedRoute><AdminPortal /></AdminProtectedRoute>
                } 
              />
              <Route 
                path="/admin-dashboard" 
                element={
                  supabaseConfig.localBusinessServer
                    ? <LocalAdminPortal />
                    : <AdminProtectedRoute><AdminPortal /></AdminProtectedRoute>
                } 
              />
              {/* Legacy standalone admin profile page retired — everyone uses the single unified profile now */}
              <Route path="/admin-profile" element={<Navigate to="/profile" replace />} />

              {/* Main role pages — hierarchical: manager also gets cashier+customer,
                  cashier also gets customer, admin gets everywhere. Supplier is its
                  own silo outside the ladder. */}
              <Route path="/manager-portal" element={<RoleProtectedRoute minLevel={2}><ManagerPortal /></RoleProtectedRoute>} />
              <Route path="/manager" element={<RoleProtectedRoute minLevel={2}><ManagerPortal /></RoleProtectedRoute>} />

              <Route path="/cashier-portal" element={<RoleProtectedRoute minLevel={1}><CashierPortal /></RoleProtectedRoute>} />
              <Route path="/cashier" element={<RoleProtectedRoute minLevel={1}><CashierPortal /></RoleProtectedRoute>} />

              {/* Legacy employee URLs remain valid, but intentionally render
                  the same single Cashier Portal workspace. */}
              <Route path="/employee-portal" element={<RoleProtectedRoute minLevel={1}><EmployeePortal /></RoleProtectedRoute>} />
              <Route path="/employee" element={<RoleProtectedRoute minLevel={1}><EmployeePortal /></RoleProtectedRoute>} />

              {/* Supplier-company memberships are separate from store staff
                  roles; assigned company workers enter their supplier view here. */}
              <Route path="/supplier-portal" element={<RoleProtectedRoute minLevel={2} exactRoles={['supplier']} allowSupplierTeam><SupplierPortal /></RoleProtectedRoute>} />
              <Route path="/supplier" element={<RoleProtectedRoute minLevel={2} exactRoles={['supplier']} allowSupplierTeam><SupplierPortal /></RoleProtectedRoute>} />

              <Route path="/customer-portal" element={<RoleProtectedRoute minLevel={0}><CustomerDashboard /></RoleProtectedRoute>} />
              <Route path="/customer" element={<RoleProtectedRoute minLevel={0}><CustomerDashboard /></RoleProtectedRoute>} />
              <Route path="/customer-dashboard" element={<RoleProtectedRoute minLevel={0}><CustomerDashboard /></RoleProtectedRoute>} />

              {/* Operational features - accessible to all */}
              <Route path="/pos" element={<POS />} />
              <Route path="/products" element={supabaseConfig.localBusinessServer ? <LocalInventory /> : <Products />} />
              <Route path="/sales" element={supabaseConfig.localBusinessServer ? <LocalReports /> : <Sales />} />
              <Route path="/customers" element={<Customers />} />
              <Route path="/suppliers" element={<Suppliers />} />
              <Route path="/inventory" element={supabaseConfig.localBusinessServer ? <LocalInventory /> : <Inventory />} />
              <Route path="/reports" element={supabaseConfig.localBusinessServer ? <LocalReports /> : <Reports />} />
              
              {/* Customer services - directly accessible */}
              <Route path="/customer-payment" element={<CustomerPayment />} />
              <Route path="/customer-delivery" element={<CustomerDelivery />} />
              <Route path="/payment-dashboard" element={<PaymentDashboard />} />
              <Route path="/ican-wallet" element={<ICANWalletPage />} />
              <Route path="/profile" element={<UnifiedProfilePage />} />
              <Route path="/business-local-server" element={<BusinessLocalServerSetup />} />
              <Route path="/local-staff-login" element={<LocalStaffLogin />} />
              <Route path="/local-home" element={<LocalHome />} />
              <Route path="/local-inventory" element={<LocalInventory />} />
              <Route path="/supplier-local-inventory" element={<RoleProtectedRoute exactRoles={['supplier']}><LocalSupplierInventory /></RoleProtectedRoute>} />
              <Route path="/local-staff" element={<RoleProtectedRoute minLevel={3}><LocalBusinessStaffPage /></RoleProtectedRoute>} />

              {/* Developer panel — hardcoded credentials, not for end users */}
              <Route path="/dev-panel" element={<DevPanel />} />

              {/* Fallback route */}
              <Route 
                path="*" 
                element={
                  isAdmin 
                    ? <Navigate to="/admin-portal" replace />
                    : <Navigate to="/" replace />
                } 
              />
              </Routes>
              </LocalBusinessRouteGate>
              </Suspense>
              </CountryGate>

              {!(supabaseConfig.localBusinessServer && (supabaseConfig.localServerEdition === 'lite' || supabaseConfig.businessType === 'supplier_company')) && (
                <Suspense fallback={null}>
                  <ChatWidget />
                </Suspense>
              )}

              <ToastContainer
                position="top-right"
                autoClose={3000}
                hideProgressBar={false}
                newestOnTop={false}
                closeOnClick
                rtl={false}
                pauseOnFocusLoss
                draggable
                pauseOnHover
              />
            </div>
          </AppProvider>
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;

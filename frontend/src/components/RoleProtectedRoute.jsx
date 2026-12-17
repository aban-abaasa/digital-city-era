import React, { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { supabase } from '../services/supabase';
import { supabaseConfig } from '../services/supabase';
import { getLocalStaffSession } from '../services/localBusinessStaffService';
import { getCachedAuthUserId, getCachedIdentity, saveCachedIdentity, clearCachedIdentity, isNetworkFailure } from '../services/posOfflineCache';

// An explicit sign-out (or a session supabase-js itself gave up on) must also
// forget the remembered role below, or the next offline visit would let a
// signed-out person straight back into the portal.
supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') clearCachedIdentity();
});

// Where each role lands automatically when it hits a page it doesn't own.
export const ROLE_HOME = {
  admin: '/admin-portal',
  manager: '/manager-portal',
  cashier: '/cashier-portal',
  employee: '/cashier-portal',
  supplier: '/supplier-portal',
  customer: '/customer-dashboard'
};

// customer < cashier < manager < admin — matches public.role_level() in
// the database. A role automatically gets into its own portal and every
// portal at or below its level (manager can walk into the cashier and
// customer portals; cashier can walk into the customer portal; admin gets
// everywhere). Supplier is level 0: it owns its supplier portal (via
// exactRoles) and, like anyone, may also use the customer portal — but
// gets no staff portals.
export const ROLE_LEVEL = { customer: 0, supplier: 0, cashier: 1, employee: 1, manager: 2, admin: 3 };

// Circuit breaker: AuthContext (mock, localStorage-based) and the real
// Supabase session this component checks are two separate, uncoordinated
// systems — if they ever disagree about who's logged in, each one bounces
// the browser toward what it thinks is correct, forever ("Throttling
// navigation to prevent the browser from hanging"). This guarantees we
// never redirect more than a few times in a row no matter which side is
// wrong, instead of hanging the tab.
const REDIRECT_LOOP_KEY = 'role_protected_redirect_guard';
const REDIRECT_LOOP_WINDOW_MS = 8000;
const REDIRECT_LOOP_MAX = 4;
const ROLE_SESSION_CHECK_TIMEOUT_MS = 5000;
const ROLE_LOOKUP_TIMEOUT_MS = 6000;

const withTimeout = (request, timeoutMs, message) => new Promise((resolve, reject) => {
  const timeout = window.setTimeout(() => reject(new Error(message)), timeoutMs);
  Promise.resolve().then(request).then(
    (value) => { window.clearTimeout(timeout); resolve(value); },
    (error) => { window.clearTimeout(timeout); reject(error); }
  );
});

const tooManyRecentRedirects = () => {
  try {
    const raw = sessionStorage.getItem(REDIRECT_LOOP_KEY);
    const entry = raw ? JSON.parse(raw) : null;
    const now = Date.now();

    if (!entry || now - entry.first > REDIRECT_LOOP_WINDOW_MS) {
      sessionStorage.setItem(REDIRECT_LOOP_KEY, JSON.stringify({ first: now, count: 1 }));
      return false;
    }

    const count = entry.count + 1;
    sessionStorage.setItem(REDIRECT_LOOP_KEY, JSON.stringify({ first: entry.first, count }));
    return count > REDIRECT_LOOP_MAX;
  } catch {
    return false;
  }
};

/**
 * Grants access if the signed-in user's role level is >= minLevel (so
 * manager automatically gets into the cashier and customer portals, cashier
 * automatically gets into the customer portal, admin gets everywhere), or if
 * their exact role is listed in exactRoles (for silos outside the ladder,
 * like supplier). Admin always gets in regardless. Anyone else gets bounced
 * to the home page for their own role instead of a dead end.
 */
const RoleProtectedRoute = ({ children, minLevel, exactRoles, allowSupplierTeam = false }) => {
  const location = useLocation();
  const [loading, setLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [role, setRole] = useState(null);
  const [redirectTarget, setRedirectTarget] = useState(null);
  const [loopBroken, setLoopBroken] = useState(false);

  useEffect(() => {
    let active = true;
    let cachedIdentity = null;
    let cachedIdentityMatchesSession = false;

    const checkAccess = async () => {
      try {
        if (supabaseConfig.localBusinessServer) {
          const localUser = getLocalStaffSession()?.user;
          finishWithDecision(Boolean(localUser), localUser?.role?.toLowerCase() || null, false, localUser?.localRole || null);
          return;
        }

        cachedIdentity = getCachedIdentity();
        const storedUserId = getCachedAuthUserId();
        cachedIdentityMatchesSession = Boolean(
          cachedIdentity?.userId && (!storedUserId || storedUserId === cachedIdentity.userId)
        );
        // The cache is the offline fallback. When the browser is online,
        // verify the current users.role first: a customer can become a
        // supplier (or another role can change) while this cached value is
        // still old, and trusting it would redirect the user away from the
        // portal they just opened.
        if (!navigator.onLine && cachedIdentityMatchesSession && cachedIdentity.role) {
          if (!active) return;
          finishWithDecision(true, cachedIdentity.role);
          return;
        }

        const { data: { session }, error: sessionError } = await withTimeout(
          () => supabase.auth.getSession(),
          ROLE_SESSION_CHECK_TIMEOUT_MS,
          'Authentication check timed out'
        );
        console.log('[ROLE-GUARD] path=', location.pathname, 'session user=', session?.user?.email || null, 'sessionError=', sessionError || null);

        // No connection (or backend unreachable) is not the same as signed
        // out: with an expired access token supabase-js can't refresh it and
        // reports no session. The till has to keep opening in that state, so
        // fall back to the role verified last time we were online — same
        // trust as the session already sitting in localStorage, and every
        // real write is still checked server-side by RLS.
        const backendUnreachable = !navigator.onLine || isNetworkFailure(sessionError);

        if (!session?.user) {
          if (!active) return;
          if (backendUnreachable && cachedIdentityMatchesSession && cachedIdentity.role) {
            finishWithDecision(true, cachedIdentity.role);
            return;
          }
          finishWithDecision(false, null);
          return;
        }

        if (!navigator.onLine && cachedIdentity?.userId === session.user.id && cachedIdentity.role) {
          if (!active) return;
          finishWithDecision(true, cachedIdentity.role);
          return;
        }

        // users.role/full_name/supermarket_id live directly on the users
        // row — no join needed. Rows created by different signup paths over
        // time link to auth either via auth_id (older trigger) or by using
        // auth.users.id as users.id directly (newer trigger), so match
        // either rather than assuming one convention.
        let { data: userRow, error: userError } = await withTimeout(
          () => supabase
            .from('users')
            .select('id, email, full_name, role, is_active, supermarket_id')
            .or(`auth_id.eq.${session.user.id},id.eq.${session.user.id}`)
            .maybeSingle(),
          ROLE_LOOKUP_TIMEOUT_MS,
          'User role lookup timed out'
        );

        // If user doesn't exist in users table, create them automatically
        if (!userRow && !userError) {
          console.log('[ROLE-GUARD] User not found in users table, auto-creating...');

          const fullName = session.user.user_metadata?.full_name || session.user.email?.split('@')[0] || 'User';

          const { data: newUser, error: insertError } = await supabase
            .from('users')
            .insert({
              id: session.user.id,
              auth_id: session.user.id,
              email: session.user.email,
              full_name: fullName,
              role: 'customer',
              is_active: true
            })
            .select('id, email, full_name, role, is_active')
            .single();

          if (insertError) {
            console.error('[ROLE-GUARD] Failed to auto-create user:', insertError);
          } else {
            userRow = newUser;
            console.log('[ROLE-GUARD] User auto-created successfully:', userRow);
          }
        }

        // The users lookup itself failing on the network (as opposed to
        // returning no row) must not read as "role unknown -> bounce to the
        // customer dashboard".
        if (!userRow && userError && isNetworkFailure(userError) && cachedIdentity?.userId === session.user.id && cachedIdentity.role) {
          if (!active) return;
          finishWithDecision(true, cachedIdentity.role);
          return;
        }

        const role = userRow?.role?.toLowerCase() || null;
        if (role) saveCachedIdentity({
          userId: session.user.id,
          email: session.user.email,
          role,
          supermarketId: userRow?.supermarket_id
        });

        let supplierTeamMember = false;
        if (allowSupplierTeam && userRow?.id) {
          const [{ data: teamMembership }, { data: ownedSupplier }] = await Promise.all([
            supabase.from('supplier_company_members')
              .select('id')
              .eq('user_id', userRow.id)
              .eq('status', 'active')
              .limit(1)
              .maybeSingle(),
            supabase.from('suppliers').select('id')
              .in('user_id', [...new Set([userRow.id, session.user.id].filter(Boolean))])
              .limit(1).maybeSingle()
          ]);
          supplierTeamMember = Boolean(teamMembership || ownedSupplier);
        }

        console.log('[ROLE-GUARD] user_id=', session.user.id, 'userRow=', userRow, 'role=', role, 'userError=', userError || null);

        if (!active) return;
        finishWithDecision(true, role, supplierTeamMember);
      } catch (error) {
        console.error('Role access check failed:', error);
        const cachedIdentity = getCachedIdentity();
        if (active && isNetworkFailure(error) && cachedIdentityMatchesSession && cachedIdentity.role) {
          finishWithDecision(true, cachedIdentity.role);
        } else if (active) {
          finishWithDecision(false, null);
        }
      }
    };

    // Resolve whether this render needs to redirect, and if so, whether
    // that redirect is safe or part of a loop — decided once, here, instead
    // of recomputed (and re-triggering sessionStorage writes) on every render.
    const finishWithDecision = (isAuthenticated, resolvedRole, supplierTeamMember = false, localRole = null) => {
      setAuthenticated(isAuthenticated);
      setRole(resolvedRole);
      setLoading(false);

      const isAllowed = isAuthenticated && (
        resolvedRole === 'admin' ||
        (typeof minLevel === 'number' && (ROLE_LEVEL[resolvedRole] ?? -1) >= minLevel) ||
        (exactRoles && exactRoles.includes(resolvedRole)) ||
        (allowSupplierTeam && supplierTeamMember) ||
        (supabaseConfig.localBusinessServer && location.pathname === '/local-staff' && ['owner', 'admin'].includes(localRole)) ||
        (supabaseConfig.localBusinessServer && location.pathname === '/supplier-local-inventory'
          && Boolean(supabaseConfig.supplierCompanyId) && ['owner', 'admin'].includes(localRole))
      );
      console.log('[ROLE-GUARD] isAuthenticated=', isAuthenticated, 'resolvedRole=', resolvedRole, 'minLevel=', minLevel, 'exactRoles=', exactRoles, 'isAllowed=', isAllowed);

      if (isAllowed) {
        setRedirectTarget(null);
        return;
      }

      // Any signed-in user with no recognized role (new/unknown) lands on
      // the customer dashboard rather than the generic landing page.
      const target = isAuthenticated
        ? (ROLE_HOME[resolvedRole] || ROLE_HOME.customer)
        : supabaseConfig.localBusinessServer ? '/local-staff-login' : '/login';
      const sameTarget = target === location.pathname;
      const loopTripped = sameTarget ? null : tooManyRecentRedirects();
      console.log('[ROLE-GUARD] target=', target, 'sameTarget=', sameTarget, 'loopTripped=', loopTripped);
      if (sameTarget || loopTripped) {
        setLoopBroken(true);
        setRedirectTarget(null);
        return;
      }

      setRedirectTarget(target);
    };

    checkAccess();
    return () => {
      active = false;
    };
  }, [location.pathname, minLevel, exactRoles, allowSupplierTeam]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-16 w-16 border-b-4 border-blue-600" />
      </div>
    );
  }

  if (loopBroken) {
    const handleGoToLogin = async () => {
      try {
        sessionStorage.removeItem(REDIRECT_LOOP_KEY);
        await supabase.auth.signOut({ scope: 'global' });
      } catch (err) {
        console.error('[ROLE-GUARD] Sign-out during loop recovery failed:', err);
      } finally {
        // Full logout — the mock AuthContext and the real Supabase session
        // disagreeing is what caused this loop, so clearing both (instead
        // of just navigating) stops it from immediately recurring.
        localStorage.clear();
        sessionStorage.clear();
        window.location.href = '/login';
      }
    };

    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="text-center max-w-sm">
          <p className="text-gray-700 font-medium mb-3">Couldn't confirm your sign-in.</p>
          <p className="text-sm text-gray-500 mb-4">This can happen if two tabs or sessions disagree about who's logged in.</p>
          <button
            onClick={handleGoToLogin}
            className="inline-block px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium"
          >
            Go to login
          </button>
        </div>
      </div>
    );
  }

  if (redirectTarget) {
    return authenticated
      ? <Navigate to={redirectTarget} replace />
      : <Navigate to={redirectTarget} state={{ from: location }} replace />;
  }

  return children;
};

export default RoleProtectedRoute;

import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { FiShield, FiBriefcase, FiCreditCard, FiShoppingBag, FiTruck } from 'react-icons/fi';
import { ROLE_LEVEL } from '../components/RoleProtectedRoute';
import { getSupplierAccess } from '../utils/supplierAccess';
import { getCachedIdentity, loadPortalSnapshot, savePortalSnapshot } from '../services/posOfflineCache';
import { supabaseConfig } from '../services/supabase';
import { getLocalStaffSession } from '../services/localBusinessStaffService';

// Same ladder as RoleProtectedRoute/role_level() in the database:
// customer < cashier < manager < admin. Each entry's `level` decides who
// can switch into it — admin sees all four, manager sees manager+cashier+
// customer, cashier sees cashier+customer, customer sees only itself (so
// the portal tabs/switcher hide entirely for a plain customer, nothing to
// switch to). Supplier sits outside the ladder (`standalone`): like a
// BodaGoEra role tab it shows up only for accounts that can really act as
// one — a supplier, an admin who wants to supply too, or a manager of a
// supply-enabled store — and never for a plain cashier/customer.
export const PORTALS = [
  { id: 'admin', name: 'Admin Portal', label: 'Admin', icon: FiShield, route: '/admin-portal', level: 3, color: 'from-red-600 to-pink-600' },
  { id: 'manager', name: 'Manager Portal', label: 'Manager', icon: FiBriefcase, route: '/manager-portal', level: 2, color: 'from-blue-600 to-purple-600' },
  { id: 'cashier', name: 'Cashier Portal', label: 'Cashier', icon: FiCreditCard, route: '/cashier-portal', level: 1, color: 'from-green-600 to-emerald-600' },
  { id: 'supplier', name: 'Supplier Portal', label: 'Supplier', icon: FiTruck, route: '/supplier-portal', standalone: true, color: 'from-purple-600 to-indigo-600' },
  { id: 'customer', name: 'Customer Portal', label: 'Customer', icon: FiShoppingBag, route: '/customer-dashboard', level: 0, color: 'from-orange-600 to-amber-600' }
];

export const PORTAL_ROUTES = {
  admin: ['/admin-portal', '/system-admin', '/admin-dashboard'],
  manager: ['/manager-portal', '/manager'],
  cashier: ['/cashier-portal', '/cashier', '/employee-portal', '/employee'],
  supplier: ['/supplier-portal', '/supplier'],
  customer: ['/customer-dashboard', '/customer', '/customer-portal']
};

/**
 * Which portals the signed-in user can walk into, and which one they're
 * standing in right now. `currentPortal` is null (never guessed) when the
 * path isn't a known portal route — showing the wrong "current" portal
 * previously made clicks on it silently no-op.
 */
export const usePortalAccess = () => {
  const location = useLocation();
  const cachedIdentity = getCachedIdentity();
  const [role, setRole] = useState(cachedIdentity?.role || null);
  const [supplierAccess, setSupplierAccess] = useState(
    cachedIdentity?.role === 'supplier'
      ? { role: cachedIdentity.role, canSupply: true, isSetUp: true }
      : null
  );

  useEffect(() => {
    let active = true;
    const refreshPortalAccess = async (forceCloudRefresh = false) => {
      if (supabaseConfig.localBusinessServer) {
        const localUser = getLocalStaffSession()?.user;
        const localRole = ['owner', 'admin'].includes(localUser?.localRole?.toLowerCase())
          ? 'admin'
          : localUser?.role?.toLowerCase() || null;
        if (localRole) setRole(localRole);
        if (localRole === 'supplier' || (supabaseConfig.supplierCompanyId && localRole === 'admin')) {
          setSupplierAccess({ role: localRole, canSupply: true, isSetUp: true });
        }
        return;
      }

      const identity = getCachedIdentity();
      if (identity?.role) {
        setRole(identity.role);
        if (identity.role === 'supplier') {
          setSupplierAccess({ role: identity.role, canSupply: true, isSetUp: true });
        }
        if (identity.userId) {
          const cached = await loadPortalSnapshot('supplier', identity.userId, 'access');
          if (active && cached?.value) {
            setSupplierAccess({ ...cached.value, role: identity.role || cached.value.role });
          }
        }
        // Portal navigation uses the verified role and supplier permissions
        // already saved on this device. Avoid a cloud lookup on every switch.
        if (!forceCloudRefresh) return;
      }
      if (!navigator.onLine) {
        return;
      }
      try {
        const access = await getSupplierAccess();
        if (active && access) {
          setRole(access.role);
          setSupplierAccess(access);
          if (identity?.userId) savePortalSnapshot('supplier', identity.userId, 'access', access);
        } else if (active && identity?.role) {
          setRole(identity.role);
          if (identity.role === 'supplier') {
            setSupplierAccess({ role: identity.role, canSupply: true, isSetUp: true });
          }
        }
      } catch (err) {
        console.warn('[usePortalAccess] Could not resolve portal access:', err);
        if (active && identity?.role) {
          setRole(identity.role);
          if (identity.userId) {
            const cached = await loadPortalSnapshot('supplier', identity.userId, 'access');
            if (active && cached?.value) {
              setSupplierAccess({ ...cached.value, role: identity.role || cached.value.role });
            }
          }
        }
      }
    };
    refreshPortalAccess();
    const refreshSupplierAccess = () => refreshPortalAccess(true);
    const restoreCachedAccess = () => refreshPortalAccess(false);
    window.addEventListener('online', refreshSupplierAccess);
    window.addEventListener('offline', restoreCachedAccess);
    window.addEventListener('supplier-access-refresh', refreshSupplierAccess);
    return () => {
      active = false;
      window.removeEventListener('online', refreshSupplierAccess);
      window.removeEventListener('offline', restoreCachedAccess);
      window.removeEventListener('supplier-access-refresh', refreshSupplierAccess);
    };
  }, []);

  const myLevel = role === 'admin' ? Infinity : (ROLE_LEVEL[role] ?? -1);
  const accessiblePortals = role
    ? PORTALS
      .filter((p) => (p.standalone ? Boolean(supplierAccess?.canSupply) : p.level <= myLevel))
      .map((p) => (p.id === 'supplier'
        // An admin/manager who hasn't set up a supplier business yet sees an
        // invitation instead of a plain link, so the entry explains itself.
        ? { ...p, subtitle: supplierAccess?.isSetUp ? 'Your supply business' : 'Start supplying' }
        : p))
    : [];

  const currentId = Object.entries(PORTAL_ROUTES).find(([, routes]) => routes.includes(location.pathname))?.[0];
  const currentPortal = accessiblePortals.find((p) => p.id === currentId) || null;
  // The portal the page itself belongs to, even when the user has no access
  // to switch (e.g. a plain supplier) — used for header colour/labels.
  const pageMeta = PORTALS.find((p) => p.id === currentId) || null;

  return { role, accessiblePortals, currentPortal, pageMeta };
};

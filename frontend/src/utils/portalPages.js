// Each portal is its own page, loaded only when someone enters it — the way
// BodaGoEra's role dashboards are separate pages behind one header — instead
// of shipping all six multi-thousand-line portals in the first download.
// App.jsx lazy()-wraps these same loader functions, and PortalHeader calls
// prefetchPortal() as soon as a tab is hovered/focused/touched, so by the
// time the tap lands the page is usually already in cache. import() dedupes,
// so prefetching never downloads a portal twice.
export const PORTAL_LOADERS = {
  admin: () => import('@/pages/AdminPortal'),
  manager: () => import('@/pages/ManagerPortal'),
  // Cashier and employee accounts use one workstation experience. This is the
  // maintained POS page with both cloud-store and business-local catalog
  // loading; keep one loader here so every POS route sees the same inventory.
  cashier: () => import('@/pages/CushierPortal'),
  supplier: () => import('@/pages/SupplierPortal'),
  customer: () => import('@/pages/CustomerDashboard')
};

// Kept as a named loader for callers that used the old cashier station entry.
// It intentionally resolves to the same unified page as every cashier route.
export const loadCashierStation = PORTAL_LOADERS.cashier;

export const prefetchPortal = (portalId) => {
  const load = PORTAL_LOADERS[portalId];
  if (load) load().catch(() => { /* a failed prefetch is retried on the real navigation */ });
};

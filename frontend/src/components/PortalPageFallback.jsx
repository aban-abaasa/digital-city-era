import React from 'react';
// Keep the fallback deliberately small. Importing PortalHeader here would pull
// the whole portal navigation tree into the first JavaScript chunk just to
// display a short loading state.
const PortalPageFallback = () => (
  <div className="flex min-h-[40vh] items-center justify-center" role="status" aria-label="Loading">
    <div className="h-9 w-9 animate-spin rounded-full border-4 border-slate-200 border-t-indigo-600" />
  </div>
);

export default PortalPageFallback;

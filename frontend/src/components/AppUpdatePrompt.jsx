import React, { useEffect, useState } from 'react';

// An installed till should never refresh in the middle of a sale. The service
// worker announces a waiting deployment here, and the operator chooses when
// it is safe to reload.
const AppUpdatePrompt = () => {
  const [updateReady, setUpdateReady] = useState(() => Boolean(window.__SUPERMARTKERA_UPDATE_READY));

  useEffect(() => {
    const show = () => setUpdateReady(true);
    window.addEventListener('app-update-available', show);
    return () => window.removeEventListener('app-update-available', show);
  }, []);

  if (!updateReady) return null;

  return (
    <div className="fixed inset-x-3 bottom-3 z-[100] rounded-2xl border border-indigo-200 bg-white p-4 text-slate-800 shadow-2xl sm:left-auto sm:max-w-sm">
      <p className="text-sm font-bold">Update ready</p>
      <p className="mt-1 text-xs text-slate-600">A newer version is saved and ready. Update when the current sale is finished.</p>
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event('app-update-accepted'))}
        className="mt-3 min-h-11 w-full rounded-xl bg-indigo-700 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-800"
      >
        Update application
      </button>
    </div>
  );
};

export default AppUpdatePrompt;

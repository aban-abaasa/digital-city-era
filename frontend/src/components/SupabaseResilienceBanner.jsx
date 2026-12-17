import React from 'react';
import useSupabaseResilience, { useBrowserNetworkState } from '../hooks/useSupabaseResilience';
import { retryAllBlockedSupabaseMutations } from '../services/supabaseOutbox';

const SupabaseResilienceBanner = () => {
  useBrowserNetworkState();
  const state = useSupabaseResilience();
  const hasQueuedChanges = state.pendingOutboxCount > 0;
  const hasBlockedChanges = state.blockedOutboxCount > 0;

  let message = '';
  let tone = 'bg-amber-50 text-amber-900 border-amber-200';
  if (state.mode === 'offline') {
    message = 'Offline — showing saved data. Changes stay on this device and sync automatically.';
    tone = 'bg-slate-900 text-white border-slate-700';
  } else if (state.mode === 'restricted') {
    message = 'Supabase access is restricted — showing saved data. New changes are queued for review.';
    tone = 'bg-orange-50 text-orange-950 border-orange-200';
  } else if (state.mode === 'degraded') {
    message = 'Supabase is degraded — showing saved data. Changes are queued to sync.';
  } else if (hasBlockedChanges) {
    message = `${state.blockedOutboxCount} saved change${state.blockedOutboxCount === 1 ? '' : 's'} need Supabase permission review.`;
    tone = 'bg-red-50 text-red-900 border-red-200';
  } else if (hasQueuedChanges) {
    message = 'Saved changes are waiting to sync with Supabase.';
    tone = 'bg-blue-50 text-blue-900 border-blue-200';
  }

  if (!message) return null;

  return (
    <div
      className={`pointer-events-none fixed inset-x-0 top-0 z-[100] border-b px-3 py-2 text-center text-xs font-medium shadow-sm ${tone}`}
      role="status"
      aria-live="polite"
    >
      {message}
      {hasBlockedChanges ? (
        <button
          type="button"
          className="pointer-events-auto ml-3 rounded-full border border-current/30 px-2 py-0.5 underline"
          onClick={() => retryAllBlockedSupabaseMutations().catch(() => undefined)}
        >
          Retry
        </button>
      ) : null}
      {state.lastReason && state.mode !== 'offline' && !hasBlockedChanges ? (
        <span className="ml-2 hidden opacity-70 sm:inline">({state.lastReason})</span>
      ) : null}
    </div>
  );
};

export default SupabaseResilienceBanner;


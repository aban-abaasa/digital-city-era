import { useEffect, useSyncExternalStore } from 'react';
import {
  getResilienceSnapshot,
  setNetworkState,
  subscribeSupabaseResilience
} from '../services/supabaseResilience';

export default function useSupabaseResilience() {
  return useSyncExternalStore(
    subscribeSupabaseResilience,
    getResilienceSnapshot,
    getResilienceSnapshot
  );
}

export function useBrowserNetworkState() {
  const online = useSyncExternalStore(
    (onChange) => {
      window.addEventListener('online', onChange);
      window.addEventListener('offline', onChange);
      return () => {
        window.removeEventListener('online', onChange);
        window.removeEventListener('offline', onChange);
      };
    },
    () => navigator.onLine,
    () => true
  );
  useEffect(() => { setNetworkState(online); }, [online]);
  return online;
}


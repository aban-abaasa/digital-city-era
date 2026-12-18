import useSupabaseResilience, { useBrowserNetworkState } from '../hooks/useSupabaseResilience';

// Keep the resilience store active globally. Its status is shown in the
// shared notification feeds instead of taking over the top of every page.
export default function SupabaseResilienceMonitor() {
  useBrowserNetworkState();
  useSupabaseResilience();
  return null;
}

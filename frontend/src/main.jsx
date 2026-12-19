import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import 'react-toastify/dist/ReactToastify.css'
import App from './App.jsx'
import SupabaseResilienceMonitor from './components/SupabaseResilienceMonitor.jsx'
import { initClockDiagnostic } from './utils/clockDiagnostic.js'
const PWAInstallPrompt = lazy(() => import('./components/PWAInstallPrompt.jsx'))
const PushAlertsPrompt = lazy(() => import('./components/PushAlertsPrompt.jsx'))
const AppUpdatePrompt = lazy(() => import('./components/AppUpdatePrompt.jsx'))

// Non-critical work should never compete with the first paint, particularly on
// low-memory phones. It still runs shortly after the browser becomes idle.
const deferUntilIdle = (callback, timeout = 1800) => {
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(callback, { timeout })
  } else {
    window.setTimeout(callback, timeout)
  }
}

// Vercel Speed Insights (no-op outside a Vercel deployment). A business LAN server has no Vercel
// script to load, so don't ask for one.
if (!window.__APP_RUNTIME_CONFIG__?.localBusinessServer) {
  deferUntilIdle(() => {
    import('@vercel/speed-insights').then(({ injectSpeedInsights }) => injectSpeedInsights()).catch(() => undefined)
  }, 2500)
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then((registration) => {
        console.log('[SupermartKera PWA] Service worker ready');

        const announceUpdate = () => {
          window.__SUPERMARTKERA_UPDATE_READY = true;
          window.dispatchEvent(new Event('app-update-available'));
        };
        const announceIfWaiting = () => {
          if (registration.waiting && navigator.serviceWorker.controller) announceUpdate();
        };
        const watchInstall = () => {
          const worker = registration.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) announceUpdate();
          });
        };
        registration.addEventListener('updatefound', watchInstall);
        watchInstall();
        announceIfWaiting();

        let updateAccepted = false;
        const acceptUpdate = () => {
          updateAccepted = true;
          registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
        };
        window.addEventListener('app-update-accepted', acceptUpdate);

        // A tab left open across a deploy keeps running the JS/CSS it
        // already loaded — the server's cache headers only force a fresh
        // fetch on the *next* navigation, they can't reach into an
        // already-rendered page. This till/POS app is typically left open
        // for hours on shop computers, so without this a cashier would
        // keep seeing a stale build until someone manually reloads.
        // The waiting worker and prompt above let the operator choose when
        // the till is safe to refresh.
        let refreshing = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (!updateAccepted || refreshing || window.__SUPERMARTKERA_SW_REFRESHING) return;
          refreshing = true;
          window.__SUPERMARTKERA_SW_REFRESHING = true;
          window.location.reload();
        });

        // Proactively poll for a new deploy every 5 minutes instead of
        // only checking when the browser happens to re-navigate.
        setInterval(() => registration.update().catch(() => undefined), 5 * 60 * 1000);
      })
      .catch((error) => console.error('[SupermartKera PWA] Service worker registration failed', error));
  })
}

// ============================================================
// CRITICAL: Clear browser cache and prevent Farm Agent redirect
// ============================================================
(() => {
  console.log('🔧 [MAIN] Initializing Supermartkera anti-redirect protection...');

  // Get the correct base URL
  const protocol = window.location.protocol;
  const host = window.location.host;
  const correctBase = `${protocol}//${host}`;

  console.log('✅ [MAIN] Expected base URL:', correctBase);
  console.log('📍 Current URL:', window.location.href);

  // CRITICAL: Check if we're on Farm Agent or wrong domain
  const currentUrl = window.location.href.toLowerCase();
  if (currentUrl.includes('farm-agent.vercel.app')) {
    console.error('🚨 CRITICAL: You are on the WRONG DOMAIN!', currentUrl);
    console.error('🔄 Forcing redirect to:', correctBase);

    // Storage/cache from the wrong domain is genuinely stale here, so purge
    // it as part of recovering — but ONLY in this branch. This used to run
    // unconditionally on every single load (right domain included), which
    // meant the service worker's offline cache (sw.js) got wiped the moment
    // the app loaded even once more. An installed PWA opened a second time
    // offline then had nothing left to fall back to -- the browser's own
    // "No internet" page instead of the app, on every normal load, not just
    // this wrong-domain recovery case.
    console.log('🧹 Clearing Farm Agent related storage...');
    const keysToDelete = ['farm_agent_session', 'farm_agent_user', 'farm_agent_token'];
    keysToDelete.forEach(key => {
      try {
        localStorage.removeItem(key);
        sessionStorage.removeItem(key);
      } catch (e) {
        // Ignore errors
      }
    });
    if ('caches' in window) {
      caches.keys().then(names => {
        names.forEach(name => {
          caches.delete(name).catch(() => {});
        });
      }).catch(() => {});
    }

    window.location.href = `${correctBase}/customer-login`;
    throw new Error('Preventing redirect to wrong domain');
  }

  // Set Supermartkera context
  localStorage.setItem('current_app', 'supermartkera');
  localStorage.setItem('correct_base_url', correctBase);
  localStorage.setItem('app_initialized', Date.now().toString());
  
  // Verify we're on the right app
  console.log('✅ [MAIN] Supermartkera initialization complete');
  console.log('✅ [MAIN] Domain verified:', correctBase);
})();

// Initialize clock diagnostic to detect time sync issues
initClockDiagnostic();

// Sales rung up while offline live in IndexedDB and outlive the page. Start
// their sync after the first screen is interactive instead of delaying boot.
deferUntilIdle(() => {
  import('./services/posOfflineQueue.js')
    .then(({ startGlobalPosSync }) => startGlobalPosSync())
    .catch(() => undefined)
})

// Local-server cash sales are replayed against the LAN database, not the
// cloud Supabase project. Start this beside the cloud POS queue so a sale made
// while the node is briefly unreachable is still synced even if the cashier
// later opens the Admin screen first.
deferUntilIdle(() => {
  import('./services/localCashSaleQueue.js')
    .then(({ startGlobalLocalCashSaleSync }) => startGlobalLocalCashSaleSync())
    .catch(() => undefined)
})

// The legacy mock adapter is only needed by a few development-only screens.
// Load it after boot so it cannot slow the public/login/cashier first paint.
deferUntilIdle(() => {
  import('./services/mockApi.jsx')
    .then(({ default: setupMockAxios }) => setupMockAxios())
    .catch(() => undefined)
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <SupabaseResilienceMonitor />
      <App />
      <Suspense fallback={null}>
        <PWAInstallPrompt />
        <PushAlertsPrompt />
        <AppUpdatePrompt />
      </Suspense>
    </BrowserRouter>
  </StrictMode>,
)

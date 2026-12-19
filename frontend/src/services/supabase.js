import { createClient } from '@supabase/supabase-js'
import {
  beforeSupabaseRequest,
  classifySupabaseResponse,
  getSupabaseEndpointKey,
  isTransientError,
  recordCachedFallback,
  recordSupabaseFailure,
  recordSupabaseSuccess,
  RESILIENCE_CLASSIFICATION
} from './supabaseResilience';
import {
  loadSupabaseReadSnapshot,
  saveSupabaseReadSnapshot
} from './supabaseResilienceStorage';
import {
  configureSupabaseOutbox,
  enqueueSupabaseMutation
} from './supabaseOutbox';

// Supabase configuration
// A locally hosted business deployment can provide a public runtime config
// in /runtime-config.js. Build-time Vite values remain the default for the
// existing cloud deployments and development environments.
const runtimeConfig = typeof window !== 'undefined'
  ? (window.__APP_RUNTIME_CONFIG__ || {})
  : {};
const hasRuntimeSupabaseConfig = Boolean(runtimeConfig.supabaseUrl || runtimeConfig.supabaseAnonKey);
const supabaseUrl = hasRuntimeSupabaseConfig ? runtimeConfig.supabaseUrl : import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = hasRuntimeSupabaseConfig ? runtimeConfig.supabaseAnonKey : import.meta.env.VITE_SUPABASE_ANON_KEY;
const supabaseReadRelayUrl = runtimeConfig.supabaseReadRelayUrl || import.meta.env.VITE_SUPABASE_READ_RELAY_URL || null;

// These are public client settings. The installer may need them to claim a
// node through the cloud RPC; never add a service-role/secret key here.
export const supabaseConfig = Object.freeze({
  supabaseUrl,
  supabaseAnonKey,
  localBusinessServer: runtimeConfig.localBusinessServer === true,
  localServerEdition: runtimeConfig.localServerEdition === 'lite' ? 'lite' : 'full',
  nodeId: runtimeConfig.nodeId || null,
  businessType: runtimeConfig.businessType || null,
  businessId: runtimeConfig.businessId || null,
  supplierCompanyId: runtimeConfig.supplierCompanyId || null,
  supabaseReadRelayUrl,
  publicWebsiteUrl: runtimeConfig.publicWebsiteUrl || null,
  receiptIncludeQr: runtimeConfig.receiptIncludeQr === true,
});

console.log('🔧 [SUPABASE] Loading config...');
console.log('🔧 [SUPABASE] URL:', supabaseUrl ? supabaseUrl.substring(0, 30) + '...' : '❌ MISSING');
console.log('🔧 [SUPABASE] Key:', supabaseAnonKey ? supabaseAnonKey.substring(0, 20) + '...' : '❌ MISSING');

if (!supabaseUrl) {
  console.error('⚠️ Missing Supabase URL. Please check your environment variables.')
}

if (!supabaseAnonKey) {
  console.error('⚠️ Missing Supabase Anon Key. Please check your environment variables.')
}

// Strip expired auth hashes from the URL so Supabase never tries to use a
// stale implicit-flow token (e.g. an email-confirmation link clicked yesterday).
// Skip OAuth redirects (Google, etc.) — those carry a `provider_token` and are
// always fresh, so treating them with this "old email link" heuristic ends up
// wiping the just-issued access_token before Supabase's client can read it.
// A small grace window also absorbs minor device clock drift.
const STALE_HASH_GRACE_SECONDS = 300;
if (typeof window !== 'undefined' && window.location.hash) {
  const hash = window.location.hash;
  
  // Check if this is an auth-related hash
  if (hash.includes('access_token') || hash.includes('error')) {
    try {
      const params = new URLSearchParams(hash.slice(1));
      
      // ALWAYS clear error hashes immediately - these cause loops
      if (params.has('error') || params.has('error_description')) {
        const errorDesc = params.get('error_description') || params.get('error') || 'Unknown error';
        console.error('[SUPABASE] Auth error in URL:', errorDesc);
        
        // Clear the error hash immediately
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
        
        // Store the error for display
        sessionStorage.setItem('supabase_auth_error', errorDesc);
        
        // Redirect to login if not already there
        if (!window.location.pathname.includes('/login')) {
          window.location.href = '/login';
        }
      } else if (params.has('access_token') && !params.has('provider_token')) {
        // Not an OAuth flow, check for stale tokens
        const expiresAt = Number(params.get('expires_at') || 0);
        const nowSec = Math.floor(Date.now() / 1000);
        
        if (expiresAt > 0 && expiresAt < nowSec - STALE_HASH_GRACE_SECONDS) {
          console.warn('[SUPABASE] Stale auth URL detected — clearing hash to prevent 403 sign-out loop.');
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        }
      }
    } catch (err) { 
      console.error('[SUPABASE] Hash parsing failed:', err);
      // If we can't parse it, it's probably corrupt - clear it
      console.warn('[SUPABASE] Clearing corrupt auth hash');
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }
}

// Create Supabase client as singleton - Fixed pattern
let supabaseInstance = null
const IDENTITY_CACHE_TTL_MS = 5 * 60 * 1000;
let currentIdentityCache = null;
let currentIdentityPromise = null;

const clearCurrentIdentityCache = () => {
  currentIdentityCache = null;
  currentIdentityPromise = null;
};

const installAuthReadCache = (client) => {
  const authClient = client?.auth;
  if (!authClient || authClient.__dceGetUserCached) return;
  const originalGetUser = authClient.getUser.bind(authClient);
  let cachedResult = null;
  let cachedAt = 0;
  let pending = null;

  authClient.getUser = (...args) => {
    if (pending) return pending;
    if (cachedResult && Date.now() - cachedAt < IDENTITY_CACHE_TTL_MS) return Promise.resolve(cachedResult);
    pending = originalGetUser(...args)
      .then((result) => {
        if (!result?.error && result?.data?.user) {
          cachedResult = result;
          cachedAt = Date.now();
        } else {
          cachedResult = null;
          cachedAt = 0;
        }
        return result;
      })
      .finally(() => { pending = null; });
    return pending;
  };

  try {
    authClient.onAuthStateChange(() => {
      cachedResult = null;
      cachedAt = 0;
      pending = null;
      clearCurrentIdentityCache();
    });
  } catch { /* best effort */ }
  authClient.__dceGetUserCached = true;
};

const configuredRequestTimeout = Number(runtimeConfig.supabaseRequestTimeoutMs || import.meta.env.VITE_SUPABASE_REQUEST_TIMEOUT_MS || 12_000);
const SUPABASE_REQUEST_TIMEOUT_MS = Math.max(3_000, Math.min(60_000, Number.isFinite(configuredRequestTimeout) ? configuredRequestTimeout : 12_000));
const SUPABASE_RETRY_DELAYS_MS = [350, 1_000, 2_500];
const RETRYABLE_RESPONSE_STATUS = new Set([429, 500, 502, 503, 504]);
const SAFE_RETRY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const READ_CACHE_MAX_BODY_BYTES = 2_000_000;

const makeAbortError = () => {
  try {
    return new DOMException('The operation was aborted.', 'AbortError');
  } catch {
    const error = new Error('The operation was aborted.');
    error.name = 'AbortError';
    return error;
  }
};

const getHeader = (headers, name) => {
  try { return new Headers(headers || {}).get(name); } catch { return null; }
};

const headersToObject = (headers) => {
  const result = {};
  try {
    new Headers(headers || {}).forEach((value, key) => {
      // Access tokens are intentionally never written to the persistent outbox.
      if (key.toLowerCase() !== 'authorization') result[key] = value;
    });
  } catch { /* malformed caller headers */ }
  return result;
};

const getStoredAccessToken = () => {
  try {
    const raw = localStorage.getItem('supabase.auth.token');
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed?.access_token || parsed?.currentSession?.access_token || null;
  } catch {
    return null;
  }
};

const getUserScope = (headers) => {
  const authorization = getHeader(headers, 'authorization') || '';
  const token = authorization.replace(/^Bearer\s+/i, '').trim();
  if (!token || token === supabaseAnonKey) return 'anonymous';
  try {
    const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = encoded.padEnd(encoded.length + ((4 - (encoded.length % 4)) % 4), '=');
    const payload = JSON.parse(globalThis.atob(padded));
    return payload.sub || 'authenticated';
  } catch {
    // Never share an unidentified user's cached rows with another account on
    // a shared till. A token suffix is only a cache namespace, not a secret.
    return `token:${token.slice(-16)}`;
  }
};

const isCacheableRead = (url, method) => {
  if (String(method).toUpperCase() !== 'GET') return false;
  const value = String(url);
  return value.includes('/rest/v1/') || value.includes('/auth/v1/user');
};

const readCacheKey = (url, headers) => `${getUserScope(headers)}:${String(url)}`;

const responseHeadersToObject = (response) => {
  const result = {};
  response.headers?.forEach?.((value, key) => { result[key] = value; });
  return result;
};

const cacheSuccessfulRead = async (url, response, headers) => {
  if (!isCacheableRead(url, 'GET') || !response?.ok) return;
  const contentType = response.headers?.get?.('content-type') || '';
  if (!/json|text\//i.test(contentType)) return;
  try {
    const body = await response.clone().text();
    if (!body || body.length > READ_CACHE_MAX_BODY_BYTES) return;
    await saveSupabaseReadSnapshot(readCacheKey(url, headers), body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeadersToObject(response),
      source: 'supabase'
    });
  } catch { /* caching is best effort and never delays a live response */ }
};

const cachedResponse = (snapshot) => {
  if (!snapshot || typeof Response === 'undefined') return null;
  const headers = new Headers(snapshot.headers || { 'content-type': 'application/json' });
  headers.set('X-Supabase-Resilience-Fallback', 'cached');
  headers.set('X-Supabase-Cache-At', String(snapshot.cachedAt || 0));
  return new Response(snapshot.body, {
    status: snapshot.status || 200,
    statusText: snapshot.statusText || 'OK',
    headers
  });
};

const tryReadRelay = async (url, method, headers, endpoint) => {
  if (!supabaseReadRelayUrl || String(method).toUpperCase() !== 'GET' || typeof fetch !== 'function') return null;
  try {
    const relayTarget = new URL(supabaseReadRelayUrl, typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
    relayTarget.searchParams.set('target', String(url));
    const controller = new AbortController();
    const timeoutId = globalThis.setTimeout(() => controller.abort(makeAbortError()), 5_000);
    const relayHeaders = new Headers(headers || {});
    relayHeaders.set('X-Supabase-Resilience-Relay', '1');
    const response = await fetch(relayTarget.toString(), { method: 'GET', headers: relayHeaders, signal: controller.signal });
    globalThis.clearTimeout(timeoutId);
    if (response.ok) {
      recordCachedFallback(endpoint, Date.now(), 'relay');
      return response;
    }
  } catch { /* relay is optional and never blocks the local cache fallback */ }
  return null;
};

const tryReadFallback = async (url, method, headers, endpoint) => {
  if (!isCacheableRead(url, method)) return null;
  const relayResponse = await tryReadRelay(url, method, headers, endpoint);
  if (relayResponse) return relayResponse;
  const snapshot = await loadSupabaseReadSnapshot(readCacheKey(url, headers));
  const response = cachedResponse(snapshot);
  if (response) recordCachedFallback(endpoint, snapshot.cachedAt, snapshot.source);
  return response;
};

const canQueueWrite = (url, method, init) => {
  const normalizedMethod = String(method).toUpperCase();
  if (SAFE_RETRY_METHODS.has(normalizedMethod) || String(url).includes('/auth/v1/')) return false;
  if (typeof init?.body !== 'string' || init.body.length > READ_CACHE_MAX_BODY_BYTES) return false;
  const contentType = getHeader(init.headers, 'content-type') || '';
  return /json/i.test(contentType);
};

const queueFailedWrite = async (url, method, init, classification, errorOrResponse) => {
  if (!canQueueWrite(url, method, init)) return null;
  const headers = headersToObject(init.headers);
  const endpoint = getSupabaseEndpointKey(url, method);
  const status = errorOrResponse?.status;
  return enqueueSupabaseMutation({
    url,
    method,
    headers,
    body: init.body,
    userId: getUserScope(init.headers),
    service: endpoint,
    reason: errorOrResponse?.message || (status ? `HTTP ${status}` : 'Supabase request failed'),
    classification
  });
};

const waitBeforeRetry = (delayMs, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) {
    reject(signal.reason || makeAbortError());
    return;
  }

  let timerId;
  const abort = () => {
    globalThis.clearTimeout(timerId);
    timerId = null;
    signal?.removeEventListener('abort', abort);
    reject(signal.reason || makeAbortError());
  };

  timerId = globalThis.setTimeout(() => {
    signal?.removeEventListener('abort', abort);
    resolve();
  }, delayMs);
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
});

const fetchWithSupabaseRetry = async (url, init = {}, attempt = 0, options = {}) => {
  const requestUrl = String(url);
  const method = String(init.method || 'GET').toUpperCase();
  const isAuthRequest = requestUrl.includes('/auth/v1/');
  const mayRetry = isAuthRequest || SAFE_RETRY_METHODS.has(method);
  const callerSignal = init.signal;
  const endpoint = getSupabaseEndpointKey(requestUrl, method);

  if (callerSignal?.aborted) throw callerSignal.reason || makeAbortError();

  const circuit = beforeSupabaseRequest(endpoint, options);
  if (!circuit.allowed) {
    const circuitError = new Error(`Supabase circuit is open for ${endpoint}.`);
    circuitError.name = 'SupabaseCircuitOpenError';
    circuitError.status = 503;
    circuitError.retryAt = circuit.retryAt;
    recordSupabaseFailure(endpoint, circuitError, { timedOut: true });
    const fallback = await tryReadFallback(requestUrl, method, init.headers, endpoint);
    if (fallback) return fallback;
    // Local-server writes have their own local-first queues (cash sales in
    // particular must preserve the local staff JWT and be replayed against
    // this node, never against the cloud outbox). Cloud deployments keep the
    // generic Supabase outbox behavior.
    if (!options.skipOutbox && !runtimeConfig.localBusinessServer) {
      await queueFailedWrite(requestUrl, method, init, RESILIENCE_CLASSIFICATION.TRANSIENT_DEGRADED, circuitError);
    }
    throw circuitError;
  }

  const controller = new AbortController();
  let timedOut = false;
  let timeoutId = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort(makeAbortError());
  }, options.timeoutMs || SUPABASE_REQUEST_TIMEOUT_MS);
  const abortFromCaller = () => controller.abort(callerSignal.reason || makeAbortError());
  callerSignal?.addEventListener('abort', abortFromCaller, { once: true });
  const cleanup = () => {
    window.clearTimeout(timeoutId);
    timeoutId = null;
    callerSignal?.removeEventListener('abort', abortFromCaller);
  };

  let response;
  try {
    // Preserve the signal supplied by supabase-js. The old implementation
    // replaced it with its own controller, which turned normal Auth retries
    // into "signal is aborted without reason" errors.
    response = await fetch(requestUrl, {
      ...init,
      signal: controller.signal,
    });
  } catch (error) {
    cleanup();
    if (callerSignal?.aborted) throw error;
    const classification = recordSupabaseFailure(endpoint, error, { timedOut, networkError: true });
    const canRetry = !options.noRetry
      && mayRetry
      && attempt < SUPABASE_RETRY_DELAYS_MS.length
      && !callerSignal?.aborted
      && (timedOut || isTransientError(error, { timedOut, networkError: true }));
    if (!canRetry) {
      const fallback = await tryReadFallback(requestUrl, method, init.headers, endpoint);
      if (fallback) return fallback;
      if (!options.skipOutbox && !runtimeConfig.localBusinessServer) {
        await queueFailedWrite(requestUrl, method, init, classification, error);
      }
      throw error;
    }
    await waitBeforeRetry(SUPABASE_RETRY_DELAYS_MS[attempt], callerSignal);
    return fetchWithSupabaseRetry(requestUrl, init, attempt + 1, options);
  }
  cleanup();

  const classification = classifySupabaseResponse(response);
  if (classification === RESILIENCE_CLASSIFICATION.HEALTHY) {
    recordSupabaseSuccess(endpoint);
    void cacheSuccessfulRead(requestUrl, response, init.headers);
    return response;
  }

  recordSupabaseFailure(endpoint, response);
  const canRetry = !options.noRetry
    && mayRetry
    && RETRYABLE_RESPONSE_STATUS.has(response.status)
    && attempt < SUPABASE_RETRY_DELAYS_MS.length
    && !callerSignal?.aborted;
  if (canRetry) {
    const retryAfterHeader = Number(response.headers?.get?.('retry-after') || 0);
    const retryAfterMs = retryAfterHeader > 0 ? Math.min(30_000, retryAfterHeader * 1_000) : SUPABASE_RETRY_DELAYS_MS[attempt];
    try { response.body?.cancel?.(); } catch { /* response body already closed */ }
    await waitBeforeRetry(retryAfterMs, callerSignal);
    return fetchWithSupabaseRetry(requestUrl, init, attempt + 1, options);
  }

  const fallback = await tryReadFallback(requestUrl, method, init.headers, endpoint);
  if (fallback) return fallback;
  if (!options.skipOutbox && !runtimeConfig.localBusinessServer) {
    await queueFailedWrite(requestUrl, method, init, classification, response);
  }
  return response;
};

const replaySupabaseOutboxMutation = (item) => {
  const headers = new Headers(item.headers || {});
  const token = getStoredAccessToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  headers.set('X-Supabase-Outbox-Replay', '1');
  return fetchWithSupabaseRetry(item.url, {
    method: item.method,
    headers,
    body: item.body
  }, 0, { skipOutbox: true });
};

let healthProbeTimer = null;
const probeSupabaseHealth = async () => {
  if (!supabaseUrl || !supabaseAnonKey || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  try {
    await fetchWithSupabaseRetry(`${String(supabaseUrl).replace(/\/+$/, '')}/auth/v1/settings`, {
      method: 'GET',
      headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}` }
    }, 0, { bypassCircuit: true, skipOutbox: true, noRetry: true, timeoutMs: 5_000 });
  } catch { /* the classifier and circuit state already record the failure */ }
};

const startSupabaseHealthProbe = () => {
  if (healthProbeTimer || typeof window === 'undefined') return;
  healthProbeTimer = window.setInterval(probeSupabaseHealth, 30_000);
  window.addEventListener('online', probeSupabaseHealth);
};

function initSupabase() {
  if (!supabaseInstance) {
    // Other apps in this workspace (ICAN, mybodaguy) get bundled onto this
    // page via cross-app imports (e.g. ICANWalletPage, CustomerDashboard)
    // and point at the same Supabase project. Reuse whichever client for
    // this project URL was created first to avoid a second GoTrueClient
    // fighting over the same auth session.
    const sharedClients = (globalThis.__ICANERACOIN_SUPABASE_CLIENTS__ ||= {});
    if (sharedClients[supabaseUrl]) {
      supabaseInstance = sharedClients[supabaseUrl];
      installAuthReadCache(supabaseInstance);
      configureSupabaseOutbox({ replay: replaySupabaseOutboxMutation });
      startSupabaseHealthProbe();
      console.log('✅ Supabase client reused from existing instance for this project');
      return supabaseInstance;
    }

    supabaseInstance = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
        flowType: 'implicit',
        storage: localStorage,
        storageKey: 'supabase.auth.token',
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
      global: {
        headers: {
          'Connection': 'keep-alive'
        },
        fetch: function(url, init) {
          // Local staff tokens are signed by the node's private JWT secret.
          // Keep Supabase Auth available for the online app, but attach this
          // custom session to local REST/Storage requests in business-server
          // mode so Postgres RLS validates the staff role on every write.
          const authTarget = String(url).includes('/rest/v1/') || String(url).includes('/storage/v1/');
          if (runtimeConfig.localBusinessServer && authTarget && typeof sessionStorage !== 'undefined') {
            try {
              const localSession = JSON.parse(sessionStorage.getItem('business_local_staff_session_v1') || 'null');
              if (localSession?.accessToken && Number(localSession.expiresAt) > Date.now()) {
                const requestHeaders = new Headers(init?.headers || {});
                requestHeaders.set('Authorization', `Bearer ${localSession.accessToken}`);
                init = { ...init, headers: requestHeaders };
              }
            } catch { /* no signed-in local staff session */ }
          }

          return fetchWithSupabaseRetry(url, init);
        }
      }
    })
    installAuthReadCache(supabaseInstance);
    configureSupabaseOutbox({ replay: replaySupabaseOutboxMutation });
    startSupabaseHealthProbe();
    sharedClients[supabaseUrl] = supabaseInstance
    console.log('✅ Supabase client initialized with mobile-optimized settings')
  }
  return supabaseInstance
}

// Initialize immediately on module load
export const supabase = initSupabase()

// Auth/profile resolution is used by route guards, portal loaders, offline
// replay, and many services. Keep one promise per active auth session so a
// page with several children does not repeat both /auth/v1/user and the
// public.users lookup. Auth events clear it synchronously before consumers
// receive the event.
export const getCurrentIdentity = async ({ force = false } = {}) => {
  if (force) clearCurrentIdentityCache();

  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const sessionUserId = session?.user?.id || null;

  if (!sessionUserId) {
    currentIdentityCache = { userId: null, value: { authUser: null, user: null, profile: null, userId: null }, expiresAt: Date.now() + 5_000 };
    return currentIdentityCache.value;
  }

  if (!force && currentIdentityCache?.userId === sessionUserId && currentIdentityCache.expiresAt > Date.now()) {
    return currentIdentityCache.value;
  }
  if (!force && currentIdentityPromise) return currentIdentityPromise;

  currentIdentityPromise = (async () => {
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError) throw userError;
    if (!user) return { authUser: null, user: null, profile: null, userId: null };

    const { data: profile, error: profileError } = await supabase
      .from('users')
      .select('id, auth_id, email, full_name, role, is_active, supermarket_id, manager_id, avatar_url, phone, created_at')
      .or(`auth_id.eq.${user.id},id.eq.${user.id}`)
      .limit(1)
      .maybeSingle();
    if (profileError) throw profileError;

    return {
      authUser: user,
      user: profile || user,
      profile: profile || null,
      userId: user.id,
      role: profile?.role?.toLowerCase?.() || user.user_metadata?.role || user.app_metadata?.role || null,
      supermarketId: profile?.supermarket_id || null
    };
  })();

  const pending = currentIdentityPromise;
  pending.then((value) => {
    if (currentIdentityPromise !== pending) return;
    currentIdentityPromise = null;
    currentIdentityCache = {
      userId: value.userId,
      value,
      expiresAt: Date.now() + (value.userId ? IDENTITY_CACHE_TTL_MS : 5_000)
    };
  }, () => {
    if (currentIdentityPromise === pending) currentIdentityPromise = null;
  });
  return pending;
};

// Install one cache invalidator even for components that subscribe directly
// to supabase.auth instead of using the wrapper below.
try {
  supabase.auth.onAuthStateChange(() => clearCurrentIdentityCache());
} catch { /* auth may be unavailable during a static/demo build */ }

// A throw-away client that never stores or refreshes a session. "Sign in with
// ICANera" checks the password and the two-step code on this one, and only
// hands the finished session to the app-wide client above, so the app never
// sees a half-signed-in (password-only) session for an account that has
// two-step verification turned on.
export const createIsolatedAuthClient = () => {
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('Supabase is not configured.')
  }

  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
      storageKey: 'icanera-signin-isolated',
    },
    global: { fetch: fetchWithSupabaseRetry }
  })
}

// OAuth navigation happens outside the React app, so a Supabase 504 normally
// leaves the browser displaying a raw gateway error page. Check the public Auth
// settings endpoint first and let the login screen show a retryable message
// while the Auth service is unavailable. This deliberately uses a short,
// independent timeout rather than the normal data-request retry policy.
export const checkSupabaseAuthAvailability = async (timeoutMs = 5_000) => {
  if (!supabaseUrl || !supabaseAnonKey) {
    return { available: false, error: new Error('Supabase is not configured.') };
  }

  try {
    const response = await fetchWithSupabaseRetry(`${String(supabaseUrl).replace(/\/+$/, '')}/auth/v1/settings`, {
      method: 'GET',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
      }
    }, 0, { bypassCircuit: true, skipOutbox: true, noRetry: true, timeoutMs });
    if (!response.ok) {
      return { available: false, error: new Error(`Supabase Auth returned HTTP ${response.status}.`) };
    }
    return { available: true, error: null };
  } catch (error) {
    return { available: false, error };
  }
};

// Authentication helpers
export const auth = {
  // Sign up with email and password
  signUp: async (email, password, options = {}) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options
    })
    return { data, error }
  },

  // Sign in with email and password
  signIn: async (email, password) => {
    clearCurrentIdentityCache();
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password
    })
    return { data, error }
  },

  // Sign out
  signOut: async () => {
    const { error } = await supabase.auth.signOut()
    clearCurrentIdentityCache();
    return { error }
  },

  // Complete logout - clears all sessions and storage
  completeLogout: async () => {
    try {
      // Sign out from Supabase
      await supabase.auth.signOut();
      clearCurrentIdentityCache();
      
      // Clear all storage
      localStorage.clear();
      sessionStorage.clear();
      
      // Clear cookies
      if (typeof document !== 'undefined') {
        document.cookie.split(";").forEach(cookie => {
          document.cookie = cookie.replace(/^ +/, "").replace(/=.*/, "=;expires=" + new Date().toUTCString() + ";path=/");
        });
      }
      
      // Clear the URL hash if it exists
      if (typeof window !== 'undefined' && window.location.hash) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      
      return { error: null };
    } catch (error) {
      console.error('Complete logout error:', error);
      return { error };
    }
  },

  // Get current session
  getSession: async () => {
    const { data: { session }, error } = await supabase.auth.getSession()
    return { session, error }
  },

  // Get current user
  getUser: async () => {
    const { data: { user }, error } = await supabase.auth.getUser()
    return { user, error }
  },

  // Shared authenticated user + public.users profile resolution.
  getCurrentIdentity,

  // Reset password. Explicit redirectTo matters here: this Supabase project
  // is shared across multiple apps (ICAN, mybodaguy, this one), so leaving
  // it out would fall back to the project's single dashboard-configured Site
  // URL — which may point at a different app's domain entirely.
  resetPassword: async (email) => {
    const { data, error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`
    })
    return { data, error }
  },

  // Update user
  updateUser: async (updates) => {
    const { data, error } = await supabase.auth.updateUser(updates)
    return { data, error }
  },

  // Listen for auth changes
  onAuthStateChange: (callback) => {
    return supabase.auth.onAuthStateChange((event, session) => {
      clearCurrentIdentityCache();
      return callback(event, session);
    })
  }
}

// Database helpers
export const db = {
  // Generic select function
  from: (table) => supabase.from(table),

  // Real-time subscriptions
  subscribe: (table, callback, filter = '*') => {
    return supabase
      .channel(`${table}_changes`)
      .on('postgres_changes', 
        { 
          event: filter, 
          schema: 'public', 
          table: table 
        }, 
        callback
      )
      .subscribe()
  },

  // Unsubscribe from channel
  unsubscribe: (channel) => {
    return supabase.removeChannel(channel)
  },

  // Execute RPC functions
  rpc: (functionName, params = {}) => {
    return supabase.rpc(functionName, params)
  }
}

// Storage helpers
export const storage = {
  // Get storage bucket
  bucket: (bucketName) => supabase.storage.from(bucketName),

  // Upload file
  upload: async (bucketName, path, file, options = {}) => {
    const { data, error } = await supabase.storage
      .from(bucketName)
      .upload(path, file, options)
    return { data, error }
  },

  // Download file
  download: async (bucketName, path) => {
    const { data, error } = await supabase.storage
      .from(bucketName)
      .download(path)
    return { data, error }
  },

  // Get public URL
  getPublicUrl: (bucketName, path) => {
    const { data } = supabase.storage
      .from(bucketName)
      .getPublicUrl(path)
    return data
  },

  // Remove file
  remove: async (bucketName, paths) => {
    const { data, error } = await supabase.storage
      .from(bucketName)
      .remove(paths)
    return { data, error }
  }
}

// Utility functions
export const utils = {
  // Check if user is authenticated
  isAuthenticated: async () => {
    const { session } = await auth.getSession()
    return !!session
  },

  // Get user role
  getUserRole: async () => {
    const { user } = await auth.getUser()
    return user?.user_metadata?.role || user?.app_metadata?.role
  },

  // Handle Supabase errors
  handleError: (error) => {
    console.error('Supabase Error:', error)
    
    if (error?.code === 'PGRST116') {
      return 'No data found'
    }
    
    if (error?.code === '23505') {
      return 'This record already exists'
    }
    
    if (error?.code === '23503') {
      return 'Cannot delete: record is referenced by other data'
    }
    
    return error?.message || 'An unexpected error occurred'
  }
}

// Test connection function
export const testConnection = async () => {
  try {
    // Try to query a non-existent table to test connection
    const { error } = await supabase.from('_connection_test').select('*').limit(1)
    
    // If we get error codes PGRST116 or PGRST205, it means connection is working but table doesn't exist (which is expected)
    if (error && (error.code === 'PGRST116' || error.code === 'PGRST205')) {
      console.log('✅ Supabase connected successfully! (Table not found error is expected)')
      return true
    }
    
    // If we get other errors, there might be a real connection issue
    if (error) {
      console.error('❌ Supabase connection error:', error)
      return false
    }
    
    // If no error at all, connection is definitely working
    console.log('✅ Supabase connected successfully!')
    return true
  } catch (err) {
    console.error('❌ Supabase connection failed:', err)
    return false
  }
}

export default supabase

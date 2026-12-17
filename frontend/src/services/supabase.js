import { createClient } from '@supabase/supabase-js'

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

// These are public client settings. The installer may need them to claim a
// node through the cloud RPC; never add a service-role/secret key here.
export const supabaseConfig = Object.freeze({
  supabaseUrl,
  supabaseAnonKey,
  localBusinessServer: runtimeConfig.localBusinessServer === true,
  localServerEdition: runtimeConfig.localServerEdition === 'lite' ? 'lite' : 'full',
  businessType: runtimeConfig.businessType || null,
  businessId: runtimeConfig.businessId || null,
  supplierCompanyId: runtimeConfig.supplierCompanyId || null,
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

const SUPABASE_REQUEST_TIMEOUT_MS = 45_000;
const SUPABASE_RETRY_DELAYS_MS = [350, 1_000];
const RETRYABLE_RESPONSE_STATUS = new Set([502, 503, 504]);
const SAFE_RETRY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const makeAbortError = () => {
  try {
    return new DOMException('The operation was aborted.', 'AbortError');
  } catch {
    const error = new Error('The operation was aborted.');
    error.name = 'AbortError';
    return error;
  }
};

const waitBeforeRetry = (delayMs, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) {
    reject(signal.reason || makeAbortError());
    return;
  }

  let timerId;
  const abort = () => {
    window.clearTimeout(timerId);
    timerId = null;
    signal?.removeEventListener('abort', abort);
    reject(signal.reason || makeAbortError());
  };

  timerId = window.setTimeout(() => {
    signal?.removeEventListener('abort', abort);
    resolve();
  }, delayMs);
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
});

const isTransientFetchError = (error) => {
  if (!error || error.name === 'AbortError') return false;
  return /failed to fetch|networkerror|network request failed|network error|load failed|fetch failed|econn|enotfound/i.test(
    error.message || String(error)
  );
};

// Supabase occasionally returns a gateway error while Auth or PostgREST is
// restarting. Retrying only Auth calls and idempotent reads prevents a short
// outage from becoming a failed login or an empty portal, while avoiding
// duplicate writes such as sales or inventory updates.
const fetchWithSupabaseRetry = async (url, init = {}, attempt = 0) => {
  const requestUrl = String(url);
  const method = String(init.method || 'GET').toUpperCase();
  const isAuthRequest = requestUrl.includes('/auth/v1/');
  const mayRetry = isAuthRequest || SAFE_RETRY_METHODS.has(method);
  const callerSignal = init.signal;

  if (callerSignal?.aborted) throw callerSignal.reason || makeAbortError();

  const controller = new AbortController();
  let timedOut = false;
  let timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort(makeAbortError());
  }, SUPABASE_REQUEST_TIMEOUT_MS);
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
    const canRetry = mayRetry
      && attempt < SUPABASE_RETRY_DELAYS_MS.length
      && !callerSignal?.aborted
      && (timedOut || isTransientFetchError(error));
    if (!canRetry) throw error;
    await waitBeforeRetry(SUPABASE_RETRY_DELAYS_MS[attempt], callerSignal);
    return fetchWithSupabaseRetry(requestUrl, init, attempt + 1);
  }
  cleanup();

  const canRetry = mayRetry
    && RETRYABLE_RESPONSE_STATUS.has(response.status)
    && attempt < SUPABASE_RETRY_DELAYS_MS.length
    && !callerSignal?.aborted;
  if (!canRetry) return response;

  try { response.body?.cancel?.(); } catch { /* response body already closed */ }
  await waitBeforeRetry(SUPABASE_RETRY_DELAYS_MS[attempt], callerSignal);
  return fetchWithSupabaseRetry(requestUrl, init, attempt + 1);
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
    sharedClients[supabaseUrl] = supabaseInstance
    console.log('✅ Supabase client initialized with mobile-optimized settings')
  }
  return supabaseInstance
}

// Initialize immediately on module load
export const supabase = initSupabase()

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
  })
}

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
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password
    })
    return { data, error }
  },

  // Sign out
  signOut: async () => {
    const { error } = await supabase.auth.signOut()
    return { error }
  },

  // Complete logout - clears all sessions and storage
  completeLogout: async () => {
    try {
      // Sign out from Supabase
      await supabase.auth.signOut();
      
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
    return supabase.auth.onAuthStateChange(callback)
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

// Shared health, error classification, and circuit-breaker state for every
// request made through the application's Supabase client.

export const RESILIENCE_CLASSIFICATION = Object.freeze({
  TRANSIENT_DEGRADED: 'TRANSIENT_DEGRADED',
  RESTRICTED_OR_DENIED: 'RESTRICTED_OR_DENIED',
  HEALTHY: 'HEALTHY'
});

const TRANSIENT_STATUSES = new Set([429, 500, 502, 503, 504]);
const RESTRICTED_STATUSES = new Set([401, 403]);
const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_BASE_COOLDOWN_MS = 5_000;
const CIRCUIT_MAX_COOLDOWN_MS = 5 * 60_000;

const circuits = new Map();
const listeners = new Set();

let state = {
  classification: RESILIENCE_CLASSIFICATION.HEALTHY,
  mode: 'healthy',
  dataFreshness: 'live',
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  lastEndpoint: null,
  lastReason: null,
  lastStatus: null,
  lastFailureAt: null,
  lastHealthyAt: null,
  pendingOutboxCount: 0,
  blockedOutboxCount: 0,
  openCircuitCount: 0
};

// useSyncExternalStore requires getSnapshot() to return the same value until
// the external store actually changes. Creating a new object on every read
// makes React believe the store changed during its own consistency check and
// can produce an infinite render loop (React error #185).
let snapshot = null;

function createSnapshot() {
  return Object.freeze({ ...state, openCircuitCount: countOpenCircuits() });
}

const now = () => Date.now();

function emit() {
  const snapshot = getResilienceSnapshot();
  listeners.forEach((listener) => {
    try { listener(snapshot); } catch (error) { console.warn('[Supabase resilience] listener failed:', error); }
  });
  if (typeof window !== 'undefined') {
    try { window.dispatchEvent(new CustomEvent('supabase-resilience-change', { detail: snapshot })); } catch { /* older browser */ }
  }
}

function setState(patch) {
  const nextState = { ...state, ...patch };
  const changed = Object.keys(nextState).some((key) => nextState[key] !== state[key]);
  if (!changed) return;
  state = nextState;
  snapshot = createSnapshot();
  emit();
}

function normalizedMessage(errorOrResponse) {
  if (!errorOrResponse) return '';
  if (typeof errorOrResponse === 'string') return errorOrResponse;
  return [errorOrResponse.message, errorOrResponse.error_description, errorOrResponse.error]
    .filter(Boolean)
    .join(' ');
}

function responseStatus(errorOrResponse) {
  if (typeof errorOrResponse?.status === 'number') return errorOrResponse.status;
  if (typeof errorOrResponse?.statusCode === 'number') return errorOrResponse.statusCode;
  if (typeof errorOrResponse?.statusCode === 'string' && /^\d+$/.test(errorOrResponse.statusCode)) {
    return Number(errorOrResponse.statusCode);
  }
  return null;
}

export function isTransientError(error, context = {}) {
  if (context.timedOut || context.networkError) return true;
  const status = responseStatus(error);
  if (status != null && TRANSIENT_STATUSES.has(status)) return true;
  const message = normalizedMessage(error);
  if (error?.name === 'AuthRetryableFetchError') return true;
  if (error?.name === 'AbortError' && /abort|timeout|timed out/i.test(message)) return true;
  return /failed to fetch|networkerror|network request failed|network error|load failed|fetch failed|econn|enotfound|timeout|timed out|bad gateway|service unavailable|gateway time-?out|temporarily unavailable|too many requests|\b(429|500|502|503|504|522|523|524)\b/i.test(message);
}

export function isRestrictedError(error) {
  const status = responseStatus(error);
  if (status != null && RESTRICTED_STATUSES.has(status)) return true;
  if (status != null && TRANSIENT_STATUSES.has(status)) {
    return /project.*(paused|restricted|suspend|inactive)|service.*(restricted|disabled)/i.test(normalizedMessage(error));
  }
  if (error?.code === '42501' || error?.code === 'PGRST301' || error?.code === 'invalid_token') return true;
  return /row[- ]level security|permission denied|access denied|not allowed|forbidden|unauthorized|project.*(paused|restricted|suspend|inactive)|service.*(restricted|disabled)|api key.*(invalid|restricted)/i.test(normalizedMessage(error));
}

export function classifySupabaseError(error, context = {}) {
  if (isRestrictedError(error)) return RESILIENCE_CLASSIFICATION.RESTRICTED_OR_DENIED;
  if (isTransientError(error, context)) return RESILIENCE_CLASSIFICATION.TRANSIENT_DEGRADED;
  return RESILIENCE_CLASSIFICATION.HEALTHY;
}

export function classifySupabaseResponse(response) {
  if (RESTRICTED_STATUSES.has(response?.status)) return RESILIENCE_CLASSIFICATION.RESTRICTED_OR_DENIED;
  if (TRANSIENT_STATUSES.has(response?.status)) return RESILIENCE_CLASSIFICATION.TRANSIENT_DEGRADED;
  return RESILIENCE_CLASSIFICATION.HEALTHY;
}

export function getSupabaseEndpointKey(url, method = 'GET') {
  try {
    const parsed = new URL(String(url), typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
    const path = parsed.pathname.replace(/^\//, '');
    if (path.startsWith('auth/v1/')) return `auth:${path.slice('auth/v1/'.length).split('/')[0] || 'root'}`;
    if (path.startsWith('rest/v1/')) return `rest:${path.slice('rest/v1/'.length).split('/')[0] || 'root'}`;
    if (path.startsWith('storage/v1/')) return `storage:${path.slice('storage/v1/'.length).split('/')[0] || 'root'}`;
    return `${String(method).toUpperCase()}:${parsed.host}:${path}`;
  } catch {
    return `${String(method).toUpperCase()}:unknown`;
  }
}

function getCircuit(key) {
  let circuit = circuits.get(key);
  if (!circuit) {
    circuit = { failures: 0, openedAt: null, openUntil: 0, backoffLevel: 0, halfOpen: false };
    circuits.set(key, circuit);
  }
  return circuit;
}

function countOpenCircuits() {
  const timestamp = now();
  return [...circuits.values()].filter((circuit) => circuit.openUntil > timestamp || circuit.halfOpen).length;
}

export function beforeSupabaseRequest(endpoint, { bypassCircuit = false } = {}) {
  const circuit = getCircuit(endpoint);
  const timestamp = now();
  if (bypassCircuit) return { allowed: true, probe: false };
  if (!circuit.openUntil || timestamp >= circuit.openUntil) {
    if (circuit.openUntil) circuit.halfOpen = true;
    return { allowed: true, probe: Boolean(circuit.halfOpen) };
  }
  return { allowed: false, probe: false, retryAt: circuit.openUntil };
}

export function recordSupabaseSuccess(endpoint) {
  const circuit = getCircuit(endpoint);
  circuit.failures = 0;
  circuit.openedAt = null;
  circuit.openUntil = 0;
  circuit.backoffLevel = 0;
  circuit.halfOpen = false;
  setState({
    classification: RESILIENCE_CLASSIFICATION.HEALTHY,
    mode: 'healthy',
    dataFreshness: 'live',
    online: true,
    lastEndpoint: endpoint,
    lastReason: null,
    lastStatus: null,
    lastHealthyAt: now(),
    openCircuitCount: countOpenCircuits()
  });
}

export function recordSupabaseFailure(endpoint, errorOrResponse, context = {}) {
  const classification = classifySupabaseError(errorOrResponse, context);
  const status = responseStatus(errorOrResponse);
  const reason = normalizedMessage(errorOrResponse) || (status ? `HTTP ${status}` : 'Supabase request failed');
  const circuit = getCircuit(endpoint);

  if (classification === RESILIENCE_CLASSIFICATION.TRANSIENT_DEGRADED) {
    circuit.failures += 1;
    if (circuit.failures >= CIRCUIT_FAILURE_THRESHOLD) {
      circuit.backoffLevel = Math.min(circuit.backoffLevel + 1, 8);
      const base = Math.min(CIRCUIT_MAX_COOLDOWN_MS, CIRCUIT_BASE_COOLDOWN_MS * (2 ** (circuit.backoffLevel - 1)));
      const jitter = Math.floor(Math.random() * Math.max(250, base * 0.25));
      circuit.openedAt = now();
      circuit.openUntil = now() + Math.min(CIRCUIT_MAX_COOLDOWN_MS, base + jitter);
      circuit.halfOpen = false;
    }
    setState({
      classification,
      mode: 'degraded',
      dataFreshness: 'cached',
      online: true,
      lastEndpoint: endpoint,
      lastReason: reason,
      lastStatus: status,
      lastFailureAt: now(),
      openCircuitCount: countOpenCircuits()
    });
  } else if (classification === RESILIENCE_CLASSIFICATION.RESTRICTED_OR_DENIED) {
    setState({
      classification,
      mode: 'restricted',
      dataFreshness: 'cached',
      online: true,
      lastEndpoint: endpoint,
      lastReason: reason,
      lastStatus: status,
      lastFailureAt: now(),
      openCircuitCount: countOpenCircuits()
    });
  }
  return classification;
}

export function recordCachedFallback(endpoint, cachedAt, source = 'indexeddb') {
  setState({
    classification: state.classification === RESILIENCE_CLASSIFICATION.HEALTHY
      ? RESILIENCE_CLASSIFICATION.TRANSIENT_DEGRADED
      : state.classification,
    mode: state.mode === 'healthy' ? 'degraded' : state.mode,
    dataFreshness: 'cached',
    lastEndpoint: endpoint,
    lastReason: `Showing saved data from ${source}${cachedAt ? ` (${Math.max(0, now() - cachedAt)}ms old)` : ''}`,
    openCircuitCount: countOpenCircuits()
  });
}

export function setNetworkState(online) {
  setState({ online: Boolean(online), ...(online ? {} : { mode: 'offline', dataFreshness: 'cached' }) });
}

export function setPendingOutboxCount(pendingOutboxCount, blockedOutboxCount = state.blockedOutboxCount) {
  setState({
    pendingOutboxCount: Math.max(0, Number(pendingOutboxCount) || 0),
    blockedOutboxCount: Math.max(0, Number(blockedOutboxCount) || 0)
  });
}

export function getResilienceSnapshot() {
  if (!snapshot) snapshot = createSnapshot();
  return snapshot;
}

export function getCircuitSnapshots() {
  return [...circuits.entries()].map(([endpoint, circuit]) => ({ endpoint, ...circuit }));
}

export function subscribeSupabaseResilience(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function resetSupabaseResilienceForTests() {
  circuits.clear();
  state = {
    classification: RESILIENCE_CLASSIFICATION.HEALTHY,
    mode: 'healthy',
    dataFreshness: 'live',
    online: true,
    lastEndpoint: null,
    lastReason: null,
    lastStatus: null,
    lastFailureAt: null,
    lastHealthyAt: null,
    pendingOutboxCount: 0,
    blockedOutboxCount: 0,
    openCircuitCount: 0
  };
  snapshot = createSnapshot();
  emit();
}

export const resilienceConfig = Object.freeze({
  transientStatuses: TRANSIENT_STATUSES,
  restrictedStatuses: RESTRICTED_STATUSES,
  circuitFailureThreshold: CIRCUIT_FAILURE_THRESHOLD,
  circuitBaseCooldownMs: CIRCUIT_BASE_COOLDOWN_MS,
  circuitMaxCooldownMs: CIRCUIT_MAX_COOLDOWN_MS
});


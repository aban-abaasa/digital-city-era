import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beforeSupabaseRequest,
  classifySupabaseError,
  classifySupabaseResponse,
  getSupabaseEndpointKey,
  getResilienceSnapshot,
  recordSupabaseFailure,
  recordSupabaseSuccess,
  resetSupabaseResilienceForTests,
  RESILIENCE_CLASSIFICATION
} from '../src/services/supabaseResilience.js';

test.afterEach(() => resetSupabaseResilienceForTests());

test('keeps the external-store snapshot stable between state changes', () => {
  assert.strictEqual(getResilienceSnapshot(), getResilienceSnapshot());
});

test('classifies rate limits and gateway failures as transient degraded', () => {
  assert.equal(classifySupabaseResponse({ status: 429 }), RESILIENCE_CLASSIFICATION.TRANSIENT_DEGRADED);
  assert.equal(classifySupabaseResponse({ status: 503 }), RESILIENCE_CLASSIFICATION.TRANSIENT_DEGRADED);
  assert.equal(
    classifySupabaseError(new TypeError('Failed to fetch')),
    RESILIENCE_CLASSIFICATION.TRANSIENT_DEGRADED
  );
});

test('classifies permission and project restrictions separately', () => {
  assert.equal(classifySupabaseResponse({ status: 403 }), RESILIENCE_CLASSIFICATION.RESTRICTED_OR_DENIED);
  assert.equal(
    classifySupabaseError({ code: '42501', message: 'permission denied for relation products' }),
    RESILIENCE_CLASSIFICATION.RESTRICTED_OR_DENIED
  );
});

test('opens a circuit after consecutive transient failures and closes after a healthy probe', () => {
  const endpoint = getSupabaseEndpointKey('https://example.supabase.co/rest/v1/products', 'GET');
  assert.equal(beforeSupabaseRequest(endpoint).allowed, true);
  recordSupabaseFailure(endpoint, { status: 503 });
  recordSupabaseFailure(endpoint, { status: 504 });
  recordSupabaseFailure(endpoint, { status: 429 });
  assert.equal(beforeSupabaseRequest(endpoint).allowed, false);
  recordSupabaseSuccess(endpoint);
  assert.equal(beforeSupabaseRequest(endpoint).allowed, true);
});

test('does not open a circuit for ordinary healthy client errors', () => {
  const endpoint = getSupabaseEndpointKey('https://example.supabase.co/rest/v1/products', 'POST');
  recordSupabaseFailure(endpoint, { status: 400, message: 'validation failed' });
  recordSupabaseFailure(endpoint, { status: 400, message: 'validation failed' });
  recordSupabaseFailure(endpoint, { status: 400, message: 'validation failed' });
  assert.equal(beforeSupabaseRequest(endpoint).allowed, true);
});


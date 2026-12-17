# Supabase resilience verification

The automated test `npm run test:supabase-resilience` covers classification, circuit opening, circuit recovery, and ordinary validation errors. Use this browser checklist for the persistent browser pieces.

1. **429 rate limit**
   - Open DevTools → Network and replay a Supabase REST request with a response override or local proxy returning `429` and `Retry-After: 1`.
   - Confirm the request is retried with a delay, the resilience banner says Supabase is degraded, and the last successful response remains visible.

2. **503/timeout while the device is online**
   - Keep the browser online and block the Supabase Auth/REST host, or return `503` from a local proxy.
   - Confirm the request stops after the bounded retry policy, the circuit opens after repeated failures, and cached data is returned without clearing the session.
   - Confirm subsequent requests fail fast while the circuit is open.

3. **403/restricted response**
   - Use a test account or temporary RLS policy that returns `403` for a write.
   - Confirm the mutation appears in IndexedDB database `SupermartkeraSupabaseResilienceDB`, store `outbox`, with `status: blocked`, an `idempotencyKey`, `createdAt`, `attemptCount`, and `errorReason`.
   - Confirm the banner offers **Retry** and the app does not loop the request.

4. **Recovery and FIFO replay**
   - Restore the Supabase route/service and wait for the health probe or trigger the browser `online` event.
   - Confirm pending outbox items replay oldest-first with the current access token, successful items become `synced`, and `supabase-outbox-synced` is emitted.
   - Confirm the banner clears after all pending/blocked items are resolved and live reads replace cached data.


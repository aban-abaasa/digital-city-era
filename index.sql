-- Digital City Era / Supabase query indexes
--
-- This file is intentionally limited to composite, partial, or operator-class
-- indexes that correspond to query shapes found in frontend/src, frontend/api,
-- backend/src, and the repository's Supabase migrations.
--
-- It does not create tables, alter columns, change RLS, or add Storage objects.
-- The repository already declares pg_trgm in its deployment migrations. The
-- trigram statement below therefore assumes that extension is enabled in the
-- target Supabase project; verify it before running that statement.
--
-- IMPORTANT: CREATE INDEX CONCURRENTLY cannot run inside a transaction. In the
-- Supabase SQL Editor, execute each statement separately with transaction
-- wrapping disabled. Do not put these statements in a DO block.

-- products: active, store-scoped name lists used by POS, inventory controls,
-- service browsing, and supplier/admin product pickers.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dce_products_store_active_name
  ON public.products (supermarket_id, name)
  WHERE is_active IS TRUE;

-- products: the code uses ilike('%term%') for product-name search. The normal
-- B-tree name index cannot accelerate a leading-wildcard search.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dce_products_name_trgm
  ON public.products USING gin (name gin_trgm_ops);

-- supermarkets: public service-store browse filters both flags and sorts by
-- name. This partial index stays limited to stores that can actually appear in
-- that browse path.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dce_supermarkets_services_name
  ON public.supermarkets (name)
  WHERE is_active IS TRUE AND offers_services IS TRUE;

-- users: role/active employee and portal lists are scoped to a supermarket.
-- Existing single-column indexes do not provide this three-column lookup.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dce_users_store_role_active
  ON public.users (supermarket_id, role, is_active);

-- business_profiles: repeated owner/profile discovery filters by user and
-- active status; some portal paths also request newest profiles first.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dce_business_profiles_user_status_created
  ON public.business_profiles (user_id, status, created_at DESC);

-- transactions: history/report queries use store + live-row predicates and
-- newest-first date ranges. This is deliberately partial because the app
-- excludes deleted rows from its normal history/report paths.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dce_transactions_store_live_created
  ON public.transactions (supermarket_id, created_at DESC)
  WHERE deleted_at IS NULL AND status <> 'deleted';

-- transactions: cashier history and wallet/date validation use cashier + time.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dce_transactions_cashier_created
  ON public.transactions (cashier_id, created_at DESC);

-- purchase_orders: manager/store order feeds and supplier-side feeds are both
-- repeated, bounded newest-first reads, but use different tenant keys/dates.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dce_purchase_orders_store_created
  ON public.purchase_orders (supermarket_id, created_at DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dce_purchase_orders_supplier_ordered
  ON public.purchase_orders (supplier_id, ordered_at DESC);

-- supplier_applications: supplier portal notifications are scoped by supplier
-- and ordered by their latest update.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dce_supplier_applications_supplier_updated
  ON public.supplier_applications (supplier_user_id, updated_at DESC);

-- blockchain verification asks for the newest row for one transaction. The
-- existing transaction_id index helps filtering but not the LIMIT 1 sort.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dce_blockchain_sync_transaction_time
  ON public.blockchain_sync (transaction_id, sync_timestamp DESC);

-- service_bookings: customer history is ordered by date and slot; store/admin
-- views use the same two sort keys in ascending order. Existing indexes cover
-- only the individual tenant keys and store/date/status.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dce_service_bookings_user_date_slot
  ON public.service_bookings (user_id, booking_date DESC, slot_start DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dce_service_bookings_store_date_slot
  ON public.service_bookings (supermarket_id, booking_date, slot_start);

-- service_availability_rules: the booking editor filters by product and sorts
-- weekly rules before date-specific rules.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dce_service_availability_product_schedule
  ON public.service_availability_rules (product_id, day_of_week, specific_date);

-- service_booking_forms: the admin form picker is store-scoped and alphabetical.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dce_service_booking_forms_store_name
  ON public.service_booking_forms (supermarket_id, name);

-- ============================================================================
-- Cashier day close + admin transaction deletion
--
-- A day close is a reconciliation snapshot. It records the totals the cashier
-- saw for that date and an optional physical cash count. It does not delete or
-- rewrite sales. Transaction deletion is an admin-only soft delete, preserving
-- the original row and an admin_activity_log audit entry.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.cashier_day_closures (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supermarket_id      UUID REFERENCES public.supermarkets(id) ON DELETE CASCADE,
  cashier_id          UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  closure_date        DATE NOT NULL,
  closed_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  transaction_count   INTEGER NOT NULL DEFAULT 0,
  sales_total         NUMERIC(14,2) NOT NULL DEFAULT 0,
  cash_total          NUMERIC(14,2) NOT NULL DEFAULT 0,
  mobile_money_total  NUMERIC(14,2) NOT NULL DEFAULT 0,
  airtel_total        NUMERIC(14,2) NOT NULL DEFAULT 0,
  card_total          NUMERIC(14,2) NOT NULL DEFAULT 0,
  counted_cash        NUMERIC(14,2),
  expected_cash       NUMERIC(14,2) NOT NULL DEFAULT 0,
  cash_difference     NUMERIC(14,2),
  notes               TEXT,
  UNIQUE (cashier_id, closure_date)
);

CREATE INDEX IF NOT EXISTS idx_cashier_day_closures_store_date
  ON public.cashier_day_closures(supermarket_id, closure_date);
CREATE INDEX IF NOT EXISTS idx_cashier_day_closures_cashier_date
  ON public.cashier_day_closures(cashier_id, closure_date);

-- Keep deletion independent from the transaction status CHECK constraint used
-- by some older deployments (which allows completed/voided/refunded only).
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS payment_provider TEXT DEFAULT 'Cash',
  ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS void_reason TEXT,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID;

CREATE INDEX IF NOT EXISTS idx_transactions_deleted_at
  ON public.transactions(deleted_at);

-- Older schema versions call the audit fields activity_type/activity_description;
-- newer versions call them action/details. Keep both shapes populated so the
-- migration works against either already-deployed schema.
CREATE TABLE IF NOT EXISTS public.admin_activity_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID,
  action TEXT,
  activity_type TEXT,
  activity_description TEXT,
  entity_type TEXT,
  entity_id UUID,
  details JSONB,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE public.admin_activity_log
  ADD COLUMN IF NOT EXISTS action TEXT,
  ADD COLUMN IF NOT EXISTS activity_type TEXT,
  ADD COLUMN IF NOT EXISTS activity_description TEXT,
  ADD COLUMN IF NOT EXISTS entity_type TEXT,
  ADD COLUMN IF NOT EXISTS entity_id UUID,
  ADD COLUMN IF NOT EXISTS details JSONB;

ALTER TABLE public.cashier_day_closures ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Cashiers and admins can read day closures" ON public.cashier_day_closures;
CREATE POLICY "Cashiers and admins can read day closures"
  ON public.cashier_day_closures FOR SELECT TO authenticated
  USING (
    cashier_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.users u
      WHERE (u.id = auth.uid() OR u.auth_id = auth.uid())
        AND (
          u.id = cashier_day_closures.cashier_id
          OR (
            lower(COALESCE(u.role, '')) IN ('admin', 'super_admin', 'superadmin')
            AND u.supermarket_id = cashier_day_closures.supermarket_id
          )
        )
    )
  );

GRANT SELECT ON public.cashier_day_closures TO authenticated;

-- The cashier can close only their own day. Totals are calculated from the
-- database, so a client cannot submit made-up totals.
DROP FUNCTION IF EXISTS public.close_cashier_day(DATE, NUMERIC, TEXT);

CREATE OR REPLACE FUNCTION public.close_cashier_day(
  p_closure_date DATE,
  p_counted_cash NUMERIC DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_timezone TEXT DEFAULT 'Africa/Kampala'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_auth_id UUID := auth.uid();
  v_caller public.users%ROWTYPE;
  v_count INTEGER;
  v_sales NUMERIC;
  v_cash NUMERIC;
  v_mobile NUMERIC;
  v_airtel NUMERIC;
  v_card NUMERIC;
  v_closure public.cashier_day_closures%ROWTYPE;
  v_timezone TEXT := COALESCE(NULLIF(p_timezone, ''), 'Africa/Kampala');
BEGIN
  IF v_auth_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sign in required to close a day');
  END IF;

  IF p_closure_date IS NULL OR p_closure_date > (now() AT TIME ZONE v_timezone)::DATE THEN
    RETURN jsonb_build_object('success', false, 'error', 'A future day cannot be closed');
  END IF;

  SELECT u.* INTO v_caller
  FROM public.users u
  WHERE u.id = v_auth_id OR u.auth_id = v_auth_id
  ORDER BY CASE WHEN u.auth_id = v_auth_id THEN 0 ELSE 1 END
  LIMIT 1;

  IF NOT FOUND OR lower(COALESCE(v_caller.role, '')) NOT IN ('cashier', 'employee') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only a cashier can close their own day');
  END IF;

  SELECT
    COUNT(*)::INTEGER,
    COALESCE(SUM(t.total_amount), 0),
    COALESCE(SUM(CASE WHEN lower(COALESCE(t.payment_provider, t.payment_method, '')) LIKE '%cash%' THEN t.total_amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN lower(COALESCE(t.payment_provider, t.payment_method, '')) LIKE '%mtn%'
                           OR lower(COALESCE(t.payment_provider, t.payment_method, '')) LIKE '%momo%'
                     THEN t.total_amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN lower(COALESCE(t.payment_provider, t.payment_method, '')) LIKE '%airtel%' THEN t.total_amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN lower(COALESCE(t.payment_provider, t.payment_method, '')) LIKE '%card%'
                           OR lower(COALESCE(t.payment_provider, t.payment_method, '')) LIKE '%visa%'
                           OR lower(COALESCE(t.payment_provider, t.payment_method, '')) LIKE '%mastercard%'
                     THEN t.total_amount ELSE 0 END), 0)
  INTO v_count, v_sales, v_cash, v_mobile, v_airtel, v_card
  FROM public.transactions t
  WHERE (t.cashier_id = v_auth_id OR t.cashier_id = v_caller.id)
    AND t.created_at >= (p_closure_date::TIMESTAMP AT TIME ZONE v_timezone)
    AND t.created_at < ((p_closure_date + 1)::TIMESTAMP AT TIME ZONE v_timezone)
    AND COALESCE(t.status, 'completed') <> 'deleted'
    AND t.deleted_at IS NULL;

  INSERT INTO public.cashier_day_closures (
    supermarket_id, cashier_id, closure_date, transaction_count,
    sales_total, cash_total, mobile_money_total, airtel_total, card_total,
    counted_cash, expected_cash, cash_difference, notes
  ) VALUES (
    v_caller.supermarket_id, v_caller.id, p_closure_date, v_count,
    v_sales, v_cash, v_mobile, v_airtel, v_card,
    p_counted_cash, v_cash,
    CASE WHEN p_counted_cash IS NULL THEN NULL ELSE p_counted_cash - v_cash END,
    NULLIF(LEFT(COALESCE(p_notes, ''), 500), '')
  )
  ON CONFLICT (cashier_id, closure_date) DO NOTHING
  RETURNING * INTO v_closure;

  IF NOT FOUND THEN
    SELECT * INTO v_closure
    FROM public.cashier_day_closures
    WHERE cashier_id = v_caller.id AND closure_date = p_closure_date;
    RETURN jsonb_build_object(
      'success', false,
      'error', 'This day is already closed',
      'closure', to_jsonb(v_closure)
    );
  END IF;

  RETURN jsonb_build_object('success', true, 'closure', to_jsonb(v_closure));
END;
$$;

GRANT EXECUTE ON FUNCTION public.close_cashier_day(DATE, NUMERIC, TEXT, TEXT) TO authenticated;

-- Admin deletion is deliberately a soft delete. This keeps receipt data for
-- audits and avoids breaking related payment/item/ledger records.
CREATE OR REPLACE FUNCTION public.admin_delete_transaction(
  p_transaction_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_auth_id UUID := auth.uid();
  v_admin public.users%ROWTYPE;
  v_transaction public.transactions%ROWTYPE;
  v_updated public.transactions%ROWTYPE;
  v_reason TEXT := NULLIF(LEFT(COALESCE(p_reason, ''), 500), '');
BEGIN
  IF v_auth_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sign in required');
  END IF;

  SELECT u.* INTO v_admin
  FROM public.users u
  WHERE u.id = v_auth_id OR u.auth_id = v_auth_id
  ORDER BY CASE WHEN u.auth_id = v_auth_id THEN 0 ELSE 1 END
  LIMIT 1;

  IF NOT FOUND OR lower(COALESCE(v_admin.role, '')) NOT IN ('admin', 'super_admin', 'superadmin') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only an admin can delete transactions');
  END IF;

  SELECT * INTO v_transaction
  FROM public.transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Transaction not found');
  END IF;

  IF v_transaction.supermarket_id IS DISTINCT FROM v_admin.supermarket_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'This transaction belongs to another supermarket');
  END IF;

  IF v_transaction.deleted_at IS NOT NULL OR v_transaction.status = 'deleted' THEN
    RETURN jsonb_build_object('success', true, 'transaction', to_jsonb(v_transaction));
  END IF;

  UPDATE public.transactions
  SET deleted_at = now(),
      deleted_by = v_admin.id,
      void_reason = COALESCE(v_reason, 'Deleted by admin')
  WHERE id = p_transaction_id
  RETURNING * INTO v_updated;

  INSERT INTO public.admin_activity_log (
    admin_id, action, activity_type, activity_description,
    entity_type, entity_id, details
  )
  VALUES (
    v_admin.id,
    'transaction_deleted',
    'transaction_deleted',
    'Admin soft-deleted a transaction',
    'transaction',
    p_transaction_id,
    jsonb_build_object(
      'receipt_number', v_transaction.receipt_number,
      'transaction_id', v_transaction.transaction_id,
      'reason', COALESCE(v_reason, 'Deleted by admin'),
      'deleted_at', now()
    )
  );

  RETURN jsonb_build_object('success', true, 'transaction', to_jsonb(v_updated));
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_delete_transaction(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';

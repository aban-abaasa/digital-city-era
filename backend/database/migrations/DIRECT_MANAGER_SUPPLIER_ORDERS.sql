-- Manager purchase orders go straight to the selected supplier. No store
-- administrator approval or per-store supplier application is required.

ALTER TABLE public.purchase_orders
  ADD COLUMN IF NOT EXISTS supplier_business_profile_id UUID;

DO $$
DECLARE
  v_quote_guard_exists BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM pg_trigger trigger_row
    WHERE trigger_row.tgrelid = 'public.purchase_orders'::regclass
      AND trigger_row.tgname = 'guard_supplier_quote_order_updates'
      AND NOT trigger_row.tgisinternal
  ) INTO v_quote_guard_exists;

  -- This status-only data migration is performed by the database owner, so
  -- the authenticated-user quote guard is not applicable to these old rows.
  IF v_quote_guard_exists THEN
    EXECUTE 'ALTER TABLE public.purchase_orders DISABLE TRIGGER guard_supplier_quote_order_updates';
  END IF;

  UPDATE public.purchase_orders
  SET status = 'sent_to_supplier',
      updated_at = now()
  WHERE status = 'pending_approval'
    AND (supplier_id IS NOT NULL OR supplier_business_profile_id IS NOT NULL);

  IF v_quote_guard_exists THEN
    EXECUTE 'ALTER TABLE public.purchase_orders ENABLE TRIGGER guard_supplier_quote_order_updates';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

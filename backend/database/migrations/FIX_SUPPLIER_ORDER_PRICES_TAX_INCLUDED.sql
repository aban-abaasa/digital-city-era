-- Supplier catalog and supplier quote prices can be VAT-inclusive or
-- VAT-exclusive. This migration keeps the supplier's selected tax mode on
-- each line, extracts VAT for reporting when included, and adds VAT only when
-- the supplier explicitly selected an exclusive price.
--
-- Run after ADD_SUPPLIER_PURCHASE_ORDER_QUOTES.sql.

CREATE OR REPLACE FUNCTION public.calculate_supplier_purchase_order_totals(
  p_items JSONB,
  p_default_tax_rate NUMERIC DEFAULT 18,
  p_supplier_prices_tax_included BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (
  subtotal NUMERIC,
  tax_amount NUMERIC,
  total_amount NUMERIC
)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item JSONB;
  v_quantity NUMERIC;
  v_unit_price NUMERIC;
  v_line_total NUMERIC;
  v_rate NUMERIC;
  v_line_tax NUMERIC;
  v_tax_included BOOLEAN;
  v_subtotal NUMERIC := 0;
  v_tax_amount NUMERIC := 0;
BEGIN
  IF COALESCE(jsonb_typeof(p_items), '') <> 'array' THEN
    RAISE EXCEPTION 'Purchase order items must be a product list';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    v_quantity := COALESCE(NULLIF(COALESCE(v_item->>'quantity', v_item->>'qty'), '')::NUMERIC, 0);
    v_unit_price := COALESCE(NULLIF(COALESCE(v_item->>'unit_price', v_item->>'unitPrice', v_item->>'price'), '')::NUMERIC, 0);
    v_line_total := v_quantity * v_unit_price;
    v_rate := GREATEST(0, COALESCE(NULLIF(v_item->>'tax_rate', '')::NUMERIC, p_default_tax_rate, 0));
    v_tax_included := COALESCE(
      NULLIF(v_item->>'tax_included', '')::BOOLEAN,
      LOWER(COALESCE(v_item->>'price_source', '')) = 'supplier'
        OR NULLIF(BTRIM(COALESCE(v_item->>'supplier_catalog_item_id', '')), '') IS NOT NULL,
      p_supplier_prices_tax_included,
      FALSE
    );

    IF v_tax_included AND v_rate > 0 THEN
      v_line_tax := v_line_total - (v_line_total / (1 + v_rate / 100));
      v_subtotal := v_subtotal + (v_line_total - v_line_tax);
      v_tax_amount := v_tax_amount + v_line_tax;
    ELSE
      v_subtotal := v_subtotal + v_line_total;
      IF NOT v_tax_included AND v_rate > 0 THEN
        v_tax_amount := v_tax_amount + (v_line_total * v_rate / 100);
      END IF;
    END IF;
  END LOOP;

  subtotal := ROUND(v_subtotal, 2);
  tax_amount := ROUND(v_tax_amount, 2);
  total_amount := ROUND(subtotal + tax_amount, 2);
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.manager_review_purchase_order_quote_v1(
  p_order_id UUID,
  p_decision TEXT,
  p_items JSONB DEFAULT '[]'::jsonb,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE
  v_order public.purchase_orders;
  v_item JSONB;
  v_item_count INTEGER := 0;
  v_subtotal NUMERIC := 0;
  v_tax_rate NUMERIC := 18;
  v_tax_amount NUMERIC(15,2) := 0;
  v_total NUMERIC(15,2) := 0;
  v_user_id UUID;
  v_decision TEXT := LOWER(BTRIM(COALESCE(p_decision, '')));
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF v_decision NOT IN ('accepted', 'changes_requested') THEN
    RAISE EXCEPTION 'Choose approve or request changes';
  END IF;
  SELECT id INTO v_user_id
    FROM public.users
   WHERE auth_id = auth.uid() OR id = auth.uid()
   ORDER BY CASE WHEN auth_id = auth.uid() THEN 0 ELSE 1 END
   LIMIT 1;

  SELECT * INTO v_order FROM public.purchase_orders WHERE id = p_order_id FOR UPDATE;
  IF v_order.id IS NULL THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
  IF NOT (
    v_order.manager_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.users u
       WHERE (u.auth_id = auth.uid() OR u.id = auth.uid())
         AND (u.role IN ('admin', 'superadmin')
              OR (u.supermarket_id = v_order.supermarket_id AND u.role IN ('manager', 'store_manager', 'admin')))
    )
    OR EXISTS (
      SELECT 1 FROM public.supermarkets sm
       WHERE sm.id = v_order.supermarket_id AND sm.owner_user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.supermarket_staff ss
       WHERE ss.supermarket_id = v_order.supermarket_id
         AND ss.user_id IN (auth.uid(), v_user_id)
         AND ss.role IN ('manager', 'admin') AND ss.status = 'active'
    )
  ) THEN RAISE EXCEPTION 'Only this store manager or administrator can review the proposal'; END IF;
  IF v_order.supplier_quote_status <> 'submitted' THEN
    RAISE EXCEPTION 'There is no submitted supplier proposal to review';
  END IF;

  IF v_decision = 'changes_requested' THEN
    UPDATE public.purchase_orders
       SET supplier_quote_status = 'changes_requested',
           supplier_quote_review_notes = NULLIF(BTRIM(COALESCE(p_notes, '')), ''),
           supplier_quote_reviewed_by = COALESCE(v_user_id, auth.uid()),
           supplier_quote_reviewed_at = now(),
           updated_at = now()
     WHERE id = v_order.id;
    RETURN jsonb_build_object('success', TRUE, 'order_id', v_order.id, 'status', 'changes_requested');
  END IF;

  IF COALESCE(jsonb_typeof(p_items), '') <> 'array' THEN
    RAISE EXCEPTION 'Final order must be a product list';
  END IF;
  IF jsonb_array_length(p_items) < 1 OR jsonb_array_length(p_items) > 100 THEN
    RAISE EXCEPTION 'The final order needs between 1 and 100 products';
  END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    v_item_count := v_item_count + 1;
    IF COALESCE(NULLIF(BTRIM(COALESCE(v_item->>'product_name', v_item->>'productName', v_item->>'name')), ''), '') = '' THEN
      RAISE EXCEPTION 'Every final product needs a name';
    END IF;
    IF COALESCE(NULLIF(COALESCE(v_item->>'quantity', v_item->>'qty'), '')::NUMERIC, 0) <= 0 THEN
      RAISE EXCEPTION 'Every final product needs a quantity above zero';
    END IF;
    IF COALESCE(NULLIF(COALESCE(v_item->>'unit_price', v_item->>'unitPrice', v_item->>'price'), '')::NUMERIC, -1) < 0 THEN
      RAISE EXCEPTION 'Every final product needs a valid unit price';
    END IF;
  END LOOP;

  v_tax_rate := COALESCE(v_order.tax_rate, 18);
  SELECT t.subtotal, t.tax_amount, t.total_amount
    INTO v_subtotal, v_tax_amount, v_total
    FROM public.calculate_supplier_purchase_order_totals(p_items, v_tax_rate, TRUE) t;

  UPDATE public.purchase_orders
     SET items = p_items,
         subtotal = v_subtotal,
         tax_rate = v_tax_rate,
         tax_amount = v_tax_amount,
         total_amount = v_total,
         amount_paid_ugx = COALESCE(amount_paid_ugx, 0),
         balance_due_ugx = GREATEST(v_total - COALESCE(amount_paid_ugx, 0), 0),
         supplier_quote_status = 'accepted',
         supplier_quote_review_notes = NULLIF(BTRIM(COALESCE(p_notes, '')), ''),
         supplier_quote_reviewed_by = COALESCE(v_user_id, auth.uid()),
         supplier_quote_reviewed_at = now(),
         status = 'approved',
         approved_by = COALESCE(v_user_id, auth.uid()),
         approved_at = now(),
         updated_at = now()
   WHERE id = v_order.id;

  RETURN jsonb_build_object(
    'success', TRUE, 'order_id', v_order.id, 'status', 'accepted',
    'item_count', v_item_count, 'subtotal', v_subtotal, 'tax_amount', v_tax_amount, 'total_amount', v_total
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_supplier_quote_order_updates()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE
  v_user_id UUID;
  v_supplier_allowed BOOLEAN := FALSE;
  v_manager_allowed BOOLEAN := FALSE;
  v_supplier_submit BOOLEAN := FALSE;
  v_manager_review BOOLEAN := FALSE;
  v_quote_data_changed BOOLEAN := FALSE;
  v_order_items_changed BOOLEAN := FALSE;
  v_item JSONB;
  v_item_count INTEGER := 0;
  v_subtotal NUMERIC := 0;
  v_tax_amount NUMERIC(15,2) := 0;
  v_total NUMERIC(15,2) := 0;
  v_tax_rate NUMERIC := 18;
BEGIN
  IF OLD.supplier_quote_status = 'not_requested'
     AND NEW.supplier_quote_status = 'not_requested' THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT id INTO v_user_id
    FROM public.users
   WHERE auth_id = auth.uid() OR id = auth.uid()
   ORDER BY CASE WHEN auth_id = auth.uid() THEN 0 ELSE 1 END
   LIMIT 1;

  v_supplier_allowed := (
    EXISTS (
      SELECT 1 FROM public.users u
       WHERE (u.auth_id = auth.uid() OR u.id = auth.uid())
         AND (u.id = OLD.supplier_id OR u.auth_id = OLD.supplier_id)
    )
    OR EXISTS (
      SELECT 1 FROM public.business_profiles bp
       WHERE bp.id = OLD.supplier_business_profile_id
         AND bp.user_id IN (auth.uid(), v_user_id)
    )
  );
  v_manager_allowed := (
    OLD.manager_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.users u
       WHERE (u.auth_id = auth.uid() OR u.id = auth.uid())
         AND (u.role IN ('admin', 'superadmin')
              OR (u.supermarket_id = OLD.supermarket_id AND u.role IN ('manager', 'store_manager', 'admin')))
    )
    OR EXISTS (
      SELECT 1 FROM public.supermarkets sm
       WHERE sm.id = OLD.supermarket_id AND sm.owner_user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.supermarket_staff ss
       WHERE ss.supermarket_id = OLD.supermarket_id
         AND ss.user_id IN (auth.uid(), v_user_id)
         AND ss.role IN ('manager', 'admin') AND ss.status = 'active'
    )
  );

  v_supplier_submit := v_supplier_allowed
    AND OLD.supplier_quote_status IN ('awaiting_supplier_quote', 'changes_requested')
    AND NEW.supplier_quote_status = 'submitted';
  v_manager_review := v_manager_allowed
    AND OLD.supplier_quote_status = 'submitted'
    AND NEW.supplier_quote_status IN ('accepted', 'changes_requested');
  v_quote_data_changed :=
    NEW.supplier_quote_items IS DISTINCT FROM OLD.supplier_quote_items
    OR NEW.supplier_quote_notes IS DISTINCT FROM OLD.supplier_quote_notes
    OR NEW.supplier_quote_submitted_by IS DISTINCT FROM OLD.supplier_quote_submitted_by
    OR NEW.supplier_quote_submitted_at IS DISTINCT FROM OLD.supplier_quote_submitted_at
    OR NEW.supplier_quote_review_notes IS DISTINCT FROM OLD.supplier_quote_review_notes
    OR NEW.supplier_quote_reviewed_by IS DISTINCT FROM OLD.supplier_quote_reviewed_by
    OR NEW.supplier_quote_reviewed_at IS DISTINCT FROM OLD.supplier_quote_reviewed_at;
  v_order_items_changed :=
    NEW.items IS DISTINCT FROM OLD.items
    OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
    OR NEW.tax_rate IS DISTINCT FROM OLD.tax_rate
    OR NEW.tax_amount IS DISTINCT FROM OLD.tax_amount
    OR NEW.total_amount IS DISTINCT FROM OLD.total_amount;

  IF NEW.supplier_quote_status IS DISTINCT FROM OLD.supplier_quote_status THEN
    IF NOT v_supplier_submit AND NOT v_manager_review THEN
      RAISE EXCEPTION 'Only the assigned supplier may submit a proposal and only the store manager may review it';
    END IF;
  END IF;
  IF v_supplier_submit THEN
    IF COALESCE(jsonb_typeof(NEW.supplier_quote_items), '') <> 'array' THEN
      RAISE EXCEPTION 'Supply proposal must be a product list';
    END IF;
    IF jsonb_array_length(NEW.supplier_quote_items) < 1 THEN
      RAISE EXCEPTION 'Supply proposal must contain products';
    END IF;
  END IF;
  IF v_quote_data_changed AND NOT v_supplier_submit AND NOT v_manager_review THEN
    RAISE EXCEPTION 'Supplier proposal details can only change during an authorized submit or review';
  END IF;
  IF v_order_items_changed THEN
    IF NOT (v_manager_review AND NEW.supplier_quote_status = 'accepted') THEN
      RAISE EXCEPTION 'The final order items and total are locked until manager quote approval';
    END IF;
  END IF;

  IF NEW.supplier_quote_status = 'accepted' AND OLD.supplier_quote_status IS DISTINCT FROM 'accepted' THEN
    IF NOT v_manager_review OR NEW.status <> 'approved' THEN
      RAISE EXCEPTION 'A store manager must approve the final supply list';
    END IF;
    IF COALESCE(jsonb_typeof(NEW.items), '') <> 'array' THEN
      RAISE EXCEPTION 'The approved supply list must contain products';
    END IF;
    IF jsonb_array_length(NEW.items) < 1 THEN
      RAISE EXCEPTION 'The approved supply list must contain products';
    END IF;
    FOR v_item IN SELECT value FROM jsonb_array_elements(NEW.items)
    LOOP
      v_item_count := v_item_count + 1;
      IF COALESCE(NULLIF(BTRIM(COALESCE(v_item->>'product_name', v_item->>'productName', v_item->>'name')), ''), '') = '' THEN
        RAISE EXCEPTION 'Every approved product needs a name';
      END IF;
      IF COALESCE(NULLIF(COALESCE(v_item->>'quantity', v_item->>'qty'), '')::NUMERIC, 0) <= 0 THEN
        RAISE EXCEPTION 'Every approved product needs a quantity above zero';
      END IF;
    END LOOP;
    v_tax_rate := COALESCE(NEW.tax_rate, 18);
    SELECT t.subtotal, t.tax_amount, t.total_amount
      INTO v_subtotal, v_tax_amount, v_total
      FROM public.calculate_supplier_purchase_order_totals(NEW.items, v_tax_rate, TRUE) t;
    IF NEW.subtotal IS DISTINCT FROM v_subtotal
       OR NEW.tax_amount IS DISTINCT FROM v_tax_amount
       OR NEW.total_amount IS DISTINCT FROM v_total THEN
      RAISE EXCEPTION 'Approved order totals must match the final supplier prices, including VAT';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_supplier_quote_order_updates ON public.purchase_orders;
CREATE TRIGGER guard_supplier_quote_order_updates
BEFORE UPDATE OF supplier_quote_status, supplier_quote_items, supplier_quote_notes,
  supplier_quote_submitted_by, supplier_quote_submitted_at, supplier_quote_review_notes,
  supplier_quote_reviewed_by, supplier_quote_reviewed_at, items, subtotal, tax_rate,
  tax_amount, total_amount, status
ON public.purchase_orders
FOR EACH ROW EXECUTE FUNCTION public.guard_supplier_quote_order_updates();

REVOKE ALL ON FUNCTION public.calculate_supplier_purchase_order_totals(JSONB, NUMERIC, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.calculate_supplier_purchase_order_totals(JSONB, NUMERIC, BOOLEAN) TO authenticated;
REVOKE ALL ON FUNCTION public.manager_review_purchase_order_quote_v1(UUID, TEXT, JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.manager_review_purchase_order_quote_v1(UUID, TEXT, JSONB, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- Backfill manager-approved supplier orders created before the application
-- stored the selected tax mode. Existing item prices are retained; only the
-- stored accounting totals are corrected. Payment transactions and
-- amount_paid_ugx are never rewritten. Missing tax-mode flags default to
-- inclusive for backwards compatibility. Cancelled and completed orders are
-- intentionally left untouched.
DO $$
DECLARE
  v_updated INTEGER := 0;
BEGIN
  EXECUTE 'ALTER TABLE public.purchase_orders DISABLE TRIGGER guard_supplier_quote_order_updates';

  BEGIN
    WITH recalculated AS (
      SELECT
        po.id,
        totals.subtotal,
        totals.tax_amount,
        totals.total_amount
      FROM public.purchase_orders po
      CROSS JOIN LATERAL public.calculate_supplier_purchase_order_totals(
        COALESCE(po.items, '[]'::JSONB),
        COALESCE(po.tax_rate, 18),
        po.supplier_quote_status = 'accepted'
      ) totals
      WHERE po.status IN ('approved', 'sent_to_supplier', 'confirmed', 'received')
        AND COALESCE(po.supplier_quote_status, 'not_requested') IN ('accepted', 'not_requested')
        AND jsonb_typeof(COALESCE(po.items, '[]'::JSONB)) = 'array'
        AND (
          po.supplier_quote_status = 'accepted'
          OR EXISTS (
            SELECT 1
              FROM jsonb_array_elements(COALESCE(po.items, '[]'::JSONB)) item
             WHERE NULLIF(BTRIM(COALESCE(item->>'supplier_catalog_item_id', '')), '') IS NOT NULL
                OR LOWER(COALESCE(item->>'price_source', '')) = 'supplier'
          )
        )
    )
    UPDATE public.purchase_orders po
       SET subtotal = recalculated.subtotal,
           tax_amount = recalculated.tax_amount,
           total_amount = recalculated.total_amount,
           total_amount_ugx = recalculated.total_amount,
           balance_due_ugx = GREATEST(
             recalculated.total_amount - COALESCE(po.amount_paid_ugx, 0),
             0
           ),
           updated_at = now()
      FROM recalculated
     WHERE po.id = recalculated.id;

    GET DIAGNOSTICS v_updated = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN
    EXECUTE 'ALTER TABLE public.purchase_orders ENABLE TRIGGER guard_supplier_quote_order_updates';
    RAISE;
  END;

  EXECUTE 'ALTER TABLE public.purchase_orders ENABLE TRIGGER guard_supplier_quote_order_updates';
  RAISE NOTICE 'Corrected tax-inclusive totals for % manager-approved supplier orders', v_updated;
END;
$$;

NOTIFY pgrst, 'reload schema';

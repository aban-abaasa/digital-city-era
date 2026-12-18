-- Supplier prices are always buyer-facing prices with VAT included.
-- Run after ADD_SUPPLIER_CATALOG_TAX_INCLUSION.sql and
-- FIX_SUPPLIER_ORDER_PRICES_TAX_INCLUDED.sql.

ALTER TABLE public.supplier_catalog_items
  ADD COLUMN IF NOT EXISTS tax_included BOOLEAN NOT NULL DEFAULT TRUE;

-- Existing supplier listings must not keep the old exclusive-price mode.
UPDATE public.supplier_catalog_items
   SET tax_included = TRUE
 WHERE tax_included IS DISTINCT FROM TRUE;

ALTER TABLE public.supplier_catalog_items
  ALTER COLUMN tax_included SET DEFAULT TRUE,
  ALTER COLUMN tax_included SET NOT NULL;

CREATE OR REPLACE FUNCTION public.calculate_supplier_purchase_order_totals(
  p_items JSONB,
  p_default_tax_rate NUMERIC DEFAULT 18,
  p_supplier_prices_tax_included BOOLEAN DEFAULT TRUE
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

    -- Supplier order prices are always gross. TRUE is retained as the
    -- compatibility switch used by quote approval and the existing-order
    -- backfill; it makes every line in those orders tax-inclusive.
    v_tax_included := CASE
      WHEN COALESCE(p_supplier_prices_tax_included, FALSE)
        OR LOWER(COALESCE(v_item->>'price_source', '')) = 'supplier'
        OR (
          NULLIF(BTRIM(COALESCE(v_item->>'price_source', '')), '') IS NULL
          AND NULLIF(BTRIM(COALESCE(v_item->>'supplier_catalog_item_id', '')), '') IS NOT NULL
        )
        THEN TRUE
      ELSE COALESCE(NULLIF(v_item->>'tax_included', '')::BOOLEAN, p_supplier_prices_tax_included, TRUE)
    END;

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

REVOKE ALL ON FUNCTION public.calculate_supplier_purchase_order_totals(JSONB, NUMERIC, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.calculate_supplier_purchase_order_totals(JSONB, NUMERIC, BOOLEAN) TO authenticated;

-- Normalize existing order snapshots and recalculate their stored accounting
-- totals. This includes completed/received orders so manager history shows the
-- same tax-inclusive supplier prices as new orders. Cancelled orders are left
-- untouched because they are not payable orders.
DO $$
DECLARE
  v_updated INTEGER := 0;
BEGIN
  EXECUTE 'ALTER TABLE public.purchase_orders DISABLE TRIGGER guard_supplier_quote_order_updates';

  BEGIN
    UPDATE public.purchase_orders po
       SET items = normalized.items,
           supplier_quote_items = normalized.quote_items,
           updated_at = now()
      FROM LATERAL (
        SELECT
          COALESCE((
            SELECT jsonb_agg(
              CASE WHEN jsonb_typeof(e.item) = 'object' THEN
                jsonb_set(
                  jsonb_set(
                    jsonb_set(e.item, '{tax_included}', 'true'::jsonb, TRUE),
                    '{supplier_price_tax_included}', 'true'::jsonb, TRUE
                  ),
                  '{supplier_listed_unit_price}',
                  COALESCE(e.item->'unit_price', e.item->'unitPrice', e.item->'price', '0'::jsonb),
                  TRUE
                )
              ELSE e.item END
              ORDER BY e.ordinality
            )
            FROM jsonb_array_elements(COALESCE(po.items, '[]'::jsonb)) WITH ORDINALITY AS e(item, ordinality)
          ), '[]'::jsonb) AS items,
          COALESCE((
            SELECT jsonb_agg(
              CASE WHEN jsonb_typeof(e.item) = 'object' THEN
                jsonb_set(
                  jsonb_set(
                    jsonb_set(e.item, '{tax_included}', 'true'::jsonb, TRUE),
                    '{supplier_price_tax_included}', 'true'::jsonb, TRUE
                  ),
                  '{supplier_listed_unit_price}',
                  COALESCE(e.item->'unit_price', e.item->'unitPrice', e.item->'price', '0'::jsonb),
                  TRUE
                )
              ELSE e.item END
              ORDER BY e.ordinality
            )
            FROM jsonb_array_elements(COALESCE(po.supplier_quote_items, '[]'::jsonb)) WITH ORDINALITY AS e(item, ordinality)
          ), '[]'::jsonb) AS quote_items
      ) normalized
     WHERE COALESCE(po.status, '') <> 'cancelled'
       AND jsonb_typeof(COALESCE(po.items, '[]'::jsonb)) = 'array'
       AND jsonb_array_length(COALESCE(po.items, '[]'::jsonb)) > 0;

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
        TRUE
      ) totals
      WHERE COALESCE(po.status, '') <> 'cancelled'
        AND jsonb_typeof(COALESCE(po.items, '[]'::JSONB)) = 'array'
        AND jsonb_array_length(COALESCE(po.items, '[]'::JSONB)) > 0
    )
    UPDATE public.purchase_orders po
       SET subtotal = recalculated.subtotal,
           subtotal_ugx = recalculated.subtotal,
           tax_amount = recalculated.tax_amount,
           tax_ugx = recalculated.tax_amount,
           total_amount = recalculated.total_amount,
           total_amount_ugx = recalculated.total_amount,
           balance_due_ugx = GREATEST(
             recalculated.total_amount - COALESCE(po.amount_paid_ugx, 0),
             0
           ),
           payment_status = CASE
             WHEN recalculated.total_amount > 0
              AND COALESCE(po.amount_paid_ugx, 0) >= recalculated.total_amount THEN 'paid'
             WHEN COALESCE(po.amount_paid_ugx, 0) > 0 THEN 'partially_paid'
             ELSE COALESCE(po.payment_status, 'unpaid')
           END,
           updated_at = now()
      FROM recalculated
     WHERE po.id = recalculated.id;

    GET DIAGNOSTICS v_updated = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN
    EXECUTE 'ALTER TABLE public.purchase_orders ENABLE TRIGGER guard_supplier_quote_order_updates';
    RAISE;
  END;

  EXECUTE 'ALTER TABLE public.purchase_orders ENABLE TRIGGER guard_supplier_quote_order_updates';
  RAISE NOTICE 'Updated % existing supplier orders to tax-inclusive totals', v_updated;
END;
$$;

NOTIFY pgrst, 'reload schema';

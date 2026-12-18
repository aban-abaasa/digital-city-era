-- Repair approved supplier-order snapshots that were saved while VAT was
-- incorrectly added to the supplier/admin cost price.
--
-- Run after FORCE_SUPPLIER_PRICES_TAX_INCLUDED.sql. The old backfill marked
-- inflated snapshots as inclusive but could not recover their source price.
-- This migration resolves each line from the current supplier catalog or the
-- linked store product cost, then recalculates manager and supplier totals.

DO $$
DECLARE
  v_updated INTEGER := 0;
BEGIN
  EXECUTE 'ALTER TABLE public.purchase_orders DISABLE TRIGGER guard_supplier_quote_order_updates';

  BEGIN
    UPDATE public.purchase_orders po
       SET items = COALESCE((
             SELECT jsonb_agg(
               CASE WHEN jsonb_typeof(e.item) = 'object' THEN
                 jsonb_set(
                   jsonb_set(
                     jsonb_set(
                       jsonb_set(
                         jsonb_set(e.item, '{unit_price}', to_jsonb(resolved.unit_price), TRUE),
                         '{buying_price}', to_jsonb(resolved.unit_price), TRUE
                       ),
                       '{supplier_listed_unit_price}', to_jsonb(resolved.unit_price), TRUE
                     ),
                     '{tax_included}', 'true'::jsonb, TRUE
                   ),
                   '{supplier_price_tax_included}', 'true'::jsonb, TRUE
                 )
               ELSE e.item END
               ORDER BY e.ordinality
             )
             FROM jsonb_array_elements(COALESCE(po.items, '[]'::jsonb)) WITH ORDINALITY AS e(item, ordinality)
             CROSS JOIN LATERAL (
               SELECT COALESCE(
                 (
                   SELECT NULLIF(sci.price_per_unit, 0)
                     FROM public.supplier_catalog_items sci
                    WHERE sci.id = CASE
                      WHEN NULLIF(e.item->>'supplier_catalog_item_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
                        THEN (e.item->>'supplier_catalog_item_id')::UUID
                    END
                    LIMIT 1
                 ),
                 (
                   SELECT NULLIF(
                     CASE
                       WHEN LOWER(COALESCE(e.item->>'price_source', '')) = 'supplier'
                         THEN COALESCE(p.accepted_supplier_price, p.cost_price, p.wholesale_price)
                       ELSE COALESCE(p.cost_price, p.wholesale_price, p.accepted_supplier_price)
                     END,
                     0
                   )
                     FROM public.products p
                    WHERE p.id = CASE
                      WHEN NULLIF(e.item->>'product_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
                        THEN (e.item->>'product_id')::UUID
                    END
                    LIMIT 1
                 ),
                 NULLIF(
                   NULLIF(COALESCE(
                     e.item->>'supplier_listed_unit_price',
                     e.item->>'unit_price',
                     e.item->>'unitPrice',
                     e.item->>'price'
                   ), '')::NUMERIC,
                   0
                 ),
                 0
               ) AS unit_price
             ) resolved
           ), '[]'::jsonb),
           supplier_quote_items = COALESCE((
             SELECT jsonb_agg(
               CASE WHEN jsonb_typeof(e.item) = 'object' THEN
                 jsonb_set(
                   jsonb_set(
                     jsonb_set(
                       jsonb_set(
                         jsonb_set(e.item, '{unit_price}', to_jsonb(resolved.unit_price), TRUE),
                         '{buying_price}', to_jsonb(resolved.unit_price), TRUE
                       ),
                       '{supplier_listed_unit_price}', to_jsonb(resolved.unit_price), TRUE
                     ),
                     '{tax_included}', 'true'::jsonb, TRUE
                   ),
                   '{supplier_price_tax_included}', 'true'::jsonb, TRUE
                 )
               ELSE e.item END
               ORDER BY e.ordinality
             )
             FROM jsonb_array_elements(COALESCE(po.supplier_quote_items, '[]'::jsonb)) WITH ORDINALITY AS e(item, ordinality)
             CROSS JOIN LATERAL (
               SELECT COALESCE(
                 (
                   SELECT NULLIF(sci.price_per_unit, 0)
                     FROM public.supplier_catalog_items sci
                    WHERE sci.id = CASE
                      WHEN NULLIF(e.item->>'supplier_catalog_item_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
                        THEN (e.item->>'supplier_catalog_item_id')::UUID
                    END
                    LIMIT 1
                 ),
                 (
                   SELECT NULLIF(
                     CASE
                       WHEN LOWER(COALESCE(e.item->>'price_source', '')) = 'supplier'
                         THEN COALESCE(p.accepted_supplier_price, p.cost_price, p.wholesale_price)
                       ELSE COALESCE(p.cost_price, p.wholesale_price, p.accepted_supplier_price)
                     END,
                     0
                   )
                     FROM public.products p
                    WHERE p.id = CASE
                      WHEN NULLIF(e.item->>'product_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
                        THEN (e.item->>'product_id')::UUID
                    END
                    LIMIT 1
                 ),
                 NULLIF(
                   NULLIF(COALESCE(
                     e.item->>'supplier_listed_unit_price',
                     e.item->>'unit_price',
                     e.item->>'unitPrice',
                     e.item->>'price'
                   ), '')::NUMERIC,
                   0
                 ),
                 0
               ) AS unit_price
             ) resolved
           ), '[]'::jsonb),
           updated_at = now()
     WHERE COALESCE(po.status, '') <> 'cancelled'
       AND (
         jsonb_typeof(COALESCE(po.items, '[]'::jsonb)) = 'array'
         OR jsonb_typeof(COALESCE(po.supplier_quote_items, '[]'::jsonb)) = 'array'
       );

    WITH recalculated AS (
      SELECT
        po.id,
        totals.subtotal,
        totals.tax_amount,
        totals.total_amount
      FROM public.purchase_orders po
      CROSS JOIN LATERAL public.calculate_supplier_purchase_order_totals(
        COALESCE(po.items, '[]'::jsonb),
        COALESCE(po.tax_rate, 18),
        TRUE
      ) totals
      WHERE COALESCE(po.status, '') <> 'cancelled'
        AND jsonb_typeof(COALESCE(po.items, '[]'::jsonb)) = 'array'
        AND jsonb_array_length(COALESCE(po.items, '[]'::jsonb)) > 0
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
  RAISE NOTICE 'Repaired % existing supplier orders to source VAT-inclusive prices', v_updated;
END;
$$;

NOTIFY pgrst, 'reload schema';

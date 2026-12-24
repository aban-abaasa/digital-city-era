-- Cashier day profit must use accounting values, not VAT buckets.
-- Product cost_price is the supplier amount actually paid and includes supplier
-- VAT by default. Selling prices are treated as VAT-inclusive when the store's
-- selling-price setting says so. VAT-exempt lines keep VAT in cost because it
-- is not recoverable for those sales.

DROP FUNCTION IF EXISTS public.close_cashier_day(DATE, NUMERIC, TEXT, TEXT);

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
  v_gross_profit NUMERIC := 0;
  v_costed_item_units NUMERIC := 0;
  v_total_item_units NUMERIC := 0;
  v_costed_revenue NUMERIC := 0;
  v_closure public.cashier_day_closures%ROWTYPE;
  v_timezone TEXT := COALESCE(NULLIF(p_timezone, ''), 'Africa/Kampala');
  v_store_tax_included BOOLEAN := TRUE;
  v_store_vat_rate NUMERIC := 18;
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

  IF NOT FOUND OR lower(COALESCE(v_caller.role, '')) NOT IN (
    'cashier', 'employee', 'manager', 'admin', 'super_admin', 'superadmin'
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only a cashier, manager, or admin can close a day');
  END IF;

  SELECT COALESCE(s.tax_included, TRUE), COALESCE(s.vat_rate, 18)
    INTO v_store_tax_included, v_store_vat_rate
  FROM public.supermarkets s
  WHERE s.id = v_caller.supermarket_id;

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

  SELECT
    COALESCE(SUM(CASE WHEN line.cost_price > 0 AND line.selling_price > 0
                     THEN line.net_sales - line.net_cost ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN line.cost_price > 0 AND line.selling_price > 0
                     THEN line.quantity ELSE 0 END), 0),
    COALESCE(SUM(line.quantity), 0),
    COALESCE(SUM(CASE WHEN line.cost_price > 0 AND line.selling_price > 0
                     THEN line.net_sales ELSE 0 END), 0)
  INTO v_gross_profit, v_costed_item_units, v_total_item_units, v_costed_revenue
  FROM (
    SELECT
      parsed.quantity,
      parsed.selling_price,
      parsed.cost_price,
      CASE
        WHEN parsed.sale_exempt THEN parsed.selling_price * parsed.quantity
        WHEN parsed.sale_tax_included AND parsed.sale_rate > 0
          THEN (parsed.selling_price * parsed.quantity)
             - ((parsed.selling_price * parsed.quantity) / (1 + parsed.sale_rate / 100))
        ELSE parsed.selling_price * parsed.quantity
      END AS net_sales,
      CASE
        WHEN parsed.sale_exempt THEN parsed.cost_price * parsed.quantity
        WHEN parsed.cost_tax_included AND parsed.cost_rate > 0
          THEN (parsed.cost_price * parsed.quantity) / (1 + parsed.cost_rate / 100)
        ELSE parsed.cost_price * parsed.quantity
      END AS net_cost
    FROM (
      SELECT
        COALESCE(NULLIF(item.value->>'quantity', '')::NUMERIC,
                 NULLIF(item.value->>'qty', '')::NUMERIC, 1) AS quantity,
        COALESCE(NULLIF(item.value->>'selling_price', '')::NUMERIC,
                 NULLIF(item.value->>'unit_price', '')::NUMERIC,
                 NULLIF(item.value->>'price', '')::NUMERIC, 0) AS selling_price,
        COALESCE(NULLIF(item.value->>'cost_price', '')::NUMERIC,
                 NULLIF(item.value->>'unit_cost', '')::NUMERIC,
                 NULLIF(item.value->>'purchase_price', '')::NUMERIC,
                 NULLIF(item.value->>'buying_price', '')::NUMERIC,
                 NULLIF(item.value->>'cost', '')::NUMERIC, 0) AS cost_price,
        GREATEST(0, COALESCE(NULLIF(item.value->>'tax_rate', '')::NUMERIC, v_store_vat_rate, 18)) AS sale_rate,
        COALESCE(NULLIF(item.value->>'tax_included', '')::BOOLEAN, v_store_tax_included, TRUE) AS sale_tax_included,
        GREATEST(0, COALESCE(NULLIF(item.value->>'supplier_tax_rate', '')::NUMERIC,
                             NULLIF(item.value->>'cost_tax_rate', '')::NUMERIC,
                             NULLIF(item.value->>'purchase_tax_rate', '')::NUMERIC, 18)) AS cost_rate,
        COALESCE(NULLIF(item.value->>'cost_tax_included', '')::BOOLEAN,
                 NULLIF(item.value->>'supplier_tax_included', '')::BOOLEAN,
                 NULLIF(item.value->>'supplier_price_tax_included', '')::BOOLEAN, TRUE) AS cost_tax_included,
        COALESCE(NULLIF(item.value->>'vat_exempt', '')::BOOLEAN, FALSE)
          OR lower(COALESCE(item.value->>'vat_treatment', '')) = 'exempt' AS sale_exempt
      FROM public.transactions t
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(t.items) = 'array' THEN t.items ELSE '[]'::JSONB END
      ) AS item(value)
      WHERE (t.cashier_id = v_auth_id OR t.cashier_id = v_caller.id)
        AND t.created_at >= (p_closure_date::TIMESTAMP AT TIME ZONE v_timezone)
        AND t.created_at < ((p_closure_date + 1)::TIMESTAMP AT TIME ZONE v_timezone)
        AND COALESCE(t.status, 'completed') <> 'deleted'
        AND t.deleted_at IS NULL
    ) AS parsed
  ) AS line;

  INSERT INTO public.cashier_day_closures (
    supermarket_id, cashier_id, closure_date, transaction_count,
    sales_total, cash_total, mobile_money_total, airtel_total, card_total,
    gross_profit, gross_margin_pct, costed_item_units, total_item_units,
    counted_cash, expected_cash, cash_difference, notes
  ) VALUES (
    v_caller.supermarket_id, v_caller.id, p_closure_date, v_count,
    v_sales, v_cash, v_mobile, v_airtel, v_card,
    CASE WHEN v_costed_item_units > 0 THEN v_gross_profit ELSE NULL END,
    CASE WHEN v_costed_revenue > 0 THEN (v_gross_profit / v_costed_revenue) * 100 ELSE NULL END,
    v_costed_item_units, v_total_item_units,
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

NOTIFY pgrst, 'reload schema';

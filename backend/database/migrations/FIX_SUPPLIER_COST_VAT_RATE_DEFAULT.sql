-- Supplier/admin cost prices are VAT-inclusive amounts already paid to the
-- supplier. Do not let a checkout tax_rate of 0 suppress supplier input VAT.
-- A supplier-specific rate can still be supplied explicitly; otherwise use
-- Uganda's default 18% supplier VAT rate.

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
  v_subtotal NUMERIC := 0;
  v_tax_amount NUMERIC := 0;
  v_total_amount NUMERIC := 0;
BEGIN
  IF COALESCE(jsonb_typeof(p_items), '') <> 'array' THEN
    RAISE EXCEPTION 'Purchase order items must be a product list';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    v_quantity := COALESCE(NULLIF(COALESCE(v_item->>'quantity', v_item->>'qty'), '')::NUMERIC, 0);
    v_unit_price := COALESCE(NULLIF(COALESCE(v_item->>'unit_price', v_item->>'unitPrice', v_item->>'price'), '')::NUMERIC, 0);
    v_line_total := v_quantity * v_unit_price;
    v_rate := GREATEST(0, COALESCE(
      NULLIF(v_item->>'supplier_tax_rate', '')::NUMERIC,
      NULLIF(v_item->>'cost_tax_rate', '')::NUMERIC,
      NULLIF(v_item->>'purchase_tax_rate', '')::NUMERIC,
      p_default_tax_rate,
      18
    ));
    v_total_amount := v_total_amount + v_line_total;

    IF v_rate > 0 THEN
      v_line_tax := v_line_total - (v_line_total / (1 + v_rate / 100));
      v_subtotal := v_subtotal + (v_line_total - v_line_tax);
      v_tax_amount := v_tax_amount + v_line_tax;
    ELSE
      v_subtotal := v_subtotal + v_line_total;
    END IF;
  END LOOP;

  subtotal := ROUND(v_subtotal, 2);
  tax_amount := ROUND(v_tax_amount, 2);
  total_amount := ROUND(v_total_amount, 2);
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.calculate_supplier_purchase_order_totals(JSONB, NUMERIC, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.calculate_supplier_purchase_order_totals(JSONB, NUMERIC, BOOLEAN) TO authenticated;

NOTIFY pgrst, 'reload schema';

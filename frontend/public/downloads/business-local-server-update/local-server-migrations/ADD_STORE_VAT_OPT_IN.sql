-- VAT is disabled by default. An authorized store admin must enable it in
-- Store settings before any product tax_rate can affect checkout totals.
ALTER TABLE public.supermarkets
  ADD COLUMN IF NOT EXISTS vat_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS vat_rate NUMERIC(5,2) NOT NULL DEFAULT 18
    CHECK (vat_rate >= 0 AND vat_rate <= 100);

-- New products should not silently create VAT liability. Existing product
-- rates are retained so an admin can opt in and keep their configured rates.
ALTER TABLE public.products
  ALTER COLUMN tax_rate SET DEFAULT 0;

ALTER TABLE public.transactions
  ALTER COLUMN tax_rate SET DEFAULT 0;

-- The public customer checkout RPC must use the same opt-in rule as the POS.
DO $vat_patch$
DECLARE
  v_definition TEXT;
BEGIN
  IF to_regprocedure('public.customer_self_checkout(jsonb,text,boolean,text)') IS NULL THEN
    RETURN;
  END IF;

  SELECT pg_get_functiondef('public.customer_self_checkout(jsonb,text,boolean,text)'::regprocedure)
    INTO v_definition;

  IF position('v_tax_rate := v_product.tax_rate;' in v_definition) > 0
     AND position('vat_enabled' in v_definition) = 0 THEN
    v_definition := replace(
      v_definition,
      'v_tax_rate := v_product.tax_rate;',
      'v_tax_rate := CASE WHEN COALESCE((SELECT s.vat_enabled FROM public.supermarkets s WHERE s.id = v_supermarket_id), FALSE) THEN v_product.tax_rate ELSE 0 END;'
    );
    EXECUTE v_definition;
  END IF;
END
$vat_patch$;

DO $$
BEGIN
  IF to_regclass('public.business_local_catalog') IS NOT NULL THEN
    ALTER TABLE public.business_local_catalog
      ALTER COLUMN tax_rate SET DEFAULT 0;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

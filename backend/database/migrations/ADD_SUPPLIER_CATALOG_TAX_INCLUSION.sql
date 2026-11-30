-- Supplier listing prices can include VAT or add it for buyers, matching the
-- store product tax setting. Existing supplier listings default to inclusive.
ALTER TABLE public.supplier_catalog_items
  ADD COLUMN IF NOT EXISTS tax_included BOOLEAN NOT NULL DEFAULT TRUE;

NOTIFY pgrst, 'reload schema';

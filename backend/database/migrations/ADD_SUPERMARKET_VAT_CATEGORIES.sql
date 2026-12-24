-- ============================================================
-- Supermarket categories and VAT treatment
-- ============================================================
-- Product categories need to tell the POS whether a line is standard VAT or
-- exempt. This is a category hint for reporting; it never turns checkout VAT
-- on by itself.
--
-- Safe to run more than once.
-- ============================================================

ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'product',
  ADD COLUMN IF NOT EXISTS vat_treatment TEXT NOT NULL DEFAULT 'standard';

ALTER TABLE public.categories
  ALTER COLUMN kind SET DEFAULT 'product';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.categories'::regclass AND conname = 'categories_vat_treatment_check'
  ) THEN
    ALTER TABLE public.categories
      ADD CONSTRAINT categories_vat_treatment_check
      CHECK (vat_treatment IN ('standard', 'exempt', 'zero_rated', 'out_of_scope'));
  END IF;
END $$;

UPDATE public.categories
   SET vat_treatment = 'exempt'
 WHERE lower(trim(name)) IN ('fruits & vegetables', 'fresh produce', 'farm produce', 'unprocessed produce');

INSERT INTO public.categories (name, description, is_active, kind, vat_treatment) VALUES
  ('Fresh Fruits & Vegetables', 'Unprocessed fresh fruits and vegetables — VAT-exempt produce', true, 'product', 'exempt'),
  ('Raw Milk & Farm Eggs', 'Raw milk and unprocessed farm eggs — VAT-exempt farm produce', true, 'product', 'exempt'),
  ('Packaged & Processed Foods', 'Packaged, prepared and processed supermarket foods — standard VAT treatment', true, 'product', 'standard'),
  ('Meat, Fish & Poultry', 'Fresh or packaged meat, fish and poultry; confirm invoice treatment', true, 'product', 'standard'),
  ('Frozen Foods', 'Frozen and prepared foods — standard VAT treatment', true, 'product', 'standard'),
  ('Baby & Household Essentials', 'Baby, cleaning and daily household essentials', true, 'product', 'standard'),
  ('Cosmetics & Personal Care', 'Cosmetics, toiletries and personal care products', true, 'product', 'standard'),
  ('Mobile Phones & Accessories', 'Phones, chargers, cables and accessories', true, 'product', 'standard'),
  ('Alcohol & Tobacco', 'Regulated alcohol and tobacco products; keep any additional levy records', true, 'product', 'standard')
ON CONFLICT (name) DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_categories_vat_treatment ON public.categories (vat_treatment);

NOTIFY pgrst, 'reload schema';

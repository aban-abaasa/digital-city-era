-- Fix supplier delivery receiving for existing deployments.
--
-- Some installations ran FIX_PO_RECEIVED_NULL_SUPERMARKET.sql after the
-- supplier receiving migration. That replaced the receiving trigger with an
-- older version which reads purchase_orders.items and therefore ignores the
-- store product IDs prepared by the manager's Receive into POS action.
-- Run this migration after the other purchase-order/inventory migrations.

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS expiry_date DATE;

ALTER TABLE public.purchase_orders
  ADD COLUMN IF NOT EXISTS inventory_receiving_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS supplier_delivery_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS supplier_delivery_confirmed_by UUID,
  ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ;

ALTER TABLE public.inventory
  ADD COLUMN IF NOT EXISTS supermarket_id UUID REFERENCES public.supermarkets(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS last_restocked_at TIMESTAMPTZ;

-- Older schemas had a single-column UNIQUE(product_id), which prevents the
-- same catalog product from being stocked by more than one supermarket.
DO $$
DECLARE
  v_constraint RECORD;
  v_index RECORD;
BEGIN
  FOR v_constraint IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'public.inventory'::regclass
       AND c.contype = 'u'
       AND c.conkey = ARRAY[
         (SELECT a.attnum
            FROM pg_attribute a
           WHERE a.attrelid = 'public.inventory'::regclass
             AND a.attname = 'product_id'
             AND NOT a.attisdropped)
       ]::smallint[]
  LOOP
    EXECUTE format('ALTER TABLE public.inventory DROP CONSTRAINT %I', v_constraint.conname);
  END LOOP;

  -- A few older installs created the same constraint as a standalone unique
  -- index instead of a table constraint. Do not drop primary keys or indexes
  -- that still back another constraint.
  FOR v_index IN
    SELECT i.indexrelid::regclass AS index_name
      FROM pg_index i
      JOIN pg_attribute a
        ON a.attrelid = i.indrelid
       AND a.attnum = ANY(i.indkey)
     WHERE i.indrelid = 'public.inventory'::regclass
       AND i.indisunique
       AND NOT i.indisprimary
       AND a.attname = 'product_id'
       AND i.indnkeyatts = 1
       AND NOT EXISTS (
         SELECT 1
           FROM pg_constraint c
          WHERE c.conindid = i.indexrelid
       )
  LOOP
    EXECUTE format('DROP INDEX IF EXISTS %s', v_index.index_name);
  END LOOP;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS inventory_product_supermarket_key
  ON public.inventory(product_id, supermarket_id);

CREATE TABLE IF NOT EXISTS public.product_inventory_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  supermarket_id UUID NOT NULL REFERENCES public.supermarkets(id) ON DELETE CASCADE,
  batch_number TEXT NOT NULL,
  expiry_date DATE NOT NULL,
  current_stock NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (current_stock >= 0),
  purchase_price NUMERIC(15, 2),
  selling_price NUMERIC(15, 2),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'expired', 'recalled', 'depleted')),
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (product_id, supermarket_id, batch_number)
);

ALTER TABLE public.product_inventory_batches
  ADD COLUMN IF NOT EXISTS current_stock NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS batch_number TEXT,
  ADD COLUMN IF NOT EXISTS expiry_date DATE,
  ADD COLUMN IF NOT EXISTS purchase_price NUMERIC(15, 2),
  ADD COLUMN IF NOT EXISTS selling_price NUMERIC(15, 2),
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS created_by UUID,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS product_inventory_batches_product_store_batch_key
  ON public.product_inventory_batches(product_id, supermarket_id, batch_number);

CREATE OR REPLACE FUNCTION public.update_inventory_on_po_received()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item JSONB;
  v_receive_items JSONB;
  v_product_id UUID;
  v_store_id UUID;
  v_qty NUMERIC(12, 3);
  v_batch_number TEXT;
  v_expiry_date DATE;
  v_unit_price NUMERIC(15, 2);
BEGIN
  IF NEW.status <> 'received' OR OLD.status IS NOT DISTINCT FROM 'received' THEN
    RETURN NEW;
  END IF;

  IF NEW.supermarket_id IS NULL THEN
    RAISE EXCEPTION 'A store is required before receiving a purchase order';
  END IF;

  v_receive_items := CASE
    WHEN jsonb_typeof(NEW.inventory_receiving_items) = 'array'
      AND jsonb_array_length(NEW.inventory_receiving_items) > 0
      THEN NEW.inventory_receiving_items
    ELSE COALESCE(NEW.items, '[]'::jsonb)
  END;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_receive_items)
  LOOP
    BEGIN
      v_product_id := NULLIF(BTRIM(v_item->>'product_id'), '')::UUID;
    EXCEPTION WHEN invalid_text_representation THEN
      v_product_id := NULL;
    END;

    v_qty := COALESCE(
      NULLIF(v_item->>'quantity', '')::NUMERIC,
      NULLIF(v_item->>'qty', '')::NUMERIC,
      0
    );
    v_batch_number := NULLIF(BTRIM(COALESCE(v_item->>'batch_number', '')), '');
    v_expiry_date := NULLIF(v_item->>'expiry_date', '')::DATE;
    v_unit_price := COALESCE(
      NULLIF(v_item->>'unit_price', '')::NUMERIC,
      NULLIF(v_item->>'unitPrice', '')::NUMERIC,
      NULLIF(v_item->>'price', '')::NUMERIC,
      0
    );

    IF v_product_id IS NULL OR v_qty IS NULL OR v_qty <= 0 THEN
      CONTINUE;
    END IF;

    -- The prepared receiving copy always belongs to the receiving store. The
    -- product fallback keeps older orders receivable if their store was saved
    -- on the product but not on the order.
    v_store_id := NEW.supermarket_id;
    SELECT COALESCE(v_store_id, p.supermarket_id)
      INTO v_store_id
      FROM public.products p
     WHERE p.id = v_product_id;
    v_store_id := COALESCE(v_store_id, NEW.supermarket_id);

    INSERT INTO public.inventory
      (product_id, supermarket_id, current_stock, last_restocked_at, updated_at)
    VALUES
      (v_product_id, v_store_id, v_qty, now(), now())
    ON CONFLICT (product_id, supermarket_id)
    DO UPDATE SET
      current_stock = COALESCE(public.inventory.current_stock, 0) + EXCLUDED.current_stock,
      last_restocked_at = now(),
      updated_at = now();

    IF v_batch_number IS NOT NULL AND v_expiry_date IS NOT NULL THEN
      INSERT INTO public.product_inventory_batches
        (product_id, supermarket_id, batch_number, expiry_date, current_stock,
         purchase_price, selling_price, created_by, status, updated_at)
      VALUES
        (v_product_id, v_store_id, v_batch_number, v_expiry_date, v_qty,
         v_unit_price, v_unit_price, auth.uid(), 'active', now())
      ON CONFLICT (product_id, supermarket_id, batch_number)
      DO UPDATE SET
        expiry_date = EXCLUDED.expiry_date,
        current_stock = public.product_inventory_batches.current_stock + EXCLUDED.current_stock,
        purchase_price = EXCLUDED.purchase_price,
        status = 'active',
        updated_at = now();

      UPDATE public.products p
         SET expiry_date = (
           SELECT b.expiry_date
             FROM public.product_inventory_batches b
            WHERE b.product_id = v_product_id
              AND b.supermarket_id = v_store_id
              AND b.status = 'active'
              AND b.current_stock > 0
            ORDER BY (b.expiry_date >= CURRENT_DATE) DESC, b.expiry_date ASC
            LIMIT 1
         ),
             updated_at = now()
       WHERE p.id = v_product_id;
    ELSIF v_expiry_date IS NOT NULL THEN
      UPDATE public.products
         SET expiry_date = v_expiry_date, updated_at = now()
       WHERE id = v_product_id;
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS po_received_update_inventory ON public.purchase_orders;
CREATE TRIGGER po_received_update_inventory
  AFTER UPDATE ON public.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION public.update_inventory_on_po_received();

-- Receiving is controlled by the store manager, not by payment and not by a
-- separate supplier delivery timestamp. The manager's Receive into POS action
-- is the explicit confirmation that the goods have arrived. A supplier may
-- still record its own delivery timestamp, but it is optional for receiving.
CREATE OR REPLACE FUNCTION public.require_manager_receipt_access()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID;
  v_manager_allowed BOOLEAN := FALSE;
BEGIN
  IF OLD.status IS DISTINCT FROM 'received' AND NEW.status = 'received' THEN
    IF OLD.status <> 'confirmed' THEN
      RAISE EXCEPTION 'The supplier must accept the order before the store can receive it into POS.';
    END IF;

    IF NEW.supermarket_id IS NULL THEN
      RAISE EXCEPTION 'A store is required before receiving a purchase order.';
    END IF;

    IF COALESCE(NEW.delivery_method, '') NOT IN (
      'supplier_delivery', 'supplier_own_delivery', 'mybodaguy_delivery', 'supermarket_pickup'
    ) THEN
      RAISE EXCEPTION 'Choose a delivery method before receiving this order.';
    END IF;

    SELECT u.id INTO v_user_id
      FROM public.users u
     WHERE u.auth_id = auth.uid() OR u.id = auth.uid()
     ORDER BY CASE WHEN u.auth_id = auth.uid() THEN 0 ELSE 1 END
     LIMIT 1;

    SELECT EXISTS (
      SELECT 1
        FROM public.users u
       WHERE (u.auth_id = auth.uid() OR u.id = auth.uid())
         AND u.supermarket_id = NEW.supermarket_id
         AND u.role IN ('admin', 'manager', 'store_manager', 'superadmin')
         AND COALESCE(u.is_active, true)
    ) OR EXISTS (
      SELECT 1
        FROM public.supermarkets s
       WHERE s.id = NEW.supermarket_id
         AND s.owner_user_id = auth.uid()
    ) OR EXISTS (
      SELECT 1
        FROM public.supermarket_staff ss
       WHERE ss.supermarket_id = NEW.supermarket_id
         AND ss.user_id IN (auth.uid(), v_user_id)
         AND ss.role IN ('manager', 'admin')
         AND ss.status = 'active'
    ) INTO v_manager_allowed;

    IF NOT v_manager_allowed THEN
      RAISE EXCEPTION 'Only the store manager or admin can receive this order into POS.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS po_require_supplier_delivery_confirmation ON public.purchase_orders;
DROP TRIGGER IF EXISTS po_require_manager_receipt_access ON public.purchase_orders;
CREATE TRIGGER po_require_manager_receipt_access
  BEFORE UPDATE OF status ON public.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION public.require_manager_receipt_access();

NOTIFY pgrst, 'reload schema';

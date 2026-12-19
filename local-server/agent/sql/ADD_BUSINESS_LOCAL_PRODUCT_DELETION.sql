-- Local-node migration for soft-deleting a product from the local catalog.
-- It keeps receipts and stock history, and queues a cloud deactivation when
-- this node is paired to a supermarket.

CREATE OR REPLACE FUNCTION public.business_local_deactivate_product(p_product_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := auth.jwt()->'app_metadata'->>'local_role';
  v_business_id UUID := NULLIF(auth.jwt()->'app_metadata'->>'business_id', '')::UUID;
  v_staff_name TEXT := COALESCE(NULLIF(trim(auth.jwt()->'user_metadata'->>'full_name'), ''), auth.jwt()->'user_metadata'->>'username', 'Staff');
  v_product public.business_local_catalog%ROWTYPE;
  v_event_id UUID := gen_random_uuid();
  v_updated_at TIMESTAMPTZ := now();
BEGIN
  IF auth.uid() IS NULL OR v_business_id IS NULL OR v_role NOT IN ('owner', 'admin') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only a local Admin can delete products.');
  END IF;
  IF p_product_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Choose a product first.');
  END IF;

  SELECT * INTO v_product
  FROM public.business_local_catalog
  WHERE business_id = v_business_id AND product_id = p_product_id AND is_active
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'That active product is not on this server.');
  END IF;

  UPDATE public.business_local_catalog
  SET is_active = false, product_updated_at = v_updated_at
  WHERE business_id = v_business_id AND product_id = p_product_id;

  IF auth.jwt()->'app_metadata'->>'business_type' = 'supermarket' THEN
    INSERT INTO public.business_local_sync_outbox (event_id, event_type, schema_version, payload, occurred_at)
    VALUES (
      v_event_id, 'product.delete.v1', 1,
      jsonb_build_object('product_id', p_product_id, 'name', v_product.name, 'staff_name', v_staff_name),
      v_updated_at
    );
  END IF;

  RETURN jsonb_build_object('success', true, 'product_id', p_product_id, 'name', v_product.name);
END;
$$;

REVOKE ALL ON FUNCTION public.business_local_deactivate_product(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.business_local_deactivate_product(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- Apply after ADD_BUSINESS_LOCAL_PRODUCT_EDITING.sql in the shared cloud project.
-- Local Admin deletion is a reversible catalog deactivation: receipts and
-- stock history stay intact, while the product stops appearing on the till.

CREATE OR REPLACE FUNCTION public.business_local_apply_product_deletion(
  p_node_id UUID,
  p_event_id UUID,
  p_schema_version INTEGER,
  p_payload JSONB,
  p_occurred_at TIMESTAMPTZ
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_node RECORD;
  v_product_id UUID;
BEGIN
  IF p_schema_version IS DISTINCT FROM 1 THEN
    RETURN 'Unsupported product deletion event version.';
  END IF;

  BEGIN
    v_product_id := (p_payload->>'product_id')::UUID;
  EXCEPTION WHEN OTHERS THEN
    RETURN 'Product deletion has an invalid ID.';
  END;
  IF v_product_id IS NULL THEN
    RETURN 'Product deletion has no product ID.';
  END IF;

  SELECT n.business_type, n.business_id INTO v_node
  FROM public.business_local_sync_nodes n
  WHERE n.id = p_node_id AND n.revoked_at IS NULL;
  IF NOT FOUND OR v_node.business_type <> 'supermarket' THEN
    RETURN 'Product deletions can only sync for a server paired to a supermarket.';
  END IF;

  UPDATE public.products
  SET is_active = false, updated_at = now()
  WHERE id = v_product_id AND supermarket_id = v_node.business_id;

  IF NOT FOUND THEN
    RETURN 'That product does not exist in the paired supermarket.';
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN left('Could not apply product deletion: ' || SQLERRM, 500);
END;
$$;

REVOKE ALL ON FUNCTION public.business_local_apply_product_deletion(UUID, UUID, INTEGER, JSONB, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  r RECORD;
  def TEXT;
  patched TEXT;
  found_any BOOLEAN := false;
BEGIN
  FOR r IN
    SELECT p.oid, p.oid::regprocedure AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.proname = 'apply_business_local_sync_events' AND n.nspname = 'public'
  LOOP
    found_any := true;
    def := pg_get_functiondef(r.oid);
    IF position('business_local_apply_product_deletion' in def) > 0 THEN
      RAISE NOTICE 'Already handles local product deletions, skipping: %', r.sig;
      CONTINUE;
    END IF;

    patched := regexp_replace(
      def,
      'ELSIF\s+v_event\.event_type\s*<>\s*''team\.message\.v1''',
      'ELSIF v_event.event_type = ''product.delete.v1'' THEN
      v_error := public.business_local_apply_product_deletion(v_node.id, v_event.event_id, v_event.schema_version, v_payload, v_event.occurred_at);
    ELSIF v_event.event_type <> ''team.message.v1'''
    );
    IF patched = def THEN
      RAISE EXCEPTION 'Could not find the team-message check in %; dispatcher was not changed.', r.sig;
    END IF;
    EXECUTE patched;
    RAISE NOTICE 'Now applies local product deletions: %', r.sig;
  END LOOP;
  IF NOT found_any THEN
    RAISE EXCEPTION 'public.apply_business_local_sync_events does not exist; run the earlier business-local migrations first.';
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

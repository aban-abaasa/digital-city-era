-- Add an optional read-only supplier inventory workspace to business local
-- servers. Apply after ADD_BUSINESS_LOCAL_SYNC_CONTROL_PLANE.sql and
-- ADD_SUPPLIER_STORE_INVENTORY_VISIBILITY.sql.

ALTER TABLE public.business_local_sync_pairings
  DROP CONSTRAINT IF EXISTS business_local_sync_pairings_business_type_check;
ALTER TABLE public.business_local_sync_pairings
  ADD CONSTRAINT business_local_sync_pairings_business_type_check
  CHECK (business_type IN ('supermarket', 'business_profile', 'supplier_company'));

ALTER TABLE public.business_local_sync_nodes
  DROP CONSTRAINT IF EXISTS business_local_sync_nodes_business_type_check;
ALTER TABLE public.business_local_sync_nodes
  ADD CONSTRAINT business_local_sync_nodes_business_type_check
  CHECK (business_type IN ('supermarket', 'business_profile', 'supplier_company'));

ALTER TABLE public.business_local_sync_events
  DROP CONSTRAINT IF EXISTS business_local_sync_events_business_type_check;
ALTER TABLE public.business_local_sync_events
  ADD CONSTRAINT business_local_sync_events_business_type_check
  CHECK (business_type IN ('supermarket', 'business_profile', 'supplier_company'));

CREATE OR REPLACE FUNCTION public.can_manage_business_local_sync(
  p_business_type TEXT,
  p_business_id UUID,
  p_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_user_id IS NOT NULL AND CASE p_business_type
    WHEN 'supermarket' THEN EXISTS (
      SELECT 1
      FROM public.supermarkets sm
      WHERE sm.id = p_business_id
        AND (
          sm.owner_user_id = p_user_id
          OR EXISTS (
            SELECT 1 FROM public.business_profiles bp
            WHERE bp.id = sm.pichin_business_profile_id
              AND (
                bp.user_id = p_user_id
                OR EXISTS (
                  SELECT 1 FROM public.users u
                  WHERE u.id = bp.user_id
                    AND (u.id = p_user_id OR u.auth_id = p_user_id)
                )
              )
          )
        )
    )
    WHEN 'business_profile' THEN EXISTS (
      SELECT 1 FROM public.business_profiles bp
      WHERE bp.id = p_business_id
        AND (
          bp.user_id = p_user_id
          OR EXISTS (
            SELECT 1 FROM public.users u
            WHERE u.id = bp.user_id
              AND (u.id = p_user_id OR u.auth_id = p_user_id)
          )
        )
    )
    WHEN 'supplier_company' THEN EXISTS (
      SELECT 1
      FROM public.suppliers s
      LEFT JOIN public.users u ON u.id = s.user_id
      WHERE s.id = p_business_id
        AND (s.user_id = p_user_id OR u.auth_id = p_user_id)
    )
    ELSE FALSE
  END;
$$;

CREATE OR REPLACE FUNCTION public.list_business_local_sync_businesses()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_businesses JSONB;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sign in as a business owner to continue.');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'businessType', business_type,
    'businessId', business_id,
    'businessName', business_name
  ) ORDER BY business_name), '[]'::jsonb)
  INTO v_businesses
  FROM (
    SELECT 'supermarket'::TEXT AS business_type, sm.id AS business_id,
           COALESCE(sm.name, 'Store') AS business_name
    FROM public.supermarkets sm
    WHERE public.can_manage_business_local_sync('supermarket', sm.id, auth.uid())
    UNION ALL
    SELECT 'business_profile'::TEXT, bp.id,
           COALESCE(bp.business_name, 'Business')
    FROM public.business_profiles bp
    WHERE public.can_manage_business_local_sync('business_profile', bp.id, auth.uid())
    UNION ALL
    SELECT 'supplier_company'::TEXT, s.id,
           COALESCE(NULLIF(s.company_name, ''), 'Supplier company')
    FROM public.suppliers s
    WHERE public.can_manage_business_local_sync('supplier_company', s.id, auth.uid())
  ) owned_businesses;

  RETURN jsonb_build_object('success', true, 'businesses', v_businesses);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_business_local_sync_pairing(
  p_business_type TEXT,
  p_business_id UUID,
  p_node_name TEXT DEFAULT 'Business local server'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_token TEXT;
  v_expires_at TIMESTAMPTZ := now() + interval '10 minutes';
BEGIN
  IF auth.uid() IS NULL
     OR p_business_type NOT IN ('supermarket', 'business_profile', 'supplier_company')
     OR p_business_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Choose a valid business and sign in as its owner.');
  END IF;

  IF NOT public.can_manage_business_local_sync(p_business_type, p_business_id, auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the business owner can set up its local server.');
  END IF;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO public.business_local_sync_pairings (
    business_type, business_id, node_name, pairing_token_hash, created_by, expires_at
  ) VALUES (
    p_business_type,
    p_business_id,
    COALESCE(NULLIF(left(trim(p_node_name), 80), ''), 'Business local server'),
    extensions.digest(v_token, 'sha256'),
    auth.uid(),
    v_expires_at
  );

  RETURN jsonb_build_object(
    'success', true,
    'pairingToken', v_token,
    'expiresAt', v_expires_at,
    'protocolVersion', 3
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.business_local_sync_protocol_info()
RETURNS JSONB
LANGUAGE SQL
IMMUTABLE
AS $$
  SELECT jsonb_build_object(
    'success', true,
    'protocolVersion', 3,
    'eventSchemaVersion', 1,
    'teamHistoryBootstrapVersion', 1,
    'catalogBootstrapVersion', 1,
    'cashSalesSyncVersion', 1,
    'productEditingSyncVersion', 1,
    'supplierInventorySyncVersion', 1,
    'minimumInstallerVersion', '0.2.0'
  );
$$;

REVOKE ALL ON FUNCTION public.can_manage_business_local_sync(TEXT, UUID, UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_business_local_sync_businesses() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_business_local_sync_pairing(TEXT, UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.business_local_sync_protocol_info() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_business_local_sync_businesses() TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_business_local_sync_pairing(TEXT, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.business_local_sync_protocol_info() TO anon, authenticated;

-- This node-authenticated RPC returns the same minimized data as the supplier
-- portal RPC. It never returns customer rows or transaction records.
CREATE OR REPLACE FUNCTION public.get_business_local_supplier_inventory_snapshot_v1(
  p_node_id UUID,
  p_node_secret TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_node public.business_local_sync_nodes%ROWTYPE;
  v_snapshot JSONB;
BEGIN
  SELECT * INTO v_node
  FROM public.business_local_sync_nodes
  WHERE id = p_node_id
    AND business_type = 'supplier_company'
    AND revoked_at IS NULL
    AND node_secret_hash = extensions.digest(COALESCE(p_node_secret, ''), 'sha256')
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Supplier local server credentials are invalid or revoked.');
  END IF;

  WITH tracked AS (
    SELECT
      p.id AS product_id,
      p.name AS product_name,
      p.sku,
      p.supermarket_id,
      m.name AS store_name,
      COALESCE(inv.current_stock, 0)::NUMERIC AS current_stock,
      COALESCE(inv.reserved_stock, 0)::NUMERIC AS reserved_stock,
      GREATEST(COALESCE(inv.current_stock, 0) - COALESCE(inv.reserved_stock, 0), 0)::NUMERIC AS available_stock,
      COALESCE(inv.minimum_stock, 0)::NUMERIC AS minimum_stock,
      COALESCE(inv.reorder_point, 0)::NUMERIC AS reorder_point,
      COALESCE(inv.reorder_quantity, 0)::NUMERIC AS reorder_quantity,
      CASE WHEN m.metadata->>'supplier_inventory_visibility_mode' = 'limited' THEN 'limited' ELSE 'full' END AS visibility_mode,
      CASE
        WHEN COALESCE(m.metadata->>'supplier_inventory_limit', '') ~ '^[0-9]+([.][0-9]+)?$'
          THEN (m.metadata->>'supplier_inventory_limit')::NUMERIC
        ELSE 5::NUMERIC
      END AS visibility_limit
    FROM public.products p
    JOIN public.supermarkets m ON m.id = p.supermarket_id
    LEFT JOIN LATERAL (
      SELECT i.current_stock, i.reserved_stock, i.minimum_stock,
             i.reorder_point, i.reorder_quantity
      FROM public.inventory i
      WHERE i.product_id = p.id
        AND (i.supermarket_id = p.supermarket_id OR i.supermarket_id IS NULL)
      ORDER BY (i.supermarket_id = p.supermarket_id) DESC NULLS LAST
      LIMIT 1
    ) inv ON TRUE
    WHERE p.supplier_id = v_node.business_id
      AND p.supermarket_id IS NOT NULL
      AND COALESCE(m.metadata->>'supplier_inventory_visibility', 'true') <> 'false'
  ), visible AS (
    SELECT * FROM tracked
    WHERE visibility_mode = 'full' OR current_stock <= visibility_limit
  ), sales AS (
    SELECT
      p.product_id,
      p.supermarket_id,
      SUM(CASE WHEN t.created_at >= NOW() - INTERVAL '7 days'
        THEN CASE WHEN COALESCE(item.value->>'quantity', '') ~ '^-?[0-9]+([.][0-9]+)?$'
          THEN (item.value->>'quantity')::NUMERIC ELSE 0 END ELSE 0 END) AS units_sold_7d,
      SUM(CASE WHEN COALESCE(item.value->>'quantity', '') ~ '^-?[0-9]+([.][0-9]+)?$'
        THEN (item.value->>'quantity')::NUMERIC ELSE 0 END) AS units_sold_30d,
      SUM(CASE
        WHEN COALESCE(item.value->>'line_total', '') ~ '^-?[0-9]+([.][0-9]+)?$'
          THEN (item.value->>'line_total')::NUMERIC
        WHEN COALESCE(item.value->>'quantity', '') ~ '^-?[0-9]+([.][0-9]+)?$'
          AND COALESCE(NULLIF(item.value->>'selling_price', ''), NULLIF(item.value->>'price', ''), '') ~ '^-?[0-9]+([.][0-9]+)?$'
          THEN (item.value->>'quantity')::NUMERIC
               * COALESCE(NULLIF(item.value->>'selling_price', '')::NUMERIC, NULLIF(item.value->>'price', '')::NUMERIC, 0)
        ELSE 0 END) AS sales_30d_ugx
    FROM visible p
    JOIN public.transactions t
      ON t.supermarket_id = p.supermarket_id
     AND t.created_at >= NOW() - INTERVAL '30 days'
     AND COALESCE(t.status, 'completed') NOT IN ('voided', 'cancelled', 'refunded', 'failed')
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(t.items) = 'array' THEN t.items ELSE '[]'::JSONB END
    ) AS item(value)
    WHERE COALESCE(NULLIF(item.value->>'product_id', ''), NULLIF(item.value->>'id', '')) = p.product_id::TEXT
    GROUP BY p.product_id, p.supermarket_id
  ), reductions AS (
    SELECT sm.product_id, SUM(sm.quantity)::NUMERIC AS units_reduced_30d
    FROM public.stock_movements sm
    WHERE sm.movement_type = 'out'
      AND sm.reference_type = 'supplier_visibility_inventory_reduction'
      AND sm.created_at >= NOW() - INTERVAL '30 days'
    GROUP BY sm.product_id
  ), metrics AS (
    SELECT
      p.*,
      COALESCE(r.units_reduced_30d, 0)::NUMERIC AS units_reduced_30d,
      COALESCE(s.units_sold_7d, 0)::NUMERIC AS units_sold_7d,
      COALESCE(s.units_sold_30d, 0)::NUMERIC AS units_sold_30d,
      COALESCE(s.sales_30d_ugx, 0)::NUMERIC AS sales_30d_ugx,
      CASE WHEN COALESCE(s.units_sold_30d, 0) > 0
        THEN ROUND(p.available_stock / (s.units_sold_30d / 30.0), 1) ELSE NULL END AS estimated_days_remaining,
      CASE WHEN p.available_stock <= p.reorder_point
        THEN GREATEST(p.reorder_quantity, p.reorder_point + p.minimum_stock - p.available_stock, 0)
        ELSE 0 END AS suggested_delivery_quantity
    FROM visible p
    LEFT JOIN reductions r USING (product_id)
    LEFT JOIN sales s USING (product_id, supermarket_id)
  )
  SELECT jsonb_build_object(
    'enabled', EXISTS (SELECT 1 FROM tracked),
    'products', COALESCE(jsonb_agg(jsonb_build_object(
      'product_id', product_id,
      'product_name', product_name,
      'sku', sku,
      'supermarket_id', supermarket_id,
      'store_name', store_name,
      'current_stock', current_stock,
      'reserved_stock', reserved_stock,
      'available_stock', available_stock,
      'minimum_stock', minimum_stock,
      'reorder_point', reorder_point,
      'reorder_quantity', reorder_quantity,
      'visibility_mode', visibility_mode,
      'visibility_limit', visibility_limit,
      'units_reduced_30d', units_reduced_30d,
      'units_sold_7d', units_sold_7d,
      'units_sold_30d', units_sold_30d,
      'sales_30d_ugx', sales_30d_ugx,
      'estimated_days_remaining', estimated_days_remaining,
      'suggested_delivery_quantity', suggested_delivery_quantity
    ) ORDER BY suggested_delivery_quantity DESC, store_name, product_name), '[]'::JSONB)
  ) INTO v_snapshot
  FROM metrics;

  UPDATE public.business_local_sync_nodes
  SET last_seen_at = now()
  WHERE id = v_node.id;

  RETURN jsonb_build_object(
    'success', true,
    'businessId', v_node.business_id,
    'snapshot', COALESCE(v_snapshot, jsonb_build_object('enabled', true, 'products', '[]'::JSONB))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_business_local_supplier_inventory_snapshot_v1(UUID, TEXT)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_business_local_supplier_inventory_snapshot_v1(UUID, TEXT)
  TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- Return supplier-company coverage rows with server-side role scoping.
-- Owners see the company, managers see themselves and their assigned workers,
-- and supplier workers see only their own supplier records.

CREATE OR REPLACE FUNCTION public.get_supplier_company_coverage_v1(
  p_company_supplier_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_auth_id UUID := auth.uid();
  v_user_id UUID;
  v_company_role TEXT;
  v_is_owner BOOLEAN;
  v_scope_user_ids UUID[] := ARRAY[]::UUID[];
  v_identity_ids UUID[] := ARRAY[]::UUID[];
  v_supplier_profile_ids UUID[] := ARRAY[]::UUID[];
  v_store_ids UUID[] := ARRAY[]::UUID[];
  v_applications JSONB := '[]'::JSONB;
  v_orders JSONB := '[]'::JSONB;
  v_products JSONB := '[]'::JSONB;
  v_stock JSONB := '[]'::JSONB;
  v_stores JSONB := '[]'::JSONB;
BEGIN
  IF v_auth_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT person.id INTO v_user_id
  FROM public.users person
  WHERE person.auth_id = v_auth_id OR person.id = v_auth_id
  ORDER BY (person.auth_id = v_auth_id) DESC NULLS LAST
  LIMIT 1;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'User profile not found';
  END IF;

  v_is_owner := public.supplier_company_is_owner(p_company_supplier_id);

  SELECT membership.role INTO v_company_role
  FROM public.supplier_company_members membership
  WHERE membership.company_supplier_id = p_company_supplier_id
    AND membership.user_id = v_user_id
    AND membership.status = 'active'
  LIMIT 1;

  IF NOT v_is_owner AND v_company_role IS NULL THEN
    RAISE EXCEPTION 'Not a member of this supplier company';
  END IF;

  IF v_is_owner THEN
    SELECT COALESCE(array_agg(DISTINCT scoped.user_id), ARRAY[]::UUID[])
      INTO v_scope_user_ids
    FROM (
      SELECT membership.user_id
      FROM public.supplier_company_members membership
      WHERE membership.company_supplier_id = p_company_supplier_id
        AND membership.role IN ('manager', 'supplier')
        AND membership.status = 'active'
      UNION
      SELECT COALESCE(owner_user.id, company.user_id)
      FROM public.suppliers company
      LEFT JOIN public.users owner_user
        ON owner_user.id = company.user_id OR owner_user.auth_id = company.user_id
      WHERE company.id = p_company_supplier_id
    ) scoped;
  ELSIF v_company_role = 'manager' THEN
    SELECT COALESCE(array_agg(DISTINCT scoped.user_id), ARRAY[]::UUID[])
      INTO v_scope_user_ids
    FROM (
      SELECT v_user_id AS user_id
      UNION
      SELECT membership.user_id
      FROM public.supplier_company_members membership
      WHERE membership.company_supplier_id = p_company_supplier_id
        AND membership.manager_user_id = v_user_id
        AND membership.role = 'supplier'
        AND membership.status = 'active'
    ) scoped;
  ELSE
    v_scope_user_ids := ARRAY[v_user_id];
  END IF;

  SELECT COALESCE(array_agg(DISTINCT identity_id), ARRAY[]::UUID[])
    INTO v_identity_ids
  FROM (
    SELECT unnest(v_scope_user_ids) AS identity_id
    UNION
    SELECT person.auth_id
    FROM public.users person
    WHERE person.id = ANY(v_scope_user_ids)
      AND person.auth_id IS NOT NULL
  ) identities;

  SELECT COALESCE(array_agg(DISTINCT supplier.id), ARRAY[]::UUID[])
    INTO v_supplier_profile_ids
  FROM public.suppliers supplier
  WHERE supplier.user_id = ANY(v_identity_ids);

  SELECT COALESCE(jsonb_agg(to_jsonb(application) ORDER BY application.created_at DESC), '[]'::JSONB)
    INTO v_applications
  FROM (
    SELECT id, supermarket_id, supplier_user_id, business_name, status, product_categories, created_at
    FROM public.supplier_applications
    WHERE supplier_user_id = ANY(v_identity_ids)
  ) application;

  SELECT COALESCE(jsonb_agg(to_jsonb(supply_order) ORDER BY supply_order.ordered_at DESC NULLS LAST), '[]'::JSONB)
    INTO v_orders
  FROM (
    SELECT id, po_number, manager_id, supplier_id, supermarket_id, supplier_name,
           status, items, total_amount, ordered_at, updated_at
    FROM public.purchase_orders
    WHERE supplier_id = ANY(v_identity_ids)
    ORDER BY ordered_at DESC NULLS LAST
    LIMIT 500
  ) supply_order;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', product.id,
           'name', product.name,
           'sku', product.sku,
           'category', product.category,
           'supplier_id', product.supplier_id,
           'supplier_user_id', supplier.user_id,
           'supermarket_id', product.supermarket_id,
           'is_active', product.is_active
         ) ORDER BY product.name), '[]'::JSONB)
    INTO v_products
  FROM public.products product
  JOIN public.suppliers supplier ON supplier.id = product.supplier_id
  WHERE supplier.id = ANY(v_supplier_profile_ids);

  WITH tracked AS (
    SELECT
      product.id AS product_id,
      product.name AS product_name,
      product.sku,
      supplier.user_id AS supplier_user_id,
      product.supermarket_id,
      store.name AS store_name,
      COALESCE(
        NULLIF(to_jsonb(inventory)->>'current_stock', '')::NUMERIC,
        NULLIF(to_jsonb(inventory)->>'quantity', '')::NUMERIC,
        0
      ) AS current_stock,
      COALESCE(NULLIF(to_jsonb(inventory)->>'reserved_stock', '')::NUMERIC, 0) AS reserved_stock,
      COALESCE(
        NULLIF(to_jsonb(inventory)->>'reorder_point', '')::NUMERIC,
        NULLIF(to_jsonb(inventory)->>'reorder_level', '')::NUMERIC,
        0
      ) AS reorder_point,
      CASE WHEN store.metadata->>'supplier_inventory_visibility_mode' = 'limited' THEN 'limited' ELSE 'full' END AS visibility_mode,
      CASE
        WHEN COALESCE(store.metadata->>'supplier_inventory_limit', '') ~ '^[0-9]+([.][0-9]+)?$'
          THEN (store.metadata->>'supplier_inventory_limit')::NUMERIC
        ELSE 5::NUMERIC
      END AS visibility_limit
    FROM public.products product
    JOIN public.suppliers supplier ON supplier.id = product.supplier_id
    JOIN public.supermarkets store ON store.id = product.supermarket_id
    LEFT JOIN LATERAL (
      SELECT inventory_row.*
      FROM public.inventory inventory_row
      WHERE inventory_row.product_id = product.id
        AND (inventory_row.supermarket_id = product.supermarket_id OR inventory_row.supermarket_id IS NULL)
      ORDER BY (inventory_row.supermarket_id = product.supermarket_id) DESC NULLS LAST
      LIMIT 1
    ) inventory ON TRUE
    WHERE supplier.id = ANY(v_supplier_profile_ids)
      AND product.supermarket_id IS NOT NULL
      AND COALESCE(store.metadata->>'supplier_inventory_visibility', 'true') <> 'false'
  ), visible AS (
    SELECT * FROM tracked
    WHERE visibility_mode = 'full' OR current_stock <= visibility_limit
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'product_id', product_id,
           'product_name', product_name,
           'sku', sku,
           'supplier_user_id', supplier_user_id,
           'supermarket_id', supermarket_id,
           'store_name', store_name,
           'current_stock', current_stock,
           'available_stock', GREATEST(current_stock - reserved_stock, 0),
           'reorder_point', reorder_point,
           'visibility_mode', visibility_mode,
           'visibility_limit', visibility_limit
         ) ORDER BY store_name, product_name), '[]'::JSONB)
    INTO v_stock
  FROM visible;

  SELECT COALESCE(array_agg(DISTINCT store_id), ARRAY[]::UUID[])
    INTO v_store_ids
  FROM (
    SELECT application.supermarket_id AS store_id
    FROM public.supplier_applications application
    WHERE application.supplier_user_id = ANY(v_identity_ids)
    UNION
    SELECT supply_order.supermarket_id AS store_id
    FROM public.purchase_orders supply_order
    WHERE supply_order.supplier_id = ANY(v_identity_ids)
    UNION
    SELECT product.supermarket_id AS store_id
    FROM public.products product
    JOIN public.suppliers supplier ON supplier.id = product.supplier_id
    WHERE supplier.id = ANY(v_supplier_profile_ids)
      AND product.supermarket_id IS NOT NULL
    UNION
    SELECT (stock_row->>'supermarket_id')::UUID AS store_id
    FROM jsonb_array_elements(v_stock) stock_row
  ) visible_store_ids
  WHERE store_id IS NOT NULL;

  SELECT COALESCE(jsonb_agg(to_jsonb(store) ORDER BY store.name), '[]'::JSONB)
    INTO v_stores
  FROM (
    SELECT id, name, location, address, is_active
    FROM public.supermarkets
    WHERE id = ANY(v_store_ids)
  ) store;

  RETURN jsonb_build_object(
    'applications', v_applications,
    'orders', v_orders,
    'products', v_products,
    'stock', v_stock,
    'stores', v_stores
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_supplier_company_coverage_v1(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_supplier_company_coverage_v1(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';

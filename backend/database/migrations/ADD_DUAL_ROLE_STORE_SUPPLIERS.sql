-- Store owners can explicitly opt in to supply their own store while keeping
-- their existing store-admin role. No supplier application or store approval
-- is part of manager purchasing or this owner opt-in.

ALTER TABLE public.supermarkets
  ADD COLUMN IF NOT EXISTS owner_supplies_store BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.supplier_applications
  ADD COLUMN IF NOT EXISTS supplier_business_profile_id UUID,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

ALTER TABLE public.supplier_applications
  DROP CONSTRAINT IF EXISTS supplier_applications_status_check;
ALTER TABLE public.supplier_applications
  ADD CONSTRAINT supplier_applications_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn'));

CREATE UNIQUE INDEX IF NOT EXISTS supplier_applications_store_supplier_uidx
  ON public.supplier_applications (supermarket_id, supplier_user_id);

CREATE OR REPLACE FUNCTION public.activate_store_admin_as_supplier_v1(
  p_supermarket_id UUID,
  p_supplier_business_profile_id UUID DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_person_id UUID;
  v_person_name TEXT;
  v_person_email TEXT;
  v_person_phone TEXT;
  v_store_name TEXT;
  v_store_email TEXT;
  v_store_phone TEXT;
  v_supplier_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT person.id, person.full_name, person.email, person.phone
    INTO v_person_id, v_person_name, v_person_email, v_person_phone
  FROM public.users person
  WHERE person.auth_id = auth.uid() OR person.id = auth.uid()
  ORDER BY (person.auth_id = auth.uid()) DESC NULLS LAST
  LIMIT 1;
  IF v_person_id IS NULL THEN RAISE EXCEPTION 'User profile not found'; END IF;

  SELECT store.name, store.email, store.phone
    INTO v_store_name, v_store_email, v_store_phone
  FROM public.supermarkets store
  WHERE store.id = p_supermarket_id
    AND store.owner_user_id IN (auth.uid(), v_person_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Only this store owner can opt into supplying it'; END IF;
  IF p_supplier_business_profile_id IS NOT NULL
     AND NOT public.ican_business_admin(p_supplier_business_profile_id) THEN
    RAISE EXCEPTION 'You cannot use this business profile for supplier setup';
  END IF;

  UPDATE public.supermarkets
  SET owner_supplies_store = TRUE,
      updated_at = now()
  WHERE id = p_supermarket_id;

  SELECT supplier.id INTO v_supplier_id
  FROM public.suppliers supplier
  WHERE supplier.user_id IN (v_person_id, auth.uid())
  ORDER BY (supplier.user_id = v_person_id) DESC NULLS LAST
  LIMIT 1;

  IF v_supplier_id IS NULL THEN
    INSERT INTO public.suppliers (user_id, company_name, contact_email, contact_phone)
    VALUES (
      v_person_id,
      COALESCE(NULLIF(trim(v_store_name), ''), NULLIF(trim(v_person_name), ''), 'Supplier Company'),
      COALESCE(NULLIF(trim(v_store_email), ''), v_person_email),
      COALESCE(NULLIF(trim(v_store_phone), ''), v_person_phone)
    )
    RETURNING id INTO v_supplier_id;
  ELSE
    UPDATE public.suppliers
    SET is_active = TRUE,
        updated_at = now()
    WHERE id = v_supplier_id;
  END IF;

  -- Supplier access is an additional company role; users.role remains admin.
  RETURN v_supplier_id;
END;
$$;

REVOKE ALL ON FUNCTION public.activate_store_admin_as_supplier_v1(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.activate_store_admin_as_supplier_v1(UUID, UUID) TO authenticated;

-- Supplier opt-in is immediate. This optional profile link is not a
-- prerequisite for managers to order from suppliers in the shared directory.
CREATE OR REPLACE FUNCTION public.submit_supplier_store_application_v1(
  p_supermarket_id UUID,
  p_supplier_business_profile_id UUID,
  p_business_name TEXT,
  p_contact_name TEXT,
  p_contact_phone TEXT,
  p_contact_email TEXT,
  p_product_categories JSONB,
  p_message TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_person_id UUID;
  v_role TEXT;
  v_supplier_id UUID;
  v_application_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_supermarket_id IS NULL THEN RAISE EXCEPTION 'Choose a supermarket'; END IF;
  IF NULLIF(trim(p_business_name), '') IS NULL
     OR NULLIF(trim(p_contact_name), '') IS NULL
     OR NULLIF(trim(p_contact_phone), '') IS NULL THEN
    RAISE EXCEPTION 'Business name, contact name and phone are required';
  END IF;

  SELECT person.id, person.role::TEXT INTO v_person_id, v_role
  FROM public.users person
  WHERE person.auth_id = auth.uid() OR person.id = auth.uid()
  ORDER BY (person.auth_id = auth.uid()) DESC NULLS LAST
  LIMIT 1;
  IF v_person_id IS NULL THEN RAISE EXCEPTION 'User profile not found'; END IF;
  IF COALESCE(v_role, '') NOT IN ('supplier', 'admin', 'super_admin', 'superadmin', 'manager')
     AND NOT EXISTS (
       SELECT 1 FROM public.supplier_company_members membership
       WHERE membership.user_id = v_person_id AND membership.status = 'active'
     ) THEN
    RAISE EXCEPTION 'This account cannot supply';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.supermarkets store
    WHERE store.id = p_supermarket_id AND COALESCE(store.is_active, TRUE)
  ) THEN
    RAISE EXCEPTION 'This supermarket is not available';
  END IF;
  IF p_supplier_business_profile_id IS NOT NULL
     AND NOT public.ican_business_admin(p_supplier_business_profile_id) THEN
    RAISE EXCEPTION 'You cannot use this business profile';
  END IF;

  SELECT supplier.id INTO v_supplier_id
  FROM public.suppliers supplier
  WHERE supplier.user_id IN (v_person_id, auth.uid())
  ORDER BY (supplier.user_id = v_person_id) DESC NULLS LAST
  LIMIT 1;
  IF v_supplier_id IS NULL THEN
    INSERT INTO public.suppliers (user_id, company_name, contact_email, contact_phone)
    VALUES (v_person_id, trim(p_business_name), NULLIF(trim(p_contact_email), ''), trim(p_contact_phone));
  ELSE
    UPDATE public.suppliers
    SET is_active = TRUE,
        updated_at = now()
    WHERE id = v_supplier_id;
  END IF;

  INSERT INTO public.supplier_applications (
    supermarket_id, supplier_user_id, supplier_business_profile_id,
    business_name, contact_name, contact_phone, contact_email,
    product_categories, message, status
  ) VALUES (
    p_supermarket_id, v_person_id, p_supplier_business_profile_id,
    trim(p_business_name), trim(p_contact_name), trim(p_contact_phone),
    NULLIF(trim(p_contact_email), ''), COALESCE(p_product_categories, '[]'::JSONB),
    NULLIF(trim(p_message), ''), 'approved'
  )
  ON CONFLICT (supermarket_id, supplier_user_id) DO UPDATE
    SET supplier_business_profile_id = EXCLUDED.supplier_business_profile_id,
        business_name = EXCLUDED.business_name,
        contact_name = EXCLUDED.contact_name,
        contact_phone = EXCLUDED.contact_phone,
        contact_email = EXCLUDED.contact_email,
        product_categories = EXCLUDED.product_categories,
        message = EXCLUDED.message,
        status = 'approved',
        reviewed_by = NULL,
        reviewed_at = NULL,
        updated_at = now()
  RETURNING id INTO v_application_id;

  UPDATE public.supermarkets store
  SET owner_supplies_store = TRUE
  WHERE store.id = p_supermarket_id
    AND store.owner_user_id IN (v_person_id, auth.uid());

  RETURN v_application_id;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_supplier_store_application_v1(UUID, UUID, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_supplier_store_application_v1(UUID, UUID, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_store_owner_supplier_opt_in_v1(
  p_supermarket_id UUID,
  p_enabled BOOLEAN
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_person_id UUID;
  v_person_auth_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_supermarket_id IS NULL OR p_enabled IS NULL THEN
    RAISE EXCEPTION 'Choose whether you want to supply this store';
  END IF;

  SELECT person.id, person.auth_id
    INTO v_person_id, v_person_auth_id
  FROM public.users person
  WHERE person.auth_id = auth.uid() OR person.id = auth.uid()
  ORDER BY (person.auth_id = auth.uid()) DESC NULLS LAST
  LIMIT 1;
  IF v_person_id IS NULL THEN RAISE EXCEPTION 'User profile not found'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.supermarkets store
    WHERE store.id = p_supermarket_id
      AND store.owner_user_id IN (auth.uid(), v_person_id)
  ) THEN
    RAISE EXCEPTION 'Only this store owner can change its supplier opt-in';
  END IF;

  IF p_enabled THEN
    PERFORM public.activate_store_admin_as_supplier_v1(p_supermarket_id, NULL);
    RETURN TRUE;
  END IF;

  UPDATE public.supermarkets
  SET owner_supplies_store = FALSE,
      updated_at = now()
  WHERE id = p_supermarket_id;

  UPDATE public.supplier_applications
  SET status = 'withdrawn',
      updated_at = now()
  WHERE supermarket_id = p_supermarket_id
    AND supplier_user_id = v_person_id
    AND status = 'approved';

  -- If the owner has opted into another store too, retain their active
  -- supplier company. Otherwise it no longer appears as an active supplier.
  IF NOT EXISTS (
    SELECT 1 FROM public.supermarkets store
    WHERE store.owner_supplies_store = TRUE
      AND store.owner_user_id IN (v_person_id, v_person_auth_id, auth.uid())
  ) THEN
    UPDATE public.suppliers
    SET is_active = FALSE,
        updated_at = now()
    WHERE user_id IN (v_person_id, v_person_auth_id, auth.uid());
  END IF;

  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.set_store_owner_supplier_opt_in_v1(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_store_owner_supplier_opt_in_v1(UUID, BOOLEAN) TO authenticated;

NOTIFY pgrst, 'reload schema';

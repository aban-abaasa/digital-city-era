-- Receipt history privacy
--
-- A cashier can use the till, but opening receipt history and closing a day
-- requires a store PIN held by a manager/admin. The hash is never readable by
-- the client: all reads and writes go through the SECURITY DEFINER functions.

CREATE TABLE IF NOT EXISTS public.store_receipt_privacy_settings (
  supermarket_id UUID PRIMARY KEY REFERENCES public.supermarkets(id) ON DELETE CASCADE,
  pin_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.store_receipt_privacy_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.store_receipt_privacy_settings FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.receipt_privacy_store_member(p_supermarket_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_supermarket_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.supermarket_id = p_supermarket_id
      AND (u.id = auth.uid() OR u.auth_id = auth.uid())
      AND COALESCE(u.is_active, true)
  );
$$;

CREATE OR REPLACE FUNCTION public.receipt_privacy_store_manager(p_supermarket_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_supermarket_id IS NOT NULL AND (
    EXISTS (
      SELECT 1
      FROM public.users u
      WHERE u.supermarket_id = p_supermarket_id
        AND (u.id = auth.uid() OR u.auth_id = auth.uid())
        AND u.role IN ('admin', 'manager')
        AND COALESCE(u.is_active, true)
    )
    OR EXISTS (
      SELECT 1
      FROM public.supermarkets s
      WHERE s.id = p_supermarket_id
        AND s.owner_user_id = auth.uid()
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.get_receipt_history_pin_status(p_supermarket_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.receipt_privacy_store_member(p_supermarket_id)
     AND NOT public.receipt_privacy_store_manager(p_supermarket_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'You are not a member of this store.');
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'configured', EXISTS (
      SELECT 1 FROM public.store_receipt_privacy_settings
      WHERE supermarket_id = p_supermarket_id
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.set_receipt_history_pin(
  p_supermarket_id UUID,
  p_pin_hash TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.receipt_privacy_store_manager(p_supermarket_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only a store manager or admin can set this PIN.');
  END IF;
  IF p_pin_hash IS NULL OR length(trim(p_pin_hash)) < 8 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Enter a valid receipt privacy PIN.');
  END IF;

  INSERT INTO public.store_receipt_privacy_settings (
    supermarket_id, pin_hash, failed_attempts, locked_until, updated_by, updated_at
  ) VALUES (
    p_supermarket_id, trim(p_pin_hash), 0, NULL, auth.uid(), now()
  )
  ON CONFLICT (supermarket_id) DO UPDATE SET
    pin_hash = EXCLUDED.pin_hash,
    failed_attempts = 0,
    locked_until = NULL,
    updated_by = EXCLUDED.updated_by,
    updated_at = now();

  RETURN jsonb_build_object('success', true, 'configured', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_receipt_history_pin(
  p_supermarket_id UUID,
  p_pin_hash TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_setting public.store_receipt_privacy_settings%ROWTYPE;
  v_attempts INTEGER;
BEGIN
  IF NOT public.receipt_privacy_store_member(p_supermarket_id)
     AND NOT public.receipt_privacy_store_manager(p_supermarket_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'You are not a member of this store.');
  END IF;

  SELECT * INTO v_setting
  FROM public.store_receipt_privacy_settings
  WHERE supermarket_id = p_supermarket_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'configured', false,
      'error', 'A manager or admin must set the receipt history PIN first.'
    );
  END IF;

  IF v_setting.locked_until IS NOT NULL AND v_setting.locked_until > now() THEN
    RETURN jsonb_build_object('success', false, 'locked', true, 'error', 'Receipt history is temporarily locked. Try again later.');
  END IF;

  IF p_pin_hash IS NOT NULL AND trim(p_pin_hash) = v_setting.pin_hash THEN
    UPDATE public.store_receipt_privacy_settings
    SET failed_attempts = 0, locked_until = NULL
    WHERE supermarket_id = p_supermarket_id;
    RETURN jsonb_build_object('success', true, 'verified', true);
  END IF;

  v_attempts := CASE
    WHEN v_setting.locked_until IS NOT NULL AND v_setting.locked_until <= now() THEN 1
    ELSE v_setting.failed_attempts + 1
  END;
  UPDATE public.store_receipt_privacy_settings
  SET failed_attempts = v_attempts,
      locked_until = CASE WHEN v_attempts >= 3 THEN now() + interval '30 minutes' ELSE NULL END
  WHERE supermarket_id = p_supermarket_id;

  RETURN jsonb_build_object(
    'success', false,
    'verified', false,
    'attemptsRemaining', greatest(0, 3 - v_attempts),
    'error', CASE WHEN v_attempts >= 3
      THEN 'Receipt history is temporarily locked. Try again later.'
      ELSE 'Incorrect manager/admin PIN.' END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.receipt_privacy_store_member(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.receipt_privacy_store_manager(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_receipt_history_pin_status(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_receipt_history_pin(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.verify_receipt_history_pin(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_receipt_history_pin_status(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_receipt_history_pin(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.verify_receipt_history_pin(UUID, TEXT) TO authenticated;

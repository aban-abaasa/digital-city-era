-- Safe app-shell updates for already-paired business-local servers.
-- This table deliberately does not contain Docker credentials, SQL text, or
-- database-volume operations. A node may only download a verified release
-- manifest and replace its static app shell with rollback protection.

CREATE TABLE IF NOT EXISTS public.business_local_server_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_type TEXT NOT NULL CHECK (business_type IN ('supermarket', 'business_profile', 'supplier_company')),
  business_id UUID NOT NULL,
  node_id UUID NOT NULL REFERENCES public.business_local_sync_nodes(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  release_version TEXT NOT NULL CHECK (release_version ~ '^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$'),
  manifest_url TEXT NOT NULL CHECK (manifest_url ~ '^https://[^[:space:]]+$'),
  manifest_sha256 TEXT NOT NULL CHECK (manifest_sha256 ~ '^[a-fA-F0-9]{64}$'),
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'downloading', 'installing', 'active', 'skipped', 'failed')),
  previous_version TEXT,
  current_version TEXT,
  error_message TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_business_local_server_updates_node
  ON public.business_local_server_updates(node_id, requested_at DESC);

CREATE INDEX IF NOT EXISTS idx_business_local_server_updates_business
  ON public.business_local_server_updates(business_type, business_id, requested_at DESC);

ALTER TABLE public.business_local_server_updates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.business_local_server_updates FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.request_business_local_server_update(
  p_business_type TEXT,
  p_business_id UUID,
  p_release_version TEXT,
  p_manifest_url TEXT,
  p_manifest_sha256 TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_queued INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_business_local_sync(
    p_business_type, p_business_id, auth.uid()
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the business owner can update local servers.');
  END IF;

  IF p_release_version IS NULL OR p_release_version !~ '^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$'
     OR p_manifest_url IS NULL OR length(p_manifest_url) > 1024 OR p_manifest_url !~ '^https://[^[:space:]]+$'
     OR p_manifest_sha256 IS NULL OR p_manifest_sha256 !~ '^[a-fA-F0-9]{64}$' THEN
    RETURN jsonb_build_object('success', false, 'error', 'The release update details are invalid.');
  END IF;

  INSERT INTO public.business_local_server_updates (
    business_type, business_id, node_id, requested_by,
    release_version, manifest_url, manifest_sha256
  )
  SELECT n.business_type, n.business_id, n.id, auth.uid(),
         p_release_version, left(p_manifest_url, 1024), lower(p_manifest_sha256)
  FROM public.business_local_sync_nodes n
  WHERE n.business_type = p_business_type
    AND n.business_id = p_business_id
    AND n.revoked_at IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.business_local_server_updates existing
      WHERE existing.node_id = n.id
        AND existing.release_version = p_release_version
        AND existing.status IN ('requested', 'downloading', 'installing', 'active')
    );

  GET DIAGNOSTICS v_queued = ROW_COUNT;
  RETURN jsonb_build_object(
    'success', true,
    'queued', v_queued,
    'alreadyRequested', v_queued = 0,
    'releaseVersion', p_release_version
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.list_business_local_server_updates(
  p_business_type TEXT,
  p_business_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updates JSONB;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_business_local_sync(
    p_business_type, p_business_id, auth.uid()
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the business owner can view local server updates.');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'updateId', u.id,
    'nodeId', u.node_id,
    'releaseVersion', u.release_version,
    'status', u.status,
    'previousVersion', u.previous_version,
    'currentVersion', u.current_version,
    'error', u.error_message,
    'requestedAt', u.requested_at,
    'startedAt', u.started_at,
    'completedAt', u.completed_at,
    'updatedAt', u.updated_at
  ) ORDER BY u.requested_at DESC), '[]'::JSONB)
  INTO v_updates
  FROM public.business_local_server_updates u
  WHERE u.business_type = p_business_type AND u.business_id = p_business_id
    AND u.requested_at > now() - interval '90 days';

  RETURN jsonb_build_object('success', true, 'updates', v_updates);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_business_local_server_updates(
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
  v_updates JSONB;
BEGIN
  SELECT * INTO v_node
  FROM public.business_local_sync_nodes
  WHERE id = p_node_id
    AND revoked_at IS NULL
    AND node_secret_hash = extensions.digest(COALESCE(p_node_secret, ''), 'sha256')
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Local server credentials are invalid or revoked.');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'updateId', u.id,
    'releaseVersion', u.release_version,
    'manifestUrl', u.manifest_url,
    'manifestSha256', u.manifest_sha256,
    'status', u.status
  ) ORDER BY u.requested_at), '[]'::JSONB)
  INTO v_updates
  FROM public.business_local_server_updates u
  WHERE u.node_id = v_node.id
    AND u.status = 'requested';

  UPDATE public.business_local_sync_nodes SET last_seen_at = now() WHERE id = v_node.id;
  RETURN jsonb_build_object('success', true, 'updates', v_updates);
END;
$$;

CREATE OR REPLACE FUNCTION public.report_business_local_server_update(
  p_node_id UUID,
  p_node_secret TEXT,
  p_update_id UUID,
  p_status TEXT,
  p_previous_version TEXT DEFAULT NULL,
  p_current_version TEXT DEFAULT NULL,
  p_error_message TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_node public.business_local_sync_nodes%ROWTYPE;
  v_update public.business_local_server_updates%ROWTYPE;
BEGIN
  SELECT * INTO v_node
  FROM public.business_local_sync_nodes
  WHERE id = p_node_id
    AND revoked_at IS NULL
    AND node_secret_hash = extensions.digest(COALESCE(p_node_secret, ''), 'sha256')
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Local server credentials are invalid or revoked.');
  END IF;

  IF p_status NOT IN ('downloading', 'installing', 'active', 'skipped', 'failed') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Update status is invalid.');
  END IF;

  SELECT * INTO v_update
  FROM public.business_local_server_updates
  WHERE id = p_update_id AND node_id = v_node.id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Update request was not found for this server.');
  END IF;

  UPDATE public.business_local_server_updates
  SET status = p_status,
      previous_version = COALESCE(NULLIF(left(p_previous_version, 64), ''), previous_version),
      current_version = COALESCE(NULLIF(left(p_current_version, 64), ''), current_version),
      error_message = CASE WHEN p_status = 'failed' THEN left(COALESCE(p_error_message, 'Update failed.'), 1000) ELSE NULL END,
      started_at = CASE WHEN p_status IN ('downloading', 'installing') THEN COALESCE(started_at, now()) ELSE started_at END,
      completed_at = CASE WHEN p_status IN ('active', 'skipped', 'failed') THEN now() ELSE completed_at END,
      updated_at = now()
  WHERE id = v_update.id;

  UPDATE public.business_local_sync_nodes SET last_seen_at = now() WHERE id = v_node.id;
  RETURN jsonb_build_object('success', true, 'status', p_status);
END;
$$;

REVOKE ALL ON FUNCTION public.request_business_local_server_update(TEXT, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_business_local_server_updates(TEXT, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_business_local_server_updates(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.report_business_local_server_update(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.request_business_local_server_update(TEXT, UUID, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_business_local_server_updates(TEXT, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_business_local_server_updates(UUID, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_business_local_server_update(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

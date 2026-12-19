-- Require an owner to select one specific, currently responding local server
-- before an app-shell update can be queued. This prevents a cloud request from
-- silently updating a different paired machine.

CREATE OR REPLACE FUNCTION public.request_business_local_server_update(
  p_business_type TEXT,
  p_business_id UUID,
  p_node_id UUID,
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
  v_node public.business_local_sync_nodes%ROWTYPE;
  v_update_id UUID;
  v_update_status TEXT;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_business_local_sync(
    p_business_type, p_business_id, auth.uid()
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the business owner can update local servers.');
  END IF;

  SELECT * INTO v_node
  FROM public.business_local_sync_nodes
  WHERE id = p_node_id
    AND business_type = p_business_type
    AND business_id = p_business_id
    AND revoked_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'The selected local server is not registered for this business.');
  END IF;

  IF v_node.last_seen_at IS NULL OR v_node.last_seen_at < now() - interval '45 seconds' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'The selected local server is not responding. Start that server and wait for a fresh heartbeat before updating.'
    );
  END IF;

  IF p_release_version IS NULL OR p_release_version !~ '^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$'
     OR p_manifest_url IS NULL OR length(p_manifest_url) > 1024 OR p_manifest_url !~ '^https://[^[:space:]]+$'
     OR p_manifest_sha256 IS NULL OR p_manifest_sha256 !~ '^[a-fA-F0-9]{64}$' THEN
    RETURN jsonb_build_object('success', false, 'error', 'The release update details are invalid.');
  END IF;

  SELECT id, status INTO v_update_id, v_update_status
  FROM public.business_local_server_updates
  WHERE node_id = v_node.id
    AND release_version = p_release_version
    AND status IN ('requested', 'downloading', 'installing', 'active')
  ORDER BY requested_at DESC
  LIMIT 1;

  IF v_update_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'success', true,
      'queued', 0,
      'alreadyRequested', true,
      'updateId', v_update_id,
      'status', v_update_status,
      'nodeId', v_node.id,
      'releaseVersion', p_release_version
    );
  END IF;

  INSERT INTO public.business_local_server_updates (
    business_type, business_id, node_id, requested_by,
    release_version, manifest_url, manifest_sha256
  )
  VALUES (
    v_node.business_type, v_node.business_id, v_node.id, auth.uid(),
    p_release_version, left(p_manifest_url, 1024), lower(p_manifest_sha256)
  )
  RETURNING id INTO v_update_id;

  RETURN jsonb_build_object(
    'success', true,
    'queued', 1,
    'alreadyRequested', false,
    'updateId', v_update_id,
    'nodeId', v_node.id,
    'releaseVersion', p_release_version
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_business_local_server_update(TEXT, UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_business_local_server_update(TEXT, UUID, UUID, TEXT, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';

import { supabase } from './supabase';

const requireSuccess = (data, error) => {
  if (error) throw error;
  if (!data?.success) throw new Error(data?.error || 'Local server request failed.');
  return data;
};

const businessArgs = ({ businessType, businessId }) => ({
  p_business_type: businessType,
  p_business_id: businessId,
});

export const businessLocalServerService = {
  async getProtocolInfo() {
    const { data, error } = await supabase.rpc('business_local_sync_protocol_info');
    return requireSuccess(data, error);
  },

  async listBusinesses() {
    const { data, error } = await supabase.rpc('list_business_local_sync_businesses');
    return requireSuccess(data, error).businesses || [];
  },

  async createPairing({ businessType, businessId, nodeName = 'Business local server' }) {
    const { data, error } = await supabase.rpc('create_business_local_sync_pairing', {
      ...businessArgs({ businessType, businessId }),
      p_node_name: nodeName,
    });
    return requireSuccess(data, error);
  },

  async listNodes({ businessType, businessId }) {
    const { data, error } = await supabase.rpc('list_business_local_sync_nodes',
      businessArgs({ businessType, businessId })
    );
    return requireSuccess(data, error).nodes || [];
  },

  async revokeNode(nodeId) {
    const { data, error } = await supabase.rpc('revoke_business_local_sync_node', {
      p_node_id: nodeId,
    });
    return requireSuccess(data, error);
  },

  async queueCloudEvent({ businessType, businessId, eventId, eventType, payload }) {
    const { data, error } = await supabase.rpc('queue_business_local_sync_event', {
      ...businessArgs({ businessType, businessId }),
      p_event_id: eventId,
      p_event_type: eventType,
      p_payload: payload,
    });
    return requireSuccess(data, error);
  },

  async requestServerUpdate({ businessType, businessId, nodeId, releaseVersion, manifestUrl, manifestSha256, activeNodeCount = 1 }) {
    const targetArgs = {
      ...businessArgs({ businessType, businessId }),
      p_node_id: nodeId,
      p_release_version: releaseVersion,
      p_manifest_url: manifestUrl,
      p_manifest_sha256: manifestSha256,
    };
    const { data, error } = await supabase.rpc('request_business_local_server_update', targetArgs);
    if (!error) return requireSuccess(data, error);

    // Older cloud projects have ADD_BUSINESS_LOCAL_SERVER_UPDATES.sql but not
    // its targeted follow-up migration. Keep one-server installations usable
    // while they are being upgraded. The old function broadcasts to every
    // paired node, so never use this compatibility path when more than one
    // active node exists.
    const targetingMissing = /could not find the function|schema cache|pgrst202|does not exist/i.test(
      `${error.code || ''} ${error.message || ''}`
    );
    if (!targetingMissing) throw error;
    if (Number(activeNodeCount) > 1) {
      throw new Error('The cloud update targeting migration is missing. Apply ADD_BUSINESS_LOCAL_SERVER_UPDATE_TARGETING.sql before updating when more than one local server is paired.');
    }

    const legacyResult = await supabase.rpc('request_business_local_server_update', {
      ...businessArgs({ businessType, businessId }),
      p_release_version: releaseVersion,
      p_manifest_url: manifestUrl,
      p_manifest_sha256: manifestSha256,
    });
    const legacy = requireSuccess(legacyResult.data, legacyResult.error);
    const updates = await this.listServerUpdates({ businessType, businessId });
    const queued = updates.find((update) => (
      update.nodeId === nodeId
      && update.releaseVersion === releaseVersion
      && ['requested', 'downloading', 'installing', 'active'].includes(update.status)
    ));
    if (!queued?.updateId) {
      throw new Error('The older cloud update function accepted the request but did not return a trackable update for the selected server. Apply the latest local-server update migration and try again.');
    }
    return { ...legacy, updateId: queued.updateId, nodeId, releaseVersion, legacyCompatibility: true };
  },

  async listServerUpdates({ businessType, businessId }) {
    const { data, error } = await supabase.rpc('list_business_local_server_updates', {
      ...businessArgs({ businessType, businessId }),
    });
    return requireSuccess(data, error).updates || [];
  },
};

export default businessLocalServerService;

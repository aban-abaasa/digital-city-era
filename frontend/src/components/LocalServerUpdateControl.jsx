import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FiCheck, FiClock, FiDownload, FiRefreshCw, FiServer, FiShield, FiX } from 'react-icons/fi';
import businessLocalServerService from '../services/businessLocalServerService';
import './LocalServerUpdateControl.css';

const manifestPath = '/downloads/business-local-server-update-manifest.json';
const SERVER_HEARTBEAT_WINDOW_MS = 45 * 1000;
const STATUS_POLL_MS = 2000;
const STATUS_TIMEOUT_MS = 10 * 60 * 1000;
const TERMINAL_STATUSES = new Set(['active', 'skipped', 'failed']);

const isFreshNode = (node) => {
  if (!node || node.revokedAt || !node.lastSeenAt) return false;
  const lastSeen = Date.parse(node.lastSeenAt);
  return Number.isFinite(lastSeen) && Date.now() - lastSeen <= SERVER_HEARTBEAT_WINDOW_MS;
};

const secondsSince = (value) => {
  if (!value) return null;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  return Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
};

const serverAgeText = (node) => {
  const seconds = secondsSince(node?.lastSeenAt);
  if (seconds === null) return 'No heartbeat received yet';
  if (seconds < 2) return 'Responding now';
  return `Last response ${seconds}s ago`;
};

const serverIdentityText = (node) => node?.nodeId
  ? `ID ···${String(node.nodeId).slice(-8)}`
  : 'ID unavailable';

const statusText = (status, version, nodeName) => {
  if (status === 'downloading') return `${nodeName} is downloading the verified release...`;
  if (status === 'installing') return `${nodeName} is installing the release...`;
  if (status === 'active') return `${nodeName} updated successfully to ${version}.`;
  if (status === 'skipped') return `${nodeName} already has ${version}; no change was needed.`;
  if (status === 'failed') return `${nodeName} could not update${version ? ` to ${version}` : ''}.`;
  if (status === 'requested') return `Request accepted for ${nodeName}. Waiting for that server to respond...`;
  return '';
};

async function readReleaseManifest() {
  const response = await fetch(`${manifestPath}?t=${Date.now()}`, { cache: 'no-store' });
  if (!response.ok) throw new Error('The latest local-server update is not published yet.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  const hashBytes = await window.crypto.subtle.digest('SHA-256', bytes);
  const manifestSha256 = Array.from(new Uint8Array(hashBytes), (value) => value.toString(16).padStart(2, '0')).join('');
  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error('The published local-server update manifest is invalid.');
  }
  if (manifest?.product !== 'digital-city-era-local-server' || !manifest?.version) {
    throw new Error('The published update is not a valid local-server release.');
  }
  return {
    ...manifest,
    manifestUrl: new URL(manifestPath, window.location.origin).toString(),
    manifestSha256,
  };
}

export default function LocalServerUpdateControl({
  businessType = 'supermarket',
  businessId,
  compact = false,
  className = '',
}) {
  const [manifest, setManifest] = useState(null);
  const [updates, setUpdates] = useState([]);
  const [nodes, setNodes] = useState([]);
  const [selectedNodeId, setSelectedNodeId] = useState('');
  const [monitorUpdateId, setMonitorUpdateId] = useState('');
  const [monitorStartedAt, setMonitorStartedAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const selectedNode = useMemo(
    () => nodes.find((node) => node.nodeId === selectedNodeId),
    [nodes, selectedNodeId]
  );

  const loadServerState = useCallback(async () => {
    if (!businessId) {
      setNodes([]);
      setUpdates([]);
      return { nextNodes: [], nextUpdates: [] };
    }
    const [nextNodes, nextUpdates] = await Promise.all([
      businessLocalServerService.listNodes({ businessType, businessId }),
      businessLocalServerService.listServerUpdates({ businessType, businessId }),
    ]);
    setNodes(nextNodes);
    setUpdates(nextUpdates);
    return { nextNodes, nextUpdates };
  }, [businessId, businessType]);

  const checkRelease = useCallback(async () => {
    setChecking(true);
    try {
      const nextManifest = await readReleaseManifest();
      setManifest(nextManifest);
      const state = await loadServerState();
      setSelectedNodeId((current) => {
        if (current && state.nextNodes.some((node) => node.nodeId === current && !node.revokedAt)) return current;
        const onlineNodes = state.nextNodes.filter(isFreshNode);
        return onlineNodes.length === 1 ? onlineNodes[0].nodeId : '';
      });
      setError('');
    } catch (requestError) {
      setError(requestError.message || 'Could not check for a local-server update.');
    } finally {
      setChecking(false);
    }
  }, [loadServerState]);

  useEffect(() => { checkRelease(); }, [checkRelease]);

  useEffect(() => {
    if (!businessId || monitorUpdateId) return undefined;
    const refresh = () => loadServerState().catch(() => undefined);
    const timer = window.setInterval(refresh, 5000);
    return () => window.clearInterval(timer);
  }, [businessId, loadServerState, monitorUpdateId]);

  useEffect(() => {
    if (!monitorUpdateId || !businessId) return undefined;
    let cancelled = false;
    const poll = async () => {
      try {
        const { nextUpdates } = await loadServerState();
        if (cancelled) return;
        const current = nextUpdates.find((update) => update.updateId === monitorUpdateId);
        if (current && TERMINAL_STATUSES.has(current.status)) {
          setMonitorUpdateId('');
          if (current.status === 'failed') {
            setError(current.error || 'The selected local server reported that the update failed.');
            setMessage('');
          } else {
            setError('');
            setMessage(statusText(current.status, current.currentVersion || manifest?.version, selectedNode?.nodeName || 'The selected local server'));
          }
        } else if (Date.now() - monitorStartedAt > STATUS_TIMEOUT_MS) {
          setMonitorUpdateId('');
          setError('The selected server has not reported completion within 10 minutes. No success was recorded. Check that this server is still running, then try again.');
        }
      } catch (requestError) {
        if (!cancelled) setError(requestError.message || 'Could not read the local server update status.');
      }
    };
    poll();
    const timer = window.setInterval(poll, STATUS_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [businessId, loadServerState, manifest?.version, monitorStartedAt, monitorUpdateId, selectedNode?.nodeName]);

  const requestUpdate = async () => {
    if (!businessId || !manifest || !selectedNodeId) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const state = await loadServerState();
      const selectedNode = state.nextNodes.find((node) => node.nodeId === selectedNodeId);
      if (!isFreshNode(selectedNode)) {
        throw new Error('The selected local server is not responding right now. Start that server and wait until it says “Responding now”, then try again.');
      }
      const heartbeatAge = secondsSince(selectedNode.lastSeenAt);
      const confirmed = window.confirm(
        `Update only “${selectedNode.nodeName}” (${serverIdentityText(selectedNode)})?\n\nThis is the server responding from ${serverAgeText(selectedNode).toLowerCase()}${heartbeatAge === null ? '' : ` (${heartbeatAge}s)`}. No other paired server will be changed.`
      );
      if (!confirmed) return;
      const result = await businessLocalServerService.requestServerUpdate({
        businessType,
        businessId,
        nodeId: selectedNode.nodeId,
        activeNodeCount: state.nextNodes.filter((node) => !node.revokedAt).length,
        releaseVersion: manifest.version,
        manifestUrl: manifest.manifestUrl,
        manifestSha256: manifest.manifestSha256,
      });
      const updateId = result.updateId;
      if (!updateId) throw new Error('The server accepted no trackable update request. No success was recorded.');
      setMonitorUpdateId(updateId);
      setMonitorStartedAt(Date.now());
      setMessage(statusText('requested', manifest.version, selectedNode.nodeName));
      await loadServerState();
    } catch (requestError) {
      setError(requestError.message || 'Could not request the local-server update.');
    } finally {
      setBusy(false);
    }
  };

  const onlineNodes = useMemo(() => nodes.filter(isFreshNode), [nodes]);
  const latestStatus = updates.find((update) => update.updateId === monitorUpdateId)
    || updates.find((update) => update.nodeId === selectedNodeId && update.releaseVersion === manifest?.version);
  const statusIsTerminal = latestStatus && TERMINAL_STATUSES.has(latestStatus.status);
  return (
    <div className={`local-server-update-control${compact ? ' is-compact' : ''} ${className}`.trim()}>
      <div className="local-server-update-copy">
        <span className="local-server-update-icon"><FiShield aria-hidden="true" /></span>
        <div>
          <strong>Safe local-server updates</strong>
          <p>{checking
            ? 'Checking for a verified release...'
            : manifest
              ? `Latest verified app release: ${manifest.version}. Your local data and Docker volumes stay untouched.`
              : 'No verified release is currently published.'}</p>
          {latestStatus && (
            <small className={latestStatus.status === 'failed' ? 'is-error' : statusIsTerminal ? 'is-success' : 'is-progress'}>
              {latestStatus.status === 'active' || latestStatus.status === 'skipped' ? <FiCheck aria-hidden="true" /> : latestStatus.status === 'failed' ? <FiX aria-hidden="true" /> : <FiClock aria-hidden="true" />}
              {statusText(latestStatus.status, latestStatus.currentVersion || manifest?.version, selectedNode?.nodeName || 'The selected local server')}
              {latestStatus.status === 'failed' && latestStatus.error ? ` ${latestStatus.error}` : ''}
            </small>
          )}
          {message && !latestStatus && <small className="is-success"><FiCheck aria-hidden="true" /> {message}</small>}
          {error && <small className="is-error">{error}</small>}
        </div>
      </div>
      <div className="local-server-update-target">
        <div className="local-server-update-target-heading">
          <FiServer aria-hidden="true" />
          <strong>Choose the server to update</strong>
          <span>{onlineNodes.length ? `${onlineNodes.length} responding` : 'No server responding'}</span>
        </div>
        {nodes.length ? (
          <div className="local-server-update-node-list">
            {nodes.filter((node) => !node.revokedAt).map((node) => {
              const online = isFreshNode(node);
              return (
                <label key={node.nodeId} className={`local-server-update-node${selectedNodeId === node.nodeId ? ' is-selected' : ''}${!online ? ' is-offline' : ''}`}>
                  <input
                    type="radio"
                    name={`local-server-update-node-${businessType}-${businessId}`}
                    value={node.nodeId}
                    checked={selectedNodeId === node.nodeId}
                    onChange={() => { setSelectedNodeId(node.nodeId); setMessage(''); setError(''); }}
                    disabled={busy || Boolean(monitorUpdateId)}
                  />
                  <span>
                    <b>{node.nodeName || 'Business local server'}</b>
                    <small className={online ? 'is-online' : 'is-offline-text'} title={node.nodeId || undefined}>{online ? 'Running · ' : 'Not responding · '}{serverAgeText(node)} · {serverIdentityText(node)}</small>
                  </span>
                </label>
              );
            })}
          </div>
        ) : (
          <p className="local-server-update-no-nodes">No paired local server is registered for this business.</p>
        )}
      </div>
      <div className="local-server-update-actions">
        <button type="button" className="local-server-update-button is-ghost" onClick={checkRelease} disabled={checking || busy}>
          <FiRefreshCw aria-hidden="true" /> Check
        </button>
        <button type="button" className="local-server-update-button" onClick={requestUpdate} disabled={!businessId || !manifest || !selectedNodeId || !isFreshNode(selectedNode) || checking || busy || Boolean(monitorUpdateId)}>
          <FiDownload aria-hidden="true" /> {busy ? 'Checking server...' : monitorUpdateId ? 'Monitoring update...' : 'Update selected server'}
        </button>
      </div>
    </div>
  );
}

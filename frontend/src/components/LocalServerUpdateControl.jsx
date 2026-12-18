import React, { useCallback, useEffect, useState } from 'react';
import { FiCheck, FiDownload, FiRefreshCw, FiShield } from 'react-icons/fi';
import businessLocalServerService from '../services/businessLocalServerService';
import './LocalServerUpdateControl.css';

const manifestPath = '/downloads/business-local-server-update-manifest.json';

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
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const checkRelease = useCallback(async () => {
    setChecking(true);
    try {
      const nextManifest = await readReleaseManifest();
      setManifest(nextManifest);
      if (businessId) {
        const recent = await businessLocalServerService.listServerUpdates({ businessType, businessId }).catch(() => []);
        setUpdates(recent);
      }
      setError('');
    } catch (requestError) {
      setError(requestError.message || 'Could not check for a local-server update.');
    } finally {
      setChecking(false);
    }
  }, [businessId, businessType]);

  useEffect(() => { checkRelease(); }, [checkRelease]);

  const requestUpdate = async () => {
    if (!businessId || !manifest) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await businessLocalServerService.requestServerUpdate({
        businessType,
        businessId,
        releaseVersion: manifest.version,
        manifestUrl: manifest.manifestUrl,
        manifestSha256: manifest.manifestSha256,
      });
      const count = Number(result.queued) || 0;
      setMessage(result.alreadyRequested
        ? `Version ${manifest.version} is already queued or installed.`
        : count
          ? `Safe update ${manifest.version} queued for ${count} paired server${count === 1 ? '' : 's'}.`
          : 'No active paired local servers were found.');
      const recent = await businessLocalServerService.listServerUpdates({ businessType, businessId }).catch(() => []);
      setUpdates(recent);
    } catch (requestError) {
      setError(requestError.message || 'Could not request the local-server update.');
    } finally {
      setBusy(false);
    }
  };

  const latestStatus = updates.find((update) => update.releaseVersion === manifest?.version);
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
          {latestStatus && <small>Latest request: {latestStatus.status}{latestStatus.error ? ` - ${latestStatus.error}` : ''}</small>}
          {message && <small className="is-success"><FiCheck aria-hidden="true" /> {message}</small>}
          {error && <small className="is-error">{error}</small>}
        </div>
      </div>
      <div className="local-server-update-actions">
        <button type="button" className="local-server-update-button is-ghost" onClick={checkRelease} disabled={checking || busy}>
          <FiRefreshCw aria-hidden="true" /> Check
        </button>
        <button type="button" className="local-server-update-button" onClick={requestUpdate} disabled={!businessId || !manifest || checking || busy}>
          <FiDownload aria-hidden="true" /> {busy ? 'Queuing...' : 'Update local servers'}
        </button>
      </div>
    </div>
  );
}

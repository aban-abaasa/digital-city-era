import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FiArrowLeft, FiCheck, FiCopy, FiHardDrive, FiRefreshCw, FiServer, FiShield, FiSmartphone, FiX } from 'react-icons/fi';
import { useAuth } from '../contexts/AuthContext';
import { supabaseConfig } from '../services/supabase';
import businessLocalServerService from '../services/businessLocalServerService';
import { getLocalStaffSession } from '../services/localBusinessStaffService';
import WindowsServerSetupGuide from '../components/WindowsServerSetupGuide';
import LocalServerUpdateControl from '../components/LocalServerUpdateControl';
import './BusinessLocalServerSetup.css';

// "9:41" style countdown for the one-time pairing code
const formatRemaining = (ms) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

const installerDownloads = [
  {
    href: '/downloads/business-local-server-2gb-ram-lite-20gb-disk.zip',
    title: '2 GB RAM Lite · 20 GB disk',
    description: 'Low-disk package · product edits, stock, and cash sales',
  },
  {
    href: '/downloads/business-local-server-2gb-ram-lite-40gb-disk.zip',
    title: '2 GB RAM Lite · 40 GB disk',
    description: 'Same Lite features · more disk headroom',
  },
  {
    href: '/downloads/business-local-server-4gb-ram-full-40gb-disk.zip',
    title: '4 GB RAM Full · 40 GB disk',
    description: 'Full services · team chat, product edits, and stock',
  },
];

const updateBridgeDownload = {
  href: '/downloads/business-local-server-updater.zip',
  title: 'Repair an existing local server',
  description: 'One-time updater for older or damaged server installations',
};

const BusinessLocalServerSetup = () => {
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const [businesses, setBusinesses] = useState([]);
  const [setupType, setSetupType] = useState('store');
  const [selectedKey, setSelectedKey] = useState('');
  const [selectedSupplierKey, setSelectedSupplierKey] = useState('');
  const [nodes, setNodes] = useState([]);
  const [pairings, setPairings] = useState([]);
  const [loadingBusinesses, setLoadingBusinesses] = useState(true);
  const [protocolReady, setProtocolReady] = useState(false);
  const [supplierInventoryReady, setSupplierInventoryReady] = useState(false);
  const [checkingProtocol, setCheckingProtocol] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(() => Date.now());

  const storeBusinesses = useMemo(
    () => businesses.filter((business) => ['supermarket', 'business_profile'].includes(business.type)),
    [businesses]
  );
  const supplierBusinesses = useMemo(
    () => businesses.filter((business) => business.type === 'supplier_company'),
    [businesses]
  );
  const pairableStoreBusinesses = setupType === 'both'
    ? storeBusinesses.filter((business) => business.type === 'supermarket')
    : storeBusinesses;
  const selectedStore = useMemo(() => pairableStoreBusinesses.find((business) => business.key === selectedKey), [pairableStoreBusinesses, selectedKey]);
  const selectedSupplier = useMemo(() => supplierBusinesses.find((business) => business.key === selectedSupplierKey), [supplierBusinesses, selectedSupplierKey]);
  const pairingTargets = setupType === 'supplier'
    ? [selectedSupplier].filter(Boolean)
    : setupType === 'both'
      ? [selectedStore, selectedSupplier].filter(Boolean)
      : [selectedStore].filter(Boolean);
  const supplierPairingReady = setupType === 'store' || supplierInventoryReady;
  const selectedPairingReady = protocolReady && supplierPairingReady;
  const requestedReturnTo = searchParams.get('returnTo');
  const returnTo = requestedReturnTo?.startsWith('/') && !requestedReturnTo.startsWith('//')
    ? requestedReturnTo
    : '/profile';

  useEffect(() => {
    let cancelled = false;
    const loadBusinesses = async () => {
      if (supabaseConfig.localBusinessServer) {
        setLoadingBusinesses(false);
        setCheckingProtocol(false);
        return;
      }
      if (!user?.id) {
        setLoadingBusinesses(false);
        setCheckingProtocol(false);
        return;
      }

      setLoadingBusinesses(true);
      setError('');
      let ownedBusinesses = [];
      try {
        const [rows, protocol] = await Promise.all([
          businessLocalServerService.listBusinesses(),
          businessLocalServerService.getProtocolInfo().catch(() => null),
        ]);
        ownedBusinesses = rows.map((item) => ({
          key: `${item.businessType}:${item.businessId}`,
          type: item.businessType,
          id: item.businessId,
          name: item.businessName || 'Business',
        }));
        setProtocolReady(
          Number(protocol?.protocolVersion) >= 3
          && Number(protocol?.teamHistoryBootstrapVersion) >= 1
          && Number(protocol?.catalogBootstrapVersion) >= 1
          && Number(protocol?.cashSalesSyncVersion) >= 1
          && Number(protocol?.productEditingSyncVersion) >= 1
        );
        setSupplierInventoryReady(Number(protocol?.supplierInventorySyncVersion) >= 1);
      } catch (requestError) {
        if (cancelled) return;
        const details = String(requestError?.message || '');
        const setupUnavailable = /business_local|businesslocal|schema cache|does not exist|function .* not found/i.test(details);
        setError(setupUnavailable
          ? 'Offline server setup is not available on this platform yet. Please contact support.'
          : 'We could not check offline server setup. Check your internet connection and try again.');
      }

      if (cancelled) return;

      setBusinesses(ownedBusinesses);
      const preferredStore = ownedBusinesses.find((business) => business.type === 'supermarket')
        || ownedBusinesses.find((business) => business.type === 'business_profile');
      const preferredSupplier = ownedBusinesses.find((business) => business.type === 'supplier_company');
      setSelectedKey((current) => current || preferredStore?.key || '');
      setSelectedSupplierKey((current) => current || preferredSupplier?.key || '');
      if (!preferredStore && preferredSupplier) setSetupType('supplier');
      setLoadingBusinesses(false);
      setCheckingProtocol(false);
    };

    loadBusinesses();
    return () => { cancelled = true; };
  }, [user?.id]);

  const refreshNodes = async (businessesToLoad = pairingTargets) => {
    if (!businessesToLoad.length) {
      setNodes([]);
      return;
    }
    try {
      const scopedNodes = await Promise.all(businessesToLoad.map(async (business) => {
        const result = await businessLocalServerService.listNodes({
          businessType: business.type,
          businessId: business.id,
        });
        return result.map((node) => ({ ...node, businessName: business.name, businessType: business.type }));
      }));
      setNodes(scopedNodes.flat());
    } catch (requestError) {
      setError(requestError.message || 'Could not load local servers.');
    }
  };

  useEffect(() => {
    setPairings([]);
    setNotice('');
    refreshNodes();
  }, [selectedKey, selectedSupplierKey, setupType]);

  // Tick once a second only while a pairing code is on screen
  useEffect(() => {
    if (!pairings.length) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pairings]);

  // Confirmations fade by themselves; errors stay until dismissed
  useEffect(() => {
    if (!notice || error) return undefined;
    const timer = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(timer);
  }, [notice, error]);

  const createPairing = async () => {
    if (!pairingTargets.length || pairingTargets.length !== (setupType === 'both' ? 2 : 1) || !selectedPairingReady) return;
    setWorking(true);
    setError('');
    setNotice('');
    setPairings([]);
    try {
      const created = [];
      for (const business of pairingTargets) {
        const result = await businessLocalServerService.createPairing({
          businessType: business.type,
          businessId: business.id,
        });
        created.push({ ...result, businessType: business.type, businessName: business.name });
        setPairings([...created]);
      }
      setNotice(created.length > 1
        ? 'Both pairing codes are ready. Paste Store first and Supplier second in the installer.'
        : 'Pairing code created. It can be used once and expires in 10 minutes.');
    } catch (requestError) {
      const details = String(requestError?.message || '');
      const setupUnavailable = /business_local|businesslocal|schema cache|does not exist|function .* not found/i.test(details);
      setError(setupUnavailable
        ? 'The cloud pairing service is not available yet, so no code was created. Please try again later.'
        : details || 'Could not create a pairing code.');
    } finally {
      setWorking(false);
    }
  };

  const revokeNode = async (nodeId) => {
    if (!window.confirm('Revoke this local server? It will lose access immediately and cannot be undone.')) return;
    setWorking(true);
    setError('');
    try {
      await businessLocalServerService.revokeNode(nodeId);
      await refreshNodes();
      setNotice('Local server access revoked.');
    } catch (requestError) {
      setError(requestError.message || 'Could not revoke this local server.');
    } finally {
      setWorking(false);
    }
  };

  const copyValue = async (value, label) => {
    try {
      await navigator.clipboard.writeText(value);
      setError('');
      setNotice(`${label} copied.`);
    } catch {
      setError('Clipboard access is unavailable. Select and copy the value manually.');
    }
  };

  const toast = (error || notice) && (
    <div role="status" className={`bls-toast${error ? ' is-bad' : ''}`}>
      {error ? <FiX /> : <FiCheck />}
      <span style={{ flex: 1 }}>{error || notice}</span>
      <button type="button" aria-label="Dismiss message" onClick={() => { setError(''); setNotice(''); }}><FiX /></button>
    </div>
  );

  if (supabaseConfig.localBusinessServer) {
    const localStaffSession = getLocalStaffSession();
    const localSupplierServer = supabaseConfig.businessType === 'supplier_company';
    return (
      <main className="bls-page">
        <div className="bls">
          <Link to="/" className="bls-back"><FiArrowLeft /> Back to the local app</Link>
          <section className="bls-card">
            <div className="bls-card-head">
              <div>
                <p className="bls-eyebrow">Local server</p>
                <h2>This device is using the local server</h2>
              </div>
            </div>
            <div className="bls-body">
              <p className="bls-sub">Server identity: <code>{supabaseConfig.nodeId || 'not available on this installation'}</code>. Match this ID with the server selected in the owner’s cloud update screen.</p>
              <p>{localSupplierServer
                ? 'This local server keeps a read-only snapshot of your supplier company’s approved store stock and sales view. The sync agent refreshes it when internet returns; each store’s sharing settings still apply. Other supplier workflows remain online-only.'
                : supabaseConfig.supplierCompanyId
                  ? 'This local server supports the paired store catalog and cash sales, plus a read-only snapshot of the supplier company’s approved store stock and sales view. Supplier inventory refreshes when internet returns; each store’s sharing settings still apply.'
                  : 'This local server can add and edit products from this store’s own catalog, record stock changes, and complete cash sales on its local database. Sales reduce stock, print named receipts, remain in transaction history after shutdown, and sync to the cloud when internet returns. It does not search other stores’ product names. The server’s selected access mode determines whether only this computer or other trusted LAN devices can connect. Digital City Era enables cloud sync once for the platform; contact support if it is unavailable. You do not need to run SQL. Other app workflows remain online-only.'}</p>
              <div>
                {localStaffSession ? (
                  <Link to={['owner', 'admin'].includes(localStaffSession.user.localRole) ? '/local-staff' : '/cashier-portal'} className="bls-btn">
                    {['owner', 'admin'].includes(localStaffSession.user.localRole) ? 'Manage local staff' : 'Open cashier portal'}
                  </Link>
                ) : (
                  <Link to="/local-staff-login" className="bls-btn">Local staff sign in</Link>
                )}
              </div>
            </div>
          </section>
        </div>
      </main>
    );
  }

  const pairingExpiries = pairings.map((pairing) => new Date(pairing.expiresAt).getTime()).filter(Number.isFinite);
  const expiresAt = pairingExpiries.length ? Math.min(...pairingExpiries) : 0;
  const remaining = expiresAt ? expiresAt - now : 0;
  const expired = pairings.length > 0 && expiresAt > 0 && remaining <= 0;

  return (
    <main className="bls-page">
      <div className="bls">
        <Link to={returnTo} className="bls-back"><FiArrowLeft /> Back to profile</Link>

        <header className="bls-hero">
          <p className="bls-eyebrow">Optional business feature</p>
          <h1>Offline server</h1>
          <p className="bls-lead">Run an optional local server on one Windows, macOS, or Linux Docker computer. Local-only access is the default; choose optional LAN access if other devices need to connect. Supported queued changes sync to the cloud when internet returns.</p>
          <span className={`bls-pill ${checkingProtocol ? 'is-wait' : selectedPairingReady ? 'is-ready' : 'is-wait'}`} role="status">
            <i />
            {checkingProtocol
              ? 'Checking whether offline setup is available…'
              : selectedPairingReady
                ? 'Offline setup is ready for this selection'
                : setupType !== 'store' && protocolReady
                  ? 'Supplier inventory sync setup is incomplete'
                  : 'Cloud sync setup is incomplete'}
          </span>
        </header>

        <div className="bls-note">
          <strong>Setup is in preview.</strong> Cash-only POS sales are saved to the local database with an atomic stock deduction and receipt, then queued for cloud sync. Choose local-only mode for this computer, or LAN mode for other devices on a trusted business network. Digital City Era handles the one-time cloud setup; customers do not run SQL. Wallet payments and other app workflows still need an internet connection.
        </div>

        <section className="bls-card">
          <div className="bls-card-head">
            <div>
              <h2>1 · Choose the installer</h2>
              <p>Pick a ZIP that matches the computer's RAM and free disk space. During installation, choose local-only or LAN access.</p>
            </div>
          </div>
          <div className="bls-body">
            <div className="bls-download-options">
              {installerDownloads.map((downloadOption) => (
                <a
                  key={downloadOption.href}
                  href={downloadOption.href}
                  download
                  className="bls-btn bls-download-option"
                >
                  <FiHardDrive aria-hidden="true" />
                  <span>
                    <strong>{downloadOption.title}</strong>
                    <small>{downloadOption.description}</small>
                    <small>Download ZIP</small>
                  </span>
                </a>
              ))}
            </div>
            <ul className="bls-chips">
              <li>Windows 10 / 11</li>
              <li>2 GB Lite / 4 GB Full RAM</li>
              <li>20 or 40 GB free disk</li>
              <li>Internet during setup</li>
              <li>Docker Desktop (Linux containers)</li>
              <li>Node.js 20+</li>
              <li>Git</li>
            </ul>
          </div>
        </section>

        <section className="bls-card">
          <div className="bls-card-head">
            <div>
              <h2>Repair an existing server</h2>
              <p>If a server already installed cannot be reached, download the bridge and run it directly on that server computer.</p>
            </div>
          </div>
          <div className="bls-body">
            <a
              href={updateBridgeDownload.href}
              download
              className="bls-btn bls-download-option"
            >
              <FiRefreshCw aria-hidden="true" />
              <span>
                <strong>{updateBridgeDownload.title}</strong>
                <small>{updateBridgeDownload.description}</small>
                <small>Download updater ZIP</small>
              </span>
            </a>
          </div>
        </section>

        <WindowsServerSetupGuide />

        <section className="bls-card">
          <div className="bls-card-head">
            <div>
              <h2>2 · Connect your server</h2>
              <p>The installer asks for the Cloud URL, public key, and pairing code or codes.</p>
            </div>
          </div>
          <div className="bls-body">
            {!user && <p className="bls-empty">Sign in with the owner account for the store or supplier company you want to pair.</p>}

            <div className="bls-copyrows">
              <div className="bls-copyrow">
                <b>Cloud project URL</b>
                <div>
                  <code>{supabaseConfig.supabaseUrl || 'Not configured'}</code>
                  {supabaseConfig.supabaseUrl && <button type="button" className="bls-btn is-ghost is-small" onClick={() => copyValue(supabaseConfig.supabaseUrl, 'Cloud URL')}><FiCopy /> Copy</button>}
                </div>
              </div>
              <div className="bls-copyrow">
                <b>Public anon/publishable key</b>
                <div>
                  <code>{supabaseConfig.supabaseAnonKey || 'Not configured'}</code>
                  {supabaseConfig.supabaseAnonKey && <button type="button" className="bls-btn is-ghost is-small" onClick={() => copyValue(supabaseConfig.supabaseAnonKey, 'Public client key')}><FiCopy /> Copy</button>}
                </div>
              </div>
            </div>
            <p className="bls-sub">These are public client settings. The installer never asks for the cloud service-role key.</p>

            <div>
              <p className="bls-eyebrow" style={{ marginBottom: 6 }}>Server setup</p>
              <label className="bls-field" style={{ display: 'block' }}>
                <span>What should this server support?</span>
                <select value={setupType} onChange={(event) => {
                  const nextType = event.target.value;
                  setSetupType(nextType);
                  setPairings([]);
                  if (nextType === 'both' && selectedStore?.type !== 'supermarket') {
                    setSelectedKey(storeBusinesses.find((business) => business.type === 'supermarket')?.key || '');
                  }
                }} className="bls-select" aria-label="Server setup type">
                  <option value="store">Store</option>
                  <option value="supplier">Supplier</option>
                  <option value="both">Both</option>
                </select>
              </label>
              {loadingBusinesses ? (
                <p className="bls-sub">Loading your businesses…</p>
              ) : (
                <>
                  {(setupType === 'store' || setupType === 'both') && (
                    <label className="bls-field" style={{ display: 'block', marginTop: 12 }}>
                      <span>Store</span>
                      {pairableStoreBusinesses.length ? (
                        <select value={selectedKey} onChange={(event) => setSelectedKey(event.target.value)} className="bls-select" aria-label="Store to pair">
                          {pairableStoreBusinesses.map((business) => <option value={business.key} key={business.key}>{business.name} · {business.type === 'supermarket' ? 'store catalog, stock and sales' : 'business profile chat'}</option>)}
                        </select>
                      ) : <span className="bls-empty">{setupType === 'both' ? 'Both needs a supermarket and supplier company owned by this account.' : 'No store or business profile is owned by this account.'}</span>}
                    </label>
                  )}
                  {(setupType === 'supplier' || setupType === 'both') && (
                    <label className="bls-field" style={{ display: 'block', marginTop: 12 }}>
                      <span>Supplier company</span>
                      {supplierBusinesses.length ? (
                        <select value={selectedSupplierKey} onChange={(event) => setSelectedSupplierKey(event.target.value)} className="bls-select" aria-label="Supplier company to pair">
                          {supplierBusinesses.map((business) => <option value={business.key} key={business.key}>{business.name} · approved store inventory</option>)}
                        </select>
                      ) : <span className="bls-empty">No supplier company is owned by this account.</span>}
                    </label>
                  )}
                  {!businesses.length && <p className="bls-empty">No businesses were found for this account. Sign in as the owner, or ask the owner to open this setup page.</p>}
                </>
              )}
            </div>

            {selectedStore?.type === 'business_profile' && setupType !== 'supplier' && (
              <p className="bls-note">
                <strong>Choose the supermarket entry if you have one.</strong> A server only receives products and stock — and only lets the owner change inventory — when it is paired to a <em>supermarket</em>. A server paired to a business profile carries team chat only, and the pairing cannot be switched later without reinstalling the server.
              </p>
            )}

            {setupType !== 'store' && !supplierInventoryReady && protocolReady && (
              <p className="bls-note">Supplier inventory sync is not enabled in the cloud project yet. The supplier pairing code will stay unavailable until platform setup is complete.</p>
            )}

            <div>
              <button
                type="button"
                onClick={createPairing}
                disabled={pairingTargets.length !== (setupType === 'both' ? 2 : 1) || !selectedPairingReady || working}
                className="bls-btn"
              >
                <FiShield /> {working ? 'Working…' : setupType === 'both' ? 'Create Store + Supplier codes' : 'Create one-time pairing code'}
              </button>
              <p className="bls-sub" style={{ marginTop: 8 }}>{setupType === 'both'
                ? 'Both pairing codes belong to this installation. In the installer, enter the Store code first and the Supplier code second, separated by a comma. Each works once and lasts 10 minutes.'
                : 'Create it only when the installer asks for it — it works once and lasts 10 minutes.'}</p>
            </div>

            {pairings.length > 0 && (
              <div className="bls-code">
                <p className="bls-eyebrow">{pairings.length > 1 ? 'One-time pairing codes' : 'One-time pairing code'}</p>
                {pairings.map((pairing) => (
                  <div key={`${pairing.businessType}:${pairing.businessName}`}>
                    <p className="bls-sub">{pairing.businessType === 'supplier_company' ? 'Supplier' : 'Store'} · {pairing.businessName}</p>
                    <p className="bls-code-value">{pairing.pairingToken}</p>
                  </div>
                ))}
                {expiresAt > 0 && (
                  <p className={`bls-code-time${expired ? ' is-late' : ''}`}>
                    {expired ? 'Expired — create a new code' : `Expires in ${formatRemaining(remaining)}`}
                  </p>
                )}
                <div className="bls-code-actions">
                  <button type="button" className="bls-btn is-small" disabled={expired} onClick={() => copyValue(pairings.map((pairing) => pairing.pairingToken).join(','), pairings.length > 1 ? 'Both pairing codes' : 'Pairing code')}><FiCopy /> {pairings.length > 1 ? 'Copy both codes' : 'Copy code'}</button>
                </div>
              </div>
            )}
          </div>
        </section>

        <section className="bls-card">
          <div className="bls-card-head">
            <div>
              <h2>Registered local servers</h2>
              <p>Revoke a lost or retired host immediately.</p>
            </div>
            <button type="button" className="bls-btn is-ghost is-small" onClick={() => refreshNodes()} disabled={!pairingTargets.length || working} aria-label="Refresh local servers">
              <FiRefreshCw /> Refresh
            </button>
          </div>
          <div className="bls-body">
            {pairingTargets.map((business) => (
              <LocalServerUpdateControl
                key={`update:${business.type}:${business.id}`}
                businessType={business.type}
                businessId={business.id}
                compact
              />
            ))}
            {nodes.length ? (
              <ul className="bls-nodes">
                {nodes.map((node) => (
                  <li key={node.nodeId}>
                    <div>
                      <b><FiServer style={{ verticalAlign: '-2px', marginRight: 6 }} />{node.nodeName}</b>
                      <small>{node.businessName} · Added {new Date(node.createdAt).toLocaleDateString()} · {node.revokedAt ? 'Revoked' : node.lastSeenAt ? `Last connected ${new Date(node.lastSeenAt).toLocaleString()}` : 'Never connected'}</small>
                    </div>
                    {!node.revokedAt && (
                      <button type="button" className="bls-btn is-bad" onClick={() => revokeNode(node.nodeId)} disabled={working}>
                        <FiX /> Revoke
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="bls-sub">No local servers are registered for this business.</p>
            )}
          </div>
        </section>

        <details className="bls-card bls-collapse">
          <summary>
            <div className="bls-sum-text">
              <h2><FiSmartphone style={{ verticalAlign: '-2px', marginRight: 8 }} />Supported device roles</h2>
              <p>Which devices host the server and which connect to it.</p>
            </div>
            <span className="bls-chev" aria-hidden="true" />
          </summary>
          <div className="bls-body" style={{ paddingTop: 14 }}>
            <p>The local server runs on a Windows, macOS, or Linux computer with Docker. Local-only mode opens at <code>http://127.0.0.1:8080</code>; LAN mode lets other devices on the trusted business network connect. This HTTP preview is not a native phone package or an installable PWA.</p>
            <p><a href="/LOCAL_BUSINESS_SERVER.md" target="_blank" rel="noreferrer">Read the local server setup and sync status</a></p>
          </div>
        </details>
      </div>
      {toast}
    </main>
  );
};

export default BusinessLocalServerSetup;

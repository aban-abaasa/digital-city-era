import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  FiCalendar, FiCheck, FiChevronDown, FiExternalLink, FiImage, FiMapPin, FiPackage, FiServer, FiShoppingBag,
  FiTrash2, FiUpload, FiUsers, FiHardDrive, FiRefreshCw
} from 'react-icons/fi';
import { supabase } from '../../services/supabase';
import { reverseGeocodeCountry } from '../../vendor/mybodaguy/services/geocodeService';
import ReceiptPrivacyPinSettings from '../ReceiptPrivacyPinSettings';
import LocalServerUpdateControl from '../LocalServerUpdateControl';
import './AdminStoreSettings.css';

// Leaflet only loads when someone actually opens the map editor.
const LocationPickerMap = lazy(() => import('../../vendor/mybodaguy/components/LocationPickerMap'));

const LOGO_MAX_MB = 2;
const BACKGROUND_MAX_MB = 3;
const EMPTY_FORM = { name: '', location: '', phone: '', address: '' };
const supplierInventorySharingEnabled = (value) => value !== false && value !== 'false';
const OFFLINE_INSTALLERS = [
  { href: '/downloads/business-local-server-2gb-ram-lite-20gb-disk.zip', title: '2 GB Lite · 20 GB disk', detail: 'Cash sales, local products and stock' },
  { href: '/downloads/business-local-server-2gb-ram-lite-40gb-disk.zip', title: '2 GB Lite · 40 GB disk', detail: 'Lite features with more disk space' },
];

const OFFLINE_UPDATE_BRIDGE = {
  href: '/downloads/business-local-server-updater.zip',
  title: 'One-time update bridge',
  detail: 'Repairs older servers and local database functions',
};

const readAsDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onloadend = () => resolve(reader.result);
  reader.onerror = reject;
  reader.readAsDataURL(file);
});

const formFrom = (row) => ({
  name: row?.name || '',
  location: row?.location || '',
  phone: row?.phone || '',
  address: row?.address || ''
});

const validate = (form) => {
  const errors = {};
  if (form.name.trim().length < 2) errors.name = 'Enter your store name';
  if (!form.location.trim()) errors.location = 'Enter the town or area the store is in';
  const digits = form.phone.replace(/\D/g, '');
  if (form.phone.trim() && (digits.length < 7 || digits.length > 15)) errors.phone = 'Enter a valid phone number';
  return errors;
};

const Switch = ({ checked, onChange, disabled, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    className={`ass-switch${checked ? ' is-on' : ''}`}
    onClick={() => onChange(!checked)}
    disabled={disabled}
  >
    <span />
  </button>
);

const Section = ({ id, title, hint, flash, children }) => (
  <section className="ass-card" aria-labelledby={`${id}-title`}>
    <header className="ass-card-head">
      <div>
        <h3 id={`${id}-title`}>{title}</h3>
        {hint && <p>{hint}</p>}
      </div>
      <span className={`ass-flash${flash ? ` is-${flash.tone}` : ''}`} role="status" aria-live="polite">
        {flash ? <>{flash.tone === 'ok' && <FiCheck aria-hidden="true" />}{flash.text}</> : ''}
      </span>
    </header>
    <div className="ass-card-body">{children}</div>
  </section>
);

/**
 * The store's real settings in one place. Every control here reads and writes the store's own
 * record (name, contact, logo, background, what it offers, pickup point) — nothing is decorative.
 */
const AdminStoreSettings = ({ supermarketId, typeEmoji, typeLabel, onSaved }) => {
  const [store, setStore] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [touched, setTouched] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(''); // details | logo | background | offers | pickup | supplier-visibility
  const [supplierLimitDraft, setSupplierLimitDraft] = useState('5');
  const [vatRateDraft, setVatRateDraft] = useState('18');
  const [flash, setFlash] = useState({}); // { [sectionId]: { tone, text } }
  const [pinEditing, setPinEditing] = useState(false);
  const [pin, setPin] = useState(null); // the draft pickup point being placed on the map
  const logoInput = useRef(null);
  const backgroundInput = useRef(null);
  const flashTimer = useRef({});

  const say = useCallback((section, text, tone = 'ok') => {
    setFlash((f) => ({ ...f, [section]: { text, tone } }));
    clearTimeout(flashTimer.current[section]);
    flashTimer.current[section] = setTimeout(() => setFlash((f) => ({ ...f, [section]: null })), tone === 'ok' ? 3000 : 6000);
  }, []);

  useEffect(() => () => Object.values(flashTimer.current).forEach(clearTimeout), []);

  useEffect(() => {
    if (!supermarketId) { setLoading(false); return undefined; }
    let alive = true;
    setLoading(true);
    supabase.from('supermarkets').select('*').eq('id', supermarketId).maybeSingle()
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) { setLoadError(error.message || 'Could not load your store'); return; }
        setStore(data);
        setForm(formFrom(data));
        setSupplierLimitDraft(String(data?.metadata?.supplier_inventory_limit ?? 5));
        setVatRateDraft(String(data?.vat_rate ?? 18));
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [supermarketId]);

  // One write path. An update that RLS silently refuses returns no row, so ask for the row back.
  const patch = useCallback(async (fields) => {
    const { data, error } = await supabase.from('supermarkets')
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq('id', supermarketId).select('*').maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('You don’t have permission to change this store');
    setStore(data);
    if (onSaved) onSaved();
    return data;
  }, [supermarketId, onSaved]);

  const errors = validate(form);
  const dirty = store && ['name', 'location', 'phone', 'address'].some((k) => (form[k] || '').trim() !== (store[k] || ''));
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const saveDetails = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(errors).length) return;
    setBusy('details');
    try {
      const saved = await patch({
        name: form.name.trim(),
        location: form.location.trim(),
        phone: form.phone.trim() || null,
        address: form.address.trim() || null
      });
      setForm(formFrom(saved));
      setTouched(false);
      say('details', 'Saved');
    } catch (err) {
      say('details', err.message || 'Could not save', 'bad');
    } finally {
      setBusy('');
    }
  };

  const uploadImage = (field, section, maxMb, inputRef) => async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { say(section, 'Please choose an image file', 'bad'); return; }
    if (file.size > maxMb * 1024 * 1024) { say(section, `Image must be under ${maxMb}MB`, 'bad'); return; }
    setBusy(section);
    try {
      await patch({ [field]: await readAsDataUrl(file) });
      say(section, 'Saved');
    } catch (err) {
      say(section, err.message || 'Could not upload', 'bad');
    } finally {
      setBusy('');
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const removeImage = (field, section) => async () => {
    setBusy(section);
    try {
      await patch({ [field]: null });
      say(section, 'Removed');
    } catch (err) {
      say(section, err.message || 'Could not remove', 'bad');
    } finally {
      setBusy('');
    }
  };

  const setOffer = async (field, value) => {
    setBusy('offers');
    try {
      await patch({ [field]: value });
      say('offers', 'Saved');
    } catch (err) {
      say('offers', err.message || 'Could not save', 'bad');
    } finally {
      setBusy('');
    }
  };

  const saveVatRate = async () => {
    const rate = Number(vatRateDraft);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      say('tax', 'Enter a VAT rate from 0 to 100', 'bad');
      return;
    }
    setBusy('tax');
    try {
      await patch({ vat_rate: rate });
      setVatRateDraft(String(rate));
      say('tax', 'VAT rate saved');
    } catch (err) {
      say('tax', err.message || 'Could not save VAT rate', 'bad');
    } finally {
      setBusy('');
    }
  };

  const saveSupplierInventorySettings = async ({ enabled, mode, limit, message }) => {
    setBusy('supplier-visibility');
    const sharingEnabled = supplierInventorySharingEnabled(enabled);
    try {
      const metadata = store?.metadata && typeof store.metadata === 'object' && !Array.isArray(store.metadata)
        ? store.metadata
        : {};
      const { error } = await supabase.rpc('set_supplier_store_inventory_visibility_v1', {
        p_supermarket_id: supermarketId,
        p_enabled: sharingEnabled,
        p_visibility_mode: mode,
        p_inventory_limit: Number(limit)
      });
      if (error) throw error;
      setStore((current) => ({
        ...current,
        metadata: {
          ...metadata,
          supplier_inventory_visibility: sharingEnabled,
          supplier_inventory_visibility_mode: mode,
          supplier_inventory_limit: Number(limit)
        },
        updated_at: new Date().toISOString()
      }));
      setSupplierLimitDraft(String(limit));
      if (onSaved) onSaved();
      say('supplier-visibility', message || (sharingEnabled ? 'Supplier visibility enabled' : 'Supplier visibility disabled'));
    } catch (err) {
      say('supplier-visibility', err.message || 'Could not save', 'bad');
    } finally {
      setBusy('');
    }
  };

  const saveReceiptQrPreference = async (enabled) => {
    setBusy('receipt-qr');
    try {
      const { error } = await supabase.rpc('set_store_receipt_qr_preference_v1', {
        p_supermarket_id: supermarketId,
        p_enabled: enabled,
      });
      if (error) throw error;
      setStore((current) => ({
        ...current,
        metadata: { ...(current?.metadata || {}), receipt_include_qr: enabled },
        updated_at: new Date().toISOString(),
      }));
      if (onSaved) onSaved();
      say('receipt-qr', enabled ? 'Store QR enabled by default' : 'Short receipts saved');
    } catch (err) {
      say('receipt-qr', err.message || 'Could not save receipt setting', 'bad');
    } finally {
      setBusy('');
    }
  };

  const setOwnerSupplierOptIn = async (enabled) => {
    setBusy('supplier-role');
    try {
      const { error } = await supabase.rpc('set_store_owner_supplier_opt_in_v1', {
        p_supermarket_id: supermarketId,
        p_enabled: enabled,
      });
      if (error) throw error;
      setStore((current) => ({ ...current, owner_supplies_store: enabled }));
      window.dispatchEvent(new Event('supplier-access-refresh'));
      if (onSaved) onSaved();
      say('supplier-role', enabled
        ? 'Supplier access enabled for this store'
        : 'Supplier access disabled for this store');
    } catch (err) {
      say('supplier-role', err.message || 'Could not update supplier access', 'bad');
    } finally {
      setBusy('');
    }
  };

  const currentSupplierSettings = () => {
    const metadata = store?.metadata && typeof store.metadata === 'object' && !Array.isArray(store.metadata)
      ? store.metadata
      : {};
    return {
      // Sharing starts enabled for stores that have not saved this setting yet.
      // An explicit false remains an admin opt-out.
      enabled: supplierInventorySharingEnabled(metadata.supplier_inventory_visibility),
      mode: metadata.supplier_inventory_visibility_mode === 'limited' ? 'limited' : 'full',
      limit: metadata.supplier_inventory_limit ?? 5
    };
  };

  const setSupplierInventoryVisibility = (enabled) => saveSupplierInventorySettings({
    ...currentSupplierSettings(), enabled,
    message: enabled ? 'Supplier visibility enabled' : 'Supplier visibility disabled'
  });

  const setSupplierInventoryMode = (mode) => saveSupplierInventorySettings({
    ...currentSupplierSettings(), mode,
    message: mode === 'limited' ? 'Limited supplier inventory view saved' : 'Full supplier inventory view saved'
  });

  const saveSupplierInventoryLimit = () => {
    const limit = Number(supplierLimitDraft);
    if (!Number.isInteger(limit) || limit < 1 || limit > 10000) {
      say('supplier-visibility', 'Enter a whole number from 1 to 10000 units', 'bad');
      return;
    }
    saveSupplierInventorySettings({
      ...currentSupplierSettings(), limit,
      message: `Limited supplier view set to ${limit} units`
    });
  };

  // Rider delivery needs real coordinates; a street address alone is not enough to route a rider here.
  // The admin places the pin by searching for the place, tapping the map or using their location, so a
  // store can be set up from any computer, not only by standing at the shop with a GPS.
  const openPinEditor = () => {
    const hasPin = store.latitude !== null && store.latitude !== undefined && store.longitude !== null && store.longitude !== undefined;
    setPin(hasPin ? {
      id: 'store_pickup',
      name: store.name || 'Store',
      area: store.location || store.name || 'Store',
      fullAddress: store.address || store.location || '',
      coordinates: { lat: Number(store.latitude), lng: Number(store.longitude) }
    } : null);
    setPinEditing(true);
  };

  const savePin = async () => {
    if (!pin) { say('pickup', 'Search for the place or tap the map first', 'bad'); return; }
    const { lat, lng } = pin.coordinates;
    setBusy('pickup');
    try {
      // Keep a street address the owner typed; only fill it from the pin when there is none yet.
      const address = store.address ? null : (pin.fullAddress || null);
      const country = await reverseGeocodeCountry(lat, lng).catch(() => null);
      // fn_supermarket_set_location (ICAN BUSINESS_BRANCH_LOCATIONS.sql) also moves the matching branch
      // business profile, so the admin's Branches view and the riders never disagree. Where it is not
      // installed (or this account is not its owner/manager) the plain write below is what RLS allows.
      const { error: rpcError } = await supabase.rpc('fn_supermarket_set_location', {
        p_supermarket_id: supermarketId,
        p_latitude: lat,
        p_longitude: lng,
        p_address: address,
        p_directions: null,
        p_country: country?.name || null
      });
      if (rpcError) {
        console.warn('[AdminStoreSettings] fn_supermarket_set_location unavailable, saving directly:', rpcError.message);
        await patch({ latitude: lat, longitude: lng, ...(address ? { address } : {}) });
      } else {
        const { data } = await supabase.from('supermarkets').select('*').eq('id', supermarketId).maybeSingle();
        if (data) { setStore(data); if (onSaved) onSaved(); }
      }
      setPinEditing(false);
      say('pickup', 'Pickup point saved');
    } catch (err) {
      say('pickup', err.message || 'Could not save the location', 'bad');
    } finally {
      setBusy('');
    }
  };
  if (!supermarketId) {
    return <div className="ass"><p className="ass-note">Your admin account isn’t linked to a store yet, so there are no settings to show.</p></div>;
  }
  if (loading) {
    return <div className="ass"><div className="ass-card ass-loading" role="status">Loading your store settings…</div></div>;
  }
  if (loadError || !store) {
    return <div className="ass"><p className="ass-note">{loadError || 'We couldn’t find your store.'}</p></div>;
  }

  const hasPickup = store.latitude !== null && store.latitude !== undefined && store.longitude !== null && store.longitude !== undefined;
  const fieldError = (k) => (touched && errors[k]) || '';

  return (
    <div className="ass">
      <header className="ass-head">
        <p className="ass-eyebrow">Settings</p>
        <h2>Store settings</h2>
        <p className="ass-sub">Everything here belongs to {store.name || 'your store'} and applies in every portal — admin, manager, cashier and customer.</p>
      </header>

      <Section id="details" title="Store details" hint="Shown on receipts and to your customers." flash={flash.details}>
        <form onSubmit={saveDetails} noValidate>
          <div className="ass-grid">
            <label className={`ass-field${fieldError('name') ? ' has-error' : ''}`}>
              <span>Store name</span>
              <input value={form.name} onChange={set('name')} autoComplete="organization" maxLength={80} aria-invalid={Boolean(fieldError('name'))} />
              {fieldError('name') && <em>{fieldError('name')}</em>}
            </label>
            <label className={`ass-field${fieldError('location') ? ' has-error' : ''}`}>
              <span>Town / area</span>
              <input value={form.location} onChange={set('location')} autoComplete="address-level2" maxLength={80} aria-invalid={Boolean(fieldError('location'))} />
              {fieldError('location') && <em>{fieldError('location')}</em>}
            </label>
            <label className={`ass-field${fieldError('phone') ? ' has-error' : ''}`}>
              <span>Phone <small>optional</small></span>
              <input type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} autoComplete="tel" maxLength={20} aria-invalid={Boolean(fieldError('phone'))} />
              {fieldError('phone') && <em>{fieldError('phone')}</em>}
            </label>
            <label className="ass-field ass-wide">
              <span>Street address <small>optional</small></span>
              <textarea value={form.address} onChange={set('address')} rows={2} maxLength={200} autoComplete="street-address" />
            </label>
          </div>
          <div className="ass-actions">
            <button type="submit" className="ass-btn ass-btn-primary" disabled={!dirty || busy === 'details'}>
              {busy === 'details' ? 'Saving…' : 'Save changes'}
            </button>
            {dirty && (
              <button type="button" className="ass-btn" onClick={() => { setForm(formFrom(store)); setTouched(false); }} disabled={busy === 'details'}>
                Discard
              </button>
            )}
          </div>
        </form>
      </Section>

      <Section id="tax" title="VAT and tax setting" hint="VAT is disabled by default. Turn it on here before any product VAT rate can affect checkout totals." flash={flash.tax}>
        <div className="ass-row">
          <div className="ass-row-text">
            <b>{store.vat_enabled === true ? `VAT enabled (${Number(store.vat_rate ?? 18)}%)` : 'VAT disabled — tax is 0%'}</b>
            <span>{store.vat_enabled === true
              ? 'Checkout will calculate VAT using each product rate, or this store rate when a product has no rate.'
              : 'All checkout totals stay VAT-free until an admin enables VAT here.'}</span>
          </div>
          <Switch
            label="Enable VAT for this store"
            checked={store.vat_enabled === true}
            disabled={busy === 'tax'}
            onChange={async (value) => {
              setBusy('tax');
              try {
                await patch({ vat_enabled: value });
                say('tax', value ? 'VAT enabled' : 'VAT disabled; checkout tax is now 0%');
              } catch (err) {
                say('tax', err.message || 'Could not save', 'bad');
              } finally { setBusy(''); }
            }}
          />
        </div>
        <div className="ass-row" style={{ marginTop: 12 }}>
          <label className="ass-field">
            <span>Default VAT rate (%)</span>
            <input
              type="number"
              min="0"
              max="100"
              step="0.1"
              value={vatRateDraft}
              disabled={busy === 'tax' || store.vat_enabled !== true}
              onChange={(event) => setVatRateDraft(event.target.value)}
              onBlur={saveVatRate}
            />
          </label>
          <div className="ass-row-text">
            <span>Product-level rates can still be set to 0 for exempt items.</span>
          </div>
        </div>
        <div className="ass-row" style={{ marginTop: 12 }}>
          <div className="ass-row-text">
            <b>{store.tax_included !== false ? 'VAT included in selling price' : 'VAT added to selling price'}</b>
            <span>{store.tax_included !== false
              ? 'The customer pays the displayed price. When VAT is enabled, it is extracted from that price.'
              : 'The displayed price is before VAT. When VAT is enabled, VAT is added at checkout.'}</span>
          </div>
          <Switch
            label="Include VAT in selling price"
            checked={store.tax_included !== false}
            disabled={busy === 'tax'}
            onChange={async (value) => {
              setBusy('tax');
              try {
                await patch({ tax_included: value });
                say('tax', 'VAT pricing saved');
              } catch (err) {
                say('tax', err.message || 'Could not save', 'bad');
              } finally { setBusy(''); }
            }}
          />
        </div>
      </Section>

      <Section id="logo" title="Store logo" hint={`Shown in the portal header and printed on receipts. Under ${LOGO_MAX_MB}MB.`} flash={flash.logo}>
        <div className="ass-media">
          <div className="ass-thumb ass-thumb-logo">
            {store.logo_url ? <img src={store.logo_url} alt="Store logo" /> : <FiImage aria-hidden="true" />}
          </div>
          <div className="ass-media-actions">
            <input ref={logoInput} type="file" accept="image/*" hidden onChange={uploadImage('logo_url', 'logo', LOGO_MAX_MB, logoInput)} />
            <button type="button" className="ass-btn" onClick={() => logoInput.current?.click()} disabled={busy === 'logo'}>
              <FiUpload aria-hidden="true" />{busy === 'logo' ? 'Uploading…' : store.logo_url ? 'Change logo' : 'Upload logo'}
            </button>
            {store.logo_url && (
              <button type="button" className="ass-btn ass-btn-quiet" onClick={removeImage('logo_url', 'logo')} disabled={busy === 'logo'}>
                <FiTrash2 aria-hidden="true" />Remove
              </button>
            )}
          </div>
        </div>
      </Section>

      <Section id="background" title="Portal background" hint={`A photo behind every portal for your store. Under ${BACKGROUND_MAX_MB}MB.`} flash={flash.background}>
        <div className="ass-media">
          <div className="ass-thumb ass-thumb-wide">
            {store.background_image_url ? <img src={store.background_image_url} alt="Portal background" /> : <FiImage aria-hidden="true" />}
          </div>
          <div className="ass-media-actions">
            <input ref={backgroundInput} type="file" accept="image/*" hidden onChange={uploadImage('background_image_url', 'background', BACKGROUND_MAX_MB, backgroundInput)} />
            <button type="button" className="ass-btn" onClick={() => backgroundInput.current?.click()} disabled={busy === 'background'}>
              <FiUpload aria-hidden="true" />{busy === 'background' ? 'Uploading…' : store.background_image_url ? 'Change image' : 'Upload image'}
            </button>
            {store.background_image_url && (
              <button type="button" className="ass-btn ass-btn-quiet" onClick={removeImage('background_image_url', 'background')} disabled={busy === 'background'}>
                <FiTrash2 aria-hidden="true" />Remove
              </button>
            )}
          </div>
        </div>
      </Section>

      <Section id="offers" title="What your business offers" hint="Switch on what customers can buy or book from you." flash={flash.offers}>
        <ul className="ass-rows">
          <li className="ass-row">
            <span className="ass-row-icon"><FiShoppingBag aria-hidden="true" /></span>
            <div className="ass-row-text">
              <b>Products</b>
              <span>Stock-tracked items sold at the till and listed to customers.</span>
            </div>
            <Switch label="Offer products" checked={Boolean(store.offers_products)} disabled={busy === 'offers'} onChange={(v) => setOffer('offers_products', v)} />
          </li>
          <li className="ass-row">
            <span className="ass-row-icon"><FiCalendar aria-hidden="true" /></span>
            <div className="ass-row-text">
              <b>Services</b>
              <span>Customers book a time slot. Turns on the Bookings tab.</span>
            </div>
            <Switch label="Offer bookable services" checked={Boolean(store.offers_services)} disabled={busy === 'offers'} onChange={(v) => setOffer('offers_services', v)} />
          </li>
        </ul>
      </Section>

      <Section id="receipt-qr" title="Cashier receipt" hint="Keep printed receipts short. Cashiers can still change this for each receipt." flash={flash['receipt-qr']}>
        <div className="ass-row">
          <div className="ass-row-text">
            <b>{store?.metadata?.receipt_include_qr === true ? 'Store QR included by default' : 'Short receipt · no QR by default'}</b>
            <span>When enabled, the receipt adds one QR code that opens this store’s public online page. New offline servers inherit this default when paired.</span>
          </div>
          <Switch
            label="Include a QR code on cashier receipts by default"
            checked={store?.metadata?.receipt_include_qr === true}
            disabled={Boolean(busy)}
            onChange={saveReceiptQrPreference}
          />
        </div>
      </Section>

      <Section id="receipt-privacy" title="Receipt history privacy" hint="Keep cashier receipt history and day closing under manager/admin control.">
        <ReceiptPrivacyPinSettings supermarketId={supermarketId} />
      </Section>

      <details className="ass-card ass-supplier-disclosure" aria-labelledby="supplier-stock-title">
        <summary className="ass-card-head ass-supplier-summary">
          <div>
            <h3 id="supplier-stock-title">Supplier stock visibility</h3>
            <p>Sharing is enabled by default for linked suppliers. You can limit the stock view or turn sharing off.</p>
          </div>
          <span className={`ass-flash${flash['supplier-visibility'] ? ` is-${flash['supplier-visibility'].tone}` : ''}`} role="status" aria-live="polite">
            {flash['supplier-visibility'] ? <>{flash['supplier-visibility'].tone === 'ok' && <FiCheck aria-hidden="true" />}{flash['supplier-visibility'].text}</> : ''}
          </span>
          <span className="ass-disclosure-chevron" aria-hidden="true"><FiChevronDown /></span>
        </summary>
        <div className="ass-card-body">
        <ul className="ass-rows ass-supplier-rows">
          <li className="ass-row ass-supplier-row">
            <span className="ass-row-icon"><FiShoppingBag aria-hidden="true" /></span>
            <div className="ass-row-text">
              <b>Supply this store yourself</b>
              <span>Enable or disable your store owner’s Supplier Portal access for this store. This keeps your store admin role and takes effect immediately.</span>
            </div>
            <Switch
              label="Enable the store owner as a supplier for this store"
              checked={store?.owner_supplies_store === true}
              disabled={Boolean(busy)}
              onChange={setOwnerSupplierOptIn}
            />
          </li>
          <li className="ass-row ass-supplier-row">
            <span className="ass-row-icon"><FiUsers aria-hidden="true" /></span>
            <div className="ass-row-text">
              <b>Share stock and sales with linked suppliers</b>
              <span>Enabled by default. Suppliers see products assigned to them, stock levels, and recent sales. They cannot change your inventory.</span>
            </div>
            <Switch
              label="Share store stock and sales with linked suppliers"
              checked={supplierInventorySharingEnabled(store?.metadata?.supplier_inventory_visibility)}
              disabled={Boolean(busy)}
              onChange={setSupplierInventoryVisibility}
            />
          </li>
          <li className="ass-row ass-supplier-row">
            <span className="ass-row-icon"><FiPackage aria-hidden="true" /></span>
            <div className="ass-row-text">
              <b>Supplier inventory amount</b>
              <span>Full shows all linked products with reductions. Limited shows only products whose on-hand stock is at or below your unit cap.</span>
            </div>
            <select
              aria-label="Supplier inventory amount"
              value={store?.metadata?.supplier_inventory_visibility_mode === 'limited' ? 'limited' : 'full'}
              disabled={Boolean(busy)}
              onChange={(event) => setSupplierInventoryMode(event.target.value)}
              className="max-w-44 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 disabled:opacity-60 ass-supplier-select"
            >
              <option value="full">Full · unlimited</option>
              <option value="limited">Limited · low stock</option>
            </select>
          </li>
          {store?.metadata?.supplier_inventory_visibility_mode === 'limited' && (
            <li className="ass-row ass-supplier-row">
              <span className="ass-row-icon"><FiPackage aria-hidden="true" /></span>
              <div className="ass-row-text">
                <b>Maximum stock suppliers can see</b>
                <span>Suppliers see only linked products with on-hand stock at or below this amount.</span>
              </div>
              <div className="flex items-center gap-2 ass-supplier-cap-controls">
                <input
                  aria-label="Supplier inventory unit cap"
                  type="number"
                  min="1"
                  max="10000"
                  step="1"
                  value={supplierLimitDraft}
                  disabled={Boolean(busy)}
                  onChange={(event) => setSupplierLimitDraft(event.target.value)}
                  className="w-24 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 disabled:opacity-60"
                />
                <button
                  type="button"
                  className="ass-btn ass-btn-primary"
                  disabled={Boolean(busy) || Number(supplierLimitDraft) === Number(store?.metadata?.supplier_inventory_limit ?? 5)}
                  onClick={saveSupplierInventoryLimit}
                >
                  Save cap
                </button>
              </div>
            </li>
          )}
        </ul>
        </div>
      </details>

      <Section id="pickup" title="Delivery pickup point" hint="Riders need real coordinates to find your store. Search for the place or tap the map — you don’t need to be at the store." flash={flash.pickup}>
        <div className="ass-pickup">
          <div className="ass-row-text">
            <b>{hasPickup ? 'Pickup point set' : 'Not set yet'}</b>
            <span>
              {hasPickup
                ? `${store.address || store.location || 'On the map'} · ${Number(store.latitude).toFixed(5)}, ${Number(store.longitude).toFixed(5)}`
                : 'Search for your store on the map, or tap its spot.'}
            </span>
          </div>
          {!pinEditing && (
            <button type="button" className="ass-btn" onClick={openPinEditor}>
              <FiMapPin aria-hidden="true" />{hasPickup ? 'Update location' : 'Set on map'}
            </button>
          )}
        </div>
        {pinEditing && (
          <div className="ass-map">
            <Suspense fallback={<p className="ass-note" role="status">Loading the map…</p>}>
              <LocationPickerMap
                pickup={pin}
                dropoff={null}
                onPickupChange={setPin}
                onDropoffChange={() => {}}
                selectionMode="pickup"
                autoFillOnMount={false}
                searchCountry={store.country || undefined}
                height={320}
              />
            </Suspense>
            {pin && <p className="ass-note">📍 {pin.fullAddress}</p>}
            <div className="ass-actions">
              <button type="button" className="ass-btn ass-btn-primary" onClick={savePin} disabled={!pin || busy === 'pickup'}>
                <FiCheck aria-hidden="true" />{busy === 'pickup' ? 'Saving…' : 'Save location'}
              </button>
              <button type="button" className="ass-btn ass-btn-quiet" onClick={() => setPinEditing(false)} disabled={busy === 'pickup'}>Cancel</button>
            </div>
          </div>
        )}
      </Section>

      <Section id="more" title="More" hint="Other places that shape how your store runs.">
        <ul className="ass-rows">
          <li>
            <a className="ass-row ass-link" href="/profile">
              <span className="ass-row-icon"><FiPackage aria-hidden="true" /></span>
              <div className="ass-row-text">
                <b>Business type · {typeEmoji} {typeLabel}</b>
                <span>Changing it adjusts how new products default and which till features switch on.</span>
              </div>
              <FiExternalLink aria-hidden="true" />
            </a>
          </li>
          <li>
            <a className="ass-row ass-link" href="/profile">
              <span className="ass-row-icon"><FiUsers aria-hidden="true" /></span>
              <div className="ass-row-text">
                <b>Profile, team &amp; roles</b>
                <span>Your own profile and who can act as manager or cashier.</span>
              </div>
              <FiExternalLink aria-hidden="true" />
            </a>
          </li>
          <li>
            <a className="ass-row ass-link" href="/business-local-server?returnTo=%2Fadmin-portal">
              <span className="ass-row-icon"><FiServer aria-hidden="true" /></span>
              <div className="ass-row-text">
                <b>Offline business server</b>
                <span>Optional LAN server so the till keeps working without internet.</span>
              </div>
              <FiExternalLink aria-hidden="true" />
            </a>
          </li>
        </ul>
      </Section>

      <Section id="offline-downloads" title="Offline server ZIPs" hint="Download an installer here, then create a one-time pairing code in offline server settings. Downloaded ZIPs are kept on this device and remain available during Supabase outages or internet loss.">
        <LocalServerUpdateControl businessType="supermarket" businessId={supermarketId} />
        <div className="ass-offline-downloads">
          {OFFLINE_INSTALLERS.map((item) => (
            <a key={item.href} href={item.href} download className="ass-offline-download">
              <FiHardDrive aria-hidden="true" />
              <span><b>{item.title}</b><small>{item.detail}</small><small>Download ZIP</small></span>
            </a>
          ))}
          <a href={OFFLINE_UPDATE_BRIDGE.href} download className="ass-offline-download">
            <FiRefreshCw aria-hidden="true" />
            <span><b>{OFFLINE_UPDATE_BRIDGE.title}</b><small>{OFFLINE_UPDATE_BRIDGE.detail}</small><small>Download ZIP</small></span>
          </a>
        </div>
      </Section>
    </div>
  );
};

export default AdminStoreSettings;

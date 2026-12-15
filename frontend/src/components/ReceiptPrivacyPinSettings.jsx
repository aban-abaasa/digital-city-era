import React, { useEffect, useState } from 'react';
import { FiLock } from 'react-icons/fi';
import {
  getReceiptPrivacyPinStatus,
  setReceiptPrivacyPin,
  validateReceiptPrivacyPin,
} from '../services/receiptPrivacyService';
import { supabaseConfig } from '../services/supabase';

const ReceiptPrivacyPinSettings = ({ supermarketId }) => {
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [configured, setConfigured] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    let alive = true;
    if (!supermarketId) {
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    getReceiptPrivacyPinStatus(supermarketId)
      .then((result) => {
        if (!alive) return;
        setConfigured(result?.success ? Boolean(result.configured) : null);
        if (!result?.success) setMessage({ type: 'bad', text: result.error || 'Could not load receipt privacy status.' });
      })
      .catch((error) => {
        if (alive) {
          setConfigured(null);
          setMessage({ type: 'bad', text: error.message || 'Could not load receipt privacy status.' });
        }
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [supermarketId]);

  const save = async (event) => {
    event.preventDefault();
    setMessage(null);
    if (!validateReceiptPrivacyPin(pin, false)) {
      setMessage({ type: 'bad', text: 'Use a 4-6 digit PIN.' });
      return;
    }
    if (pin !== confirmPin) {
      setMessage({ type: 'bad', text: 'The PINs do not match.' });
      return;
    }
    setSaving(true);
    try {
      const result = await setReceiptPrivacyPin(supermarketId, pin);
      if (!result?.success) throw new Error(result?.error || 'Could not save the PIN.');
      setConfigured(true);
      setPin('');
      setConfirmPin('');
      setMessage({ type: 'ok', text: 'Receipt history PIN saved.' });
    } catch (error) {
      setMessage({ type: 'bad', text: error.message || 'Could not save the PIN.' });
    } finally {
      setSaving(false);
    }
  };

  if (supabaseConfig.localBusinessServer) {
    return (
      <div className="ass-row">
        <span className="ass-row-icon"><FiLock aria-hidden="true" /></span>
        <div className="ass-row-text">
          <b>Local Admin PIN protects receipt history</b>
          <span>On an offline business server, the active local Admin account PIN is the manager/admin authorization. Cashiers cannot open receipt history or close the day without it.</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="ass-row">
        <span className="ass-row-icon"><FiLock aria-hidden="true" /></span>
        <div className="ass-row-text">
          <b>{configured ? 'Receipt history is PIN protected' : 'Receipt history PIN not set'}</b>
          <span>Cashiers can sell and print the current receipt, but opening My Receipts or closing the day requires this manager/admin PIN. The PIN is stored only as a hash.</span>
        </div>
      </div>
      {loading && <p className="ass-note" role="status">Checking receipt privacy status…</p>}
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
        <label className="ass-field">
          <span>{configured ? 'New manager/admin PIN' : 'Manager/admin PIN'}</span>
          <input
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            pattern="[0-9]{4,6}"
            maxLength={6}
            value={pin}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="4-6 digits"
            disabled={saving || loading}
          />
        </label>
        <label className="ass-field">
          <span>Confirm PIN</span>
          <input
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            pattern="[0-9]{4,6}"
            maxLength={6}
            value={confirmPin}
            onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="Repeat PIN"
            disabled={saving || loading}
          />
        </label>
        <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
          <button type="submit" className="ass-btn ass-btn-primary" disabled={saving || loading || !supermarketId}>
            <FiLock aria-hidden="true" />{saving ? 'Saving…' : configured ? 'Change privacy PIN' : 'Set privacy PIN'}
          </button>
          {message && <span className={`text-sm ${message.type === 'ok' ? 'text-emerald-700' : 'text-red-700'}`} role="status">{message.text}</span>}
        </div>
      </form>
    </div>
  );
};

export default ReceiptPrivacyPinSettings;

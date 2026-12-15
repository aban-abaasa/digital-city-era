import { supabase, supabaseConfig } from './supabase';
import { hashPIN } from './pinService';

const LOCAL_PIN_PATTERN = /^\d{6,12}$/;

const callCloudRpc = async (name, payload) => {
  const { data, error } = await supabase.rpc(name, payload);
  if (error) throw error;
  return data || { success: false, error: 'The receipt privacy service returned no response.' };
};

const callLocalPrivacyPin = async (pin) => {
  const response = await fetch(new URL('/local-auth/verify-receipt-privacy-pin', window.location.origin), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ pin }),
    signal: AbortSignal.timeout(12000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.success) {
    return result || { success: false, error: `Local privacy service returned ${response.status}.` };
  }
  return result;
};

export const receiptPrivacyPinPattern = (isLocal = supabaseConfig.localBusinessServer) => (
  isLocal ? LOCAL_PIN_PATTERN : /^\d{4,6}$/
);

export const validateReceiptPrivacyPin = (pin, isLocal = supabaseConfig.localBusinessServer) => (
  receiptPrivacyPinPattern(isLocal).test(String(pin || ''))
);

export async function getReceiptPrivacyPinStatus(supermarketId) {
  if (supabaseConfig.localBusinessServer) {
    // Local servers intentionally do not expose whether an Admin PIN is set.
    // The server already requires an Admin account during setup, so the first
    // successful verification is the source of truth.
    return { success: true, configured: true, local: true };
  }
  if (!supermarketId) return { success: false, configured: false, error: 'Store not found.' };
  return callCloudRpc('get_receipt_history_pin_status', { p_supermarket_id: supermarketId });
}

export async function setReceiptPrivacyPin(supermarketId, pin) {
  if (!validateReceiptPrivacyPin(pin, false)) {
    return { success: false, error: 'PIN must be 4-6 digits.' };
  }
  if (!supermarketId) return { success: false, error: 'Store not found.' };
  return callCloudRpc('set_receipt_history_pin', {
    p_supermarket_id: supermarketId,
    p_pin_hash: hashPIN(pin),
  });
}

export async function verifyReceiptPrivacyPin(supermarketId, pin) {
  if (supabaseConfig.localBusinessServer) {
    if (!LOCAL_PIN_PATTERN.test(String(pin || ''))) {
      return { success: false, error: 'Local Admin PIN must be 6-12 digits.' };
    }
    return callLocalPrivacyPin(pin);
  }
  if (!validateReceiptPrivacyPin(pin, false)) {
    return { success: false, error: 'PIN must be 4-6 digits.' };
  }
  if (!supermarketId) return { success: false, error: 'Store not found.' };
  return callCloudRpc('verify_receipt_history_pin', {
    p_supermarket_id: supermarketId,
    p_pin_hash: hashPIN(pin),
  });
}

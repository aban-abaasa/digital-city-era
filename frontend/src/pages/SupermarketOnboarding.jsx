import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import { supabase } from '../services/supabase';

const steps = ['Your Info', 'Store Details', 'Location', 'Review'];

export default function SupermarketOnboarding() {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [existingProfiles, setExistingProfiles] = useState([]);

  const [form, setForm] = useState({
    ownerName: '', ownerEmail: '', ownerPhone: '',
    businessType: 'supermarket',
    storeName: '', description: '',
    storePhone: '', storeEmail: '',
    address: '', city: '', country: 'Uganda',
    latitude: null, longitude: null,
    supplyOwnStore: null,
    accountMode: 'new', existingBusinessProfileId: '',
  });
  const [locating, setLocating] = useState(false);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  // Same GPS-capture pattern BodaGoera riders already use to tag their own
  // areas (RiderLocationManager.tsx) — without a real pickup point here,
  // dropship/mbg_find_available_riders() can never match a rider to this
  // store (see ADD_SUPERMARKET_PICKUP_GPS_LOCATION.sql).
  const captureLocation = () => {
    if (!navigator.geolocation) {
      toast.error('Your browser does not support GPS location');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm(f => ({ ...f, latitude: pos.coords.latitude, longitude: pos.coords.longitude }));
        toast.success('GPS location captured');
        setLocating(false);
      },
      () => {
        toast.error('Could not get your GPS location — you can add it later from your dashboard');
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  useEffect(() => {
    const loadProfiles = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user?.id) return;
      const { data } = await supabase
        .from('business_profiles')
        .select('id, business_name, legal_structure')
        .eq('user_id', user.id)
        .order('created_at', { ascending: true });
      setExistingProfiles(data || []);
    };
    loadProfiles();
  }, []);

  const next = () => setStep(s => Math.min(s + 1, steps.length - 1));
  const back = () => setStep(s => Math.max(s - 1, 0));

  const handleSubmit = async () => {
    setLoading(true);
    try {
      // Ensure user is signed in
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        toast.error('Please sign in first to register your supermarket.');
        navigate('/login');
        return;
      }

      const { data, error } = await supabase.rpc('onboard_supermarket', {
        p_name:        form.storeName,
        p_description: form.description,
        p_phone:       form.storePhone || form.ownerPhone,
        p_email:       form.storeEmail || form.ownerEmail,
        p_address:     form.address,
        p_city:        form.city,
        p_country:     form.country,
        p_business_type: form.businessType,
        p_latitude:    form.latitude,
        p_longitude:   form.longitude,
      });

      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'Onboarding failed');

      const { data: accountData, error: accountError } = await supabase.rpc('create_store_business_account', {
        p_supermarket_id: data.supermarket_id,
        p_business_name: form.storeName.trim(),
        p_business_type: form.businessType,
        p_existing_business_profile_id: form.accountMode === 'merge' ? form.existingBusinessProfileId : null,
        p_merge_existing: form.accountMode === 'merge',
      });
      if (accountError) throw accountError;
      if (!accountData?.success) throw new Error(accountData?.error || 'Business account setup failed');

      if (form.supplyOwnStore) {
        const { error: supplierSetupError } = await supabase.rpc('activate_store_admin_as_supplier_v1', {
          p_supermarket_id: data.supermarket_id,
          p_supplier_business_profile_id: accountData.business_profile_id || null,
        });
        if (supplierSetupError) throw supplierSetupError;
        if (['wholesale', 'hardware', 'factory'].includes(form.businessType)) {
          const { error: publishError } = await supabase.rpc('publish_business_as_supplier', {
            p_business_profile_id: accountData.business_profile_id,
            p_supplier_type: form.businessType
          });
          if (publishError) throw publishError;
        }
      }

      setResult({ ...data, ...accountData, selfSupplies: form.supplyOwnStore === true, pichin_business_profile_id: accountData.business_profile_id });
      toast.success('Your supermarket is live! 🎉');
    } catch (err) {
      toast.error(err.message || 'Failed to register supermarket');
    } finally {
      setLoading(false);
    }
  };

  if (result) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-emerald-50 to-cyan-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl shadow-2xl p-8 max-w-lg w-full text-center">
          <div className="w-20 h-20 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <span className="text-4xl">🏪</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-800 mb-2">You're live!</h1>
          <p className="text-slate-600 mb-6">
            <strong>{form.storeName}</strong> is now on the platform.
            You earned <span className="text-emerald-600 font-bold">10 icaneracoins</span> for joining!
          </p>

          <div className="bg-slate-50 rounded-xl p-4 mb-6 text-left space-y-2">
            <p className="text-xs text-slate-500 font-semibold uppercase tracking-wide">Staff invite link</p>
            <div className="flex items-center gap-2">
              <code className="text-xs bg-white border rounded px-2 py-1 flex-1 overflow-hidden text-ellipsis">
                {window.location.origin}/join/{result.onboarding_token}
              </code>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(`${window.location.origin}/join/${result.onboarding_token}`);
                  toast.success('Copied!');
                }}
                className="text-xs px-3 py-1 bg-emerald-100 text-emerald-700 rounded-lg hover:bg-emerald-200"
              >
                Copy
              </button>
            </div>
            <p className="text-xs text-slate-400">Share this with your managers and cashiers to let them join.</p>
          </div>

          <div className="flex gap-3">
            <button
              onClick={() => navigate('/supermarket-hub?id=' + result.supermarket_id)}
              className="flex-1 py-3 bg-gradient-to-r from-emerald-500 to-cyan-500 text-white font-semibold rounded-xl hover:opacity-90"
            >
              Go to Dashboard
            </button>
            <button
              onClick={() => navigate('/ican-wallet')}
              className="flex-1 py-3 bg-slate-100 text-slate-700 font-semibold rounded-xl hover:bg-slate-200"
            >
              View IcanEra Wallet
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-emerald-50 to-cyan-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl shadow-2xl p-8 max-w-lg w-full">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="w-14 h-14 bg-gradient-to-br from-emerald-500 to-cyan-500 rounded-2xl flex items-center justify-center mx-auto mb-3">
            <span className="text-2xl">🏪</span>
          </div>
           <h1 className="text-2xl font-bold text-slate-800">List Your Business</h1>
          <p className="text-sm text-slate-500 mt-1">Join the platform with the right tools for your business.</p>
        </div>

        {/* Step indicators */}
        <div className="flex items-center justify-between mb-8">
          {steps.map((label, i) => (
            <React.Fragment key={i}>
              <div className="flex flex-col items-center gap-1">
                <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold
                  ${i < step ? 'bg-emerald-500 text-white' : i === step ? 'bg-cyan-500 text-white' : 'bg-slate-100 text-slate-400'}`}>
                  {i < step ? '✓' : i + 1}
                </div>
                <span className={`text-xs hidden sm:block ${i === step ? 'text-cyan-600 font-medium' : 'text-slate-400'}`}>{label}</span>
              </div>
              {i < steps.length - 1 && (
                <div className={`flex-1 h-0.5 mx-1 ${i < step ? 'bg-emerald-300' : 'bg-slate-100'}`} />
              )}
            </React.Fragment>
          ))}
        </div>

        {/* Step 0 — Your Info */}
        {step === 0 && (
          <div className="space-y-4">
            <h2 className="font-semibold text-slate-700">About you</h2>
            <input className="input-field" placeholder="Your full name *" value={form.ownerName}
              onChange={e => set('ownerName', e.target.value)} />
            <input className="input-field" type="email" placeholder="Your email *" value={form.ownerEmail}
              onChange={e => set('ownerEmail', e.target.value)} />
            <input className="input-field" placeholder="Your phone number" value={form.ownerPhone}
              onChange={e => set('ownerPhone', e.target.value)} />
          </div>
        )}

        {/* Step 1 — Store Details */}
        {step === 1 && (
          <div className="space-y-4">
            <h2 className="font-semibold text-slate-700">Store details</h2>
            <select className="input-field" value={form.businessType} onChange={e => set('businessType', e.target.value)}>
              <option value="supermarket">Supermarket</option>
              <option value="pharmacy">Pharmacy</option>
              <option value="hotel">Hotel</option>
              <option value="boutique">Boutique</option>
              <option value="restaurant_cafe">Restaurant &amp; Café</option>
              <option value="wholesale">Wholesale</option>
              <option value="hardware">Hardware</option>
              <option value="factory">Factory / Manufacturing</option>
            </select>
            <input className="input-field" placeholder="Supermarket name *" value={form.storeName}
              onChange={e => set('storeName', e.target.value)} />
            <textarea className="input-field resize-none h-24" placeholder="Brief description (what do you sell?)"
              value={form.description} onChange={e => set('description', e.target.value)} />
            <input className="input-field" placeholder="Store phone number" value={form.storePhone}
              onChange={e => set('storePhone', e.target.value)} />
            <input className="input-field" type="email" placeholder="Store email" value={form.storeEmail}
              onChange={e => set('storeEmail', e.target.value)} />
            <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-4 space-y-3">
              <p className="text-sm font-semibold text-emerald-900">Will you also supply this store?</p>
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="radio" name="supply-own-store" checked={form.supplyOwnStore === true} onChange={() => set('supplyOwnStore', true)} />
                <span><b>Yes</b> — set up my supplier company and Supplier Portal for this store.</span>
              </label>
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="radio" name="supply-own-store" checked={form.supplyOwnStore === false} onChange={() => set('supplyOwnStore', false)} />
                <span><b>No</b> — keep this account store-admin only and out of supplier fields.</span>
              </label>
            </div>
            {existingProfiles.length > 0 && (
              <div className="rounded-xl border border-cyan-100 bg-cyan-50 p-4 space-y-3">
                <p className="text-sm font-semibold text-cyan-900">Pichin business account</p>
                <label className="flex gap-2 text-sm text-slate-700">
                  <input type="radio" checked={form.accountMode === 'new'} onChange={() => set('accountMode', 'new')} />
                  Create a separate sole-proprietorship account and wallet for this store
                </label>
                <label className="flex gap-2 text-sm text-slate-700">
                  <input type="radio" checked={form.accountMode === 'merge'} onChange={() => set('accountMode', 'merge')} />
                  Merge this store into an existing business account
                </label>
                {form.accountMode === 'merge' && (
                  <select className="input-field" value={form.existingBusinessProfileId} onChange={e => set('existingBusinessProfileId', e.target.value)}>
                    <option value="">Choose existing business account</option>
                    {existingProfiles.map(profile => <option key={profile.id} value={profile.id}>{profile.business_name}</option>)}
                  </select>
                )}
              </div>
            )}
          </div>
        )}

        {/* Step 2 — Location */}
        {step === 2 && (
          <div className="space-y-4">
            <h2 className="font-semibold text-slate-700">Location</h2>
            <input className="input-field" placeholder="Street address *" value={form.address}
              onChange={e => set('address', e.target.value)} />
            <input className="input-field" placeholder="City *" value={form.city}
              onChange={e => set('city', e.target.value)} />
            <select className="input-field" value={form.country} onChange={e => set('country', e.target.value)}>
              <option value="Uganda">Uganda</option>
              <option value="Kenya">Kenya</option>
              <option value="Tanzania">Tanzania</option>
              <option value="Rwanda">Rwanda</option>
              <option value="Other">Other</option>
            </select>
            <div>
              <button
                type="button"
                onClick={captureLocation}
                disabled={locating}
                className="flex items-center gap-2 text-sm font-medium text-cyan-600 hover:text-cyan-700 disabled:opacity-50"
              >
                📍 {locating ? 'Getting GPS location…' : 'Pin my store’s exact pickup location'}
              </button>
              {form.latitude != null && form.longitude != null ? (
                <p className="text-xs text-slate-500 mt-1">
                  📍 {form.latitude.toFixed(5)}, {form.longitude.toFixed(5)} captured
                </p>
              ) : (
                <p className="text-xs text-amber-600 mt-1">
                  Without this, delivery riders can't be matched to your store — you can also add it later from your dashboard.
                </p>
              )}
            </div>
          </div>
        )}

        {/* Step 3 — Review */}
        {step === 3 && (
          <div className="space-y-4">
            <h2 className="font-semibold text-slate-700">Confirm & submit</h2>
            <div className="bg-slate-50 rounded-xl p-4 space-y-2 text-sm">
              <Row label="Store name"   value={form.storeName} />
              <Row label="Business type" value={form.businessType.replace('_', ' ')} />
              <Row label="Owner"        value={form.ownerName} />
              <Row label="Email"        value={form.storeEmail || form.ownerEmail} />
              <Row label="Phone"        value={form.storePhone || form.ownerPhone} />
              <Row label="Address"      value={[form.address, form.city, form.country].filter(Boolean).join(', ')} />
              {form.description && <Row label="Description" value={form.description} />}
            </div>
            <div className="bg-emerald-50 rounded-xl p-4 text-sm text-emerald-800 flex items-center gap-3">
              <span className="text-2xl">₡</span>
              <div>
                <p className="font-semibold">Earn 10 icaneracoins on registration</p>
                <p className="text-xs text-emerald-600">Plus 1% cashback for every customer purchase — paid in ICAN</p>
              </div>
            </div>
          </div>
        )}

        {/* Navigation */}
        <div className="flex gap-3 mt-8">
          {step > 0 && (
            <button onClick={back}
              className="flex-1 py-3 border border-slate-200 text-slate-600 font-semibold rounded-xl hover:bg-slate-50">
              Back
            </button>
          )}
          {step < steps.length - 1 ? (
            <button
              onClick={next}
              disabled={step === 0 ? !form.ownerName || !form.ownerEmail : step === 1 ? !form.storeName || form.supplyOwnStore === null : !form.address || !form.city}
              className="flex-1 py-3 bg-gradient-to-r from-emerald-500 to-cyan-500 text-white font-semibold rounded-xl hover:opacity-90 disabled:opacity-40"
            >
              Continue
            </button>
          ) : (
            <button
              onClick={handleSubmit}
              disabled={loading}
              className="flex-1 py-3 bg-gradient-to-r from-emerald-500 to-cyan-500 text-white font-semibold rounded-xl hover:opacity-90 disabled:opacity-40"
            >
               {loading ? 'Registering…' : 'Register Business'}
            </button>
          )}
        </div>

        <p className="text-center text-xs text-slate-400 mt-4">
          Already have an account?{' '}
          <button onClick={() => navigate('/manager-login')} className="text-cyan-600 hover:underline">Sign in</button>
        </p>
      </div>

      <style>{`
        .input-field {
          width: 100%;
          padding: 0.75rem 1rem;
          border: 1.5px solid #e2e8f0;
          border-radius: 0.75rem;
          font-size: 0.875rem;
          outline: none;
          transition: border-color 0.15s;
        }
        .input-field:focus { border-color: #06b6d4; }
      `}</style>
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-slate-500 shrink-0">{label}</span>
      <span className="text-slate-800 font-medium text-right">{value || '—'}</span>
    </div>
  );
}

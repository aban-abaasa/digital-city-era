import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
  FiUser, FiMail, FiPhone, FiMapPin, FiEdit2, FiSave, FiX,
  FiCamera, FiShield, FiAward, FiTrendingUp, FiSettings,
  FiClock, FiCheckCircle, FiBriefcase, FiPackage, FiShoppingCart,
  FiUsers, FiCalendar, FiHome, FiGlobe, FiHeart, FiStar, FiServer, FiSun, FiMoon
} from 'react-icons/fi';
import { useTheme } from '../contexts/ThemeContext';
import '../styles/supermartkera-portals.css';
import '../styles/profile-classic.css';
import { supabase } from '../services/supabase';
import { BUSINESS_TYPES } from './AdminAuth';
import { getCachedIdentity, isNetworkFailure, loadPortalSnapshot, savePortalSnapshot } from '../services/posOfflineCache';

const isMissingAuthSession = (error) => error?.name === 'AuthSessionMissingError'
  || /auth session missing/i.test(error?.message || '');

// onClose: when set, this is being shown as a popup over the current portal
// (see ProfileModal) and the close button calls onClose() instead of
// navigating away. When rendered directly at the /profile route, onClose is
// undefined and closing falls back to a real navigation to the user's portal.
const UnifiedProfilePage = ({ onClose } = {}) => {
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [activeTab, setActiveTab] = useState('basic');
  const [profile, setProfile] = useState(null);
  const [formData, setFormData] = useState({});
  const [profileCompletion, setProfileCompletion] = useState(0);
  const [onboardingProgress, setOnboardingProgress] = useState(null);
  const [teamMembers, setTeamMembers] = useState([]);
  const [loadingTeam, setLoadingTeam] = useState(false);
  const [savingRoleId, setSavingRoleId] = useState(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const avatarInputRef = useRef(null);
  const [supermarket, setSupermarket] = useState(null);
  const [uploadingBackground, setUploadingBackground] = useState(false);
  const backgroundInputRef = useRef(null);
  const [pendingBusinessType, setPendingBusinessType] = useState(null);
  const [savingBusinessType, setSavingBusinessType] = useState(false);
  const [locatingPickup, setLocatingPickup] = useState(false);
  const [resyncingProducts, setResyncingProducts] = useState(false);
  const [savingOffers, setSavingOffers] = useState(false);
  // An admin with no store behind them (promoted after signup, or the store was removed)
  const [noStore, setNoStore] = useState(false);

  // Emoji avatars for selection
  const emojiAvatars = ['👤', '👨', '👩', '🧑', '👨‍💼', '👩‍💼', '👨‍🔧', '👩‍🔧',
    '👨‍🍳', '👩‍🍳', '🤵', '👗', '🎓', '💼', '🛍️', '🌟'];

  // Role hierarchy: customer < cashier < manager < admin.
  // Admin has authority over every role from customer up through cashier and manager
  // (enforced server-side by public.has_role_authority in unified_profiles' RLS).
  const ASSIGNABLE_ROLES = ['manager', 'cashier', 'customer'];
  const ROLE_BADGE_STYLES = {
    manager: 'bg-blue-100 text-blue-700',
    cashier: 'bg-green-100 text-green-700',
    customer: 'bg-amber-100 text-amber-700'
  };

  const restoreCachedProfile = async (expectedUserId = null) => {
    const identity = getCachedIdentity();
    if (!identity?.userId || !identity.role || (expectedUserId && identity.userId !== expectedUserId)) return false;
    const cached = await loadPortalSnapshot(identity.role, identity.userId, 'unified-profile');
    if (!cached?.value) return false;
    setProfile(cached.value);
    setFormData(cached.value);
    setProfileCompletion(cached.value.profile_completion_percentage || 0);
    setLoading(false);
    return true;
  };

  useEffect(() => {
    loadProfile();
    loadOnboardingProgress();
  }, []);

  useEffect(() => {
    if (profile?.role?.toLowerCase() !== 'admin') return;
    if (profile?.supermarket_id) {
      loadTeamMembers(profile.supermarket_id, profile.user_id);
      loadSupermarketDetails(profile.supermarket_id);
    } else if (profile) {
      setSupermarket(null);
      setNoStore(true);
    }
  }, [profile?.role, profile?.supermarket_id, profile?.user_id]);

  const loadProfile = async () => {
    let verifiedSessionUserId = null;
    try {
      setLoading(true);
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const sessionUser = sessionData?.session?.user || null;
      const cachedIdentity = getCachedIdentity();
      verifiedSessionUserId = sessionUser?.id || null;
      await restoreCachedProfile(sessionUser?.id || cachedIdentity?.userId || null);

      // A stale AuthContext value is not proof of a Supabase session. Do not
      // call getUser or dereference userData when this device has no session.
      if (!sessionUser?.id) return;

      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError) throw userError;
      if (!userData?.user?.id) return;

      // Get user record
      const { data: userRecord, error: recordError } = await supabase
        .from('users')
        .select('*')
        .eq('auth_id', userData.user.id)
        .maybeSingle();

      if (recordError) throw recordError;
      if (!userRecord?.id) return;

      // Get unified profile — maybeSingle so zero rows doesn't throw a 406
      let { data: profileData, error: profileError } = await supabase
        .from('unified_profiles')
        .select('*')
        .eq('user_id', userRecord.id)
        .maybeSingle();

      if (profileError) throw profileError;

      // Self-heal: some accounts predate the auto-create trigger and never
      // got a unified_profiles row. Create one now instead of spinning forever.
      if (!profileData) {
        // users.supermarket_id can point at a supermarket that no longer exists;
        // inserting it would violate unified_profiles' foreign key (23503 / 409).
        let supermarketId = userRecord.supermarket_id || null;
        if (supermarketId) {
          const { data: store } = await supabase
            .from('supermarkets')
            .select('id')
            .eq('id', supermarketId)
            .maybeSingle();
          if (!store) supermarketId = null;
        }

        const { data: createdProfile, error: createError } = await supabase
          .from('unified_profiles')
          .upsert({
            user_id: userRecord.id,
            full_name: userRecord.full_name || 'User',
            email: userRecord.email,
            phone: userRecord.phone,
            role: userRecord.role || 'customer',
            supermarket_id: supermarketId
          }, { onConflict: 'user_id' })
          .select('*')
          .single();

        if (createError) throw createError;
        profileData = createdProfile;
      }

      // users.role is the source of truth (it drives auth and portal routing).
      // unified_profiles.role is only a copy made when the account was created,
      // so an account promoted to admin later can still carry a stale 'customer'
      // copy — which used to hand that admin the customer page with no Admin
      // Settings tab. Always trust users.role, and heal the stale copy.
      if (profileData && userRecord.role && profileData.role !== userRecord.role) {
        const { error: healError } = await supabase
          .from('unified_profiles')
          .update({ role: userRecord.role })
          .eq('id', profileData.id);
        if (healError) console.error('Error syncing profile role:', healError);
        profileData = { ...profileData, role: userRecord.role };
      }

      // Same drift for the store link: users.supermarket_id can be set while
      // the profile copy is empty (or the other way round). Adopt the users
      // value when that store really exists.
      if (profileData && !profileData.supermarket_id && userRecord.supermarket_id) {
        const { data: store } = await supabase
          .from('supermarkets')
          .select('id')
          .eq('id', userRecord.supermarket_id)
          .maybeSingle();
        if (store) {
          const { error: linkError } = await supabase
            .from('unified_profiles')
            .update({ supermarket_id: store.id })
            .eq('id', profileData.id);
          if (linkError) console.error('Error syncing profile store:', linkError);
          profileData = { ...profileData, supermarket_id: store.id };
        }
      }

      if (profileData) {
        setProfile(profileData);
        setFormData(profileData);
        setProfileCompletion(profileData.profile_completion_percentage || 0);
        const profileRole = userRecord.role || cachedIdentity?.role || 'customer';
        await savePortalSnapshot(profileRole, userData.user.id, 'unified-profile', profileData);
      }
    } catch (error) {
      if (isMissingAuthSession(error) || isNetworkFailure(error)) {
        const identity = getCachedIdentity();
        await restoreCachedProfile(verifiedSessionUserId || identity?.userId || null);
      } else {
        console.error('Error loading profile:', error);
        toast.error('Failed to load profile');
      }
    } finally {
      setLoading(false);
    }
  };

  const loadOnboardingProgress = async () => {
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const sessionUser = sessionData?.session?.user;
      const identity = getCachedIdentity();
      const cachedUserId = sessionUser?.id || identity?.userId;
      const cachedProgress = identity?.userId === cachedUserId && identity?.role
        ? await loadPortalSnapshot(identity.role, identity.userId, 'onboarding-progress')
        : null;
      if (cachedProgress?.value) setOnboardingProgress(cachedProgress.value);

      if (!sessionUser?.id) return;
      const { data: userRecord, error: userRecordError } = await supabase
        .from('users')
        .select('id, role')
        .eq('auth_id', sessionUser.id)
        .maybeSingle();
      if (userRecordError) throw userRecordError;
      if (!userRecord?.id) return;

      const { data: progress, error: progressError } = await supabase
        .from('onboarding_progress')
        .select('*')
        .eq('user_id', userRecord.id)
        .maybeSingle();
      if (progressError) throw progressError;

      if (progress) {
        setOnboardingProgress(progress);
        const role = userRecord.role || (identity?.userId === sessionUser.id ? identity.role : 'customer');
        await savePortalSnapshot(role, sessionUser.id, 'onboarding-progress', progress);
      }
    } catch (error) {
      if (!isMissingAuthSession(error) && !isNetworkFailure(error)) {
        console.error('Error loading onboarding:', error);
      }
    }
  };

  // Admin-only: everyone in the admin's supermarket from customer up through
  // cashier and manager — this is what backs the admin's role-based access power.
  const loadTeamMembers = async (supermarketId, currentUserId) => {
    try {
      setLoadingTeam(true);
      const { data, error } = await supabase
        .from('unified_profiles')
        .select('id, user_id, full_name, email, role, status, avatar')
        .eq('supermarket_id', supermarketId)
        .neq('user_id', currentUserId)
        .in('role', ASSIGNABLE_ROLES)
        .order('role', { ascending: false });

      if (error) throw error;
      setTeamMembers(data || []);
    } catch (error) {
      console.error('Error loading team members:', error);
    } finally {
      setLoadingTeam(false);
    }
  };

  // Every admin auto-gets their own supermarket on signup (see
  // FIX_SUPERMARKET_ISOLATION_V2.sql) — pull its real name/location/phone in
  // and auto-fill the profile's business fields from it instead of making
  // the admin retype what the system already knows.
  const loadSupermarketDetails = async (supermarketId) => {
    try {
      const { data: supermarketData, error } = await supabase
        .from('supermarkets')
        .select('*')
        .eq('id', supermarketId)
        .maybeSingle();

      if (error) throw error;
      if (!supermarketData) {
        setSupermarket(null);
        setNoStore(true);
        return;
      }

      setNoStore(false);
      setSupermarket(supermarketData);

      if (!profile || profile.business_name) return;

      const filledFields = {
        business_name: supermarketData.name,
        location: profile.location || supermarketData.location || supermarketData.address
      };

      setProfile(prev => (prev ? { ...prev, ...filledFields } : prev));
      setFormData(prev => (prev ? { ...prev, ...filledFields } : prev));

      // Persist quietly so the auto-filled details are actually attached to the profile
      const { error: fillError } = await supabase
        .from('unified_profiles')
        .update(filledFields)
        .eq('id', profile.id);
      if (fillError) console.error('Error auto-filling supermarket details:', fillError);
    } catch (error) {
      console.error('Error loading supermarket details:', error);
    }
  };

  const handleRoleChange = async (member, newRole) => {
    if (!ASSIGNABLE_ROLES.includes(newRole) || newRole === member.role) return;

    try {
      setSavingRoleId(member.id);

      // users.role is the source of truth for auth/routing — unified_profiles.role
      // must always move together with it.
      const { error: userError } = await supabase
        .from('users')
        .update({ role: newRole })
        .eq('id', member.user_id);
      if (userError) throw userError;

      const { error: profileError } = await supabase
        .from('unified_profiles')
        .update({ role: newRole })
        .eq('id', member.id);
      if (profileError) throw profileError;

      setTeamMembers(prev => prev.map(m => (m.id === member.id ? { ...m, role: newRole } : m)));
      toast.success(`${member.full_name || member.email} is now ${newRole}`);
    } catch (error) {
      console.error('Error updating role:', error);
      toast.error('Failed to update role');
    } finally {
      setSavingRoleId(null);
    }
  };

  const handleInputChange = (field, value) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleSave = async () => {
    const isAdminRole = profile?.role?.toLowerCase() === 'admin';
    try {
      setLoading(true);
      const { error } = await supabase
        .from('unified_profiles')
        .update(formData)
        .eq('id', profile.id);

      if (error) throw error;

      // The business name is the store's name — it is what the portals and the
      // store's website show — so renaming it here renames the store too.
      const newName = (formData.business_name || '').trim();
      if (isAdminRole && supermarket?.id && newName && newName !== supermarket.name) {
        const { error: renameError } = await supabase
          .from('supermarkets')
          .update({ name: newName, updated_at: new Date().toISOString() })
          .eq('id', supermarket.id);
        if (renameError) {
          console.error('Error renaming store:', renameError);
          toast.error('Profile saved, but the store name could not be changed');
        } else {
          setSupermarket(prev => ({ ...prev, name: newName }));
        }
      }

      setProfile(formData);
      setEditing(false);
      toast.success('Profile updated successfully!');
      loadProfile(); // Reload to get updated completion percentage
    } catch (error) {
      console.error('Error updating profile:', error);
      toast.error('Failed to update profile');
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = () => {
    setFormData(profile);
    setEditing(false);
  };

  const handleAvatarUpload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      toast.error('Please select an image file');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Image size should be less than 2MB');
      return;
    }

    try {
      setUploadingAvatar(true);
      const base64String = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      const { error: profileError } = await supabase
        .from('unified_profiles')
        .update({ avatar_url: base64String, updated_at: new Date().toISOString() })
        .eq('id', profile.id);
      if (profileError) throw profileError;

      // Keep users.avatar_url in sync — other portals read from there
      await supabase
        .from('users')
        .update({ avatar_url: base64String, updated_at: new Date().toISOString() })
        .eq('id', profile.user_id);

      setProfile(prev => ({ ...prev, avatar_url: base64String }));
      setFormData(prev => ({ ...prev, avatar_url: base64String }));
      toast.success('✅ Profile photo updated!');
    } catch (error) {
      console.error('Error uploading avatar:', error);
      toast.error('Failed to upload profile photo');
    } finally {
      setUploadingAvatar(false);
    }
  };

  // Background image for the whole supermarket — shared across admin, manager,
  // cashier and customer portals for that supermarket (see useSupermarketBranding).
  const handleBackgroundUpload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !supermarket) return;

    if (!file.type.startsWith('image/')) {
      toast.error('Please select an image file');
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      toast.error('Image size should be less than 3MB');
      return;
    }

    try {
      setUploadingBackground(true);
      const base64String = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      const { error } = await supabase
        .from('supermarkets')
        .update({ background_image_url: base64String, updated_at: new Date().toISOString() })
        .eq('id', supermarket.id);
      if (error) throw error;

      setSupermarket(prev => ({ ...prev, background_image_url: base64String }));
      toast.success('✅ Portal background updated for your whole supermarket!');
    } catch (error) {
      console.error('Error uploading background image:', error);
      toast.error('Failed to upload background image');
    } finally {
      setUploadingBackground(false);
    }
  };

  const businessTypeInfo = (value) => BUSINESS_TYPES.find(t => t.value === value) || BUSINESS_TYPES[0];
  const selectedBusinessType = businessTypeInfo(
    pendingBusinessType ?? supermarket?.business_type ?? 'supermarket'
  );

  // Business type drives default behavior across the app (POS job-status
  // for services, wholesale tier pricing, boutique variants, default
  // inventory mode for new products — see AdminAuth.jsx's BUSINESS_TYPES
  // comment). The UPDATE below also fires
  // sync_products_inventory_mode_on_business_type_change_trigger
  // (ADD_PRODUCT_MODE_SYNC_ON_BUSINESS_TYPE_CHANGE.sql), which moves any
  // existing product still sitting on the OLD business type's default
  // inventory_mode onto the NEW one — e.g. switching Supermarket -> Laundry
  // flips old stock-tracked products to services, and switching back flips
  // them back — so the cashier POS (keyed off item.inventoryMode) reflects
  // the new type immediately, not just for products added afterward. A
  // product an owner deliberately set to a non-default mode is left alone.
  const saveBusinessType = async () => {
    if (!supermarket || !pendingBusinessType || pendingBusinessType === supermarket.business_type) {
      setPendingBusinessType(null);
      return;
    }
    setSavingBusinessType(true);
    try {
      const { error } = await supabase
        .from('supermarkets')
        .update({ business_type: pendingBusinessType, updated_at: new Date().toISOString() })
        .eq('id', supermarket.id);
      if (error) throw error;

      setSupermarket(prev => ({ ...prev, business_type: pendingBusinessType }));
      toast.success(`✅ Business type changed to ${businessTypeInfo(pendingBusinessType).label}. Reloading so it applies everywhere...`);
      setPendingBusinessType(null);
      setTimeout(() => window.location.reload(), 1200);
    } catch (error) {
      console.error('Error updating business type:', error);
      toast.error(error.message?.includes('check constraint')
        ? 'That business type is not recognized by the system.'
        : 'Failed to update business type.');
    } finally {
      setSavingBusinessType(false);
    }
  };

  // Location/Address above are a free-text street address — never enough to
  // route a real BodaGoera rider to this store. dropship_checkout requires
  // real GPS coordinates and fails outright ('no delivery location
  // configured') without them (see ADD_SUPERMARKET_PICKUP_GPS_LOCATION.sql).
  // Same getCurrentPosition-then-save flow as SupermarketHub's pickup-
  // location card, surfaced here too since this is where owners actually
  // look when a dropship order fails.
  const setPickupLocation = () => {
    if (!supermarket?.id) return;
    if (!navigator.geolocation) {
      toast.error('Your browser does not support GPS location');
      return;
    }
    setLocatingPickup(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const latitude = pos.coords.latitude;
        const longitude = pos.coords.longitude;
        try {
          const { error } = await supabase
            .from('supermarkets')
            .update({ latitude, longitude, updated_at: new Date().toISOString() })
            .eq('id', supermarket.id);
          if (error) throw error;
          setSupermarket(prev => ({ ...prev, latitude, longitude }));
          toast.success('✅ Pickup location saved — dropship riders can now be matched to this store');
        } catch (error) {
          console.error('Error saving pickup location:', error);
          toast.error(error.message || 'Failed to save pickup location');
        } finally {
          setLocatingPickup(false);
        }
      },
      () => {
        toast.error('Could not get your GPS location — stand at the store and allow location access, then try again');
        setLocatingPickup(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  // One-off, admin-triggered fix for a store that drifted BEFORE
  // sync_products_inventory_mode_on_business_type_change_trigger existed:
  // products left over from an earlier business type (e.g. still tagged
  // 'service_item' and showing as "🧺 Service" in the POS even though the
  // store isn't Laundry anymore) get moved onto the CURRENT business type's
  // default. Scoped to this store only, and only run when the admin asks —
  // see ADD_RESYNC_STORE_PRODUCT_INVENTORY_MODE_RPC.sql.
  const resyncStoreProducts = async () => {
    if (!supermarket?.id) return;
    setResyncingProducts(true);
    try {
      const { data, error } = await supabase.rpc('resync_store_product_inventory_mode', {
        p_supermarket_id: supermarket.id
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'Resync failed');

      toast.success(
        data.updated > 0
          ? `✅ Fixed ${data.updated} product${data.updated === 1 ? '' : 's'} to match ${businessTypeInfo(data.businessType).label}.`
          : `✅ All products already match ${businessTypeInfo(data.businessType).label}.`
      );
    } catch (error) {
      console.error('Error resyncing store products:', error);
      toast.error(error.message || 'Failed to resync products.');
    } finally {
      setResyncingProducts(false);
    }
  };

  // Explicit "what does this business sell" toggle — independent of
  // business_type, since a business can offer products, services, or both
  // (e.g. a boutique that also does tailoring appointments). Turning
  // offers_services on is what unlocks the Bookings tab in AdminPortal and
  // the "bookable" checkbox on service_item products.
  const saveOffers = async (field, value) => {
    if (!supermarket?.id) return;
    setSavingOffers(true);
    try {
      const { error } = await supabase
        .from('supermarkets')
        .update({ [field]: value, updated_at: new Date().toISOString() })
        .eq('id', supermarket.id);
      if (error) throw error;
      setSupermarket((prev) => ({ ...prev, [field]: value }));
    } catch (error) {
      console.error('Error updating offers toggle:', error);
      toast.error('Failed to update.');
    } finally {
      setSavingOffers(false);
    }
  };

  const getPortalLink = () => {
    const role = profile?.role?.toLowerCase();
    const routes = {
      admin: '/admin-portal',
      manager: '/manager-portal',
      cashier: '/employee-portal',
      customer: '/customer-dashboard',
      supplier: '/supplier-portal'
    };
    return routes[role] || '/';
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-purple-50 flex items-center justify-center">
        <div className="animate-spin rounded-full h-16 w-16 border-t-4 border-b-4 border-blue-500"></div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-purple-50 flex items-center justify-center px-4">
        <div className="w-full max-w-md rounded-2xl bg-white p-6 text-center shadow-lg">
          <h1 className="text-xl font-bold text-gray-900">Profile unavailable</h1>
          <p className="mt-2 text-sm text-gray-600">
            {navigator.onLine
              ? 'Sign in to load your profile.'
              : 'This device has no saved profile yet. Reconnect and open your profile once to save it for offline use.'}
          </p>
          <button
            type="button"
            onClick={() => (onClose ? onClose() : navigate('/login'))}
            className="mt-5 rounded-lg bg-blue-700 px-5 py-3 font-semibold text-white hover:bg-blue-800"
          >
            {onClose ? 'Close' : 'Go to sign in'}
          </button>
        </div>
      </div>
    );
  }

  const role = profile.role?.toLowerCase();
  const isAdmin = role === 'admin';
  const isManager = role === 'manager';
  const isCashier = role === 'cashier';
  const isCustomer = role === 'customer';

  return (
    <div className="sk-portal-themed up-root min-h-screen">
      {/* Header with Back Button - Mobile Optimized */}
      <div className="up-header bg-white shadow-sm border-b sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-3 sm:py-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center space-x-2 sm:space-x-4 min-w-0 flex-1">
              <button
                onClick={() => (onClose ? onClose() : navigate(getPortalLink()))}
                className="p-1.5 sm:p-2 hover:bg-gray-100 rounded-lg transition flex-shrink-0"
              >
                <FiX className="h-5 w-5 sm:h-6 sm:w-6 text-gray-600" />
              </button>
              <div className="min-w-0 flex-1">
                <h1 className="text-lg sm:text-2xl font-bold text-gray-900 truncate">My Profile</h1>
                <p className="text-xs sm:text-sm text-gray-500 truncate">
                  {profile.role} • {profile.status}
                </p>
              </div>
            </div>

            <div className="flex items-center space-x-2 flex-shrink-0">
              <div className="up-mode" role="group" aria-label="Colour mode">
                {[['light', FiSun, 'Light'], ['dark', FiMoon, 'Dark']].map(([mode, Icon, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setTheme(mode)}
                    aria-pressed={theme === mode}
                    title={`${label} mode`}
                    className={`up-mode__btn ${theme === mode ? 'is-active' : ''}`}
                  >
                    <Icon className="h-4 w-4" />
                    <span className="hidden md:inline">{label}</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => navigate('/business-local-server')}
                className="up-ghost flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold sm:gap-2 sm:px-3 sm:py-2 sm:text-sm"
              >
                <FiServer className="h-4 w-4" />
                <span>Offline server</span>
              </button>
              {!editing ? (
                <button
                  onClick={() => setEditing(true)}
                  className="flex items-center space-x-1 sm:space-x-2 px-2 sm:px-4 py-1.5 sm:py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition text-sm sm:text-base"
                >
                  <FiEdit2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  <span className="hidden xs:inline">Edit</span>
                  <span className="xs:hidden">✏️</span>
                </button>
              ) : (
                <>
                  <button
                    onClick={handleCancel}
                    className="flex items-center space-x-1 px-2 sm:px-4 py-1.5 sm:py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 transition text-sm sm:text-base"
                  >
                    <FiX className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                    <span className="hidden xs:inline">Cancel</span>
                  </button>
                  <button
                    onClick={handleSave}
                    className="flex items-center space-x-1 px-2 sm:px-4 py-1.5 sm:py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition text-sm sm:text-base"
                  >
                    <FiSave className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                    <span className="hidden xs:inline">Save</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-3 sm:px-4 lg:px-8 py-4 sm:py-8 pb-20 sm:pb-8">
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 sm:gap-6">
          {/* Sidebar - Mobile Horizontal Scroll on Small Devices */}
          <div className="lg:col-span-1">
            <div className="up-card bg-white rounded-xl sm:rounded-2xl shadow-lg p-4 sm:p-6 lg:sticky lg:top-24">
              {/* Avatar - Responsive Size */}
              <div className="text-center mb-4 sm:mb-6">
                <div className="relative inline-block">
                  <div className="up-avatar w-20 h-20 sm:w-24 sm:h-24 rounded-full flex items-center justify-center text-4xl sm:text-5xl overflow-hidden">
                    {profile.avatar_url ? (
                      <img src={profile.avatar_url} alt="Profile" className="w-full h-full object-cover" />
                    ) : (
                      profile.avatar || '👤'
                    )}
                  </div>
                  {editing && (
                    <>
                      <input
                        ref={avatarInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={handleAvatarUpload}
                      />
                      <button
                        type="button"
                        onClick={() => avatarInputRef.current?.click()}
                        disabled={uploadingAvatar}
                        className="absolute bottom-0 right-0 p-1.5 sm:p-2 bg-white rounded-full shadow-lg hover:bg-gray-50 disabled:opacity-50"
                      >
                        {uploadingAvatar ? (
                          <div className="h-3.5 w-3.5 sm:h-4 sm:w-4 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
                        ) : (
                          <FiCamera className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-gray-600" />
                        )}
                      </button>
                    </>
                  )}
                </div>
                <h3 className="mt-3 sm:mt-4 text-lg sm:text-xl font-bold text-gray-900 break-words px-2">{profile.full_name}</h3>
                <p className="text-xs sm:text-sm text-gray-500 break-all px-2">{profile.email}</p>
              </div>

              {/* Profile Completion */}
              <div className="mb-4 sm:mb-6">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs sm:text-sm font-medium text-gray-700">Profile Completion</span>
                  <span className="text-xs sm:text-sm font-bold text-blue-600">{profileCompletion}%</span>
                </div>
                <div className="w-full bg-gray-200 rounded-full h-2">
                  <div
                    className="up-progress-fill h-2 rounded-full transition-all duration-500"
                    style={{ width: `${profileCompletion}%` }}
                  ></div>
                </div>
                {profileCompletion < 100 && (
                  <p className="text-[10px] sm:text-xs text-gray-500 mt-2">
                    Complete your profile to unlock all features!
                  </p>
                )}
              </div>

              {/* Navigation Tabs - Horizontal Scroll on Mobile */}
              <nav className="space-y-1 sm:space-y-2 overflow-x-auto lg:overflow-x-visible">
                <button
                  onClick={() => setActiveTab('basic')}
                  aria-current={activeTab === 'basic' ? 'page' : undefined}
                  className={`up-tab ${activeTab === 'basic' ? 'is-active' : ''}`}
                >
                  <FiUser className="h-4 w-4 sm:h-5 sm:w-5 flex-shrink-0" />
                  <span className="font-medium whitespace-nowrap">Basic Info</span>
                </button>

                {(isManager || isCashier) && (
                  <button
                    onClick={() => setActiveTab('work')}
                    aria-current={activeTab === 'work' ? 'page' : undefined}
                  className={`up-tab ${activeTab === 'work' ? 'is-active' : ''}`}
                  >
                    <FiBriefcase className="h-4 w-4 sm:h-5 sm:w-5 flex-shrink-0" />
                    <span className="font-medium whitespace-nowrap">Work Details</span>
                  </button>
                )}

                {isCustomer && (
                  <button
                    onClick={() => setActiveTab('shopping')}
                    aria-current={activeTab === 'shopping' ? 'page' : undefined}
                  className={`up-tab ${activeTab === 'shopping' ? 'is-active' : ''}`}
                  >
                    <FiShoppingCart className="h-4 w-4 sm:h-5 sm:w-5 flex-shrink-0" />
                    <span className="font-medium whitespace-nowrap">Shopping</span>
                  </button>
                )}

                {isAdmin && (
                  <button
                    onClick={() => setActiveTab('admin')}
                    aria-current={activeTab === 'admin' ? 'page' : undefined}
                  className={`up-tab up-tab--danger ${activeTab === 'admin' ? 'is-active' : ''}`}
                  >
                    <FiShield className="h-4 w-4 sm:h-5 sm:w-5 flex-shrink-0" />
                    <span className="font-medium whitespace-nowrap">Admin Settings</span>
                  </button>
                )}

                <button
                  onClick={() => setActiveTab('preferences')}
                  aria-current={activeTab === 'preferences' ? 'page' : undefined}
                  className={`up-tab ${activeTab === 'preferences' ? 'is-active' : ''}`}
                >
                  <FiSettings className="h-4 w-4 sm:h-5 sm:w-5 flex-shrink-0" />
                  <span className="font-medium whitespace-nowrap">Preferences</span>
                </button>
              </nav>

              {/* Quick Stats - More Compact on Mobile */}
              <div className="mt-4 sm:mt-6 pt-4 sm:pt-6 border-t">
                <div className="space-y-2 sm:space-y-3">
                  <div className="flex items-center justify-between text-xs sm:text-sm">
                    <span className="text-gray-600">Member Since</span>
                    <span className="font-medium text-gray-900 text-right">
                      {new Date(profile.created_at).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
                    </span>
                  </div>
                  {isCustomer && (
                    <>
                      <div className="flex items-center justify-between text-xs sm:text-sm">
                        <span className="text-gray-600">Orders</span>
                        <span className="font-bold text-blue-600">{profile.order_count || 0}</span>
                      </div>
                      <div className="flex items-center justify-between text-xs sm:text-sm">
                        <span className="text-gray-600">Loyalty Points</span>
                        <span className="font-bold text-purple-600">{profile.loyalty_points || 0}</span>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Main Content - Better Mobile Padding */}
          <div className="lg:col-span-3">
            <div className="bg-white rounded-xl sm:rounded-2xl shadow-lg p-4 sm:p-6 md:p-8">
              {/* Basic Info Tab */}
              {activeTab === 'basic' && (
                <div className="space-y-4 sm:space-y-6">
                  <h2 className="text-xl sm:text-2xl font-bold text-gray-900 mb-4 sm:mb-6">Basic Information</h2>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
                    <div>
                      <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                        Full Name *
                      </label>
                      {editing ? (
                        <input
                          type="text"
                          value={formData.full_name || ''}
                          onChange={(e) => handleInputChange('full_name', e.target.value)}
                          className="w-full px-3 sm:px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm sm:text-base"
                        />
                      ) : (
                        <p className="text-gray-900 text-sm sm:text-base break-words">{profile.full_name}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                        Email *
                      </label>
                      <p className="text-gray-900 text-sm sm:text-base break-all">{profile.email}</p>
                      <p className="text-[10px] sm:text-xs text-gray-500 mt-1">Email cannot be changed</p>
                    </div>

                    <div>
                      <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                        Phone
                      </label>
                      {editing ? (
                        <input
                          type="tel"
                          value={formData.phone || ''}
                          onChange={(e) => handleInputChange('phone', e.target.value)}
                          className="w-full px-3 sm:px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm sm:text-base"
                        />
                      ) : (
                        <p className="text-gray-900 text-sm sm:text-base">{profile.phone || 'Not provided'}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                        Location
                      </label>
                      {editing ? (
                        <input
                          type="text"
                          value={formData.location || ''}
                          onChange={(e) => handleInputChange('location', e.target.value)}
                          placeholder="City, Country"
                          className="w-full px-3 sm:px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm sm:text-base"
                        />
                      ) : (
                        <p className="text-gray-900 text-sm sm:text-base">{profile.location || 'Not provided'}</p>
                      )}
                    </div>
                  </div>

                  {/* Bio */}
                  <div>
                    <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                      Bio
                    </label>
                    {editing ? (
                      <textarea
                        value={formData.bio || ''}
                        onChange={(e) => handleInputChange('bio', e.target.value)}
                        rows="4"
                        placeholder="Tell us about yourself..."
                        className="w-full px-3 sm:px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm sm:text-base"
                      />
                    ) : (
                      <p className="text-gray-900 text-sm sm:text-base">{profile.bio || 'No bio provided'}</p>
                    )}
                  </div>

                  {/* Avatar Selection - Grid Optimized for Small Screens */}
                  {editing && (
                    <div>
                      <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                        Choose Avatar
                      </label>
                      <div className="grid grid-cols-6 sm:grid-cols-8 gap-1.5 sm:gap-2">
                        {emojiAvatars.map((emoji, index) => (
                          <button
                            key={index}
                            onClick={() => handleInputChange('avatar', emoji)}
                            className={`p-2 sm:p-3 text-xl sm:text-2xl rounded-lg border-2 transition ${
                              formData.avatar === emoji
                                ? 'border-blue-500 bg-blue-50'
                                : 'border-gray-200 hover:border-blue-300'
                            }`}
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Work Details Tab (Manager/Cashier) */}
              {activeTab === 'work' && (isManager || isCashier) && (
                <div className="space-y-4 sm:space-y-6">
                  <h2 className="text-xl sm:text-2xl font-bold text-gray-900 mb-4 sm:mb-6">Work Details</h2>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
                    <div>
                      <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                        Employee ID
                      </label>
                      {editing ? (
                        <input
                          type="text"
                          value={formData.employee_id || ''}
                          onChange={(e) => handleInputChange('employee_id', e.target.value)}
                          className="w-full px-3 sm:px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm sm:text-base"
                        />
                      ) : (
                        <p className="text-gray-900 text-sm sm:text-base">{profile.employee_id || 'Not assigned'}</p>
                      )}
                    </div>

                    {isManager && (
                      <>
                        <div>
                          <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                            Department
                          </label>
                          {editing ? (
                            <input
                              type="text"
                              value={formData.department || ''}
                              onChange={(e) => handleInputChange('department', e.target.value)}
                              className="w-full px-3 sm:px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm sm:text-base"
                            />
                          ) : (
                            <p className="text-gray-900 text-sm sm:text-base">{profile.department || 'Not specified'}</p>
                          )}
                        </div>

                        <div>
                          <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                            Manager Level
                          </label>
                          {editing ? (
                            <select
                              value={formData.manager_level || ''}
                              onChange={(e) => handleInputChange('manager_level', e.target.value)}
                              className="w-full px-3 sm:px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm sm:text-base"
                            >
                              <option value="">Select Level</option>
                              <option value="Junior">Junior Manager</option>
                              <option value="Senior">Senior Manager</option>
                              <option value="Lead">Lead Manager</option>
                              <option value="Assistant">Assistant Manager</option>
                            </select>
                          ) : (
                            <p className="text-gray-900 text-sm sm:text-base">{profile.manager_level || 'Not specified'}</p>
                          )}
                        </div>

                        <div>
                          <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                            Team Size
                          </label>
                          {editing ? (
                            <input
                              type="number"
                              value={formData.team_size || ''}
                              onChange={(e) => handleInputChange('team_size', e.target.value)}
                              className="w-full px-3 sm:px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm sm:text-base"
                            />
                          ) : (
                            <p className="text-gray-900 text-sm sm:text-base">{profile.team_size || 0} members</p>
                          )}
                        </div>
                      </>
                    )}

                    {isCashier && (
                      <>
                        <div>
                          <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                            Shift
                          </label>
                          {editing ? (
                            <select
                              value={formData.shift || ''}
                              onChange={(e) => handleInputChange('shift', e.target.value)}
                              className="w-full px-3 sm:px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm sm:text-base"
                            >
                              <option value="">Select Shift</option>
                              <option value="Morning (6AM-2PM)">Morning (6AM-2PM)</option>
                              <option value="Afternoon (2PM-10PM)">Afternoon (2PM-10PM)</option>
                              <option value="Night (10PM-6AM)">Night (10PM-6AM)</option>
                            </select>
                          ) : (
                            <p className="text-gray-900 text-sm sm:text-base">{profile.shift || 'Not assigned'}</p>
                          )}
                        </div>

                        <div>
                          <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                            Register Number
                          </label>
                          {editing ? (
                            <input
                              type="text"
                              value={formData.register_number || ''}
                              onChange={(e) => handleInputChange('register_number', e.target.value)}
                              className="w-full px-3 sm:px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm sm:text-base"
                            />
                          ) : (
                            <p className="text-gray-900 text-sm sm:text-base">{profile.register_number || 'Not assigned'}</p>
                          )}
                        </div>
                      </>
                    )}

                    <div>
                      <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                        Hire Date
                      </label>
                      {editing ? (
                        <input
                          type="date"
                          value={formData.hire_date ? new Date(formData.hire_date).toISOString().split('T')[0] : ''}
                          onChange={(e) => handleInputChange('hire_date', e.target.value)}
                          className="w-full px-3 sm:px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm sm:text-base"
                        />
                      ) : (
                        <p className="text-gray-900 text-sm sm:text-base">
                          {profile.hire_date ? new Date(profile.hire_date).toLocaleDateString() : 'Not specified'}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Customer Shopping Tab */}
              {activeTab === 'shopping' && isCustomer && (
                <div className="space-y-4 sm:space-y-6">
                  <h2 className="text-xl sm:text-2xl font-bold text-gray-900 mb-4 sm:mb-6">Shopping Profile</h2>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 mb-4 sm:mb-6">
                    <div className="bg-gradient-to-br from-blue-50 to-blue-100 p-3 sm:p-4 rounded-xl">
                      <div className="flex items-center justify-between mb-2">
                        <FiShoppingCart className="h-5 w-5 sm:h-6 sm:w-6 text-blue-600" />
                        <span className="text-xl sm:text-2xl font-bold text-blue-600">{profile.order_count || 0}</span>
                      </div>
                      <p className="text-sm text-gray-700">Total Orders</p>
                    </div>

                    <div className="bg-gradient-to-br from-purple-50 to-purple-100 p-4 rounded-xl">
                      <div className="flex items-center justify-between mb-2">
                        <FiStar className="h-6 w-6 text-purple-600" />
                        <span className="text-2xl font-bold text-purple-600">{profile.loyalty_points || 0}</span>
                      </div>
                      <p className="text-sm text-gray-700">Loyalty Points</p>
                    </div>

                    <div className="bg-gradient-to-br from-amber-50 to-amber-100 p-4 rounded-xl">
                      <div className="flex items-center justify-between mb-2">
                        <FiAward className="h-6 w-6 text-amber-600" />
                        <span className="text-xs font-bold text-amber-600 uppercase">{profile.membership_tier || 'Standard'}</span>
                      </div>
                      <p className="text-sm text-gray-700">Membership Tier</p>
                    </div>
                  </div>

                  <div>
                    <h3 className="text-lg font-semibold text-gray-900 mb-3">Delivery Addresses</h3>
                    <div className="space-y-2">
                      {profile.delivery_addresses && Array.isArray(profile.delivery_addresses) && profile.delivery_addresses.length > 0 ? (
                        profile.delivery_addresses.map((address, index) => (
                          <div key={index} className="p-4 border border-gray-200 rounded-lg">
                            <p className="text-gray-900">{address}</p>
                          </div>
                        ))
                      ) : (
                        <p className="text-gray-500 text-sm">No delivery addresses added yet</p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Admin Settings Tab */}
              {activeTab === 'admin' && isAdmin && (
                <div className="space-y-6">
                  <h2 className="text-2xl font-bold text-gray-900 mb-6">Admin Settings</h2>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        Business Name
                      </label>
                      {editing ? (
                        <input
                          type="text"
                          value={formData.business_name || ''}
                          onChange={(e) => handleInputChange('business_name', e.target.value)}
                          className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        />
                      ) : (
                        <p className="text-gray-900">{profile.business_name || 'Not provided'}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        Business License
                      </label>
                      {editing ? (
                        <input
                          type="text"
                          value={formData.business_license || ''}
                          onChange={(e) => handleInputChange('business_license', e.target.value)}
                          className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        />
                      ) : (
                        <p className="text-gray-900">{profile.business_license || 'Not provided'}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        Tax Number
                      </label>
                      {editing ? (
                        <input
                          type="text"
                          value={formData.tax_number || ''}
                          onChange={(e) => handleInputChange('tax_number', e.target.value)}
                          className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        />
                      ) : (
                        <p className="text-gray-900">{profile.tax_number || 'Not provided'}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        Admin Level
                      </label>
                      <p className="text-gray-900">{profile.admin_level || 'Admin'}</p>
                    </div>
                  </div>

                  {noStore && !supermarket && (
                    <div className="bg-amber-50 border border-amber-300 rounded-lg p-4">
                      <h4 className="font-semibold text-amber-900 mb-1">Set up your store</h4>
                      <p className="text-sm text-amber-800 mb-3">
                        Your admin account isn't linked to a store yet, so there is no store name, website or team to manage. Create it once and everything here switches on.
                      </p>
                      <button
                        type="button"
                        onClick={() => navigate('/admin-setup')}
                        className="px-4 py-2 rounded-lg bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700"
                      >
                        Create my store
                      </button>
                    </div>
                  )}

                  {supermarket && (
                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                      <div className="flex items-center justify-between mb-3">
                        <h4 className="font-semibold text-blue-900">Your Supermarket</h4>
                        <span className={`text-xs font-semibold px-2 py-1 rounded-full ${supermarket.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-600'}`}>
                          {supermarket.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                        <div>
                          <p className="text-gray-500">Name</p>
                          <p className="text-gray-900 font-medium">{supermarket.name}</p>
                        </div>
                        <div>
                          <p className="text-gray-500">Phone</p>
                          <p className="text-gray-900 font-medium">{supermarket.phone || 'Not provided'}</p>
                        </div>
                        <div>
                          <p className="text-gray-500">Location</p>
                          <p className="text-gray-900 font-medium">{supermarket.location || 'Not provided'}</p>
                        </div>
                        <div>
                          <p className="text-gray-500">Address</p>
                          <p className="text-gray-900 font-medium">{supermarket.address || 'Not provided'}</p>
                        </div>
                      </div>
                      <p className="text-xs text-blue-700 mt-3">
                        Auto-attached from the supermarket created for your account — Business Name above is filled in from this automatically.
                      </p>

                      <div className={`mt-3 pt-3 border-t border-blue-200 flex items-center justify-between gap-3 flex-wrap`}>
                        <div>
                          <p className="text-sm font-medium text-gray-900">📍 Delivery pickup location</p>
                          {supermarket.latitude != null && supermarket.longitude != null ? (
                            <p className="text-xs text-gray-500">{Number(supermarket.latitude).toFixed(5)}, {Number(supermarket.longitude).toFixed(5)} — riders are matched from here</p>
                          ) : (
                            <p className="text-xs text-amber-700">Not set — the Location/Address above are just text, dropship orders can't route a rider here yet</p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={setPickupLocation}
                          disabled={locatingPickup}
                          className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-50 ${
                            supermarket.latitude != null ? 'bg-white border border-blue-300 text-blue-700 hover:bg-blue-100' : 'bg-amber-500 text-white hover:bg-amber-600'
                          }`}
                        >
                          {locatingPickup ? 'Getting GPS…' : supermarket.latitude != null ? 'Update location' : 'Set my current location'}
                        </button>
                      </div>

                      <div className="mt-4 pt-4 border-t border-blue-200">
                        <p className="text-sm font-medium text-blue-900 mb-2">Business Type</p>
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={pendingBusinessType ?? supermarket.business_type ?? 'supermarket'}
                            onChange={(e) => setPendingBusinessType(e.target.value)}
                            disabled={savingBusinessType}
                            className="px-3 py-2 border border-blue-300 rounded-lg bg-white text-sm text-gray-900"
                          >
                            {BUSINESS_TYPES.map(t => (
                              <option key={t.value} value={t.value}>{t.emoji} {t.label}</option>
                            ))}
                          </select>
                          {pendingBusinessType && pendingBusinessType !== supermarket.business_type && (
                            <>
                              <button
                                type="button"
                                onClick={saveBusinessType}
                                disabled={savingBusinessType}
                                className="text-sm px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition disabled:opacity-50"
                              >
                                {savingBusinessType ? 'Saving...' : 'Save change'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingBusinessType(null)}
                                disabled={savingBusinessType}
                                className="text-sm px-3 py-1.5 text-blue-700 hover:bg-blue-100 rounded-lg transition"
                              >
                                Cancel
                              </button>
                            </>
                          )}
                        </div>
                        <div className="mt-3 rounded-lg border border-blue-200 bg-white px-3 py-3" aria-live="polite">
                          <p className="text-sm font-semibold text-blue-900">
                            {selectedBusinessType.emoji} {selectedBusinessType.label} setup
                          </p>
                          <p className="mt-2 text-xs text-gray-700">
                            <span className="font-semibold">New items: </span>
                            {selectedBusinessType.settingDetails.itemDefault}
                          </p>
                          <p className="mt-1 text-xs text-gray-700">
                            <span className="font-semibold">Business-specific tools: </span>
                            {selectedBusinessType.settingDetails.tools}
                          </p>
                        </div>
                        {pendingBusinessType && pendingBusinessType !== supermarket.business_type && (
                          <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2">
                            Business type change: Switching to <strong>{selectedBusinessType.label}</strong> changes the default for new {selectedBusinessType.itemsLabel}: {selectedBusinessType.settingDetails.itemDefault} Existing items still using the current type's default inventory mode will be updated to match. Items set to a custom mode and past sales are unchanged. The app will reload after saving.
                          </p>
                        )}
                        <div className="mt-3 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={resyncStoreProducts}
                            disabled={resyncingProducts || !supermarket?.id}
                            className="text-xs px-3 py-1.5 border border-blue-300 text-blue-700 rounded-lg hover:bg-blue-100 transition disabled:opacity-50"
                          >
                            {resyncingProducts ? 'Fixing…' : `Fix products stuck on an old business type now`}
                          </button>
                          <span className="text-xs text-gray-500">
                            Use this if the POS still shows old products as "Service" (or vice versa) from before a past business type change.
                          </span>
                        </div>
                      </div>

                      <div className="mt-4 pt-4 border-t border-blue-200">
                        <p className="text-sm font-medium text-blue-900 mb-2">What does this business offer?</p>
                        <div className="flex flex-wrap gap-4">
                          <label className="flex items-center gap-2 text-sm text-gray-700">
                            <input
                              type="checkbox"
                              checked={!!supermarket.offers_products}
                              disabled={savingOffers}
                              onChange={(e) => saveOffers('offers_products', e.target.checked)}
                            />
                            📦 Products (inventory / listings)
                          </label>
                          <label className="flex items-center gap-2 text-sm text-gray-700">
                            <input
                              type="checkbox"
                              checked={!!supermarket.offers_services}
                              disabled={savingOffers}
                              onChange={(e) => saveOffers('offers_services', e.target.checked)}
                            />
                            📅 Services (customers book a time slot)
                          </label>
                        </div>
                        {supermarket.offers_services && (
                          <p className="text-xs text-gray-500 mt-2">
                            Bookable services now show up under the "Bookings" tab in your admin portal — mark a service_item
                            product as "bookable" there and set its available hours to start taking appointments.
                          </p>
                        )}
                      </div>

                      <div className="mt-4 pt-4 border-t border-blue-200">
                        <p className="text-sm font-medium text-blue-900 mb-2">Portal Background Image</p>
                        <div className="flex items-center gap-4">
                          <div className="w-24 h-16 rounded-lg border border-blue-200 bg-white overflow-hidden flex items-center justify-center flex-shrink-0">
                            {supermarket.background_image_url ? (
                              <img src={supermarket.background_image_url} alt="Portal background" className="w-full h-full object-cover" />
                            ) : (
                              <span className="text-xs text-gray-400">None set</span>
                            )}
                          </div>
                          <div>
                            <input
                              ref={backgroundInputRef}
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={handleBackgroundUpload}
                            />
                            <button
                              type="button"
                              onClick={() => backgroundInputRef.current?.click()}
                              disabled={uploadingBackground}
                              className="text-sm px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition disabled:opacity-50"
                            >
                              {uploadingBackground ? 'Uploading...' : supermarket.background_image_url ? 'Change image' : 'Upload image'}
                            </button>
                            <p className="text-xs text-blue-700 mt-1">Shown across every portal for your supermarket — admin, manager, cashier and customer.</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="bg-red-50 border border-red-200 rounded-lg p-4">
                    <div className="flex items-start space-x-3">
                      <FiShield className="h-5 w-5 text-red-600 mt-0.5" />
                      <div>
                        <h4 className="font-semibold text-red-900 mb-1">Admin Privileges</h4>
                        <p className="text-sm text-red-700">
                          You have authority over every role in your supermarket, from customer up through cashier and manager.
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Role Access Management */}
                  <div className="border-t pt-6">
                    <div className="flex items-center justify-between mb-4">
                      <h3 className="text-lg font-semibold text-gray-900">Team &amp; Role Access</h3>
                      <span className="text-xs text-gray-500">{teamMembers.length} people in your supermarket</span>
                    </div>

                    {loadingTeam ? (
                      <div className="flex items-center justify-center py-8">
                        <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-blue-500"></div>
                      </div>
                    ) : teamMembers.length === 0 ? (
                      <p className="text-sm text-gray-500">No managers, cashiers, or customers found yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {teamMembers.map((member) => (
                          <div
                            key={member.id}
                            className="flex items-center justify-between p-3 border border-gray-200 rounded-lg"
                          >
                            <div className="flex items-center space-x-3 min-w-0">
                              <div className="w-9 h-9 flex-shrink-0 bg-gray-100 rounded-full flex items-center justify-center text-lg">
                                {member.avatar || '👤'}
                              </div>
                              <div className="min-w-0">
                                <p className="font-medium text-gray-900 truncate">{member.full_name || 'Unnamed'}</p>
                                <p className="text-xs text-gray-500 truncate">{member.email}</p>
                              </div>
                            </div>

                            <div className="flex items-center space-x-3 flex-shrink-0">
                              <span className={`text-xs font-semibold px-2 py-1 rounded-full capitalize ${ROLE_BADGE_STYLES[member.role] || 'bg-gray-100 text-gray-700'}`}>
                                {member.role}
                              </span>
                              <select
                                value={member.role}
                                disabled={savingRoleId === member.id}
                                onChange={(e) => handleRoleChange(member, e.target.value)}
                                className="text-sm border border-gray-300 rounded-lg px-2 py-1.5 focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-50"
                              >
                                {ASSIGNABLE_ROLES.map((r) => (
                                  <option key={r} value={r}>{r.charAt(0).toUpperCase() + r.slice(1)}</option>
                                ))}
                              </select>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Preferences Tab */}
              {activeTab === 'preferences' && (
                <div className="space-y-6">
                  <h2 className="text-2xl font-bold text-gray-900 mb-6">Preferences</h2>

                  <div>
                    <h3 className="up-eyebrow mb-3">Appearance</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {[
                        ['light', 'Classic Ivory', 'Warm paper, ink-indigo and brass. Easy on the eyes by day.', FiSun],
                        ['dark', 'Evening Green', 'Deep green and gold. Calm in low light and on OLED screens.', FiMoon]
                      ].map(([mode, title, blurb, Icon]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setTheme(mode)}
                          aria-pressed={theme === mode}
                          className={`up-theme-card up-theme-card--${mode} ${theme === mode ? 'is-active' : ''}`}
                        >
                          <span className="up-theme-card__swatch" aria-hidden="true">
                            <i /><i /><i />
                          </span>
                          <span className="up-theme-card__body">
                            <span className="up-theme-card__title"><Icon className="h-4 w-4" /> {title}</span>
                            <span className="up-theme-card__blurb">{blurb}</span>
                          </span>
                          {theme === mode && <FiCheckCircle className="up-theme-card__tick h-5 w-5" />}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                      <div>
                        <h4 className="font-medium text-gray-900">Email Notifications</h4>
                        <p className="text-sm text-gray-500">Receive updates via email</p>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input type="checkbox" className="sr-only peer" defaultChecked />
                        <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-blue-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
                      </label>
                    </div>

                    <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                      <div>
                        <h4 className="font-medium text-gray-900">SMS Notifications</h4>
                        <p className="text-sm text-gray-500">Receive updates via SMS</p>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input type="checkbox" className="sr-only peer" />
                        <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-blue-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
                      </label>
                    </div>

                    <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                      <div>
                        <h4 className="font-medium text-gray-900">Marketing Communications</h4>
                        <p className="text-sm text-gray-500">Receive promotional offers</p>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input type="checkbox" className="sr-only peer" />
                        <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-blue-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
                      </label>
                    </div>
                  </div>

                  <section className="rounded-xl border border-cyan-200 bg-cyan-50 p-5">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-start gap-3">
                        <FiServer className="mt-1 h-5 w-5 shrink-0 text-cyan-800" />
                        <div>
                          <h3 className="font-semibold text-gray-900">Optional offline business server</h3>
                          <p className="mt-1 max-w-2xl text-sm leading-5 text-gray-600">Owners can set up a local server for their business, create pairing codes, and manage cloud sync.</p>
                        </div>
                      </div>
                      <button type="button" onClick={() => navigate('/business-local-server?returnTo=%2Fprofile')} className="shrink-0 rounded-lg bg-cyan-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-cyan-800">
                        Open server settings
                      </button>
                    </div>
                  </section>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default UnifiedProfilePage;

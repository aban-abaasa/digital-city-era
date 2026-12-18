import React, { createContext, useContext, useState, useEffect } from 'react';
import { mockService } from '../services/mockData';
import { auth, supabaseConfig } from '../services/supabase';
import { clearLocalStaffSession, getLocalStaffSession } from '../services/localBusinessStaffService';

const AuthContext = createContext({});

export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [customer, setCustomer] = useState(null);
  const [loading, setLoading] = useState(true);

  const normalizeUser = (currentUser) => {
    if (!currentUser) return null;

    return {
      ...currentUser,
      name: currentUser.name || currentUser.full_name || 'Customer',
      full_name: currentUser.full_name || currentUser.name || 'Customer',
      phone: currentUser.phone || '',
      role: currentUser.role || 'customer'
    };
  };

  useEffect(() => {
    // Check for existing user session on mount
    const checkUser = async () => {
      try {
        if (supabaseConfig.localBusinessServer) {
          const localSession = getLocalStaffSession();
          const localUser = normalizeUser(localSession?.user || null);
          setUser(localUser);
          setCustomer(localUser);
          return;
        }

        // Add timeout to prevent hanging
        const timeoutPromise = new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Auth check timeout')), 3000)
        );
        
        const identity = await Promise.race([
          auth.getCurrentIdentity(),
          timeoutPromise
        ]);
        // Keep the demo/localStorage fallback for unauthenticated demo builds,
        // but use the shared Supabase identity/profile promise whenever a real
        // session exists. This prevents every provider/guard from repeating
        // the same Auth and users-table reads.
        const currentUser = identity?.authUser
          ? (identity.profile || identity.authUser)
          : await mockService.getCurrentUser();
        const normalizedUser = normalizeUser(currentUser);
        setUser(normalizedUser);
        setCustomer(normalizedUser);
      } catch (error) {
        console.log('No active session:', error?.message || error);
      } finally {
        setLoading(false);
      }
    };
    checkUser();

    if (supabaseConfig.localBusinessServer) return undefined;
    const { data: listener } = auth.onAuthStateChange((event) => {
      if (!['SIGNED_IN', 'SIGNED_OUT', 'USER_UPDATED', 'TOKEN_REFRESHED'].includes(event)) return;
      // Supabase documents keeping auth callbacks synchronous. Defer the
      // profile read until after the auth event has finished propagating.
      window.setTimeout(() => {
        checkUser();
      }, 0);
    });
    return () => listener?.subscription?.unsubscribe?.();
  }, []);

  // Simplified demo authentication functions
  const login = async (identifier) => {
    try {
      const result = await mockService.login(identifier);
      if (result.success) {
        const normalizedUser = normalizeUser(result.user);
        setUser(normalizedUser);
        setCustomer(normalizedUser);
        return normalizedUser;
      }
    } catch (error) {
      console.log('Login error:', error);
      throw error;
    }
  };

  const logout = async () => {
    if (supabaseConfig.localBusinessServer) {
      clearLocalStaffSession();
      setUser(null);
      setCustomer(null);
      return;
    }
    try {
      await mockService.logout();
      setUser(null);
      setCustomer(null);
    } catch (error) {
      console.log('Logout error:', error);
    }
  };

  // Simple helper functions
  const isAuthenticated = () => !!user;
  const userType = user?.role || null;

  const value = {
    user,
    customer,
    login,
    logout,
    loading,
    isAuthenticated,
    userType
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

export default AuthContext;

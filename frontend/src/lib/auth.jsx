import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import i18n, { ensureLanguageResources } from '../i18n';
import api from './api';
import { clearCatalogCache } from './catalog';
import { clearGroupsCache } from './groups';
import { clearSavedCache } from './saved';
import { usePreferences } from './preferences';

const AuthContext = createContext(null);
let meInFlight = null;

function fetchCurrentUserCoalesced() {
  if (!meInFlight) {
    meInFlight = api.get('/auth/me').finally(() => {
      meInFlight = null;
    });
  }
  return meInFlight;
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const userRef = useRef(null);
  useEffect(() => { userRef.current = user; }, [user]);
  const { lang, applyLocalLang, registerRemoteSync } = usePreferences();

  const applyServerLanguage = useCallback((u) => {
    const saved = u?.preferences?.preferredLanguage;
    if (saved) applyLocalLang(saved);
    return u;
  }, [applyLocalLang]);

  const applyLoginLanguage = useCallback((u) => {
    const saved = u?.preferences?.preferredLanguage;
    if (saved && saved !== 'en') {
      applyLocalLang(saved);
    } else if (lang && lang !== 'en') {
      api.put('/auth/me', { preferences: { preferredLanguage: lang } })
        .then((updated) => { if (updated?._id) setUser(updated); })
        .catch(() => {});
      return u ? { ...u, preferences: { ...(u.preferences || {}), preferredLanguage: lang } } : u;
    } else if (saved) {
      applyLocalLang(saved);
    }
    return u;
  }, [applyLocalLang, lang]);

  const refresh = useCallback(async () => {
    meInFlight = null;
    try {
      const u = await fetchCurrentUserCoalesced();
      applyServerLanguage(u);
      setUser(u);
      return u;
    } catch {
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, [applyServerLanguage]);

  const updateUser = useCallback((u) => {
    if (u && typeof u === 'object') {
      applyServerLanguage(u);
      setUser(u);
    }
    return u;
  }, [applyServerLanguage]);

  useEffect(() => {
    let ignore = false;
    fetchCurrentUserCoalesced()
      .then((u) => {
        if (!ignore) {
          applyServerLanguage(u);
          setUser(u);
        }
      })
      .catch(() => { if (!ignore) setUser(null); })
      .finally(() => { if (!ignore) setLoading(false); });
    const onRecovered = () => {
      if (!ignore && !userRef.current) {
        refresh();
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('travex:server-recovered', onRecovered);
    }
    return () => {
      ignore = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('travex:server-recovered', onRecovered);
      }
    };
  }, [applyServerLanguage, refresh]);

  useEffect(() => {
    if (!user?._id) {
      registerRemoteSync(null);
      return undefined;
    }
    registerRemoteSync(async (nextLang) => {
      try {
        const updated = await api.put('/auth/me', {
          preferences: { preferredLanguage: nextLang },
        });
        if (updated?._id) setUser(updated);
      } catch {
        await ensureLanguageResources(i18n, nextLang).catch(() => {});
        toast.error(i18n.t('notifications.languageSyncFailed', { ns: 'common', lng: nextLang }));
      }
    });
    return () => registerRemoteSync(null);
  }, [user?._id, registerRemoteSync]);

  const value = useMemo(() => ({
    user,
    loading,
    refresh,
    updateUser,
    login: async (identifier, password) => {
      clearGroupsCache();
      clearCatalogCache();
      clearSavedCache();
      const u = await api.post('/auth/login', { identifier, password });
      const resolved = applyLoginLanguage(u);
      setUser(resolved);
      return resolved;
    },
    loginWithPhoneOtp: async (phone, otp) => {
      clearGroupsCache();
      clearCatalogCache();
      clearSavedCache();
      const u = await api.post('/auth/login/phone/verify-otp', { phone, otp });
      const resolved = applyLoginLanguage(u);
      setUser(resolved);
      return resolved;
    },
    loginWithEmailOtp: async (email, otp) => {
      clearGroupsCache();
      clearCatalogCache();
      clearSavedCache();
      const u = await api.post('/auth/login/email/verify-otp', { email, otp });
      const resolved = applyLoginLanguage(u);
      setUser(resolved);
      return resolved;
    },
    loginWithGoogle: async (tokenOrPayload, role, preferredLanguage, approvalToken) => {
      clearGroupsCache();
      clearCatalogCache();
      clearSavedCache();
      const tokenBody = typeof tokenOrPayload === 'string'
        ? { credential: tokenOrPayload }
        : {
          ...(tokenOrPayload?.credential ? { credential: tokenOrPayload.credential } : {}),
          ...(tokenOrPayload?.accessToken ? { accessToken: tokenOrPayload.accessToken } : {}),
        };
      const u = await api.post('/auth/google', {
        ...tokenBody,
        role,
        preferredLanguage: preferredLanguage || lang,
        ...(approvalToken ? { approvalToken } : {}),
      });
      const resolved = applyLoginLanguage(u);
      setUser(resolved);
      return resolved;
    },
    register: async (data) => {
      clearGroupsCache();
      clearCatalogCache();
      clearSavedCache();
      const payload = {
        ...data,
        preferences: {
          ...(data?.preferences || {}),
          preferredLanguage: data?.preferences?.preferredLanguage || data?.preferredLanguage || lang,
        },
      };
      const u = await api.post('/auth/register', payload);
      applyServerLanguage(u);
      setUser(u);
      return u;
    },
    logout: async () => {
      try {
        await api.post('/auth/logout');
      } finally {
        clearGroupsCache();
        clearCatalogCache();
        clearSavedCache();
        setUser(null);
        try {
          window.google?.accounts?.id?.disableAutoSelect?.();
          window.google?.accounts?.id?.cancel?.();
          window.navigator?.credentials?.preventSilentAccess?.().catch?.(() => { });
          document.cookie = 'g_state=; Max-Age=0; path=/';
        } catch {
          // Ignore browser credential suppression errors
        }
      }
    },
    logoutAll: async () => {
      try {
        await api.post('/auth/logout-all');
      } finally {
        clearGroupsCache();
        clearCatalogCache();
        clearSavedCache();
        setUser(null);
        try {
          window.google?.accounts?.id?.disableAutoSelect?.();
          window.google?.accounts?.id?.cancel?.();
          window.navigator?.credentials?.preventSilentAccess?.().catch?.(() => { });
          document.cookie = 'g_state=; Max-Age=0; path=/';
        } catch {
          // Ignore browser credential suppression errors
        }
      }
    },
  }), [user, loading, refresh, updateUser, applyServerLanguage, applyLoginLanguage, lang]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

// eslint-disable-next-line react-refresh/only-export-components
export { homeFor } from './authHelpers';

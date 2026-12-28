/* Saved trips for signed-in travellers, backed by /api/saved. Guests are sent to log in (and
   come back here); organiser and admin accounts are told saving is for traveller accounts. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import api from './api';
import { useAuth } from './auth';

let savedCache = null;
let savedExpiresAt = 0;
let savedInFlight = null;

export function clearSavedCache() {
  savedCache = null;
  savedExpiresAt = 0;
  savedInFlight = null;
}

export function getSavedTrips({ force = false } = {}) {
  const now = Date.now();
  if (!force && savedCache && savedExpiresAt > now) {
    return Promise.resolve(savedCache);
  }
  if (!force && savedInFlight) {
    return savedInFlight;
  }
  const p = api.get('/saved')
    .then((data) => {
      savedCache = data;
      savedExpiresAt = Date.now() + 8000;
      return data;
    })
    .finally(() => {
      savedInFlight = null;
    });
  savedInFlight = p;
  return p;
}

export function useSavedTrips() {
  const { t } = useTranslation('common');
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const locationRef = useRef('');
  useEffect(() => {
    locationRef.current = `${location.pathname}${location.search}`;
  }, [location.pathname, location.search]);

  const userId = user?._id ? String(user._id) : '';
  const traveller = user?.role === 'traveler';
  const [savedState, setSavedState] = useState(() => ({ userId: '', slugs: new Set() }));

  useEffect(() => {
    if (!traveller || !userId) return undefined;
    let live = true;
    const load = () => getSavedTrips().then((d) => {
      if (live) setSavedState({ userId, slugs: new Set(d.slugs || []) });
    }).catch(() => { });
    load();
    window.addEventListener('travex:server-recovered', load);
    return () => {
      live = false;
      window.removeEventListener('travex:server-recovered', load);
    };
  }, [traveller, userId]);

  const activeSlugs = useMemo(
    () => (traveller && savedState.userId === userId ? savedState.slugs : new Set()),
    [traveller, savedState, userId],
  );
  const slugsRef = useRef(activeSlugs);
  useEffect(() => { slugsRef.current = activeSlugs; }, [activeSlugs]);

  const toggle = useCallback(async (trip) => {
    if (!user) {
      toast(t('saved.loginToSave'), { icon: '♡' });
      navigate(`/login?next=${encodeURIComponent(locationRef.current || '/')}`);
      return;
    }
    if (!traveller) { toast.error(t('saved.travellersOnly')); return; }
    const slug = trip.slug;
    const on = slugsRef.current.has(slug);
    setSavedState((prev) => {
      const base = prev.userId === userId ? prev.slugs : new Set();
      const next = new Set(base);
      if (on) next.delete(slug); else next.add(slug);
      return { userId, slugs: next };
    });
    try {
      clearSavedCache();
      if (on) await api.delete(`/saved/${slug}`);
      else await api.put(`/saved/${slug}`);
      toast.success(on ? t('saved.removed') : t('saved.savedFound'));
    } catch (e) {
      setSavedState((prev) => {
        const base = prev.userId === userId ? prev.slugs : new Set();
        const reverted = new Set(base);
        if (on) reverted.add(slug); else reverted.delete(slug);
        return { userId, slugs: reverted };
      });
      toast.error(e.message);
    }
  }, [user, traveller, userId, navigate, t]);

  // Outside a traveller session nothing counts as saved (no stale state after logout).
  return useMemo(() => ({
    has: (slug) => traveller && activeSlugs.has(slug),
    toggle,
    count: traveller ? activeSlugs.size : 0,
  }), [activeSlugs, toggle, traveller]);
}

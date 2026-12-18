import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import i18n, { LANG_STORAGE_KEY, LANGUAGES, SUPPORTED_LANGS, getInitialLang, getLanguageMeta, normalizeLang } from '../i18n';
import { setFormatLanguage } from './format';

const PreferencesContext = createContext(null);

/* Synchronizes active i18next namespace resources, Intl locale formatters, <html lang>,
   localStorage guest persistence, and optional authenticated profile sync callback. */
export function PreferencesProvider({ children }) {
  const [lang, setLangState] = useState(() => {
    const initial = getInitialLang();
    setFormatLanguage(initial);
    return initial;
  });
  const [activeDomLang, setActiveDomLang] = useState(() => (
    i18n.hasResourceBundle(getInitialLang(), 'common') ? getInitialLang() : 'en'
  ));
  const langRef = useRef(lang);
  const remoteSyncRef = useRef(null);

  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  const registerRemoteSync = useCallback((fn) => {
    remoteSyncRef.current = typeof fn === 'function' ? fn : null;
  }, []);

  const persistLocalStorage = useCallback((code) => {
    try {
      window.localStorage?.setItem(LANG_STORAGE_KEY, code);
      window.localStorage?.removeItem('travex_theme');
    } catch { /* ignore */ }
  }, []);

  const applyLocalLang = useCallback((nextRaw) => {
    const normalized = normalizeLang(nextRaw);
    langRef.current = normalized;
    setFormatLanguage(normalized);
    persistLocalStorage(normalized);
    setLangState(normalized);
    return normalized;
  }, [persistLocalStorage]);

  const setLang = useCallback((next, { syncRemote = true } = {}) => {
    const prev = langRef.current;
    const normalized = normalizeLang(typeof next === 'function' ? next(prev) : next);
    langRef.current = normalized;
    setFormatLanguage(normalized);
    persistLocalStorage(normalized);
    setLangState(normalized);
    if (syncRemote && normalized !== prev && remoteSyncRef.current) {
      Promise.resolve(remoteSyncRef.current(normalized)).catch(() => { });
    }
  }, [persistLocalStorage]);

  const cycleLang = useCallback(() => {
    const prev = langRef.current;
    const idx = SUPPORTED_LANGS.indexOf(prev);
    const next = SUPPORTED_LANGS[(idx + 1) % SUPPORTED_LANGS.length];
    langRef.current = next;
    setFormatLanguage(next);
    persistLocalStorage(next);
    setLangState(next);
    if (remoteSyncRef.current) {
      Promise.resolve(remoteSyncRef.current(next)).catch(() => { });
    }
  }, [persistLocalStorage]);

  useEffect(() => {
    let active = true;
    setFormatLanguage(lang);
    Promise.resolve(i18n.changeLanguage(lang)).then(() => {
      if (active) setActiveDomLang(lang);
    }).catch(() => { });
    try {
      window.localStorage?.setItem(LANG_STORAGE_KEY, lang);
      window.localStorage?.removeItem('travex_theme');
    } catch { /* ignore */ }
    return () => { active = false; };
  }, [lang]);

  useEffect(() => {
    const meta = getLanguageMeta(activeDomLang);
    if (typeof document !== 'undefined') {
      const root = document.documentElement;
      root.lang = meta.bcp47;
      root.classList.remove('dark');
      root.style.colorScheme = 'light';
    }
  }, [activeDomLang]);

  const value = useMemo(() => ({
    lang,
    activeDomLang,
    locale: getLanguageMeta(lang).bcp47,
    languages: LANGUAGES,
    setLang,
    applyLocalLang,
    registerRemoteSync,
    toggleLang: cycleLang,
  }), [lang, activeDomLang, setLang, applyLocalLang, registerRemoteSync, cycleLang]);

  return (
    <I18nextProvider i18n={i18n}>
      <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>
    </I18nextProvider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function usePreferencesOptional() {
  return useContext(PreferencesContext);
}

// eslint-disable-next-line react-refresh/only-export-components
export function usePreferences() {
  const ctx = useContext(PreferencesContext);
  if (!ctx) throw new Error('usePreferences must be used inside PreferencesProvider');
  return ctx;
}

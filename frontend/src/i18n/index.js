import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';

import enCommon from '../locales/en/common.json' with { type: 'json' };
import enAuth from '../locales/en/auth.json' with { type: 'json' };
import enDashboard from '../locales/en/dashboard.json' with { type: 'json' };
import enTrips from '../locales/en/trips.json' with { type: 'json' };
import enItinerary from '../locales/en/itinerary.json' with { type: 'json' };
import enComparison from '../locales/en/comparison.json' with { type: 'json' };
import enExplore from '../locales/en/explore.json' with { type: 'json' };
import enAddons from '../locales/en/addons.json' with { type: 'json' };
import enBudget from '../locales/en/budget.json' with { type: 'json' };

export const LANG_STORAGE_KEY = 'travex_lang';
export const SUPPORTED_LANGS = ['en', 'hi', 'mr', 'te', 'ml', 'gu'];
export const NAMESPACES = ['common', 'auth', 'dashboard', 'trips', 'itinerary', 'comparison', 'explore', 'addons', 'budget'];

export const LANGUAGES = [
  { code: 'en', bcp47: 'en-IN', nativeName: 'English', englishName: 'English', script: 'Latin' },
  { code: 'hi', bcp47: 'hi-IN', nativeName: 'हिन्दी', englishName: 'Hindi', script: 'Devanagari' },
  { code: 'mr', bcp47: 'mr-IN', nativeName: 'मराठी', englishName: 'Marathi', script: 'Devanagari' },
  { code: 'te', bcp47: 'te-IN', nativeName: 'తెలుగు', englishName: 'Telugu', script: 'Telugu' },
  { code: 'ml', bcp47: 'ml-IN', nativeName: 'മലയാളം', englishName: 'Malayalam', script: 'Malayalam' },
  { code: 'gu', bcp47: 'gu-IN', nativeName: 'ગુજરાતી', englishName: 'Gujarati', script: 'Gujarati' },
];

export const DEFAULT_RESOURCES = {
  en: {
    common: enCommon, auth: enAuth, dashboard: enDashboard, trips: enTrips,
    itinerary: enItinerary, comparison: enComparison, explore: enExplore, addons: enAddons, budget: enBudget,
  },
};

let viteLocaleModules = null;
try {
  viteLocaleModules = import.meta.glob('../locales/*/*.json');
} catch {
  viteLocaleModules = null;
}

async function loadLocaleNamespace(code, ns) {
  const relPath = `../locales/${code}/${ns}.json`;
  if (viteLocaleModules && viteLocaleModules[relPath]) {
    const mod = await viteLocaleModules[relPath]();
    return mod?.default || mod;
  }
  const fsModId = 'node:fs';
  const pathModId = 'node:path';
  const urlModId = 'node:url';
  const [{ readFileSync }, pathMod, { fileURLToPath }] = await Promise.all([
    import(/* @vite-ignore */ fsModId),
    import(/* @vite-ignore */ pathModId),
    import(/* @vite-ignore */ urlModId),
  ]);
  const here = pathMod.dirname(fileURLToPath(import.meta.url));
  const filePath = pathMod.resolve(here, relPath);
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

const loadedPacks = new Map();

export async function ensureLanguageResources(instance, rawLng) {
  const code = normalizeLang(rawLng);
  if (code === 'en' || !SUPPORTED_LANGS.includes(code)) return;
  if (instance.hasResourceBundle(code, 'common')) return;
  let bundlePromise = loadedPacks.get(code);
  if (!bundlePromise) {
    bundlePromise = Promise.all(
      NAMESPACES.map((ns) => loadLocaleNamespace(code, ns)),
    ).then((mods) => Object.fromEntries(NAMESPACES.map((ns, idx) => [ns, mods[idx]])));
    loadedPacks.set(code, bundlePromise);
  }
  const bundle = await bundlePromise;
  for (const ns of NAMESPACES) {
    if (!instance.hasResourceBundle(code, ns)) {
      instance.addResourceBundle(code, ns, bundle[ns], true, true);
    }
  }
}

export function normalizeLang(raw) {
  const s = String(raw || '').trim().toLowerCase();
  const base = s.split(/[-_]/)[0];
  return SUPPORTED_LANGS.includes(base) ? base : 'en';
}

export function getLanguageMeta(raw) {
  const code = normalizeLang(raw);
  return LANGUAGES.find((l) => l.code === code) || LANGUAGES[0];
}

export function getDefaultConfiguredLang() {
  const configured = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_DEFAULT_LANG) || '';
  return configured ? normalizeLang(configured) : 'en';
}

export function getInitialLang() {
  try {
    const saved = typeof window !== 'undefined' ? window.localStorage?.getItem(LANG_STORAGE_KEY) : null;
    if (saved) return normalizeLang(saved);
  } catch { /* ignore storage restrictions */ }
  return getDefaultConfiguredLang();
}

export function createConfiguredI18n({ lng = getInitialLang(), resources = DEFAULT_RESOURCES } = {}) {
  const initial = normalizeLang(lng);
  const instance = i18next.createInstance();
  instance.use(initReactI18next).init({
    resources,
    lng: 'en',
    fallbackLng: 'en',
    supportedLngs: SUPPORTED_LANGS,
    ns: NAMESPACES,
    defaultNS: 'common',
    fallbackNS: 'common',
    interpolation: { escapeValue: false },
    returnNull: false,
    returnEmptyString: false,
    missingKeyHandler: (lngs, ns, key) => {
      if (import.meta.env?.DEV) {
        console.warn(`[i18n] Missing translation key "${ns}:${key}" for ${lngs.join(', ')}`);
      }
    },
  });
  const baseChangeLanguage = instance.changeLanguage.bind(instance);
  instance.changeLanguage = async (nextLng, ...rest) => {
    const normalized = normalizeLang(nextLng);
    await ensureLanguageResources(instance, normalized);
    return baseChangeLanguage(normalized, ...rest);
  };
  if (initial !== 'en') {
    instance.changeLanguage(initial).catch(() => {});
  }
  return instance;
}

const i18n = createConfiguredI18n();

export default i18n;

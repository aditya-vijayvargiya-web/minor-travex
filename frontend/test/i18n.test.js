import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LANGUAGES,
  NAMESPACES,
  SUPPORTED_LANGS,
  createConfiguredI18n,
  getDefaultConfiguredLang,
  getLanguageMeta,
  normalizeLang,
} from '../src/i18n/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localesRoot = path.resolve(__dirname, '../src/locales');

function flattenKeys(obj, prefix = '') {
  const out = {};
  for (const [key, value] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(out, flattenKeys(value, next));
    } else {
      out[next] = String(value);
    }
  }
  return out;
}

function extractPlaceholders(str) {
  return [...str.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
}

test('supported languages include English, Hindi, Marathi, Telugu, Malayalam, and Gujarati with native names', () => {
  assert.deepEqual(SUPPORTED_LANGS, ['en', 'hi', 'mr', 'te', 'ml', 'gu']);
  const byCode = Object.fromEntries(LANGUAGES.map((l) => [l.code, l]));
  assert.equal(byCode.en.nativeName, 'English');
  assert.equal(byCode.hi.nativeName, 'हिन्दी');
  assert.equal(byCode.mr.nativeName, 'मराठी');
  assert.equal(byCode.te.nativeName, 'తెలుగు');
  assert.equal(byCode.ml.nativeName, 'മലയാളം');
  assert.equal(byCode.gu.nativeName, 'ગુજરાતી');
  assert.equal(byCode.hi.bcp47, 'hi-IN');
  assert.equal(byCode.mr.bcp47, 'mr-IN');
  assert.equal(byCode.te.bcp47, 'te-IN');
  assert.equal(byCode.ml.bcp47, 'ml-IN');
  assert.equal(byCode.gu.bcp47, 'gu-IN');
});

test('all 6 languages and 9 namespaces share exact translation key and placeholder parity', () => {
  const totalLangs = SUPPORTED_LANGS.length;
  assert.equal(totalLangs, 6);
  assert.equal(NAMESPACES.length, 9);

  for (const ns of NAMESPACES) {
    const enJson = JSON.parse(fs.readFileSync(path.join(localesRoot, 'en', `${ns}.json`), 'utf8'));
    const enFlat = flattenKeys(enJson);
    const enKeys = Object.keys(enFlat).sort();
    assert.ok(enKeys.length > 0, `Namespace ${ns} should not be empty`);

    for (const lang of SUPPORTED_LANGS) {
      const targetJson = JSON.parse(fs.readFileSync(path.join(localesRoot, lang, `${ns}.json`), 'utf8'));
      const targetFlat = flattenKeys(targetJson);
      const targetKeys = Object.keys(targetFlat).sort();
      assert.deepEqual(targetKeys, enKeys, `Key parity mismatch for ${lang}/${ns}.json`);

      for (const k of enKeys) {
        assert.ok(targetFlat[k].trim().length > 0, `Empty translation for ${lang}/${ns}:${k}`);
        assert.deepEqual(
          extractPlaceholders(targetFlat[k]),
          extractPlaceholders(enFlat[k]),
          `Placeholder mismatch for ${lang}/${ns}:${k}`,
        );
      }
    }
  }
});

test('normalizeLang and default language helper normalize BCP-47 tags cleanly', () => {
  assert.equal(normalizeLang('en-IN'), 'en');
  assert.equal(normalizeLang('hi-IN'), 'hi');
  assert.equal(normalizeLang('mr-IN'), 'mr');
  assert.equal(normalizeLang('te_IN'), 'te');
  assert.equal(normalizeLang('ML'), 'ml');
  assert.equal(normalizeLang('gu-IN'), 'gu');
  assert.equal(normalizeLang('fr-FR'), 'en');
  assert.equal(normalizeLang(''), 'en');
  assert.equal(getDefaultConfiguredLang(), 'en');
  assert.equal(getLanguageMeta('te-IN').nativeName, 'తెలుగు');
});

test('createConfiguredI18n switches across all 6 languages dynamically with fallback safety', async () => {
  const i18n = createConfiguredI18n('en');
  assert.equal(i18n.t('nav.trips'), 'Trips');

  const expectedScripts = {
    hi: /[\u0900-\u097F]/,
    mr: /[\u0900-\u097F]/,
    te: /[\u0C00-\u0C7F]/,
    ml: /[\u0D00-\u0D7F]/,
    gu: /[\u0A80-\u0AFF]/,
  };

  for (const [code, scriptRegex] of Object.entries(expectedScripts)) {
    await i18n.changeLanguage(code);
    assert.equal(i18n.language, code);
    const tripsLabel = i18n.t('nav.trips');
    const heroLabel = i18n.t('trips:home.heroTitleLine1');
    const compareLabel = i18n.t('comparison:picks.cheapest');
    const budgetLabel = i18n.t('budget:title');
    assert.match(tripsLabel, scriptRegex, `Expected ${code} script in common:nav.trips`);
    assert.match(heroLabel, scriptRegex, `Expected ${code} script in trips:home.heroTitleLine1`);
    assert.match(compareLabel, scriptRegex, `Expected ${code} script in comparison:picks.cheapest`);
    assert.match(budgetLabel, scriptRegex, `Expected ${code} script in budget:title`);
  }

  const interpolated = i18n.t('notifications.languageSwitched', { language: 'ગુજરાતી' });
  assert.ok(interpolated.includes('ગુજરાતી'));
  assert.equal(i18n.t('nonexistent.key', { defaultValue: 'Safe fallback' }), 'Safe fallback');
});

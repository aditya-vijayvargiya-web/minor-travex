import { ChevronDown, Languages } from 'lucide-react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { LANGUAGES, ensureLanguageResources, getLanguageMeta } from '../i18n';
import { usePreferences } from '../lib/preferences';
import { cx } from './ui';

export default function PreferenceToggles({ className = '', id, showLabel = false, fullWidth = false }) {
  const { t, i18n } = useTranslation('common');
  const { lang, setLang } = usePreferences();
  const active = getLanguageMeta(lang);

  const handleChange = async (e) => {
    const next = e.target.value;
    if (!next || next === lang) return;
    const meta = getLanguageMeta(next);
    setLang(meta.code);
    await ensureLanguageResources(i18n, meta.code).catch(() => {});
    toast.success(
      i18n.t('notifications.languageSwitched', {
        ns: 'common',
        lng: meta.code,
        language: meta.nativeName,
      }),
    );
  };

  const hasDisplayClass = /\b(hidden|inline-flex|flex|block|grid|inline-block)\b/.test(className);

  return (
    <div
      className={cx(
        !hasDisplayClass && 'inline-flex',
        'items-center gap-2',
        fullWidth && 'w-full',
        className,
      )}
    >
      {showLabel && (
        <label htmlFor={id || 'travex-lang-select'} className="text-xs font-medium text-ink-soft shrink-0">
          {t('languages.label')}
        </label>
      )}
      <div
        className={cx(
          'relative inline-flex items-center rounded-full border border-ink/15 bg-white/95 text-ink shadow-xs transition-colors hover:border-ink/30 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/15',
          fullWidth ? 'w-full' : 'max-w-[175px] sm:max-w-[170px]',
        )}
      >
        <Languages className="pointer-events-none ml-2.5 h-3.5 w-3.5 shrink-0 text-ink/70" aria-hidden="true" />
        <select
          id={id}
          value={active.code}
          onChange={handleChange}
          aria-label={t('languages.switchLanguage')}
          data-testid="language-switcher"
          className="min-h-10 w-full min-w-0 cursor-pointer appearance-none bg-transparent py-1.5 pl-1.5 pr-6 text-base font-semibold text-ink focus:outline-none sm:min-h-9 sm:text-xs"
        >
          {LANGUAGES.map((item) => (
            <option key={item.code} value={item.code} lang={item.bcp47}>
              {item.nativeName}
            </option>
          ))}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-2 h-3 w-3 shrink-0 text-ink/60"
          aria-hidden="true"
        />
      </div>
    </div>
  );
}

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { Input, cx } from './ui';
import { passwordStrength } from '../lib/validation';

export function PasswordStrengthMeter({ value = '' }) {
  const { t } = useTranslation('common');
  const { score, label, color } = passwordStrength(value);
  if (!score) return null;
  return (
    <div className="mt-2 space-y-1">
      <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
        {[1, 2, 3, 4].map((level) => (
          <span
            key={level}
            className={cx('h-1.5 rounded-full transition-colors', score >= level ? color : 'bg-line')}
          />
        ))}
      </div>
      <p className="text-xs font-semibold text-subtle">
        {t('validation.strengthPrefix')} <span className="text-ink">{label}</span>
      </p>
    </div>
  );
}

export function PasswordInput({ label, value, onChange, hint, error, autoComplete, required, ...rest }) {
  const { t } = useTranslation('common');
  const [visible, setVisible] = useState(false);
  return (
    <Input
      label={label}
      type={visible ? 'text' : 'password'}
      icon={Lock}
      value={value}
      onChange={onChange}
      hint={hint}
      error={error}
      autoComplete={autoComplete}
      required={required}
      rightElement={(
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? t('ui.hidePassword') : t('ui.showPassword')}
          aria-pressed={visible}
          className="inline-flex size-10 items-center justify-center rounded-lg text-subtle hover:bg-sand hover:text-ink sm:size-8"
        >
          {visible ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
        </button>
      )}
      {...rest}
    />
  );
}

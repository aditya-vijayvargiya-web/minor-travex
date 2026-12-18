import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2 } from 'lucide-react';
import api from '../lib/api';
import usePageTitle from '../lib/usePageTitle';
import { passwordError } from '../lib/validation';
import { Button, Notice } from '../components/ui';
import { PasswordInput, PasswordStrengthMeter } from '../components/PasswordStrengthMeter';
import { ForgotPasswordOtpFlow } from '../components/ForgotPasswordOtpModal';

export default function ResetPasswordPage() {
  const { t } = useTranslation(['auth', 'common']);
  usePageTitle(t('auth:resetPageTitle'));
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token') || '';
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    const pwErr = passwordError(password);
    if (pwErr) return setError(pwErr);
    setBusy(true);
    setError('');
    try {
      await api.post('/auth/reset-password', { token, newPassword: password });
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
    return null;
  };

  return (
    <div className="mx-auto max-w-md px-4 py-10 sm:py-16">
      <div className="rounded-3xl border border-line bg-white p-6 shadow-soft sm:p-8">
        <h1 className="text-2xl font-extrabold">{token ? t('auth:setNewPasswordTitle') : t('auth:resetModalTitle')}</h1>
        {!token ? (
          <div className="mt-4">
            <ForgotPasswordOtpFlow
              onDone={() => navigate('/login')}
              doneButtonLabel={t('auth:logInToTraveX')}
            />
            <p className="mt-4 text-center text-sm text-subtle">
              <Link to="/login" className="font-bold text-brand-ink hover:underline">{t('auth:backToLogin')}</Link>
            </p>
          </div>
        ) : done ? (
          <div className="mt-4 space-y-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-success">
              <CheckCircle2 className="size-5 shrink-0" aria-hidden />
              {t('auth:passwordUpdatedBanner')}
            </p>
            <Button to="/login" className="w-full">{t('auth:logInToTraveX')}</Button>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-4 space-y-4">
            {error && <Notice tone="danger">{error}</Notice>}
            <div>
              <PasswordInput
                label={t('auth:newPassword')}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                hint={t('auth:passwordHint')}
                autoComplete="new-password"
                required
              />
              <PasswordStrengthMeter value={password} />
            </div>
            <Button type="submit" className="w-full" loading={busy}>{t('auth:resetPageTitle')}</Button>
            <p className="text-center text-sm text-subtle">
              <Link to="/login" className="font-bold text-brand-ink hover:underline">{t('auth:backToLogin')}</Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

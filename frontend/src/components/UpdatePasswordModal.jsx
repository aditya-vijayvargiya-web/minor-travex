import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { KeyRound } from 'lucide-react';
import api from '../lib/api';
import { useAuth } from '../lib/auth';
import { passwordError } from '../lib/validation';
import { Button, Modal, Notice } from './ui';
import { PasswordInput, PasswordStrengthMeter } from './PasswordStrengthMeter';

function UpdatePasswordForm({ onSuccess, onCancel, onForgotPassword }) {
  const { t } = useTranslation(['auth', 'common']);
  const { refresh } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setErrMsg('');
    if (!currentPassword) {
      setErrMsg(t('auth:modals.enterCurrentPassword'));
      return;
    }
    const pwErr = passwordError(newPassword);
    if (pwErr) {
      setErrMsg(pwErr);
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrMsg(t('auth:modals.passwordMismatch'));
      return;
    }
    setBusy(true);
    try {
      await api.post('/auth/change-password', { currentPassword, newPassword });
      await refresh();
      toast.success(t('auth:passwordUpdated'));
      onSuccess?.();
    } catch (err) {
      setErrMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {errMsg && <Notice tone="danger">{errMsg}</Notice>}
      <PasswordInput
        label={t('auth:currentPassword')}
        value={currentPassword}
        onChange={(e) => setCurrentPassword(e.target.value)}
        autoComplete="current-password"
        required
      />
      <div>
        <PasswordInput
          label={t('auth:newPassword')}
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          hint={t('auth:passwordHint')}
          autoComplete="new-password"
          required
        />
        <PasswordStrengthMeter value={newPassword} />
      </div>
      <PasswordInput
        label={t('auth:modals.confirmPassword')}
        value={confirmPassword}
        onChange={(e) => setConfirmPassword(e.target.value)}
        autoComplete="new-password"
        required
      />
      {onForgotPassword && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-ivory px-3.5 py-2.5 text-xs">
          <span className="font-semibold text-subtle">{t('auth:modals.forgotCurrentPassword')}</span>
          <button
            type="button"
            onClick={onForgotPassword}
            className="min-h-8 py-1 font-extrabold text-brand-ink hover:underline"
          >
            {t('auth:modals.resetViaEmailOtp')}
          </button>
        </div>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onCancel}>{t('common:cancel')}</Button>
        <Button type="submit" loading={busy}>
          <KeyRound className="size-4" aria-hidden />
          {t('auth:security.updatePassword')}
        </Button>
      </div>
    </form>
  );
}

export default function UpdatePasswordModal({ open, onClose, onOpenForgotPassword }) {
  const { t } = useTranslation(['auth']);
  return (
    <Modal open={open} onClose={onClose} title={t('auth:security.updatePassword')}>
      {open && (
        <UpdatePasswordForm
          key="update-password-modal"
          onSuccess={onClose}
          onCancel={onClose}
          onForgotPassword={onOpenForgotPassword ? () => { onClose(); onOpenForgotPassword(); } : undefined}
        />
      )}
    </Modal>
  );
}

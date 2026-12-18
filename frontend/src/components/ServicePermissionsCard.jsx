import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { BellRing, CheckCircle2, MapPin, ShieldCheck, Smartphone } from 'lucide-react';
import api from '../lib/api';
import useAsync from '../lib/useAsync';
import { Badge, Button } from './ui';
import GrantSmsAccessPanel from './GrantSmsAccessPanel';
import GrantSmtpAccessPanel from './GrantSmtpAccessPanel';

export default function ServicePermissionsCard({ className = '' }) {
  const { t } = useTranslation('common');
  const caps = useAsync(() => api.get('/auth/capabilities'), []);
  const [notifPerm, setNotifPerm] = useState(() => (
    typeof window !== 'undefined' && 'Notification' in window ? window.Notification.permission : 'unsupported'
  ));
  const [geoPerm, setGeoPerm] = useState('prompt');
  const [locBusy, setLocBusy] = useState(false);

  useEffect(() => {
    let active = true;
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions.query({ name: 'geolocation' })
        .then((res) => { if (active) setGeoPerm(res.state || 'prompt'); })
        .catch(() => {});
    }
    return () => { active = false; };
  }, []);

  const requestNotificationAccess = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      toast.error(t('permissions.unsupported'));
      return;
    }
    try {
      const result = await window.Notification.requestPermission();
      setNotifPerm(result);
      if (result === 'granted') {
        toast.success(t('permissions.notifGranted'));
        try {
          new window.Notification(t('permissions.notifBrowserTitle'), {
            body: t('permissions.notifBrowserBody'),
          });
        } catch { /* ignore headless browser notification restriction */ }
      } else if (result === 'denied') {
        toast.error(t('permissions.notifDeniedToast'));
      }
    } catch {
      toast.error(t('permissions.notifReqError'));
    }
  };

  const requestLocationAccess = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      toast.error(t('permissions.locUnsupported'));
      return;
    }
    setLocBusy(true);
    navigator.geolocation.getCurrentPosition(
      () => {
        setGeoPerm('granted');
        setLocBusy(false);
        toast.success(t('permissions.locGranted'));
      },
      (err) => {
        setLocBusy(false);
        if (err?.code === 1) {
          setGeoPerm('denied');
          toast.error(t('permissions.locDenied'));
        } else {
          toast.error(err?.message || t('permissions.locUnable'));
        }
      },
      { timeout: 8000 },
    );
  };

  const smsConfigured = Boolean(caps.data?.sms?.configured && !caps.data?.sms?.simulated);
  const mailConfigured = Boolean(caps.data?.email?.configured && caps.data?.email?.provider === 'smtp' && !caps.data?.email?.simulated);
  const canGrantNotif = notifPerm !== 'granted' && notifPerm !== 'denied' && notifPerm !== 'unsupported';
  const canGrantGeo = geoPerm !== 'granted' && geoPerm !== 'denied';
  const canAllowAll = canGrantNotif || canGrantGeo;

  const allowAllPermissions = async () => {
    if (canGrantNotif) await requestNotificationAccess();
    if (canGrantGeo) requestLocationAccess();
  };

  return (
    <div data-testid="service-permissions-card" className={`rounded-3xl border border-line bg-white p-5 sm:p-6 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink">
          <ShieldCheck className="size-4 shrink-0 text-brand" aria-hidden />
          {t('permissions.title')}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {canAllowAll && (
            <Button
              type="button"
              size="sm"
              onClick={allowAllPermissions}
              data-testid="grant-all-permissions-btn"
            >
              {t('permissions.allowAll')}
            </Button>
          )}
          <Badge tone={smsConfigured && mailConfigured ? 'success' : 'warning'}>
            {smsConfigured && mailConfigured ? t('permissions.allReady') : t('permissions.actionAvailable')}
          </Badge>
        </div>
      </div>
      <p className="mt-1 text-xs text-subtle">
        {t('permissions.subtitle')}
      </p>

      <div className="mt-4 space-y-3">
        {/* 1. SMS Gateway Service */}
        {smsConfigured ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-sand/50 px-4 py-3 text-xs">
            <span className="flex min-w-0 items-center gap-2 font-bold text-ink">
              <Smartphone className="size-4 shrink-0 text-[#0F766E]" aria-hidden />
              <span className="min-w-0">
                {t('permissions.smsGatewayLive', {
                  provider: caps.data?.sms?.provider === 'dev-sandbox' ? t('permissions.smsProviderSandbox') : t('permissions.smsProviderTwilio'),
                })}
              </span>
            </span>
            <Badge tone="success" icon={CheckCircle2}>{t('permissions.allowedBadge')}</Badge>
          </div>
        ) : (
          <GrantSmsAccessPanel
            smsStatus={caps.data?.sms}
            onGranted={() => caps.reload({ silent: true })}
            title={t('permissions.smsGatewayTitle')}
          />
        )}

        {/* 2. Email OTP & Alert Service */}
        <GrantSmtpAccessPanel
          emailStatus={caps.data?.email}
          onGranted={() => caps.reload({ silent: true })}
          title={t('permissions.smtpEmailTitle')}
        />

        {/* 3. Browser Security Alerts Permission */}
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-line bg-sand/50 px-4 py-3 text-xs sm:flex-nowrap sm:items-center">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 font-bold text-ink">
              <BellRing className="size-4 shrink-0 text-brand" aria-hidden />
              {t('permissions.notifTitle')}
            </p>
            <p className="mt-0.5 text-[11px] text-subtle">{t('permissions.notifDesc')}</p>
          </div>
          <div className="shrink-0">
            {notifPerm === 'granted' ? (
              <Badge tone="success" icon={CheckCircle2}>{t('permissions.allowedBadge')}</Badge>
            ) : notifPerm === 'denied' ? (
              <Badge tone="danger">{t('permissions.blockedBadge')}</Badge>
            ) : notifPerm === 'unsupported' ? (
              <Badge tone="neutral">{t('permissions.unsupported')}</Badge>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={requestNotificationAccess}
                data-testid="grant-browser-notifications-btn"
              >
                {t('permissions.allowBtn')}
              </Button>
            )}
          </div>
        </div>

        {/* 4. Location Permission */}
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-line bg-sand/50 px-4 py-3 text-xs sm:flex-nowrap sm:items-center">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 font-bold text-ink">
              <MapPin className="size-4 shrink-0 text-[#0F766E]" aria-hidden />
              {t('permissions.locationTitle')}
            </p>
            <p className="mt-0.5 text-[11px] text-subtle">{t('permissions.locationDesc')}</p>
          </div>
          <div className="shrink-0">
            {geoPerm === 'granted' ? (
              <Badge tone="success" icon={CheckCircle2}>{t('permissions.allowedBadge')}</Badge>
            ) : geoPerm === 'denied' ? (
              <Badge tone="danger">{t('permissions.blockedBadge')}</Badge>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={locBusy}
                onClick={requestLocationAccess}
                data-testid="grant-location-access-btn"
              >
                {t('permissions.allowBtn')}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
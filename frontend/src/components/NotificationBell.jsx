import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { Bell, Check, CheckCheck, Mail, MessageSquare, Smartphone } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { getRealtimeSocket, isRealtimeUnavailable } from '../lib/socket';
import { dateTime } from '../lib/format';
import {
  CHANNEL_TONE,
  formatChannelStatus,
  getEventMeta,
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../lib/notifications';
import { Badge, Button, cx } from './ui';

export default function NotificationBell({ className = '' }) {
  const { t } = useTranslation('common');
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!user?._id) return undefined;
    let active = true;

    const load = () => {
      getNotifications({ limit: 12 })
        .then((res) => {
          if (!active) return;
          setItems(res?.items || []);
          setUnreadCount(Number(res?.unreadCount || 0));
        })
        .catch(() => { });
    };

    load();
    const socket = getRealtimeSocket();

    const onNew = (payload) => {
      if (!active || !payload?.notification) return;
      const n = payload.notification;
      setItems((prev) => {
        if (prev.some((x) => String(x._id) === String(n._id))) return prev;
        return [n, ...prev].slice(0, 15);
      });
      setUnreadCount((c) => (payload.unreadCount != null ? Number(payload.unreadCount) : c + 1));
      toast(n.title, { icon: '🔔', duration: 4500 });
      window.dispatchEvent(new CustomEvent('travex:notifications-updated', { detail: payload }));
    };

    const onRead = (payload) => {
      if (!active) return;
      if (payload?.unreadCount != null) setUnreadCount(Number(payload.unreadCount));
      if (payload?.notificationId) {
        setItems((prev) => prev.map((x) => (
          String(x._id) === String(payload.notificationId) ? { ...x, readAt: x.readAt || new Date().toISOString() } : x
        )));
      } else {
        setItems((prev) => prev.map((x) => ({ ...x, readAt: x.readAt || new Date().toISOString() })));
      }
      window.dispatchEvent(new CustomEvent('travex:notifications-updated', { detail: payload }));
    };

    const onManualSync = () => load();

    socket?.on('notification:new', onNew);
    socket?.on('notification:read', onRead);
    window.addEventListener('travex:notifications-refresh', onManualSync);

    const pollTimer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (socket?.connected && !isRealtimeUnavailable()) return;
      load();
    }, 30000);

    return () => {
      active = false;
      clearInterval(pollTimer);
      socket?.off('notification:new', onNew);
      socket?.off('notification:read', onRead);
      window.removeEventListener('travex:notifications-refresh', onManualSync);
    };
  }, [user?._id]);

  useEffect(() => {
    if (!open) return undefined;
    const handleOutside = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  if (!user?._id) return null;

  const toggleOpen = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      setLoading(true);
      getNotifications({ limit: 12 })
        .then((res) => {
          setItems(res?.items || []);
          setUnreadCount(Number(res?.unreadCount || 0));
        })
        .catch(() => { })
        .finally(() => setLoading(false));
    }
  };

  const handleMarkOne = async (id) => {
    try {
      const res = await markNotificationRead(id);
      setUnreadCount(Number(res?.unreadCount ?? 0));
      setItems((prev) => prev.map((x) => (String(x._id) === String(id) ? { ...x, readAt: new Date().toISOString() } : x)));
      window.dispatchEvent(new Event('travex:notifications-refresh'));
    } catch { /* ignore */ }
  };

  const handleMarkAll = async () => {
    try {
      await markAllNotificationsRead();
      setUnreadCount(0);
      setItems((prev) => prev.map((x) => ({ ...x, readAt: x.readAt || new Date().toISOString() })));
      window.dispatchEvent(new Event('travex:notifications-refresh'));
    } catch { /* ignore */ }
  };

  return (
    <div ref={wrapRef} className={cx('relative', className)}>
      <button
        type="button"
        onClick={toggleOpen}
        aria-label={unreadCount > 0 ? t('notificationsPanel.bellAriaUnread', { count: unreadCount }) : t('notificationsPanel.bellAria')}
        aria-expanded={open}
        data-testid="notification-bell"
        className="relative grid size-10 place-items-center rounded-full bg-white text-ink ring-1 ring-line transition hover:ring-brand-soft sm:size-9"
      >
        <Bell className="size-4 text-brand" aria-hidden />
      </button>
      {unreadCount > 0 && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -right-1 -top-1 grid min-w-4 place-items-center rounded-full bg-action px-1 text-[10px] font-extrabold leading-4 text-white"
        >
          {unreadCount > 9 ? '9+' : unreadCount}
        </span>
      )}

      {open && (
        <div
          role="dialog"
          aria-label={t('notificationsPanel.panelAria')}
          className="fixed inset-x-3 top-16 z-50 overflow-hidden rounded-3xl border border-line bg-white shadow-lift sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[380px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-ivory/80 px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-ink">{t('notificationsPanel.title')}</p>
              <p className="text-[11px] font-semibold text-subtle">
                {unreadCount > 0 ? t('notificationsPanel.unreadAlert', { count: unreadCount }) : t('notificationsPanel.allCaughtUp')}
              </p>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAll}
                className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-extrabold text-ink ring-1 ring-line hover:ring-brand"
              >
                <CheckCheck className="size-3.5 text-brand" aria-hidden />{t('notificationsPanel.markAllRead')}
              </button>
            )}
          </div>

          <div className="max-h-[min(60dvh,380px)] divide-y divide-line overflow-y-auto">
            {loading && !items.length ? (
              <p className="px-4 py-6 text-center text-xs font-semibold text-subtle">{t('notificationsPanel.loading')}</p>
            ) : !items.length ? (
              <p className="px-4 py-6 text-center text-xs font-semibold text-subtle">
                {t('notificationsPanel.empty')}
              </p>
            ) : (
              items.map((n) => {
                const meta = getEventMeta(n.eventType);
                const unread = !n.readAt;
                return (
                  <div key={n._id} className={cx('px-4 py-3 text-xs', unread && 'bg-peach/25')}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                        {unread && <span className="size-2 rounded-full bg-action" aria-label={t('notificationsPanel.read')} />}
                      </div>
                      <span className="shrink-0 text-[10px] text-subtle">{dateTime(n.createdAt)}</span>
                    </div>
                    <p className="mt-1.5 font-extrabold text-ink [overflow-wrap:anywhere]">{n.title}</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-subtle [overflow-wrap:anywhere]">{n.message}</p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                        <span className="inline-flex items-center gap-1 rounded-full bg-success-bg px-2 py-0.5 text-success">
                          <MessageSquare className="size-2.5" aria-hidden />{t('notificationsPanel.inApp')}
                        </span>
                        <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5', CHANNEL_TONE[n.channels?.email?.status] === 'success' ? 'bg-success-bg text-success' : CHANNEL_TONE[n.channels?.email?.status] === 'danger' ? 'bg-danger-bg text-danger' : 'bg-sand text-ink')}>
                          <Mail className="size-2.5" aria-hidden />{formatChannelStatus(n.channels?.email?.status)}
                        </span>
                        <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5', CHANNEL_TONE[n.channels?.sms?.status] === 'success' ? 'bg-success-bg text-success' : CHANNEL_TONE[n.channels?.sms?.status] === 'danger' ? 'bg-danger-bg text-danger' : 'bg-sand text-ink')}>
                          <Smartphone className="size-2.5" aria-hidden />{formatChannelStatus(n.channels?.sms?.status)}
                        </span>
                      </div>
                      {unread && (
                        <button
                          type="button"
                          onClick={() => handleMarkOne(n._id)}
                          aria-label={t('notificationsPanel.markReadAria')}
                          className="inline-flex min-h-8 items-center gap-1 rounded-full px-2 text-[11px] font-extrabold text-brand-ink hover:underline"
                        >
                          <Check className="size-3" aria-hidden />{t('notificationsPanel.read')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

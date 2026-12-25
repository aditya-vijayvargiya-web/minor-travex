import i18n from '../i18n/index.js';
import api from './api';

export const EVENT_META = {
  login_alert: { label: 'Login alert', tone: 'neutral' },
  booking_requested: { label: 'Booking requested', tone: 'brand' },
  booking_confirmed: { label: 'Booking confirmed', tone: 'success' },
  booking_cancelled: { label: 'Booking cancelled', tone: 'danger' },
  booking_rejected: { label: 'Booking declined', tone: 'danger' },
  booking_expired: { label: 'Hold expired', tone: 'warning' },
  trip_updated: { label: 'Trip updated', tone: 'warning' },
  trip_completed: { label: 'Trip completed', tone: 'success' },
};

export function getEventMeta(type) {
  const base = EVENT_META[type] || EVENT_META.trip_updated;
  const key = EVENT_META[type] ? type : 'trip_updated';
  return {
    ...base,
    label: i18n.t(`common:channelStatus.${key}`, { defaultValue: base.label }),
  };
}

export const CHANNEL_TONE = {
  DELIVERED: 'success',
  SENT: 'brand',
  PENDING: 'warning',
  DEV_FALLBACK: 'warning',
  FAILED: 'danger',
  SKIPPED_UNVERIFIED: 'neutral',
  SKIPPED_UNCONFIGURED: 'neutral',
  SKIPPED_NO_PHONE: 'neutral',
  SKIPPED: 'neutral',
};

const CHANNEL_STATUS_KEY = {
  SKIPPED_UNVERIFIED: 'unverified',
  SKIPPED_UNCONFIGURED: 'notConfigured',
  SKIPPED_NO_PHONE: 'noPhone',
  DEV_FALLBACK: 'devFallback',
  DELIVERED: 'delivered',
  SENT: 'sent',
  PENDING: 'pending',
  FAILED: 'failed',
  SKIPPED: 'skipped',
};

export function formatChannelStatus(status) {
  if (!status) return i18n.t('common:channelStatus.skipped', { defaultValue: 'Skipped' });
  const key = CHANNEL_STATUS_KEY[status];
  if (key) return i18n.t(`common:channelStatus.${key}`, { defaultValue: status });
  return status;
}

export const getNotifications = ({ limit = 40, type = '' } = {}) =>
  api.get('/notifications', { params: { limit, ...(type ? { type } : {}) } });

export const getUnreadNotificationCount = () =>
  api.get('/notifications/unread-count');

export const markNotificationRead = (id) =>
  api.post(`/notifications/${id}/read`, {});

export const markAllNotificationsRead = () =>
  api.post('/notifications/read-all', {});

/* Shared client subscription store so multiple mounted NotificationBell icons (desktop + mobile)
   share a single /notifications fetch, a single poll timer, and one toast per incoming event. */
const feedListeners = new Set();
let feedState = { userId: '', items: [], unreadCount: 0 };
let feedInFlight = null;
let pollTimer = null;
let boundUserId = '';
let pollErrorStreak = 0;
let seenToastIds = new Set();
let socketHandlers = null;
let customSyncBound = false;

function emitFeed() {
  for (const listener of feedListeners) listener(feedState);
}

export function fetchSharedNotifications(userId) {
  if (!userId) return Promise.resolve(feedState);
  if (feedInFlight) return feedInFlight;
  const p = getNotifications({ limit: 12 })
    .then((res) => {
      pollErrorStreak = 0;
      feedState = {
        userId,
        items: res?.items || [],
        unreadCount: Number(res?.unreadCount || 0),
      };
      emitFeed();
      return feedState;
    })
    .catch(() => {
      pollErrorStreak = Math.min(4, pollErrorStreak + 1);
      return feedState;
    })
    .finally(() => {
      feedInFlight = null;
    });
  feedInFlight = p;
  return p;
}

export function subscribeNotificationsFeed(userId, listener, { getRealtimeSocket, isRealtimeUnavailable, onToast } = {}) {
  if (!userId || typeof window === 'undefined') return () => {};
  if (boundUserId !== userId) {
    boundUserId = userId;
    pollErrorStreak = 0;
    seenToastIds = new Set();
    feedState = { userId, items: [], unreadCount: 0 };
  }
  feedListeners.add(listener);
  listener(feedState);

  const socket = getRealtimeSocket?.();
  if (!socketHandlers) {
    const sync = () => fetchSharedNotifications(boundUserId);
    const onNew = (payload) => {
      const n = payload?.notification;
      if (!n) return;
      const nid = String(n._id || '');
      const items = feedState.items.some((x) => String(x._id) === nid)
        ? feedState.items
        : [n, ...feedState.items].slice(0, 15);
      const unreadCount = payload.unreadCount != null ? Number(payload.unreadCount) : feedState.unreadCount + 1;
      feedState = { ...feedState, items, unreadCount };
      emitFeed();
      if (nid && !seenToastIds.has(nid)) {
        seenToastIds.add(nid);
        if (seenToastIds.size > 50) seenToastIds.clear();
        onToast?.(n.title);
      }
      window.dispatchEvent(new CustomEvent('travex:notifications-updated', { detail: payload }));
    };
    const onRead = (payload) => {
      const unreadCount = payload?.unreadCount != null ? Number(payload.unreadCount) : feedState.unreadCount;
      const items = payload?.notificationId
        ? feedState.items.map((x) => (String(x._id) === String(payload.notificationId) ? { ...x, readAt: x.readAt || new Date().toISOString() } : x))
        : feedState.items.map((x) => ({ ...x, readAt: x.readAt || new Date().toISOString() }));
      feedState = { ...feedState, items, unreadCount };
      emitFeed();
      window.dispatchEvent(new CustomEvent('travex:notifications-updated', { detail: payload }));
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && boundUserId && (!socket?.connected || isRealtimeUnavailable?.())) {
        sync();
      }
    };
    socketHandlers = { socket, onNew, onRead, sync, onVisibility };
    socket?.on('notification:new', onNew);
    socket?.on('notification:read', onRead);
    if (!customSyncBound) {
      customSyncBound = true;
      window.addEventListener('travex:notifications-refresh', sync);
      document.addEventListener('visibilitychange', onVisibility);
    }
    if (!pollTimer) {
      pollTimer = setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        if (socket?.connected && !isRealtimeUnavailable?.()) return;
        if (pollErrorStreak > 0 && Math.random() > (1 / (pollErrorStreak + 1))) return;
        sync();
      }, 30000);
    }
  }

  fetchSharedNotifications(userId);

  return () => {
    feedListeners.delete(listener);
    if (feedListeners.size === 0) {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (socketHandlers) {
        socketHandlers.socket?.off('notification:new', socketHandlers.onNew);
        socketHandlers.socket?.off('notification:read', socketHandlers.onRead);
        window.removeEventListener('travex:notifications-refresh', socketHandlers.sync);
        document.removeEventListener('visibilitychange', socketHandlers.onVisibility);
        socketHandlers = null;
        customSyncBound = false;
      }
      boundUserId = '';
      feedState = { userId: '', items: [], unreadCount: 0 };
      seenToastIds.clear();
    }
  };
}

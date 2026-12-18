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

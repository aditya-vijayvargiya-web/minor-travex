import { useEffect, useState } from 'react';
import { resolveApiBase } from '../../lib/api';

export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

// Absolute URL for a cookie-authenticated API download (e.g. CSV export).
export function apiUrl(path, params = {}) {
  const base = resolveApiBase();
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')).toString();
  return `${base}${path}${qs ? `?${qs}` : ''}`;
}

export const PAYMENT_METHODS = [
  ['upi', 'UPI'], ['bank_transfer', 'Bank transfer'], ['cash', 'Cash'], ['card', 'Card (own terminal)'], ['other', 'Other'],
];

export const ANNOUNCEMENT_KINDS = [
  ['announcement', 'Announcement'], ['pickup', 'Pickup info'], ['instruction', 'Instruction'], ['itinerary', 'Itinerary update'],
];

export const GENDER_LABELS = { female: 'Female', male: 'Male', other: 'Other', prefer_not: '—' };

export const getPaymentMethods = (t) => PAYMENT_METHODS.map(([k, fb]) => [k, t ? t(`dashboard:operatorExtra.paymentMethods.${k}`, { defaultValue: fb }) : fb]);
export const getAnnouncementKinds = (t) => ANNOUNCEMENT_KINDS.map(([k, fb]) => [k, t ? t(`dashboard:operatorExtra.announcementKinds.${k}`, { defaultValue: fb }) : fb]);
export const getGenderLabels = (t) => ({
  female: t ? t('dashboard:operatorExtra.genders.female') : GENDER_LABELS.female,
  male: t ? t('dashboard:operatorExtra.genders.male') : GENDER_LABELS.male,
  other: t ? t('dashboard:operatorExtra.genders.other') : GENDER_LABELS.other,
  prefer_not: t ? t('dashboard:operatorExtra.genders.prefer_not') : GENDER_LABELS.prefer_not,
});

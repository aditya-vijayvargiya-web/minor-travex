import { CheckCircle2, CircleSlash, Clock, Lock, Users, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cx } from '../components/ui';
import { money } from '../lib/format';

/* PriceLabel: a price is never hidden; a missing price says so in words. */
export function PriceLabel({ amount, currency = 'INR', prefix, unit, size = 'md', className }) {
  const { t } = useTranslation(['trips']);
  if (amount == null) {
    return <p className={cx('text-sm font-bold text-subtle', className)}>{t('trips:catalog.priceNotListed')}</p>;
  }
  const resolvedPrefix = prefix === undefined ? t('trips:catalog.priceFrom') : prefix;
  const resolvedUnit = unit === undefined ? t('trips:catalog.perPerson') : unit;
  return (
    <p className={cx('leading-tight', className)}>
      {resolvedPrefix && <span className="block text-[11px] font-extrabold uppercase tracking-wider text-subtle">{resolvedPrefix}</span>}
      <span className={cx('num whitespace-nowrap font-extrabold text-ink', size === 'lg' ? 'text-2xl sm:text-[28px]' : size === 'sm' ? 'text-base' : 'text-lg sm:text-xl')}>{money(amount, currency)}</span>
      {resolvedUnit && <span className="ml-1 inline-block text-[13px] font-semibold text-subtle">{resolvedUnit}</span>}
    </p>
  );
}

const STATE_ICONS = {
  available: [CheckCircle2, 'bg-success-bg text-success'],
  few: [Users, 'bg-warning-bg text-warning'],
  sold_out: [CircleSlash, 'bg-sand text-subtle'],
  booking_closed: [Clock, 'bg-sand text-subtle'],
  closed: [Lock, 'bg-sand text-subtle'],
  cancelled: [XCircle, 'bg-danger-bg text-danger'],
  departed: [Clock, 'bg-sand text-subtle'],
};

/* AvailabilityBadge: state in words + icon, never colour alone. "Few" is derived from real seat
   counts (5 or fewer), not an urgency trick. */
export function AvailabilityBadge({ departure, className }) {
  const { t } = useTranslation(['trips']);
  if (!departure) return <span className={cx('inline-flex max-w-full items-center gap-1 rounded-full bg-sand px-2.5 py-1 text-xs font-bold text-subtle', className)}><Clock className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{t('trips:catalog.noOpenDepartures')}</span></span>;
  const key = departure.availability === 'available' && departure.seatsAvailable <= 5 ? 'few' : departure.availability;
  const [Icon, cls] = STATE_ICONS[key] || STATE_ICONS.closed;
  const label = key === 'available'
    ? t('trips:catalog.seatsLeft', { count: departure.seatsAvailable })
    : key === 'few'
      ? t('trips:catalog.fewSeatsLeft', { count: departure.seatsAvailable })
      : t(`trips:catalog.${key === 'sold_out' ? 'soldOut' : key === 'booking_closed' ? 'bookingClosed' : key === 'closed' ? 'notTakingBookings' : key}`, { defaultValue: key });
  return (
    <span className={cx('inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold', cls, className)}>
      <Icon className="size-3.5 shrink-0" aria-hidden /><span>{label}</span>
    </span>
  );
}

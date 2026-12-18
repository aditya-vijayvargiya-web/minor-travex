import { Link, useOutletContext } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Package, CalendarDays, Clock, Plus, Sparkles, ArrowRight, Wallet, Users, FileText, ShieldCheck, CheckCircle2, Circle } from 'lucide-react';
import api from '../../lib/api';
import useAsync from '../../lib/useAsync';
import { money, shortDate, dateRange, dateTime } from '../../lib/format';
import { Button, Card, Stat, Spinner, ErrorState, PageHeader, StatusBadge, cx } from '../../components/ui';

function formatActivity(e, t) {
  if (e.kind === 'booking_requested') return t('dashboard:operatorExtra.overview.events.requested', { ref: e.reference, count: e.seats, seats: e.seats });
  if (e.kind === 'booking_confirmed') return t('dashboard:operatorExtra.overview.events.confirmed', { ref: e.reference });
  if (e.kind === 'booking_rejected') return t('dashboard:operatorExtra.overview.events.rejected', { ref: e.reference });
  if (e.kind === 'announcement_posted') return t('dashboard:operatorExtra.overview.events.announcement', { title: e.title });
  return `${e.reference || ''} ${e.kind || ''}`.trim();
}
const activityLink = (e) => (e.kind === 'announcement_posted' ? `/operator/departures/${e.departureId}` : e.bookingId ? `/operator/bookings?focus=${e.bookingId}` : null);

/* First-run checklist with real states; hidden once the first trip is live and booking. */
function GettingStarted({ operator, verification, s, t }) {
  const items = [
    { done: true, label: t('dashboard:operatorExtra.overview.step1') },
    { done: operator.status === 'approved', label: t(`dashboard:operatorExtra.layout.${operator.status === 'approved' ? 'reviewTitle' : 'reviewTitle'}`, { defaultValue: operator.status }), to: operator.status === 'rejected' ? '/operator/profile' : null },
    { done: s.publishedTrips + s.draftTrips > 0, label: t('dashboard:operatorExtra.overview.step2'), to: '/operator/studio', cta: t('dashboard:operatorExtra.overview.step2Cta') },
    { done: s.upcomingDepartures > 0, label: t('dashboard:operatorExtra.overview.step3'), to: '/operator/packages', cta: t('dashboard:operatorExtra.overview.step3Cta') },
    { done: s.publishedTrips > 0, label: t('dashboard:operatorExtra.overview.step4'), to: '/operator/packages', cta: t('dashboard:operatorExtra.overview.step4Cta') },
  ];
  const done = items.filter((i) => i.done).length;
  if (done === items.length) return null;
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-extrabold">{t('dashboard:operatorExtra.overview.checklistTitle')}</h2>
        <p className="text-sm font-bold text-subtle">{done} / {items.length}</p>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-sand" role="progressbar" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done} aria-label={t('dashboard:operatorExtra.profile.setupProgressAria')}>
        <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${(done / items.length) * 100}%` }} />
      </div>
      <ul className="mt-4 space-y-2">
        {items.map((i) => (
          <li key={i.label} className="flex items-center gap-3 text-[15px]">
            {i.done ? <CheckCircle2 className="size-5 shrink-0 text-success" aria-hidden /> : <Circle className="size-5 shrink-0 text-line" aria-hidden />}
            <span className={cx('min-w-0 flex-1', i.done ? 'text-subtle line-through' : 'font-semibold')}>{i.label}</span>
            {!i.done && i.to && <Link to={i.to} className="ml-auto shrink-0 text-sm font-bold text-brand-ink hover:underline">{i.cta || t('dashboard:operatorExtra.packages.view')}</Link>}
          </li>
        ))}
      </ul>
      <p className="mt-4 flex items-start gap-2 border-t border-line pt-3 text-[13px] text-subtle">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          {t('dashboard:operatorExtra.overview.verifyPrefix')}{' '}
          {operator.verifiedAt && operator.status === 'approved'
            ? t('dashboard:operatorExtra.overview.verifyShown')
            : operator.verifiedAt
              ? t('dashboard:operatorExtra.overview.verifyChecked')
              : verification
                ? (verification.status === 'submitted' ? t('dashboard:operatorExtra.overview.verifySubmitted') : t('dashboard:operatorExtra.overview.verifyRejected'))
                : <Link to="/operator/profile" className="font-bold text-brand-ink underline">{t('dashboard:operatorExtra.overview.verifyNone')}</Link>}
        </span>
      </p>
    </Card>
  );
}

export default function OverviewPage() {
  const { t } = useTranslation(['dashboard', 'common']);
  const { operator, verification } = useOutletContext();
  const { data: s, error, loading, reload } = useAsync(() => api.get('/operator/stats'), []);
  if (loading && !s) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const payments = s.recordedPayments;
  return (
    <div className="space-y-8">
      <PageHeader eyebrow={operator.businessName} title={t('dashboard:operator.overviewTitle')} actions={<>
        <Button variant="secondary" size="sm" to="/operator/studio"><Sparkles className="size-4" />{t('dashboard:operator.studio')}</Button>
        <Button size="sm" to="/operator/packages/new"><Plus className="size-4" />{t('common:add')}</Button>
      </>} />

      <GettingStarted operator={operator} verification={verification} s={s} t={t} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 lg:gap-4">
        <Stat label={t('dashboard:operatorExtra.overview.publishedPackages')} value={s.publishedTrips} icon={Package} />
        <Stat label={t('dashboard:operatorExtra.overview.draftPackages')} value={s.draftTrips} hint={s.archivedTrips ? t('dashboard:operatorExtra.overview.archivedHint', { count: s.archivedTrips }) : undefined} icon={FileText} />
        <Stat label={t('dashboard:operatorExtra.overview.upcomingDepartures')} value={s.upcomingDepartures} icon={CalendarDays} />
        <Stat label={t('dashboard:operatorExtra.overview.pendingRequests')} value={s.pendingRequests} hint={s.pendingRequests ? t('dashboard:operatorExtra.overview.waitingConfirm') : t('dashboard:operatorExtra.overview.allCaughtUp')} icon={Clock} tone={s.pendingRequests ? 'warning' : undefined} />
        <Stat label={t('dashboard:operatorExtra.overview.confirmedTravellers')} value={s.confirmedTravellersUpcoming} hint={t('dashboard:operatorExtra.overview.onUpcoming')} icon={Users} />
        <Stat label={t('dashboard:operatorExtra.overview.offlinePayments')} value={payments.length ? payments.map((p) => money(p.total, p.currency)).join(' + ') : money(0, 'INR')} hint={t('dashboard:operatorExtra.overview.offlineNote')} icon={Wallet} />
      </div>
      <p className="-mt-4 text-xs text-subtle">{t('dashboard:operatorExtra.overview.offlineNote')}</p>

      <Card className="p-5">
        <h2 className="text-lg font-extrabold">{t('dashboard:operatorExtra.overview.recentActivity')}</h2>
        {s.recentActivity.length === 0 ? <p className="mt-3 text-[14px] text-subtle">{t('dashboard:operatorExtra.overview.recentActivityEmpty')}</p> : (
          <ul className="mt-3 divide-y divide-line">
            {s.recentActivity.map((e, i) => {
              const to = activityLink(e);
              const body = (
                <span className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:gap-3">
                  <span className="min-w-0 flex-1"><span className="block break-words font-semibold">{formatActivity(e, t)}</span>{e.trip && <span className="block truncate text-[13px] text-subtle">{e.trip}</span>}</span>
                  <span className="shrink-0 text-xs text-subtle">{dateTime(e.at)}</span>
                </span>
              );
              return <li key={`${e.kind}-${e.at}-${i}`}>{to ? <Link to={to} className="block hover:bg-ivory/60">{body}</Link> : body}</li>;
            })}
          </ul>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="min-w-0 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-extrabold">{t('dashboard:operatorExtra.overview.recentBookings')}</h2><Link to="/operator/bookings" className="text-sm font-bold text-brand-ink hover:underline">{t('common:viewAll')}</Link></div>
          {s.recentBookings.length === 0 ? <p className="mt-4 text-[14px] text-subtle">{t('dashboard:operatorExtra.overview.recentBookingsEmpty')}</p> : (
            <ul className="mt-3 divide-y divide-line">
              {s.recentBookings.map((b) => (
                <li key={b._id}>
                  <Link to={`/operator/bookings?focus=${b._id}`} className="flex items-center gap-3 py-3 hover:bg-ivory/60">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold">{b.contact?.name} <span className="font-medium text-subtle">· {b.seats}</span></p>
                      <p className="truncate text-[13px] text-subtle">{b.package?.title} · {b.departure ? shortDate(b.departure.startDate) : ''} · {dateTime(b.createdAt)}</p>
                    </div>
                    <StatusBadge status={b.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="min-w-0 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-extrabold">{t('dashboard:operatorExtra.overview.nextDepartures')}</h2><Link to="/operator/packages" className="text-sm font-bold text-brand-ink hover:underline">{t('dashboard:operator.packages')}</Link></div>
          {s.nextDepartures.length === 0 ? <p className="mt-4 text-[14px] text-subtle">{t('dashboard:operatorExtra.overview.nextDeparturesEmpty')}</p> : (
            <ul className="mt-3 divide-y divide-line">
              {s.nextDepartures.map((d) => {
                const booked = d.totalCapacity - d.seatsAvailable;
                return (
                  <li key={d._id}>
                    <Link to={`/operator/departures/${d._id}`} className="flex items-center gap-3 py-3 hover:bg-ivory/60">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-bold">{d.package?.title}</p>
                        <p className="text-[13px] text-subtle">{dateRange(d.startDate, d.endDate)}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="num text-sm font-extrabold">{booked}/{d.totalCapacity}</p>
                        <p className="text-[11px] font-semibold text-subtle">{t('dashboard:operatorExtra.overview.seatsHeld')}</p>
                      </div>
                      <ArrowRight className="size-4 shrink-0 text-subtle" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

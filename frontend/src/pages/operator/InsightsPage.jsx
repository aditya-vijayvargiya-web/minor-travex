import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BarChart3, CalendarDays, Eye, Inbox, CheckCircle2 } from 'lucide-react';
import api from '../../lib/api';
import useAsync from '../../lib/useAsync';
import { dateRange } from '../../lib/format';
import { Card, Stat, Spinner, ErrorState, EmptyState, PageHeader, Tabs, StatusBadge } from '../../components/ui';

/* Basic insights, limited to events the product actually records: public listing views,
   booking requests, confirmations and seat occupancy. No revenue or conversion figures. */
export default function InsightsPage() {
  const { t } = useTranslation('dashboard');
  const [days, setDays] = useState('30');
  const { data, error, loading, reload } = useAsync(() => api.get('/operator/insights', { params: { days } }), [days]);

  return (
    <div className="space-y-6">
      <PageHeader title={t('operator.insights')}>{t('operatorExtra.insights.subtitle')}</PageHeader>
      <Tabs className="w-fit max-w-full" value={days} onChange={setDays} tabs={[{ value: '7', label: t('operatorExtra.insights.last7') }, { value: '30', label: t('operatorExtra.insights.last30') }, { value: '90', label: t('operatorExtra.insights.last90') }]} />

      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:gap-4">
            <Stat label={t('operatorExtra.insights.listingViews')} value={data.totals.views} hint={t('operatorExtra.insights.viewsHint')} icon={Eye} />
            <Stat label={t('operatorExtra.insights.bookingRequests')} value={data.totals.requests} hint={t('operatorExtra.insights.requestsHint')} icon={Inbox} />
            <Stat label={t('operatorExtra.insights.bookingsConfirmed')} value={data.totals.confirmed} hint={t('operatorExtra.insights.confirmedHint')} icon={CheckCircle2} />
          </div>
          <p className="-mt-2 text-xs text-subtle">{t('operatorExtra.insights.viewsNote')}</p>

          <Card className="overflow-hidden">
            <h2 className="border-b border-line px-5 py-4 text-lg font-extrabold">{t('operatorExtra.insights.byPackage')}</h2>
            {data.perPackage.length === 0 ? (
              <EmptyState className="m-5" icon={BarChart3} title={t('operatorExtra.insights.noPackagesTitle')}>{t('operatorExtra.insights.noPackagesBody')}</EmptyState>
            ) : (
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t('operatorExtra.insights.tableAria')}>
                <table className="w-full min-w-[520px] text-left text-[14px]">
                  <thead className="bg-sand/60 text-xs font-extrabold uppercase tracking-wider text-subtle">
                    <tr><th scope="col" className="px-5 py-3">{t('operatorExtra.insights.colPackage')}</th><th scope="col" className="px-3 py-3 text-right">{t('operatorExtra.insights.colViews')}</th><th scope="col" className="px-3 py-3 text-right">{t('operatorExtra.insights.colRequests')}</th><th scope="col" className="px-5 py-3 text-right">{t('operatorExtra.insights.colConfirmed')}</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.perPackage.map((p) => (
                      <tr key={p._id}>
                        <th scope="row" className="px-5 py-3 font-bold"><div className="flex flex-wrap items-center gap-2"><Link to={`/operator/packages/${p._id}`} className="hover:text-brand-ink">{p.title}</Link><StatusBadge status={p.status} /></div></th>
                        <td className="num px-3 py-3 text-right">{p.views}</td>
                        <td className="num px-3 py-3 text-right">{p.requests}</td>
                        <td className="num px-5 py-3 text-right">{p.confirmed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="text-lg font-extrabold">{t('operatorExtra.insights.occupancyHeading')}</h2>
            <p className="mt-1 text-sm text-subtle">{t('operatorExtra.insights.occupancySub')}</p>
            {data.occupancy.length === 0 ? <p className="mt-4 text-[14px] text-subtle">{t('operatorExtra.insights.occupancyEmpty')}</p> : (
              <ul className="mt-4 space-y-4">
                {data.occupancy.map((d) => {
                  const pct = (n) => `${(n / d.totalCapacity) * 100}%`;
                  const summary = t('operatorExtra.insights.seatsSummary', { confirmed: d.confirmedSeats, requested: d.requestedSeats, open: d.seatsAvailable });
                  return (
                    <li key={d._id}>
                      <Link to={`/operator/departures/${d._id}`} className="block rounded-xl p-2 -m-2 hover:bg-ivory">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="font-bold">{d.trip} <span className="font-medium text-subtle"><CalendarDays className="mb-0.5 inline size-3.5" aria-hidden /> {dateRange(d.startDate)}</span></p>
                          <p className="num text-sm font-bold">{summary} <span className="text-subtle">/ {d.totalCapacity}</span></p>
                        </div>
                        <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-sand" role="img" aria-label={summary}>
                          <span className="h-full bg-success" style={{ width: pct(d.confirmedSeats) }} />
                          <span className="h-full bg-warning/70" style={{ width: pct(d.requestedSeats) }} />
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

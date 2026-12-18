import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BadgeCheck, MapPin, Phone, Mail, AtSign, Globe, Star, Compass } from 'lucide-react';
import api from '../lib/api';
import useAsync from '../lib/useAsync';
import usePageTitle from '../lib/usePageTitle';
import { Badge, Button, SafeImage, Spinner, EmptyState } from '../components/ui';
import { TripCard } from '../design/Cards';
import { date } from '../lib/format';

export default function OrganiserPage() {
  const { t } = useTranslation(['common', 'trips']);
  const { slug } = useParams();
  const { data: op, loading, error } = useAsync(() => api.get(`/organisers/${slug}`), [slug]);
  usePageTitle(op?.businessName);
  if (loading) return <Spinner className="py-40" />;
  if (error) return <div className="mx-auto max-w-2xl px-4 py-24"><EmptyState title={t('common:states.notFoundTitle')} action={<Button to="/trips">{t('trips:catalog.browseTrips')}</Button>}>{error.message}</EmptyState></div>;
  return (
    <div className="mx-auto w-full px-4 py-8 sm:px-6 lg:px-10 xl:px-14 lg:py-12">
      <div className="rounded-[32px] bg-sand p-5 sm:p-10">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          {op.logoUrl ? <SafeImage src={op.logoUrl} alt="" className="size-20 shrink-0 rounded-3xl" /> : <div className="grid size-20 shrink-0 place-items-center rounded-3xl bg-action text-3xl font-extrabold text-white">{op.businessName[0]}</div>}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="break-words text-3xl font-extrabold sm:text-4xl">{op.businessName}</h1>
              {op.verified ? <Badge tone="success" icon={BadgeCheck}>{t('common:verified')}</Badge> : <Badge>{t('trips:detail.notYetVerified')}</Badge>}
              {op.isDemo && <Badge tone="dark">{t('common:demo')}</Badge>}
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[15px] font-semibold text-subtle">
              {op.location && <span className="flex items-center gap-1"><MapPin className="size-4 shrink-0 text-brand" />{op.location}</span>}
              {op.foundedYear && <span>{t('common:organiserPublic.since', { year: op.foundedYear })}</span>}
              <span>{date(op.memberSince, { month: 'short', year: 'numeric' })}</span>
              {op.rating.count > 0 && <span className="flex items-center gap-1"><Star className="size-4 shrink-0 fill-brand text-brand" />{op.rating.average} ({op.rating.count})</span>}
            </p>
          </div>
        </div>
        {op.description && <p className="mt-6 max-w-3xl text-[16px] leading-relaxed text-ink/85">{op.description}</p>}
        <div className="mt-6 flex flex-wrap gap-2">
          {op.contactPhone && <a href={`tel:${op.contactPhone.replace(/\s/g, '')}`} className="flex min-w-0 max-w-full items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold ring-1 ring-line hover:ring-brand-soft"><Phone className="size-4 shrink-0 text-brand" /><span className="truncate">{op.contactPhone}</span></a>}
          {op.contactEmail && <a href={`mailto:${op.contactEmail}`} className="flex min-w-0 max-w-full items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold ring-1 ring-line hover:ring-brand-soft"><Mail className="size-4 shrink-0 text-brand" /><span className="break-all">{op.contactEmail}</span></a>}
          {op.instagram && <span className="flex min-w-0 max-w-full items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold ring-1 ring-line"><AtSign className="size-4 shrink-0 text-brand" /><span className="truncate">{op.instagram.replace(/^@/, '')}</span></span>}
          {op.website && <a href={op.website} target="_blank" rel="noreferrer noopener" className="flex min-w-0 max-w-full items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold ring-1 ring-line hover:ring-brand-soft"><Globe className="size-4 shrink-0 text-brand" /><span className="truncate">{op.website}</span></a>}
        </div>
      </div>
      <h2 className="mb-5 mt-12 text-2xl font-extrabold">{t('common:organiserPublic.tripsBy', { name: op.businessName })}</h2>
      {op.trips.length ? <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{op.trips.map((trip) => <TripCard key={trip._id} trip={trip} />)}</div>
        : <EmptyState icon={Compass} title={t('trips:home.featured.emptyTitle')} />}
    </div>
  );
}

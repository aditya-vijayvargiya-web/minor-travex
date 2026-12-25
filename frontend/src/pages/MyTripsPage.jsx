import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  CalendarDays, Compass, ChevronRight, Heart, MapPin, Route, Share2, ShieldCheck, UserPlus, Trash2, Edit3, Send, Clock, RefreshCw,
} from 'lucide-react';
import { getSavedPlans, deleteSavedItinerary, shareSavedItinerary, removeFavouriteDestination } from '../lib/planner';
import api from '../lib/api';
import useAsync from '../lib/useAsync';
import usePageTitle from '../lib/usePageTitle';
import { useAuth } from '../lib/auth';
import { Button, Tabs, StatusBadge, SafeImage, Spinner, EmptyState, ErrorState, Input, Select, Textarea, Badge, Modal, Notice } from '../components/ui';
import { money, dateRange, daysUntil, dateTime } from '../lib/format';
import { nameError, optionalPhoneError, safeEmailError, PHONE_MAX_LENGTH } from '../lib/validation';
import { NEXT_STEP } from '../design/BookingProgress';
import { getMyGroups } from '../lib/groups';
import { getSavedTrips } from '../lib/saved';
import { TripCard } from '../design/Cards';
import { GridSkeleton } from '../design/Feedback';
import ShareTripModal from '../components/ShareTripModal';

const SHARE_TONE = { SENT: 'brand', DELIVERED: 'success', FAILED: 'danger' };
const VALID_TABS = new Set(['upcoming', 'planned', 'contacts', 'shares', 'past']);

function TrustedContactsTab({ savedTrips, onShared }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const { data, loading, error, reload } = useAsync(() => api.get('/trusted-contacts'), []);
  const [modal, setModal] = useState(null); // null | { mode: 'add'|'edit', contact }
  const [form, setForm] = useState({ name: '', email: '', phone: '', relationship: 'family', notes: '', isPrimary: false });
  const [formTouched, setFormTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shareTrip, setShareTrip] = useState(null);

  const contactErrs = {
    name: nameError(form.name),
    email: safeEmailError(form.email, { required: true }),
    phone: optionalPhoneError(form.phone),
    notes: form.notes.length > 300 ? 'Notes must be 300 characters or fewer' : undefined,
  };
  const contactValid = !contactErrs.name && !contactErrs.email && !contactErrs.phone && !contactErrs.notes;

  const openAdd = () => {
    setForm({ name: '', email: '', phone: '', relationship: 'family', notes: '', isPrimary: false });
    setFormTouched(false);
    setModal({ mode: 'add' });
  };
  const openEdit = (c) => {
    setForm({ name: c.name, email: c.email, phone: c.phone || '', relationship: c.relationship || 'family', notes: c.notes || '', isPrimary: Boolean(c.isPrimary) });
    setFormTouched(false);
    setModal({ mode: 'edit', id: c._id });
  };

  const saveContact = async (e) => {
    e.preventDefault();
    setFormTouched(true);
    if (!contactValid) return;
    setBusy(true);
    try {
      const payload = {
        ...form,
        name: form.name.trim(),
        email: form.email.trim().toLowerCase(),
        phone: form.phone.trim(),
        notes: form.notes.trim(),
      };
      if (modal.mode === 'add') {
        await api.post('/trusted-contacts', payload);
      } else {
        await api.put(`/trusted-contacts/${modal.id}`, payload);
      }
      toast.success(t('common:notifications.saved'));
      setModal(null);
      reload({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally { setBusy(false); }
  };

  const removeContact = async (c) => {
    try {
      await api.delete(`/trusted-contacts/${c._id}`);
      toast.success(t('common:saved'));
      reload({ silent: true });
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-line bg-sand/60 p-5">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold"><ShieldCheck className="size-5 text-success" aria-hidden />{t('dashboard:myTrips.trustedContactsHeading')}</h2>
          <p className="mt-0.5 text-sm text-subtle">{t('dashboard:myTrips.shareModal.addQuickCopy')}</p>
        </div>
      </div>

      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : data.length === 0 ? (
        <EmptyState icon={ShieldCheck} title={t('dashboard:myTrips.noContacts')} action={<Button onClick={openAdd}><UserPlus className="size-4" />{t('dashboard:myTrips.addContact')}</Button>}>
          {t('dashboard:myTrips.shareModal.addQuickCopy')}
        </EmptyState>
      ) : (
        <div className="grid gap-3">
          {data.map((c) => (
            <div key={c._id} className="flex flex-col justify-between gap-3 rounded-3xl border border-line bg-white p-5 sm:flex-row sm:items-center">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-extrabold">{c.name}</p>
                  <Badge tone="brand">{t(`dashboard:myTrips.relationships.${c.relationship || 'other'}`, { defaultValue: c.relationship })}</Badge>
                  {c.isPrimary && <Badge tone="success">{t('common:verified')}</Badge>}
                </div>
                <p className="mt-1 break-all text-sm text-subtle">{c.email}{c.phone ? ` · ${c.phone}` : ''}</p>
                {c.notes && <p className="mt-1 break-words text-xs text-subtle">{c.notes}</p>}
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {savedTrips.length > 0 && (
                  <Button size="sm" variant="secondary" onClick={() => setShareTrip(savedTrips[0])}>
                    <Send className="size-3.5" />{t('common:share')}
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => openEdit(c)} aria-label={`${t('common:edit')} ${c.name}`}><Edit3 className="size-4" />{t('common:edit')}</Button>
                <Button size="sm" variant="ghost" onClick={() => removeContact(c)} aria-label={`${t('common:delete')} ${c.name}`}><Trash2 className="size-4 text-danger" /></Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={Boolean(modal)} onClose={() => setModal(null)} title={modal?.mode === 'edit' ? t('common:edit') : t('dashboard:myTrips.addContact')}>
        <form onSubmit={saveContact} className="space-y-4" noValidate>
          <Input label={t('dashboard:myTrips.contactName')} required value={form.name} error={(formTouched || form.name) ? contactErrs.name : undefined} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input label={t('dashboard:myTrips.contactEmail')} type="email" required value={form.email} error={(formTouched || form.email) ? contactErrs.email : undefined} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Input label={t('dashboard:myTrips.contactPhone')} type="tel" maxLength={PHONE_MAX_LENGTH} value={form.phone} error={form.phone ? contactErrs.phone : undefined} onChange={(e) => setForm({ ...form, phone: e.target.value })} hint={t('common:optional')} />
          <Select label={t('dashboard:myTrips.relationship')} value={form.relationship} onChange={(e) => setForm({ ...form, relationship: e.target.value })}>
            <option value="family">{t('dashboard:myTrips.relationships.family')}</option>
            <option value="friend">{t('dashboard:myTrips.relationships.friend')}</option>
            <option value="partner">{t('dashboard:myTrips.relationships.partner')}</option>
            <option value="colleague">{t('dashboard:myTrips.relationships.colleague')}</option>
            <option value="emergency">{t('dashboard:myTrips.relationships.emergency')}</option>
            <option value="other">{t('dashboard:myTrips.relationships.other')}</option>
          </Select>
          <Textarea label={t('common:optional')} rows={2} maxLength={300} value={form.notes} error={contactErrs.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
            <input type="checkbox" checked={form.isPrimary} onChange={(e) => setForm({ ...form, isPrimary: e.target.checked })} className="size-4 accent-[#F26A2E]" />
            <span>{t('dashboard:myTrips.trustedContactsHeading')}</span>
          </label>
          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <Button variant="ghost" onClick={() => setModal(null)}>{t('common:cancel')}</Button>
            <Button type="submit" loading={busy} disabled={!contactValid}>{t('dashboard:myTrips.saveContact')}</Button>
          </div>
        </form>
      </Modal>

      {shareTrip && <ShareTripModal open onClose={() => { setShareTrip(null); onShared?.(); }} trip={shareTrip} />}
    </div>
  );
}

function SharingHistoryTab() {
  const { t } = useTranslation(['dashboard', 'trips', 'common']);
  const { data, loading, error, reload } = useAsync(() => api.get('/shares'), []);
  const [retryingId, setRetryingId] = useState(null);

  const retryShare = async (shareId) => {
    setRetryingId(shareId);
    try {
      await api.post(`/shares/${shareId}/retry`);
      toast.success(t('dashboard:myTrips.shareModal.sentSuccess'));
      setTimeout(() => reload({ silent: true }), 500);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setRetryingId(null);
    }
  };

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data.length) {
    return (
      <EmptyState icon={Send} title={t('dashboard:myTrips.sharesEmpty')} action={<Button to="/trips">{t('dashboard:myTrips.browseTrips')}</Button>} />
    );
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-end">
        <Button size="sm" variant="ghost" onClick={() => reload({ silent: true })}>
          <RefreshCw className="size-3.5" />{t('dashboard:myTrips.refreshStatus')}
        </Button>
      </div>
      {data.map((s) => (
        <div key={s._id} className="rounded-3xl border border-line bg-white p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link to={`/trips/${s.tripSnapshot?.slug}`} className="text-base font-extrabold [overflow-wrap:anywhere] hover:text-brand-ink">{s.tripSnapshot?.title}</Link>
                <Badge tone={SHARE_TONE[s.status] || 'brand'}>{s.status}</Badge>
              </div>
              <p className="mt-1 break-all text-sm text-subtle">
                {s.contactSnapshot?.name} ({s.contactSnapshot?.email}) · {dateTime(s.createdAt)}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <p className="text-xs font-semibold text-subtle">
                {dateTime(s.deliveredAt || s.sentAt)}
              </p>
              {s.status === 'FAILED' && (
                <Button size="sm" variant="secondary" loading={retryingId === s._id} onClick={() => retryShare(s._id)}>
                  <RefreshCw className="size-3.5" />{t('common:retry')}
                </Button>
              )}
            </div>
          </div>
          <div className="mt-3 break-words rounded-2xl bg-sand/70 p-3 text-xs text-ink/85">
            <p><strong>{t('trips:home.fields.destination')}:</strong> {s.tripSnapshot?.destination} · <strong>{t('trips:home.fields.pickupCity')}:</strong> {s.tripSnapshot?.pickupLocation}</p>
            <p className="mt-0.5"><strong>{t('trips:booking.organiser')}:</strong> {s.tripSnapshot?.organizerName} {s.tripSnapshot?.organizerContact?.phone ? `(${s.tripSnapshot.organizerContact.phone})` : ''}</p>
          </div>
          {Array.isArray(s.notifications) && s.notifications.length > 0 && (
            <div className="mt-3 space-y-1.5 border-t border-line pt-3">
              {s.notifications.map((n) => (
                <div key={n._id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-ivory px-3 py-2 text-xs">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] text-subtle">#{String(n._id).slice(-6)}</span>
                    <Badge tone={SHARE_TONE[n.status] || 'brand'}>{n.channel.toUpperCase()} · {n.status}</Badge>
                    <span className="break-all text-subtle">{n.recipient}</span>
                  </div>
                  <span className="text-[11px] text-subtle">
                    {dateTime(n.deliveredAt || n.sentAt || n.failedAt)}
                  </span>
                  {n.errorMessage && <p className="w-full text-[11px] font-semibold text-danger">{n.errorMessage}</p>}
                </div>
              ))}
            </div>
          )}
          {s.failureReason && !s.notifications?.length && <p className="mt-2 text-xs font-semibold text-danger">{s.failureReason}</p>}
        </div>
      ))}
    </div>
  );
}

function PlannedItinerariesTab({ planned, saved }) {
  const { t } = useTranslation(['dashboard', 'trips', 'common']);
  const { data, loading, error, reload } = planned;
  const savedItems = saved?.data?.items || [];
  const delPlan = async (id) => {
    try {
      await deleteSavedItinerary(id);
      toast.success(t('common:saved'));
      reload({ silent: true });
    } catch (err) {
      toast.error(err.message);
    }
  };
  const copyShare = async (id) => {
    try {
      const res = await shareSavedItinerary(id);
      await navigator.clipboard?.writeText(`${window.location.origin}${res.path}`).catch(() => {});
      toast.success(t('common:notifications.copied'));
    } catch (err) {
      toast.error(err.message);
    }
  };
  const dropFav = async (name) => {
    try {
      await removeFavouriteDestination(name);
      toast.success(t('common:saved'));
      reload({ silent: true });
    } catch (err) {
      toast.error(err.message);
    }
  };

  const itineraries = data?.itineraries || [];
  const favs = data?.favouriteDestinations || [];
  const recent = data?.recentSearches || [];

  return (
    <div className="space-y-6">
      <div className="rounded-3xl border border-line bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-extrabold"><Heart className="size-5 text-brand" aria-hidden />{t('dashboard:myTrips.stats.savedTrips')}</h2>
          <Button size="sm" variant="secondary" to="/trips">{t('dashboard:myTrips.browseTrips')}</Button>
        </div>
        {saved?.loading && !saved?.data ? (
          <div className="mt-4"><GridSkeleton count={2} label={t('common:states.loadingTrips')} /></div>
        ) : saved?.error ? (
          <div className="mt-4"><ErrorState error={saved.error} onRetry={saved.reload} /></div>
        ) : savedItems.length === 0 ? (
          <p className="mt-3 text-sm text-subtle">{t('dashboard:myTrips.bookingsEmpty')}</p>
        ) : (
          <>
            <div className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {savedItems.map((tr) => <TripCard key={tr._id} trip={tr} />)}
            </div>
            {saved.data?.unavailable > 0 && <p className="mt-3 text-sm text-subtle">+{saved.data.unavailable}</p>}
          </>
        )}
      </div>

      <div className="rounded-3xl border border-line bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-extrabold"><Route className="size-5 text-brand" aria-hidden />{t('dashboard:myTrips.tabs.planned')}</h2>
          <Button size="sm" to="/plan">{t('dashboard:myTrips.openPlanner')}</Button>
        </div>
        {loading && !data ? (
          <div className="mt-4"><GridSkeleton count={2} label={t('common:loading')} /></div>
        ) : error ? (
          <div className="mt-4"><ErrorState error={error} onRetry={reload} /></div>
        ) : itineraries.length === 0 ? (
          <p className="mt-3 text-sm text-subtle">{t('dashboard:myTrips.plannedEmptyCopy')}</p>
        ) : (
          <div className="mt-4 space-y-3">
            {itineraries.map((it) => (
              <div key={it._id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-ivory/50 p-4">
                <div className="min-w-0">
                  <p className="font-extrabold text-ink">{it.title}</p>
                  <p className="mt-0.5 text-xs font-semibold text-subtle">
                    {it.origin?.name} → {it.destination?.name} · {it.days}D · {it.travellers} traveller{Number(it.travellers) > 1 ? 's' : ''}
                    {it.travellerProfile?.summaryLabel ? ` (${it.travellerProfile.summaryLabel})` : ''}
                    {it.budgetSummary?.totalGroupCostInr ? ` · ${money(it.budgetSummary.totalGroupCostInr, 'INR')}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="soft"
                    to={it.shareToken
                      ? `/plan?shared=${it.shareToken}`
                      : `/plan?from=${encodeURIComponent(it.origin?.name || '')}&to=${encodeURIComponent(it.destination?.name || '')}&days=${it.days}&travellers=${it.travellers}${Array.isArray(it.travellerAges) && it.travellerAges.length === Number(it.travellers) ? `&ages=${it.travellerAges.join(',')}` : ''}`}
                  >
                    {t('dashboard:myTrips.openPlan')}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => copyShare(it._id)}><Share2 className="size-3.5" />{t('common:share')}</Button>
                  <Button size="sm" variant="ghost" onClick={() => delPlan(it._id)} aria-label={t('dashboard:myTrips.deletePlan')}><Trash2 className="size-4 text-danger" /></Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-3xl border border-line bg-white p-5">
          <h3 className="flex items-center gap-2 text-base font-extrabold"><Heart className="size-4 text-brand" aria-hidden />{t('dashboard:myTrips.favouriteDestinations')}</h3>
          {favs.length === 0 ? (
            <p className="mt-2 text-xs text-subtle">{t('common:states.noData')}</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {favs.map((f) => (
                <li key={f.name} className="flex items-center justify-between gap-2 rounded-xl bg-ivory px-3 py-2 text-xs font-bold">
                  <Link to={f.slug ? `/places/${f.slug}` : `/plan?to=${encodeURIComponent(f.name)}&tab=explore`} className="inline-flex min-w-0 items-center gap-1.5 text-brand-ink hover:underline">
                    <MapPin className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{f.name}{f.state ? `, ${f.state}` : ''}</span>
                  </Link>
                  <button type="button" onClick={() => dropFav(f.name)} className="min-h-8 shrink-0 px-1 text-subtle hover:text-danger">{t('common:remove')}</button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-3xl border border-line bg-white p-5">
          <h3 className="flex items-center gap-2 text-base font-extrabold"><Clock className="size-4 text-brand" aria-hidden />{t('dashboard:myTrips.recentSearches')}</h3>
          {recent.length === 0 ? (
            <p className="mt-2 text-xs text-subtle">{t('common:states.noData')}</p>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {recent.map((r, i) => (
                <Link key={`${r.fromName}-${r.toName}-${i}`} to={`/plan?from=${encodeURIComponent(r.fromName)}&to=${encodeURIComponent(r.toName)}`} className="max-w-full break-words rounded-full bg-sand px-3 py-1.5 text-xs font-bold text-ink hover:bg-peach">
                  {r.fromName} → {r.toName}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function MyTripsPage() {
  const { t } = useTranslation(['dashboard', 'trips', 'common']);
  usePageTitle(t('dashboard:myTrips.pageTitle'));
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const rawTab = params.get('tab') || 'upcoming';
  const normalizedTab = rawTab === 'saved' ? 'planned' : rawTab;
  const tab = VALID_TABS.has(normalizedTab) ? normalizedTab : 'upcoming';

  const changeTab = (next) => {
    setParams(next === 'upcoming' ? {} : { tab: next }, { replace: true });
  };

  const { data, loading, error, reload } = useAsync(() => api.get('/bookings/mine'), []);
  const saved = useAsync(getSavedTrips, []);
  const planned = useAsync(getSavedPlans, []);
  const dashboard = useAsync(() => api.get('/auth/dashboard'), []);
  const chats = useAsync(getMyGroups, []);

  const groups = useMemo(() => {
    const now = new Date();
    const list = data || [];
    return {
      upcoming: list.filter((b) => ['requested', 'confirmed'].includes(b.status) && new Date(b.departure?.endDate) >= now),
      past: list.filter((b) => b.status === 'confirmed' && new Date(b.departure?.endDate) < now),
    };
  }, [data]);
  const items = groups[tab] || [];
  const unreadFor = (depId) => chats.data?.items.find((g) => String(g.departureId) === String(depId))?.unread || 0;
  const savedAndPlannedCount = (planned.data?.itineraries?.length ?? 0) + (saved.data?.items?.length ?? 0);

  return (
    <div className="mx-auto w-full px-4 py-8 sm:px-6 lg:px-10 xl:px-14 lg:py-12">
      <p className="text-sm font-bold text-brand-ink">{user.name.split(' ')[0]}</p>
      <h1 className="text-3xl font-extrabold sm:text-4xl">{t('dashboard:myTrips.heading')}</h1>
      <div className="mt-8 w-full min-w-0">
        <Tabs
          fullWidth
          value={tab}
          onChange={changeTab}
          data-testid="my-trips-tabs"
          tabs={[
            { value: 'upcoming', label: t('dashboard:myTrips.tabs.bookings'), count: groups.upcoming.length },
            { value: 'planned', label: t('dashboard:myTrips.tabs.planned'), count: savedAndPlannedCount },
            { value: 'contacts', label: t('dashboard:myTrips.tabs.contacts'), count: dashboard.data?.counts?.contacts },
            { value: 'shares', label: t('dashboard:myTrips.tabs.shares'), count: dashboard.data?.counts?.shares },
            { value: 'past', label: 'Past', count: groups.past.length },
          ]}
        />

        <div className="mt-5">
          {tab === 'planned' ? (
            <PlannedItinerariesTab planned={planned} saved={saved} />
          ) : tab === 'contacts' ? (
            <TrustedContactsTab savedTrips={saved.data?.items || []} onShared={() => dashboard.reload({ silent: true })} />
          ) : tab === 'shares' ? (
            <SharingHistoryTab />
          ) : (
            <div className="space-y-3">
              {loading ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : items.length === 0 ? (
                <EmptyState icon={Compass} title={t('dashboard:myTrips.bookingsEmpty')} action={tab === 'upcoming' && <Button to="/trips">{t('dashboard:myTrips.browseTrips')}</Button>}>
                  {tab === 'upcoming' ? t('dashboard:myTrips.bookingsEmptyCopy') : null}
                </EmptyState>
              ) : items.map((b) => {
                const days = daysUntil(b.departure.startDate);
                return (
                  <Link key={b._id} to={`/bookings/${b._id}`} className="group flex flex-col overflow-hidden rounded-3xl border border-line bg-white transition hover:border-brand-soft hover:shadow-soft sm:flex-row">
                    <SafeImage src={b.package?.coverImage} alt="" className="aspect-[16/9] w-full shrink-0 sm:aspect-auto sm:w-44" sizes="(min-width:640px) 180px, 100vw" />
                    <div className="flex min-w-0 flex-1 items-center gap-3 p-4 sm:p-5">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2"><StatusBadge status={b.status} />{tab === 'upcoming' && days >= 0 && <Badge tone="brand">{days}D</Badge>}</div>
                        <h3 className="mt-1.5 truncate text-[17px] font-extrabold group-hover:text-brand-ink">{b.package?.title}</h3>
                        <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold text-subtle"><CalendarDays className="size-4 shrink-0 text-brand" /><span className="truncate">{dateRange(b.departure.startDate, b.departure.endDate)}</span></p>
                        <p className="mt-0.5 text-[13px] text-subtle">{b.seats} · <span className="num">{money(b.totalAmount, b.currency)}</span> · {b.reference}</p>
                        <p className="mt-1.5 text-[13px] font-semibold text-ink/80">{t(`trips:booking.nextStep.${b.status}`, { defaultValue: NEXT_STEP[b.status] })}</p>
                        {b.status === 'confirmed' && unreadFor(b.departure._id) > 0 && <p className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-action px-2.5 py-0.5 text-xs font-extrabold text-white">{unreadFor(b.departure._id)}</p>}
                      </div>
                      <ChevronRight className="hidden size-5 shrink-0 text-subtle transition group-hover:translate-x-0.5 sm:block" />
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

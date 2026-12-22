import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { ArrowLeft, Download, Pencil, Pin, Trash2, Megaphone, Users, CalendarDays, MessagesSquare } from 'lucide-react';
import api from '../../lib/api';
import useAsync from '../../lib/useAsync';
import { money, dateRange, date, dateTime, toInputDate, todayInputDate } from '../../lib/format';
import { Button, Card, Badge, Input, Textarea, Select, StatusBadge, Spinner, ErrorState, Modal, Notice } from '../../components/ui';
import {
  BUDGET_MAX_INR, bookingDeadlineError, endDateError, integerRangeError, optionalPhoneError, positivePriceError, startDateError, PHONE_MAX_LENGTH,
} from '../../lib/validation';
import { apiUrl, getAnnouncementKinds, getGenderLabels } from './_shared';

function EditDeparture({ dep, open, onClose, onSaved }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const [form, setForm] = useState(() => ({
    startDate: toInputDate(dep.startDate), endDate: toInputDate(dep.endDate), price: String(dep.price), totalCapacity: String(dep.totalCapacity),
    bookingDeadline: toInputDate(dep.bookingDeadline), pickupPoint: dep.pickupPoint || '', reportingTime: dep.reportingTime || '',
    driverName: dep.driverName || '', driverPhone: dep.driverPhone || '',
    vehicleModel: dep.vehicleModel || '', vehicleNumber: dep.vehicleNumber || '',
    status: dep.status,
  }));
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setErr(''); };
  const today = todayInputDate();
  const origStart = toInputDate(dep.startDate);
  const origDeadline = toInputDate(dep.bookingDeadline);
  const heldSeats = Math.max(0, Number(dep.totalCapacity || 0) - Number(dep.seatsAvailable || 0));

  const validateEdit = () => {
    if (!form.startDate || !form.endDate) return t('dashboard:operatorExtra.departure.datesRequiredError');
    const sErr = startDateError(form.startDate, form.startDate !== origStart ? today : null);
    if (sErr) return form.startDate !== origStart && form.startDate < today ? t('dashboard:operatorExtra.departure.startDatePastError') : sErr;
    const eErr = endDateError(form.endDate, form.startDate, null);
    if (eErr) return form.endDate < form.startDate ? t('dashboard:operatorExtra.departure.returnDateAfterError') : eErr;
    if (form.bookingDeadline) {
      const dlErr = bookingDeadlineError(form.bookingDeadline, form.startDate, form.bookingDeadline !== origDeadline ? today : null);
      if (dlErr) return dlErr;
    }
    const pErr = positivePriceError(form.price, { label: 'Price', required: true, allowZero: true, max: BUDGET_MAX_INR });
    if (pErr) return form.price === '' ? t('dashboard:operatorExtra.departure.priceError') : pErr;
    const capErr = integerRangeError(form.totalCapacity, { label: 'Total capacity', required: true, min: Math.max(1, heldSeats), max: 500 });
    if (capErr) return capErr;
    const phErr = optionalPhoneError(form.driverPhone);
    if (phErr) return phErr;
    return '';
  };
  const liveErr = validateEdit();

  const save = async () => {
    if (liveErr) { setErr(liveErr); return; }
    setErr('');
    setSaving(true);
    try {
      await api.put(`/operator/departures/${dep._id}`, { ...form, price: Number(form.price), totalCapacity: Number(form.totalCapacity), bookingDeadline: form.bookingDeadline || null });
      toast.success(t('dashboard:operatorExtra.departure.updatedToast'));
      onSaved();
      onClose();
    } catch (e) {
      setErr(e.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={t('dashboard:operatorExtra.departure.editTitle')} footer={<><Button variant="ghost" onClick={onClose}>{t('common:cancel')}</Button><Button loading={saving} disabled={Boolean(liveErr)} onClick={save}>{t('common:save')}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {(err || liveErr) && <Notice tone="danger" className="sm:col-span-2">{err || liveErr}</Notice>}
        <Input label={t('dashboard:operatorExtra.departure.departureDate')} type="date" min={origStart && origStart < today ? origStart : today} value={form.startDate} onChange={set('startDate')} required />
        <Input label={t('dashboard:operatorExtra.departure.returnDate')} type="date" min={form.startDate || today} value={form.endDate} onChange={set('endDate')} required />
        <Input label={t('dashboard:operatorExtra.departure.pricePerPerson')} type="number" min="0" max={BUDGET_MAX_INR} value={form.price} onChange={set('price')} hint={t('dashboard:operatorExtra.departure.appliesNewHint')} required />
        <Input label={t('dashboard:operatorExtra.departure.totalCapacity')} type="number" min={Math.max(1, heldSeats)} max="500" value={form.totalCapacity} onChange={set('totalCapacity')} hint={t('dashboard:operatorExtra.departure.seatsAlreadyTaken', { taken: heldSeats })} required />
        <Input label={t('dashboard:operatorExtra.departure.bookingDeadline')} type="date" min={origDeadline && origDeadline < today ? origDeadline : today} max={form.startDate || undefined} value={form.bookingDeadline} onChange={set('bookingDeadline')} />
        <Select label={t('dashboard:operatorExtra.departure.statusLabel')} value={form.status} onChange={set('status')}>
          <option value="open">{t('dashboard:operatorExtra.departure.statusOpen')}</option><option value="closed">{t('dashboard:operatorExtra.departure.statusClosed')}</option><option value="completed">{t('dashboard:operatorExtra.departure.statusCompleted')}</option><option value="cancelled">{t('dashboard:operatorExtra.departure.statusCancelled')}</option>
        </Select>
        <Input label={t('dashboard:operatorExtra.departure.pickupPoint')} value={form.pickupPoint} onChange={set('pickupPoint')} className="sm:col-span-2" />
        <Input label={t('dashboard:operatorExtra.departure.reportingTime')} value={form.reportingTime} onChange={set('reportingTime')} placeholder={t('dashboard:operatorExtra.departure.reportingPlaceholder')} />
        <Input label={t('dashboard:operatorExtra.departure.driverName')} value={form.driverName} onChange={set('driverName')} placeholder={t('dashboard:operatorExtra.departure.driverPlaceholder')} />
        <Input label={t('dashboard:operatorExtra.departure.driverPhone')} type="tel" maxLength={PHONE_MAX_LENGTH} value={form.driverPhone} error={form.driverPhone ? optionalPhoneError(form.driverPhone) : undefined} onChange={set('driverPhone')} placeholder={t('dashboard:operatorExtra.departure.phonePlaceholder')} />
        <Input label={t('dashboard:operatorExtra.departure.vehicleModel')} value={form.vehicleModel} onChange={set('vehicleModel')} placeholder={t('dashboard:operatorExtra.departure.vehiclePlaceholder')} />
        <Input label={t('dashboard:operatorExtra.departure.vehicleNumber')} value={form.vehicleNumber} onChange={set('vehicleNumber')} placeholder={t('dashboard:operatorExtra.departure.vehicleNumPlaceholder')} />
      </div>
    </Modal>
  );
}

function Composer({ depId, onPosted }) {
  const { t } = useTranslation('dashboard');
  const announcementKinds = getAnnouncementKinds(t);
  const [form, setForm] = useState({ kind: 'announcement', title: '', body: '', pinned: false });
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    if (form.title.trim().length < 3 || form.body.trim().length < 3) { toast.error(t('operatorExtra.departure.addTitleMsgToast')); return; }
    setSaving(true);
    try {
      await api.post(`/operator/departures/${depId}/announcements`, form);
      toast.success(t('operatorExtra.departure.updatePostedToast'));
      setForm({ kind: 'announcement', title: '', body: '', pinned: false });
      onPosted();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
        <Select label={t('operatorExtra.departure.typeLabel')} value={form.kind} onChange={set('kind')}>{announcementKinds.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Input label={t('operatorExtra.departure.titleLabel')} value={form.title} onChange={set('title')} maxLength={140} placeholder={t('operatorExtra.departure.titlePlaceholder')} />
      </div>
      <Textarea label={t('operatorExtra.departure.messageLabel')} rows={4} value={form.body} onChange={set('body')} maxLength={4000} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={form.pinned} onChange={set('pinned')} className="size-4 accent-[#F26A2E]" />{t('operatorExtra.departure.pinTopLabel')}</label>
        <Button type="submit" size="sm" loading={saving}><Megaphone className="size-4" />{t('operatorExtra.departure.postUpdate')}</Button>
      </div>
    </form>
  );
}

export default function DeparturePage() {
  const { t } = useTranslation(['dashboard', 'trips', 'common']);
  const announcementKinds = getAnnouncementKinds(t);
  const genderLabels = getGenderLabels(t);
  const { id } = useParams();
  const { data, error, loading, reload } = useAsync(() => api.get(`/operator/departures/${id}`), [id]);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [completing, setCompleting] = useState(false);

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const { departure: dep, bookings, announcements } = data;
  const booked = dep.totalCapacity - dep.seatsAvailable;
  const active = bookings.filter((b) => ['requested', 'confirmed'].includes(b.status));
  const manifest = active.flatMap((b) => b.travelers.map((tr) => ({ ...tr, booking: b })));

  const markCompleted = async () => {
    setCompleting(true);
    try {
      await api.post(`/operator/departures/${dep._id}/complete`, {});
      toast.success(t('dashboard:operatorExtra.departure.completedToast'));
      reload({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setCompleting(false);
    }
  };

  const removeAnnouncement = async (a) => {
    setDeleting(a._id);
    try {
      await api.delete(`/operator/announcements/${a._id}`);
      toast.success(t('dashboard:operatorExtra.departure.deletedUpdateToast'));
      reload({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setDeleting(null);
    }
  };

  return (
    <div className="space-y-6">
      <Link to={`/operator/packages/${dep.package?._id}`} className="inline-flex items-center gap-1.5 text-sm font-bold text-subtle hover:text-ink"><ArrowLeft className="size-4" />{t('common:back')}</Link>
      <Card className="p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><StatusBadge status={dep.status} /><span className="text-sm text-subtle">{money(dep.price)} {t('dashboard:operatorExtra.packages.perPerson')}</span></div>
            <h1 className="mt-2 text-2xl font-extrabold">{dep.package?.title}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[15px] text-subtle"><CalendarDays className="size-4 shrink-0" />{dateRange(dep.startDate, dep.endDate)}{dep.bookingDeadline && ` · ${t('dashboard:operatorExtra.editor.bookBy', { date: date(dep.bookingDeadline) })}`}</p>
            {(dep.pickupPoint || dep.reportingTime) && <p className="mt-1 text-[14px] text-subtle">{[dep.pickupPoint, dep.reportingTime && `${t('trips:bookingExtra.reportingLabel')} ${dep.reportingTime}`].filter(Boolean).join(' · ')}</p>}
            {(dep.driverName || dep.vehicleModel || dep.vehicleNumber) && (
              <p className="mt-1 text-[13px] font-semibold text-ink/85">
                {[
                  dep.driverName ? `${t('trips:bookingExtra.driverLabel')} ${dep.driverName}${dep.driverPhone ? ` (${dep.driverPhone})` : ''}` : '',
                  dep.vehicleModel || dep.vehicleNumber ? `${t('trips:bookingExtra.vehicleLabel')} ${[dep.vehicleModel, dep.vehicleNumber].filter(Boolean).join(' · ')}` : '',
                ].filter(Boolean).join(' | ')}
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}><Pencil className="size-4" />{t('dashboard:operatorExtra.departure.editDepartureBtn')}</Button>
            {dep.status !== 'completed' && dep.status !== 'cancelled' && (
              <Button variant="secondary" size="sm" loading={completing} onClick={markCompleted}>{t('dashboard:operatorExtra.departure.markCompletedBtn')}</Button>
            )}
            <Button variant="ghost" size="sm" to={`/operator/bookings?departure=${dep._id}`}>{t('dashboard:operator.bookings')}</Button>
            <Button size="sm" to={`/operator/groups/${dep._id}`}><MessagesSquare className="size-4" />{t('dashboard:operatorExtra.departure.tripGroupBtn')}</Button>
          </div>
        </div>
        <div className="mt-5">
          <div className="flex flex-wrap justify-between gap-2 text-sm font-semibold"><span>{t('dashboard:operatorExtra.departure.seatsHeldBar', { booked, total: dep.totalCapacity })}</span><span className="text-subtle">{t('dashboard:operatorExtra.departure.availableCount', { count: dep.seatsAvailable })}</span></div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-sand"><div className="h-full rounded-full bg-brand" style={{ width: `${Math.min(100, (booked / dep.totalCapacity) * 100)}%` }} /></div>
        </div>
      </Card>

      <Card className="p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-extrabold"><Users className="size-5 shrink-0 text-brand" />{t('dashboard:operatorExtra.departure.manifestHeading')} <span className="num text-subtle">({manifest.length})</span></h2>
          <Button variant="secondary" size="sm" href={apiUrl('/operator/bookings/export.csv', { departure: dep._id })}><Download className="size-4" />{t('dashboard:operator.exportCsv')}</Button>
        </div>
        {manifest.length === 0 ? <p className="mt-4 text-[14px] text-subtle">{t('dashboard:operatorExtra.departure.manifestEmpty')}</p> : (
          <>
            <div className="mt-4 hidden overflow-x-auto md:block" tabIndex={0} role="region" aria-label={t('dashboard:operatorExtra.departure.manifestAria')}>
              <table className="w-full min-w-[640px] text-left text-[14px]">
                <thead className="text-xs font-bold uppercase tracking-wider text-subtle"><tr className="border-b border-line"><th className="py-2 pr-3">{t('dashboard:operatorExtra.departure.colTraveller')}</th><th className="py-2 pr-3">{t('dashboard:operatorExtra.departure.colAge')}</th><th className="py-2 pr-3">{t('dashboard:operatorExtra.departure.colGender')}</th><th className="py-2 pr-3">{t('dashboard:operatorExtra.departure.colContact')}</th><th className="py-2 pr-3">{t('dashboard:operatorExtra.bookings.emergencyPrefix', { contact: '' }).replace(/:\s*$/, '')}</th><th className="py-2 pr-3">{t('dashboard:operatorExtra.departure.colBooking')}</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {manifest.map((tr, i) => (
                    <tr key={`${tr.booking._id}-${i}`}>
                      <td className="py-2.5 pr-3 font-semibold">{tr.fullName}</td><td className="num py-2.5 pr-3">{tr.age}</td><td className="py-2.5 pr-3">{genderLabels[tr.gender]}</td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">{tr.phone || '—'}</td><td className="py-2.5 pr-3">{tr.emergencyContact || '—'}</td>
                      <td className="py-2.5 pr-3 whitespace-nowrap"><Link to={`/operator/bookings?focus=${tr.booking._id}`} className="font-mono text-[13px] font-bold hover:text-brand-ink">{tr.booking.reference}</Link> <StatusBadge status={tr.booking.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="mt-4 grid gap-2 md:hidden">
              {manifest.map((tr, i) => (
                <li key={`${tr.booking._id}-${i}`} className="min-w-0 rounded-xl bg-sand/70 p-3 text-[14px]">
                  <div className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-words font-bold">{tr.fullName}</span><StatusBadge status={tr.booking.status} /></div>
                  <p className="text-subtle">{t('trips:bookingExtra.yrsOld', { age: tr.age })}{genderLabels[tr.gender] !== '—' ? ` · ${genderLabels[tr.gender]}` : ''}{tr.phone ? ` · ${tr.phone}` : ''}</p>
                  <Link to={`/operator/bookings?focus=${tr.booking._id}`} className="font-mono text-[12px] font-bold text-brand-ink">{tr.booking.reference}</Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      <Card className="p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-lg font-extrabold"><Megaphone className="size-5 text-brand" />{t('dashboard:operatorExtra.departure.updatesBoardHeading')}</h2>
        <p className="mt-1 text-[14px] text-subtle">{t('dashboard:operatorExtra.departure.updatesBoardSub')}</p>
        <div className="mt-5 rounded-2xl border border-line p-4"><Composer depId={dep._id} onPosted={() => reload({ silent: true })} /></div>
        {announcements.length === 0 ? <p className="mt-5 text-[14px] text-subtle">{t('dashboard:operatorExtra.departure.noUpdatesYet')}</p> : (
          <ul className="mt-5 space-y-3">
            {announcements.map((a) => (
              <li key={a._id} className="rounded-2xl border border-line bg-ivory/50 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  {a.pinned && <Badge tone="brand" icon={Pin}>{t('dashboard:operatorExtra.departure.pinnedBadge')}</Badge>}
                  <Badge>{announcementKinds.find(([v]) => v === a.kind)?.[1]}</Badge>
                  <span className="text-[13px] text-subtle">{dateTime(a.createdAt)}</span>
                  <Button size="sm" variant="ghost" className="ml-auto text-danger" loading={deleting === a._id} onClick={() => removeAnnouncement(a)} aria-label={t('dashboard:operatorExtra.departure.deleteAria')}><Trash2 className="size-4" /></Button>
                </div>
                <p className="mt-2 font-bold">{a.title}</p>
                <p className="mt-1 whitespace-pre-line text-[14px] text-ink/85">{a.body}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {editing && <EditDeparture dep={dep} open={editing} onClose={() => setEditing(false)} onSaved={() => reload({ silent: true })} />}
    </div>
  );
}

import { useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Search, Download, Ticket, Phone, Mail, Check, X, Wallet } from 'lucide-react';
import api from '../../lib/api';
import useAsync from '../../lib/useAsync';
import { money, shortDate, dateRange, dateTime } from '../../lib/format';
import { Button, Card, Input, Textarea, Select, StatusBadge, Spinner, ErrorState, EmptyState, PageHeader, Tabs, Modal, Notice } from '../../components/ui';
import { useDebounced, apiUrl, getPaymentMethods, getGenderLabels } from './_shared';

const STATUSES = ['', 'requested', 'confirmed', 'rejected', 'cancelled', 'expired'];

function RazorpayRefundButton({ bookingId, refund, onDone }) {
  const { t } = useTranslation('dashboard');
  const [busy, setBusy] = useState(false);
  const trigger = async () => {
    setBusy(true);
    try {
      await api.post(`/operator/bookings/${bookingId}/refunds/${refund._id}/razorpay`, {});
      toast.success(t('operatorExtra.bookings.razorpayRefundToast'));
      await onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-ivory p-3.5">
      <p className="text-xs font-semibold text-ink">{t('operatorExtra.bookings.razorpayRefundPrompt', { amount: money(refund.amount, refund.currency) })}</p>
      <Button size="sm" onClick={trigger} loading={busy}>{t('operator.initiateRazorpayRefund')}</Button>
    </div>
  );
}

function RefundAcknowledgeForm({ bookingId, refund, onDone }) {
  const { t } = useTranslation('dashboard');
  const paymentMethods = getPaymentMethods(t);
  const [form, setForm] = useState({ method: 'upi', externalReference: '', note: '' });
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post(`/operator/bookings/${bookingId}/refunds/${refund._id}/acknowledge`, form);
      toast.success(t('operatorExtra.bookings.offlineRefundToast'));
      await onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={submit} className="mt-3 space-y-3 rounded-2xl border border-line bg-ivory p-4" noValidate>
      <p className="text-xs font-bold text-ink">{t('operatorExtra.bookings.offlineRefundPrompt', { amount: money(refund.amount, refund.currency) })}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Select label={t('operatorExtra.bookings.methodLabel')} value={form.method} onChange={(e) => setForm((f) => ({ ...f, method: e.target.value }))}>
          {paymentMethods.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
        <Input label={t('operator.refundRef')} maxLength={120} value={form.externalReference} onChange={(e) => setForm((f) => ({ ...f, externalReference: e.target.value }))} placeholder={t('operatorExtra.bookings.upiPlaceholder')} />
        <Input label={t('operatorExtra.bookings.noteLabel')} maxLength={500} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} placeholder={t('operatorExtra.bookings.optionalNote')} />
      </div>
      <div className="flex justify-end"><Button type="submit" size="sm" loading={saving}>{t('operator.recordOfflineRefund')}</Button></div>
    </form>
  );
}

function PaymentForm({ booking, onDone }) {
  const { t } = useTranslation('dashboard');
  const paymentMethods = getPaymentMethods(t);
  const paid = (booking.payments || []).reduce((s, p) => s + p.amount, 0);
  const remaining = Math.round((booking.totalAmount - paid) * 100) / 100;
  const [form, setForm] = useState({ amount: remaining > 0 ? String(remaining) : '', method: 'upi', externalReference: '', note: '' });
  const [idempotencyKey] = useState(() => `pay-${booking._id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  if (remaining <= 0) return <Notice tone="success">{t('operatorExtra.bookings.fullPaidNotice')}</Notice>;
  const rawAmt = String(form.amount ?? '').trim();
  const parsedAmt = rawAmt === '' ? NaN : Math.round(Number(rawAmt) * 100) / 100;
  const amountErr = !rawAmt
    ? t('operatorExtra.bookings.enterAmountToast')
    : !Number.isFinite(parsedAmt) || parsedAmt < 1
      ? 'Payment amount must be at least ₹1'
      : parsedAmt > remaining
        ? t('operatorExtra.bookings.exceedsRemainingToast', { amount: money(remaining, booking.currency) })
        : '';
  const submit = async (e) => {
    e.preventDefault();
    if (amountErr) { toast.error(amountErr); return; }
    setSaving(true);
    try {
      await api.post(`/operator/bookings/${booking._id}/payments`, {
        ...form,
        amount: parsedAmt,
        externalReference: form.externalReference.trim().slice(0, 120),
        note: form.note.trim().slice(0, 500),
        idempotencyKey,
      });
      toast.success(t('operatorExtra.bookings.paymentRecordedToast'));
      await onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl border border-line p-4" noValidate>
      <div>
        <p className="font-bold">{t('operator.recordPayment')}</p>
        <p className="text-[13px] text-subtle">{t('operatorExtra.bookings.offlinePayDesc')} ({money(remaining, booking.currency)})</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label={t('operatorExtra.bookings.amountReceivedLabel')} type="number" inputMode="decimal" min="1" max={remaining} step="0.01" value={form.amount} error={rawAmt ? amountErr : undefined} onChange={set('amount')} required />
        <Select label={t('operatorExtra.bookings.methodLabel')} value={form.method} onChange={set('method')}>{paymentMethods.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Input label={t('operator.transactionRef')} maxLength={120} value={form.externalReference} onChange={set('externalReference')} placeholder={t('operatorExtra.bookings.upiPlaceholder')} />
        <Input label={t('operatorExtra.bookings.noteLabel')} maxLength={500} value={form.note} onChange={set('note')} />
      </div>
      <div className="flex justify-end"><Button type="submit" size="sm" loading={saving} disabled={Boolean(amountErr)}><Wallet className="size-4" />{t('operator.savePayment')}</Button></div>
    </form>
  );
}

function BookingModal({ id, onClose, onChanged }) {
  const { t } = useTranslation(['dashboard', 'trips']);
  const paymentMethods = getPaymentMethods(t);
  const genderLabels = getGenderLabels(t);
  const { data: b, error, loading, reload } = useAsync(() => (id ? api.get(`/operator/bookings/${id}`) : Promise.resolve(null)), [id]);
  const [mode, setMode] = useState(null); // 'confirm' | 'reject'
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);


  const decide = async () => {
    if (mode === 'reject' && note.trim().length < 3) { toast.error(t('dashboard:operatorExtra.bookings.tellWhyToast')); return; }
    setSaving(true);
    try {
      await api.post(`/operator/bookings/${id}/${mode}`, { note: note.trim() });
      toast.success(mode === 'confirm' ? t('dashboard:operatorExtra.bookings.confirmedToast') : t('dashboard:operatorExtra.bookings.declinedToast'));
      setMode(null);
      setNote('');
      await reload({ silent: true });
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const footer = b && b.status === 'requested' && !mode ? (
    <>
      <Button variant="danger" onClick={() => setMode('reject')}><X className="size-4" />{t('dashboard:operatorExtra.bookings.declineBtnShort')}</Button>
      <Button variant="success" onClick={() => setMode('confirm')}><Check className="size-4" />{t('dashboard:operator.confirmBooking')}</Button>
    </>
  ) : b && b.status === 'confirmed' && !mode ? (
    <Button variant="danger" onClick={() => setMode('reject')}>{t('dashboard:operator.cancelConfirmedBooking')}</Button>
  ) : mode ? (
    <>
      <Button variant="ghost" onClick={() => { setMode(null); setNote(''); }}>{t('dashboard:operatorExtra.bookings.backBtn')}</Button>
      <Button variant={mode === 'confirm' ? 'success' : 'danger'} loading={saving} onClick={decide}>{mode === 'confirm' ? t('dashboard:operatorExtra.bookings.confirmBtnShort') : t('dashboard:operatorExtra.bookings.decliningBtnShort')}</Button>
    </>
  ) : null;

  return (
    <Modal open={Boolean(id)} onClose={onClose} title={b ? `${t('dashboard:operatorExtra.bookings.bookingFallbackTitle')} ${b.reference}` : t('dashboard:operatorExtra.bookings.bookingFallbackTitle')} size="lg" footer={footer}>
      {loading && !b ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : b && (
        <div className="space-y-5 text-[14px]">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={b.status} />
            <span className="text-subtle">{t('dashboard:operatorExtra.bookings.requestedAt', { date: dateTime(b.createdAt) })}</span>
            {b.status === 'requested' && b.expiresAt && <span className="text-xs font-semibold text-warning">{t('dashboard:operatorExtra.bookings.holdExpires', { date: dateTime(b.expiresAt) })}</span>}
          </div>
          {mode && (
            <Card className="space-y-3 bg-sand/60 p-4">
              <p className="font-bold">{mode === 'confirm' ? t('dashboard:operatorExtra.bookings.confirmModalTitle') : b.status === 'confirmed' ? t('dashboard:operatorExtra.bookings.cancelConfirmedTitle') : t('dashboard:operatorExtra.bookings.declineRequestTitle')}</p>
              <p className="text-subtle">{mode === 'confirm' ? t('dashboard:operatorExtra.bookings.confirmModalBody') : t('dashboard:operatorExtra.bookings.declineModalBody', { count: b.seats })}</p>
              <Textarea label={mode === 'confirm' ? t('dashboard:operatorExtra.bookings.noteToTraveller') : t('dashboard:operator.reasonShown')} required={mode === 'reject'} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
            </Card>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Card className="min-w-0 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-subtle">{t('dashboard:operatorExtra.bookings.tripLabel')}</p>
              <p className="mt-1 font-bold">{b.package?.title}</p>
              <p className="text-subtle">{b.departure && dateRange(b.departure.startDate, b.departure.endDate)}</p>
              <p className="num mt-2 font-extrabold">{t('dashboard:operatorExtra.bookings.bySeatsCalc', { seats: b.seats, price: money(b.pricePerSeat, b.currency), total: money(b.totalAmount, b.currency) })}</p>
              {b.departure && <Link to={`/operator/departures/${b.departure._id}`} className="mt-2 inline-block text-sm font-bold text-brand-ink hover:underline">{t('dashboard:operatorExtra.bookings.openDeparture')}</Link>}
            </Card>
            <Card className="min-w-0 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-subtle">{t('dashboard:operatorExtra.bookings.bookingContact')}</p>
              <p className="mt-1 font-bold">{b.contact.name}</p>
              <a href={`tel:${b.contact.phone}`} className="mt-1 flex items-center gap-1.5 text-ink hover:text-brand-ink"><Phone className="size-4 shrink-0" />{b.contact.phone}</a>
              <a href={`mailto:${b.contact.email}`} className="mt-1 flex items-center gap-1.5 break-all text-ink hover:text-brand-ink"><Mail className="size-4 shrink-0" />{b.contact.email}</a>
            </Card>
          </div>
          <div>
            <p className="mb-2 font-bold">{t('dashboard:operatorExtra.bookings.travellersCount', { count: b.travelers.length })}</p>
            <ul className="divide-y divide-line rounded-2xl border border-line">
              {b.travelers.map((tr, i) => (
                <li key={tr._id || i} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-3">
                  <span className="font-bold">{tr.fullName}</span>
                  <span className="text-subtle">{t('trips:bookingExtra.yrsOld', { age: tr.age })}{genderLabels[tr.gender] !== '—' ? ` · ${genderLabels[tr.gender]}` : ''}</span>
                  {tr.phone && <span className="text-subtle">{tr.phone}</span>}
                  {tr.emergencyContact && <span className="w-full text-[13px] text-subtle">{t('dashboard:operatorExtra.bookings.emergencyPrefix', { contact: tr.emergencyContact })}</span>}
                </li>
              ))}
            </ul>
          </div>
          {b.specialRequests && <div><p className="mb-1 font-bold">{t('dashboard:operatorExtra.bookings.specialRequests')}</p><p className="rounded-xl bg-sand p-3">{b.specialRequests}</p></div>}
          {b.operatorNote && <div><p className="mb-1 font-bold">{t('dashboard:operatorExtra.bookings.yourNote')}</p><p className="text-subtle">{b.operatorNote}</p></div>}
          {(b.status === 'confirmed' || b.payments?.length > 0 || b.refunds?.length > 0) && (
            <div className="space-y-3">
              <p className="font-bold">{t('dashboard:operatorExtra.bookings.paymentRefundRecords')}</p>
              {b.payments?.length > 0 && (
                <ul className="divide-y divide-line rounded-2xl border border-line">
                  {b.payments.map((p) => (
                    <li key={p._id} className="flex flex-wrap justify-between gap-2 px-4 py-3">
                      <span className="min-w-0 break-words"><span className="num font-bold">{money(p.amount, p.currency)}</span> <span className="text-subtle">{t('dashboard:operatorExtra.bookings.viaPrefix', { via: p.gateway === 'razorpay' ? `Razorpay (${p.method})` : (paymentMethods.find(([v]) => v === p.method)?.[1] || p.method) })}{p.externalReference ? ` · ${p.externalReference}` : ''}</span></span>
                      <span className="shrink-0 text-subtle">{dateTime(p.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {b.status === 'confirmed' && (
                <PaymentForm key={b.payments?.length} booking={b} onDone={async () => { await reload({ silent: true }); onChanged(); }} />
              )}
              {b.refunds?.length > 0 && (
                <div className="space-y-2">
                  {b.refunds.map((r) => (
                    <div key={r._id} className="rounded-2xl border border-line bg-sand/50 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold">{t('dashboard:operatorExtra.bookings.refundAmount', { amount: money(r.amount, r.currency) })}</span>
                        <StatusBadge status={r.status} label={r.status === 'processed' ? t('dashboard:operatorExtra.bookings.refundSettled') : r.status === 'acknowledged_offline' ? t('dashboard:operatorExtra.bookings.refundRecordedOffline') : t('dashboard:operatorExtra.bookings.refundRequested')} />
                      </div>
                      {r.reason && <p className="mt-1 text-xs text-subtle">{t('dashboard:operatorExtra.bookings.reasonLine', { reason: r.reason })}</p>}
                      {(r.status === 'acknowledged_offline' || r.status === 'processed') ? (
                        <p className="mt-1 text-xs text-subtle">{t('dashboard:operatorExtra.bookings.processedLine', { date: dateTime(r.processedAt || r.acknowledgedAt), method: r.method ? ` ${t('dashboard:operatorExtra.bookings.viaPrefix', { via: r.method })}` : '', ref: r.externalReference ? ` · ${r.externalReference}` : '' })}</p>
                      ) : (
                        <>
                          {r.gateway === 'razorpay' && (
                            <RazorpayRefundButton bookingId={b._id} refund={r} onDone={async () => { await reload({ silent: true }); onChanged(); }} />
                          )}
                          <RefundAcknowledgeForm bookingId={b._id} refund={r} onDone={async () => { await reload({ silent: true }); onChanged(); }} />
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <div>
            <p className="mb-2 font-bold">{t('dashboard:operatorExtra.bookings.historyLabel')}</p>
            <ol className="space-y-2 border-l-2 border-line pl-4">
              {b.history.map((h, i) => (
                <li key={i}><span className="font-semibold">{t(`trips:booking.status.${h.status}`, { defaultValue: h.status })}</span> <span className="text-subtle">· {dateTime(h.at)}</span>{h.note && <p className="text-subtle">{h.note}</p>}</li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </Modal>
  );
}

export default function BookingsPage() {
  const { t } = useTranslation(['dashboard', 'trips', 'common']);
  const [params, setParams] = useSearchParams();
  const status = params.get('status') || '';
  const departure = params.get('departure') || '';
  const focus = params.get('focus');
  const [q, setQ] = useState(params.get('q') || '');
  const dq = useDebounced(q, 300);

  const isDefaultFilter = !status && !dq;
  const all = useAsync(() => api.get('/operator/bookings', { params: { departure: departure || undefined } }), [departure]);
  const filtered = useAsync(
    () => (isDefaultFilter
      ? Promise.resolve(null)
      : api.get('/operator/bookings', { params: { status: status || undefined, q: dq || undefined, departure: departure || undefined } })),
    [status, dq, departure, isDefaultFilter],
  );
  const list = isDefaultFilter ? all : filtered;

  const update = (k, v) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };
  const counts = (all.data || []).reduce((m, b) => ({ ...m, [b.status]: (m[b.status] || 0) + 1 }), {});
  const tabs = STATUSES.map((v) => ({ value: v, label: v ? t(`trips:booking.status.${v}`) : t('dashboard:operatorExtra.bookings.statuses.all'), count: v ? counts[v] || 0 : (all.data || []).length }));
  const refresh = () => { all.reload({ silent: true }); if (!isDefaultFilter) filtered.reload({ silent: true }); };
  const exportCsv = () => { window.location.href = apiUrl('/operator/bookings/export.csv', { status, q: dq, departure }); };

  const items = list.data || [];
  return (
    <div className="space-y-6">
      <PageHeader title={t('dashboard:operator.bookingsTitle')} actions={<Button variant="secondary" size="sm" onClick={exportCsv}><Download className="size-4" />{t('dashboard:operator.exportCsv')}</Button>}>
        {t('trips:booking.bookingDetailsTitle')}
      </PageHeader>
      {departure && <Notice tone="brand" action={<Button size="sm" variant="ghost" onClick={() => update('departure', '')}>{t('common:all')}</Button>}>{t('dashboard:operator.bookingsTitle')}</Notice>}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Tabs tabs={tabs} value={status} onChange={(v) => update('status', v)} className="w-fit max-w-full" />
        <Input icon={Search} placeholder={t('common:search')} value={q} onChange={(e) => setQ(e.target.value)} className="w-full md:w-72 lg:w-80" aria-label={t('common:search')} />
      </div>
      {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : items.length === 0 ? (
        <EmptyState icon={Ticket} title={t('dashboard:operator.emptyBookings')}>
          {t('common:states.noData')}
        </EmptyState>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-2xl border border-line bg-white lg:block" tabIndex={0} role="region" aria-label={t('dashboard:operatorExtra.bookings.tableAria')}>
            <table className="w-full min-w-[740px] text-left text-[14px]">
              <thead className="bg-sand/70 text-xs font-bold uppercase tracking-wider text-subtle">
                <tr><th className="px-4 py-3">{t('dashboard:operatorExtra.bookings.colRef')}</th><th className="px-4 py-3">{t('dashboard:operatorExtra.bookings.colTrip')}</th><th className="px-4 py-3">{t('dashboard:operatorExtra.bookings.colContact')}</th><th className="px-4 py-3 text-right">{t('dashboard:operatorExtra.bookings.colSeats')}</th><th className="px-4 py-3 text-right">{t('dashboard:operatorExtra.bookings.colTotal')}</th><th className="px-4 py-3 text-right">{t('dashboard:operatorExtra.bookings.receivedCol')}</th><th className="px-4 py-3">{t('dashboard:operatorExtra.bookings.colStatus')}</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((b) => (
                  <tr key={b._id} onClick={() => update('focus', b._id)} className="cursor-pointer transition hover:bg-ivory">
                    <td className="px-4 py-3 whitespace-nowrap"><button type="button" className="font-mono text-[13px] font-bold hover:text-brand-ink" onClick={(e) => { e.stopPropagation(); update('focus', b._id); }}>{b.reference}</button><p className="text-xs text-subtle">{shortDate(b.createdAt)}</p></td>
                    <td className="max-w-[220px] px-4 py-3"><p className="truncate font-semibold">{b.package?.title}</p><p className="text-xs text-subtle">{b.departure && shortDate(b.departure.startDate)}</p></td>
                    <td className="px-4 py-3"><p className="font-semibold">{b.contact.name}</p><p className="text-xs text-subtle">{b.contact.phone}</p></td>
                    <td className="num px-4 py-3 text-right font-bold">{b.seats}</td>
                    <td className="num px-4 py-3 text-right font-bold whitespace-nowrap">{money(b.totalAmount, b.currency)}</td>
                    <td className="num px-4 py-3 text-right text-subtle whitespace-nowrap">{b.amountReceived ? money(b.amountReceived, b.currency) : '—'}</td>
                    <td className="px-4 py-3"><StatusBadge status={b.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="grid gap-3 lg:hidden sm:grid-cols-2">
            {items.map((b) => (
              <li key={b._id} className="min-w-0">
                <button type="button" onClick={() => update('focus', b._id)} className="h-full w-full rounded-2xl border border-line bg-white p-4 text-left transition hover:border-brand/40">
                  <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-mono text-[13px] font-bold">{b.reference}</span><StatusBadge status={b.status} /></div>
                  <p className="mt-2 break-words font-bold">{b.contact.name} <span className="font-medium text-subtle">· {t('dashboard:operatorExtra.bookings.seatsCount', { count: b.seats })}</span></p>
                  <p className="break-words text-[13px] text-subtle">{b.package?.title} · {b.departure && shortDate(b.departure.startDate)}</p>
                  <p className="num mt-2 text-[14px] font-extrabold">{money(b.totalAmount, b.currency)}{b.amountReceived ? <span className="font-semibold text-subtle">{t('dashboard:operatorExtra.bookings.receivedInline', { amount: money(b.amountReceived, b.currency) })}</span> : null}</p>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <BookingModal key={focus || 'none'} id={focus} onClose={() => update('focus', '')} onChanged={refresh} />
    </div>
  );
}

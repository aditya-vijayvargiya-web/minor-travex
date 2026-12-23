import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { CheckCircle2, Copy, CalendarDays, MapPin, Phone, Mail, Megaphone, Lock, Pin, Star, ArrowLeft, Clock, Users, CreditCard, RotateCcw } from 'lucide-react';
import api from '../lib/api';
import useAsync from '../lib/useAsync';
import { useAuth } from '../lib/auth';
import { Button, Badge, StatusBadge, SafeImage, Spinner, EmptyState, Notice, Modal, Textarea, cx } from '../components/ui';
import { money, dateRange, date, dateTime, daysUntil } from '../lib/format';
import { classifyTravellerAge, summarizeTravellerAges } from '../lib/validation';
import { loadRazorpayCheckout } from '../lib/razorpay';
import BookingProgress from '../design/BookingProgress';
import { getMyGroups } from '../lib/groups';

const STATUS_COPY = {
  requested: ['Waiting for the organiser', 'Your seats are held. The organiser will review your request and contact you to confirm and arrange payment.'],
  confirmed: ['You are going', 'The organiser has confirmed your booking. Trip updates from them will appear below.'],
  rejected: ['Request declined', 'The organiser could not accept this request. Your seats have been released.'],
  cancelled: ['Booking cancelled', 'This booking was cancelled and the seats were released.'],
  expired: ['Request expired', 'This booking request expired before the organiser confirmed it, so the held seats were released.'],
};
const KIND = { announcement: 'Announcement', pickup: 'Pickup', instruction: 'Instructions', itinerary: 'Itinerary update' };

function ReviewForm({ bookingId, onDone }) {
  const { t } = useTranslation(['trips', 'common']);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [ratingErr, setRatingErr] = useState('');
  const [commentErr, setCommentErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!rating) {
      setRatingErr(t('common:validation.requiredField'));
      return toast.error(t('common:validation.requiredField'));
    }
    if (comment.trim().length > 1000) {
      setCommentErr('Keep your review under 1,000 characters');
      return null;
    }
    setRatingErr('');
    setCommentErr('');
    setBusy(true);
    try { await api.post(`/bookings/${bookingId}/review`, { rating, comment: comment.trim() }); toast.success(t('common:saved')); onDone(); } catch (e) { toast.error(e.message); } finally { setBusy(false); }
    return null;
  };
  return (
    <div className="rounded-3xl border border-line bg-white p-5 sm:p-6">
      <h2 className="text-lg font-extrabold">{t('trips:booking.review.title')}</h2>
      <div className="mt-2 flex gap-0.5" role="radiogroup" aria-label={t('trips:booking.review.title')}>
        {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} star`} onClick={() => { setRating(n); setRatingErr(''); }} className="grid size-11 place-items-center rounded-xl hover:bg-sand"><Star className={cx('size-7 transition sm:size-8', n <= rating ? 'fill-brand text-brand' : 'text-line hover:text-brand-soft')} /></button>)}
      </div>
      {ratingErr && <p role="alert" className="mt-1 text-xs font-semibold text-danger">{ratingErr}</p>}
      <Textarea className="mt-3" rows={3} maxLength={1000} value={comment} onChange={(e) => { setComment(e.target.value); if (commentErr) setCommentErr(''); }} placeholder={t('trips:booking.review.placeholder')} />
      {commentErr && <p role="alert" className="mt-1 text-xs font-semibold text-danger">{commentErr}</p>}
      <Button className="mt-3" onClick={submit} loading={busy}>{t('trips:booking.review.postReview')}</Button>
    </div>
  );
}

export default function BookingPage() {
  const { t } = useTranslation(['trips', 'common', 'dashboard']);
  const { id } = useParams();
  const [params] = useSearchParams();
  const { user } = useAuth();
  const booking = useAsync(() => api.get(`/bookings/${id}`), [id]);
  const bStatus = booking.data?.status;
  const needsLiveData = bStatus === 'requested' || bStatus === 'confirmed';
  const needsPaymentCfg = bStatus === 'confirmed' && Number(booking.data?.amountPaid || 0) < Number(booking.data?.totalAmount || 0);
  const board = useAsync(
    () => (needsLiveData ? api.get(`/bookings/${id}/announcements`) : Promise.resolve({ locked: true, items: [] })),
    [id, needsLiveData],
  );
  const groups = useAsync(
    () => (needsLiveData ? getMyGroups() : Promise.resolve({ items: [] })),
    [id, needsLiveData],
  );
  const payConfig = useAsync(
    () => (needsPaymentCfg ? api.get('/bookings/payment-config').catch(() => ({ configured: false })) : Promise.resolve({ configured: false })),
    [needsPaymentCfg],
  );
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [payState, setPayState] = useState('idle'); // idle | creating | checkout | verifying | failed | cancelled
  const [payError, setPayError] = useState('');

  if (booking.loading) return <Spinner className="py-40" />;
  if (booking.error) return <div className="mx-auto max-w-2xl px-4 py-24"><EmptyState title={t('common:states.errorTitle')} action={<Button to="/me/trips">{t('trips:booking.myTripsTitle')}</Button>}>{booking.error.message}</EmptyState></div>;

  const b = booking.data;
  const isOwner = String(b.user) === String(user?._id);
  const pkg = b.package;
  const dep = b.departure;
  const [title, copy] = STATUS_COPY[b.status];
  const ended = new Date(dep.endDate) < new Date();
  const canCancel = isOwner && ['requested', 'confirmed'].includes(b.status) && new Date(dep.startDate) > new Date();
  const days = daysUntil(dep.startDate);
  const paidAmount = b.amountPaid ?? (b.payments || []).filter((p) => !p.status || p.status === 'captured').reduce((s, p) => s + p.amount, 0);
  const remainingAmount = Math.max(0, Math.round((b.totalAmount - paidAmount) * 100) / 100);
  const lastOrder = b.paymentOrders?.[0] || null;
  const rzpReady = Boolean(payConfig.data?.configured);

  const startOnlineCheckout = async () => {
    setPayError('');
    setPayState('creating');
    try {
      const idemKey = `rzp-ui-${b._id}-${Date.now()}`;
      const [RazorpayCtor, orderRes] = await Promise.all([
        loadRazorpayCheckout(),
        api.post(`/bookings/${id}/razorpay/order`, { idempotencyKey: idemKey }),
      ]);
      const { order, keyId, bookingSummary } = orderRes;
      setPayState('checkout');

      const rzp = new RazorpayCtor({
        key: keyId,
        amount: order.amountPaise,
        currency: order.currency || 'INR',
        name: 'TraveX',
        description: `${bookingSummary?.title || pkg.title} (${b.reference})`,
        order_id: order.razorpayOrderId,
        prefill: {
          name: b.contact?.name || '',
          email: b.contact?.email || '',
          contact: b.contact?.phone || '',
        },
        handler: async (response) => {
          setPayState('verifying');
          try {
            await api.post(`/bookings/${id}/razorpay/verify`, {
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });
            setPayState('idle');
            toast.success(t('common:notifications.paymentVerified'));
            booking.reload();
          } catch (verifyErr) {
            setPayState('failed');
            setPayError(verifyErr.message || t('trips:bookingExtra.verificationFailed'));
            toast.error(verifyErr.message || t('trips:bookingExtra.verificationFailed'));
          }
        },
        modal: {
          ondismiss: async () => {
            setPayState((prev) => (prev === 'verifying' ? prev : 'cancelled'));
            await api.post(`/bookings/${id}/razorpay/status`, {
              razorpay_order_id: order.razorpayOrderId,
              status: 'cancelled',
              errorDescription: 'Checkout closed by user',
            }).catch(() => { });
          },
        },
      });

      rzp.on('payment.failed', async (resp) => {
        const desc = resp?.error?.description || 'Payment failed at Razorpay checkout';
        setPayState('failed');
        setPayError(desc);
        await api.post(`/bookings/${id}/razorpay/status`, {
          razorpay_order_id: order.razorpayOrderId,
          status: 'failed',
          errorCode: resp?.error?.code || '',
          errorDescription: desc,
        }).catch(() => { });
        booking.reload();
      });

      rzp.open();
    } catch (err) {
      setPayState('failed');
      setPayError(err.message || 'Unable to start Razorpay checkout');
      toast.error(err.message || 'Unable to start Razorpay checkout');
    }
  };

  const cancel = async () => {
    setBusy(true);
    try { await api.post(`/bookings/${id}/cancel`, { reason }); toast.success(t('common:notifications.bookingCancelled')); setCancelOpen(false); booking.reload(); board.reload(); } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  const copyRef = async () => { try { await navigator.clipboard.writeText(b.reference); toast.success(t('common:notifications.copied')); } catch { toast.error(t('common:notifications.copyFailed')); } };

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-10 xl:px-14 lg:py-12">
      {isOwner && <Link to="/me/trips" className="inline-flex items-center gap-1.5 text-sm font-bold text-subtle hover:text-ink"><ArrowLeft className="size-4" />{t('trips:booking.myTripsTitle')}</Link>}

      {params.get('new') && (
        <div className="mt-4 rounded-3xl bg-ink p-6 text-white sm:p-8 animate-fade-up">
          <CheckCircle2 className="size-10 text-brand-soft" />
          <h1 className="mt-3 text-2xl font-extrabold sm:text-3xl">{t('trips:booking.requestSent')}</h1>
          <p className="mt-2 max-w-xl text-white/75">{b.seats} · {b.operator.businessName}</p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <span className="rounded-2xl bg-white/10 px-4 py-2.5"><span className="block text-[11px] font-bold uppercase tracking-wider text-white/60">{t('trips:booking.bookingReference')}</span><span className="num text-xl font-extrabold tracking-wider">{b.reference}</span></span>
            <Button variant="secondary" size="sm" onClick={copyRef}><Copy className="size-4" />{t('common:copy')}</Button>
          </div>
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-6">
          <div className="overflow-hidden rounded-3xl border border-line bg-white">
            <div className="flex flex-col sm:flex-row">
              <SafeImage src={pkg.coverImage} alt={pkg.title} className="aspect-[16/9] w-full shrink-0 sm:aspect-auto sm:w-56" sizes="(min-width: 640px) 224px, 100vw" />
              <div className="min-w-0 flex-1 p-5">
                <div className="flex flex-wrap items-center gap-2"><StatusBadge status={b.status} /><span className="num text-sm font-bold text-subtle">{b.reference}</span></div>
                <Link to={`/trips/${pkg.slug}`} className="mt-2 block break-words text-xl font-extrabold hover:text-brand-ink">{pkg.title}</Link>
                <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[15px] font-semibold text-subtle"><CalendarDays className="size-4 shrink-0 text-brand" /><span>{dateRange(dep.startDate, dep.endDate)}</span>{b.status === 'confirmed' && days > 0 && <Badge tone="brand" className="ml-1">in {days} day{days > 1 ? 's' : ''}</Badge>}</p>
                <p className="mt-1 text-sm text-subtle">by {b.operator.businessName}</p>
              </div>
            </div>
          </div>

          <Notice tone={b.status === 'confirmed' ? 'success' : b.status === 'requested' ? 'warning' : 'info'} title={title}>
            {copy}
            {b.status === 'requested' && b.expiresAt && (
              <p className="mt-1.5 text-xs font-semibold">Seat hold expires {dateTime(b.expiresAt)}.</p>
            )}
            {b.operatorNote && <p className="mt-1.5 font-semibold">Note from organiser: “{b.operatorNote}”</p>}
          </Notice>

          {(b.payments?.length > 0 || b.refunds?.length > 0 || (isOwner && b.status === 'confirmed')) && (
            <section className="rounded-3xl border border-line bg-white p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-extrabold">{t('trips:booking.paymentTrailTitle')}</h2>
                  <p className="mt-0.5 text-xs text-subtle">{t('trips:booking.paymentTrailDesc')}</p>
                </div>
                {payConfig.data?.mode === 'sandbox' && <Badge tone="warning">{t('trips:booking.razorpayTestMode')}</Badge>}
              </div>

              {isOwner && b.status === 'confirmed' && remainingAmount > 0 && rzpReady && (
                <div className="mt-4 rounded-2xl border border-line bg-sand/70 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-bold text-ink">{t('trips:booking.balanceDue')}: <span className="num">{money(remainingAmount, b.currency)}</span></p>
                      <p className="text-xs text-subtle">{t('trips:booking.steps.paid.hint')}</p>
                    </div>
                    <Button
                      className="w-full shrink-0 sm:w-auto"
                      onClick={startOnlineCheckout}
                      loading={payState === 'creating' || payState === 'verifying'}
                      disabled={payState === 'checkout'}
                    >
                      <CreditCard className="size-4" />
                      {payState === 'verifying' ? t('trips:booking.verifyingPayment') : payState === 'failed' || payState === 'cancelled' ? t('trips:booking.retryPayment') : t('trips:booking.payOnline', { amount: money(remainingAmount, b.currency) })}
                    </Button>
                  </div>
                  {(payError || (lastOrder && ['failed', 'cancelled'].includes(lastOrder.status))) && (
                    <Notice className="mt-3" tone="warning" title={lastOrder?.status === 'cancelled' || payState === 'cancelled' ? 'Payment cancelled' : 'Previous payment attempt incomplete'}>
                      {payError || lastOrder?.failureReason || 'Your previous checkout attempt did not complete. No money was captured; you can safely retry or arrange payment with the organiser.'}
                    </Notice>
                  )}
                </div>
              )}

              {b.payments?.length > 0 && (
                <ul className="mt-3 divide-y divide-line rounded-2xl border border-line">
                  {b.payments.map((p) => (
                    <li key={p._id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                      <span className="flex min-w-0 flex-wrap items-center gap-2">
                        <strong className="num">{money(p.amount, p.currency)}</strong>
                        <span className="break-all">{p.gateway === 'razorpay' ? 'via Razorpay' : 'recorded offline'} ({p.method}{p.externalReference ? ` · ${p.externalReference}` : ''})</span>
                        <StatusBadge status={p.status || 'captured'} />
                      </span>
                      <span className="text-xs text-subtle">{dateTime(p.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {b.refunds?.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {b.refunds.map((r) => (
                    <li key={r._id} className="rounded-2xl bg-sand p-3.5 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold">Refund {money(r.amount, r.currency)}</span>
                        <StatusBadge
                          status={r.status}
                          label={
                            r.status === 'processed' ? 'Razorpay refund settled'
                              : r.status === 'failed' ? 'Refund failed — contact organiser'
                                : r.status === 'acknowledged_offline' ? 'Refund recorded offline'
                                  : r.gateway === 'razorpay' ? 'Refund requested' : 'Refund pending organiser'
                          }
                        />
                      </div>
                      {r.reason && <p className="mt-1 text-xs text-subtle">Reason: {r.reason}</p>}
                      {(r.status === 'acknowledged_offline' || r.status === 'processed') && (
                        <p className="mt-1 text-xs text-subtle">Processed {dateTime(r.processedAt || r.acknowledgedAt)}{r.method ? ` via ${r.method}` : ''}{r.externalReference ? ` · Ref: ${r.externalReference}` : ''}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <BookingProgress booking={b} />

          {isOwner && b.status === 'confirmed' && (() => {
            const g = groups.data?.items.find((x) => String(x.departureId) === String(dep._id));
            return (
              <section className="flex flex-col gap-3 rounded-3xl bg-ink p-5 text-white sm:flex-row sm:items-center sm:p-6">
                <div className="min-w-0 flex-1">
                  <h2 className="flex items-center gap-2 text-lg font-extrabold"><Users className="size-5 text-brand-soft" />{t('dashboard:groups.pageTitle')}</h2>
                  <p className="mt-1 text-sm text-white/75">{t('dashboard:groups.privacyBanner')}</p>
                </div>
                {g ? <Button className="shrink-0" to={`/groups/${dep._id}`}>{g.unread ? `${g.unread}` : t('trips:booking.openTripGroup')}</Button>
                  : <Button className="shrink-0" variant="secondary" to={`/groups/${dep._id}`}>{t('trips:booking.rejoinTripGroup')}</Button>}
              </section>
            );
          })()}

          {/* Trip updates board */}
          <section className="rounded-3xl border border-line bg-white p-5 sm:p-6">
            <h2 className="flex items-center gap-2 text-lg font-extrabold"><Megaphone className="size-5 text-brand" />{t('trips:booking.tripUpdates')}</h2>
            {board.loading ? <Spinner className="py-8" /> : board.data?.locked ? (
              <p className="mt-3 flex items-start gap-2 text-[15px] text-subtle"><Lock className="mt-0.5 size-4 shrink-0" />{t('trips:bookingExtra.updatesLocked')}</p>
            ) : board.data?.items?.length ? (
              <ul className="mt-4 space-y-3">
                {board.data.items.map((a) => (
                  <li key={a._id} className={cx('rounded-2xl p-4', a.pinned ? 'bg-peach/50 ring-1 ring-[#f8cfb2]' : 'bg-sand')}>
                    <div className="flex flex-wrap items-center gap-2"><Badge tone={a.pinned ? 'brand' : 'neutral'} icon={a.pinned ? Pin : undefined}>{KIND[a.kind]}</Badge><span className="text-xs font-semibold text-subtle">{dateTime(a.createdAt)}</span></div>
                    <h3 className="mt-2 font-extrabold">{a.title}</h3>
                    <p className="mt-1 whitespace-pre-line text-[15px] leading-relaxed text-ink/85">{a.body}</p>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-3 text-[15px] text-subtle">{t('trips:bookingExtra.noUpdatesYet')}</p>}
          </section>

          <section className="rounded-3xl border border-line bg-white p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-extrabold">{t('trips:booking.travellers')}</h2>
              {(() => {
                const sum = summarizeTravellerAges((b.travelers || []).map((tr) => tr.age));
                return sum.summaryLabel ? <span className="rounded-full bg-sand px-3 py-1 text-xs font-bold text-ink">{sum.summaryLabel}</span> : null;
              })()}
            </div>
            <ul className="mt-3 divide-y divide-line">
              {b.travelers.map((tr) => {
                const cat = classifyTravellerAge(tr.age);
                return (
                  <li key={tr._id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-[15px]">
                    <span className="font-bold">{tr.fullName}</span>
                    <span className="flex flex-wrap items-center gap-2 text-subtle">
                      <span>{tr.age} yrs{tr.phone ? ` · ${tr.phone}` : ''}</span>
                      {cat && (
                        <span className={cx('rounded-full px-2.5 py-0.5 text-xs font-extrabold', cat.category === 'child' ? 'bg-peach text-brand-ink' : cat.category === 'senior' ? 'bg-warning-bg text-warning' : 'bg-sand text-ink')}>
                          {cat.label}
                        </span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
            {b.specialRequests && <p className="mt-3 rounded-xl bg-sand p-3 text-sm"><span className="font-bold">{t('trips:booking.specialRequests')}:</span> {b.specialRequests}</p>}
          </section>

          {pkg.itinerary?.length > 0 && (
            <section className="rounded-3xl border border-line bg-white p-5 sm:p-6">
              <h2 className="text-lg font-extrabold">{t('trips:detail.itinerary')}</h2>
              <ol className="mt-4 space-y-4">
                {pkg.itinerary.map((d) => (
                  <li key={d.day} className="flex gap-4">
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-peach text-sm font-extrabold text-brand-ink">{d.day}</span>
                    <div className="min-w-0"><p className="font-extrabold">{d.title}</p>{d.description && <p className="mt-0.5 text-[14px] leading-relaxed text-subtle">{d.description}</p>}</div>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {isOwner && b.status === 'confirmed' && ended && !b.review && <ReviewForm bookingId={b._id} onDone={booking.reload} />}
          {b.review && <Notice tone="success" title={t('trips:booking.review.reviewedNotice')}>{b.review.rating} out of 5{b.review.comment ? `: “${b.review.comment}”` : ''}</Notice>}
        </div>

        <aside className="min-w-0 space-y-4">
          <div className="rounded-3xl border border-line bg-white p-5">
            <h2 className="font-extrabold">{t('trips:booking.summary')}</h2>
            <dl className="mt-3 space-y-2 text-[14px]">
              <div className="flex justify-between gap-3"><dt className="text-subtle">{t('trips:booking.seats')}</dt><dd className="shrink-0 font-bold">{b.seats}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-subtle">{t('trips:booking.perPerson')}</dt><dd className="num shrink-0 font-bold">{money(b.pricePerSeat, b.currency)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-subtle">{t('trips:booking.paidSoFar')}</dt><dd className="num shrink-0 font-bold">{money(paidAmount, b.currency)}</dd></div>
              <div className="flex justify-between gap-3 border-t border-line pt-2"><dt className="font-bold">{t('trips:booking.total')}</dt><dd className="num shrink-0 text-lg font-extrabold">{money(b.totalAmount, b.currency)}</dd></div>
            </dl>
            <p className="mt-3 text-[13px] text-subtle">
              {t('trips:booking.paymentTrailDesc')}
            </p>
            {isOwner && b.status === 'confirmed' && remainingAmount > 0 && rzpReady && (
              <Button className="mt-3 w-full" onClick={startOnlineCheckout} loading={payState === 'creating' || payState === 'verifying'}>
                <CreditCard className="size-4" />
                {payState === 'failed' || payState === 'cancelled' ? <><RotateCcw className="size-3.5" />{t('trips:booking.retryPayment')}</> : t('trips:booking.payOnline', { amount: money(remainingAmount, b.currency) })}
              </Button>
            )}
          </div>
          <div className="rounded-3xl border border-line bg-white p-5">
            <h2 className="font-extrabold">{t('trips:booking.organiser')}</h2>
            <p className="mt-1 font-bold">{b.operator.businessName}</p>
            <div className="mt-3 space-y-2 text-sm">
              {b.operator.contactPhone && <a href={`tel:${b.operator.contactPhone.replace(/\s/g, '')}`} className="flex items-center gap-2 font-semibold hover:text-brand-ink"><Phone className="size-4 shrink-0 text-brand" />{b.operator.contactPhone}</a>}
              {b.operator.contactEmail && <a href={`mailto:${b.operator.contactEmail}?subject=Booking ${b.reference}`} className="flex min-w-0 items-center gap-2 font-semibold hover:text-brand-ink"><Mail className="size-4 shrink-0 text-brand" /><span className="truncate">{b.operator.contactEmail}</span></a>}
            </div>
            {(dep.pickupPoint || dep.reportingTime || pkg.pickupInfo) && (
              <p className="mt-4 flex gap-2 border-t border-line pt-3 text-[13px] text-subtle">
                <MapPin className="size-4 shrink-0 text-brand" />
                <span>{[dep.pickupPoint || pkg.pickupInfo, dep.reportingTime && t('trips:bookingExtra.reportingLabel', { time: dep.reportingTime })].filter(Boolean).join(' · ')}</span>
              </p>
            )}
            {(dep.driverName || dep.vehicleModel || dep.vehicleNumber) && (
              <div className="mt-3 space-y-1 border-t border-line pt-3 text-[13px] text-ink/85">
                {dep.driverName && (
                  <p><strong>{t('trips:bookingExtra.driverLabel')}</strong> {dep.driverName}{dep.driverPhone ? ` (${dep.driverPhone})` : ''}</p>
                )}
                {(dep.vehicleModel || dep.vehicleNumber) && (
                  <p><strong>{t('trips:bookingExtra.vehicleLabel')}</strong> {[dep.vehicleModel, dep.vehicleNumber].filter(Boolean).join(' · ')}</p>
                )}
              </div>
            )}
          </div>
          <div className="rounded-3xl border border-line bg-white p-5">
            <h2 className="flex items-center gap-2 font-extrabold"><Clock className="size-4 text-brand" />{t('trips:booking.history')}</h2>
            <ol className="mt-3 space-y-2.5">
              {[...b.history].reverse().map((h, i) => <li key={i} className="text-[13px]"><StatusBadge status={h.status} /><span className="ml-2 text-subtle">{dateTime(h.at)}</span>{h.note && <p className="mt-1 text-ink/80">{h.note}</p>}</li>)}
            </ol>
          </div>
          {canCancel && <Button variant="danger" className="w-full" onClick={() => setCancelOpen(true)}>{t('trips:booking.cancelBooking')}</Button>}
          {pkg.cancellationPolicy && <p className="text-[13px] leading-relaxed text-subtle"><span className="font-bold">{t('trips:compare.rows.cancellation')}:</span> {pkg.cancellationPolicy}</p>}
        </aside>
      </div>

      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title={t('trips:booking.cancelQuestion')}
        footer={<><Button variant="ghost" onClick={() => setCancelOpen(false)}>{t('trips:booking.keepBooking')}</Button><Button variant="danger" onClick={cancel} loading={busy}>{t('trips:booking.cancelBooking')}</Button></>}>
        <p className="text-[15px] text-subtle">{t('trips:booking.nextStep.cancelled')}</p>
        <Textarea className="mt-4" label={t('common:optional')} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="mt-3 text-[13px] text-subtle">{date(b.createdAt)}</p>
      </Modal>
    </div>
  );
}

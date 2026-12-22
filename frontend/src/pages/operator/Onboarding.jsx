/* Organiser onboarding: a short, step-by-step setup shown until an organiser profile exists.
   Collects only what travellers see or what review needs, explains why at each step, saves a
   draft in this browser, and ends by helping the organiser create their first trip.

   Steps: 1 Account (done at sign-up) · 2 Business · 3 Contact · 4 About · 5 Verification
          (optional) · 6 Review & submit · 7 First trip */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { ArrowLeft, ArrowRight, Building2, Check, Info, PenLine, ShieldCheck, Sparkles, Users, UserRound, Megaphone, Clock } from 'lucide-react';
import api from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Button, Input, Textarea, Select, Card, cx } from '../../components/ui';
import { LogoPicker, getRegTypes } from './ProfilePage';
import { httpUrlError, isPhone, safeEmailError } from '../../lib/validation';

// eslint-disable-next-line react-refresh/only-export-components
export const ORGANISER_TYPES = [
  { value: 'independent', label: 'Independent organiser', hint: 'You lead or run trips yourself, often with a small team.', icon: UserRound },
  { value: 'company', label: 'Travel company', hint: 'A registered business running group departures.', icon: Building2 },
  { value: 'community', label: 'Community or club', hint: 'A trekking club, college group or community that runs trips.', icon: Users },
  { value: 'creator', label: 'Travel creator', hint: 'You host trips for your audience on Instagram or YouTube.', icon: Megaphone },
];

// eslint-disable-next-line react-refresh/only-export-components
export const getOrganiserTypes = (t) => [
  { value: 'independent', label: t('dashboard:operatorExtra.profile.types.independent.label'), hint: t('dashboard:operatorExtra.profile.types.independent.hint'), icon: UserRound },
  { value: 'company', label: t('dashboard:operatorExtra.profile.types.company.label'), hint: t('dashboard:operatorExtra.profile.types.company.hint'), icon: Building2 },
  { value: 'community', label: t('dashboard:operatorExtra.profile.types.community.label'), hint: t('dashboard:operatorExtra.profile.types.community.hint'), icon: Users },
  { value: 'creator', label: t('dashboard:operatorExtra.profile.types.creator.label'), hint: t('dashboard:operatorExtra.profile.types.creator.hint'), icon: Megaphone },
];

const DRAFT_KEY = (id) => `travex.onboarding.${id}`;
const blank = (user) => ({
  businessName: '', organiserType: '', contactEmail: user?.email || '', contactPhone: user?.phone || '', location: '',
  description: '', instagram: '', website: '', foundedYear: '', logoUrl: '',
  verify: { registrationType: 'gst', registrationNumber: '', legalName: '', documentUrl: '', notes: '' },
});

function validateStep(step, f, t) {
  const e = {};
  if (step === 1) {
    if (f.businessName.trim().length < 2) e.businessName = t('dashboard:operatorExtra.profile.bizNameRequired');
    if (!f.organiserType) e.organiserType = t('dashboard:operatorExtra.profile.typeRequiredErr');
  }
  if (step === 2) {
    if (safeEmailError(f.contactEmail, { required: true })) e.contactEmail = t('dashboard:operatorExtra.profile.emailInvalid');
    if (!isPhone(f.contactPhone)) e.contactPhone = t('dashboard:operatorExtra.profile.phoneInvalid');
    if (f.location.trim().length < 2) e.location = t('dashboard:operatorExtra.profile.locationRequired');
  }
  if (step === 3) {
    const n = f.description.trim().length;
    if (n < 30) e.description = t('dashboard:operatorExtra.profile.descMinError', { len: n });
    if (httpUrlError(f.website, { label: 'Website' })) e.website = t('dashboard:operatorExtra.profile.websiteStartErr');
    if (f.foundedYear !== '' && f.foundedYear != null) {
      const y = Number(f.foundedYear);
      if (!Number.isInteger(y) || y < 1950 || y > new Date().getFullYear()) e.foundedYear = t('dashboard:operatorExtra.profile.foundedRangeErr');
    }
  }
  if (step === 4) {
    const v = f.verify;
    if (v.registrationNumber && v.registrationNumber.trim().length < 3) e.registrationNumber = t('dashboard:operatorExtra.profile.regNumShortErr');
    if (httpUrlError(v.documentUrl, { label: 'Document URL' })) e.documentUrl = t('dashboard:operatorExtra.profile.docUrlStartErr');
  }
  return e;
}

function Progress({ step, steps }) {
  const { t } = useTranslation('dashboard');
  return (
    <div>
      <p className="text-sm font-bold text-subtle">{t('operatorExtra.profile.stepOf', { step: step + 1, total: steps.length })} <span className="text-ink">{steps[step]}</span></p>
      <ol className="mt-3 grid grid-cols-7 gap-1.5" aria-label={t('operatorExtra.profile.setupProgressAria')}>
        {steps.map((s, i) => (
          <li key={s} className={cx('h-1.5 rounded-full', i <= step ? 'bg-brand' : 'bg-line')} aria-current={i === step ? 'step' : undefined}>
            <span className="sr-only">{s}{i < step ? t('operatorExtra.profile.statusDoneSr') : i === step ? t('operatorExtra.profile.statusCurrentSr') : ''}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Why({ children }) {
  return <p className="mt-4 flex gap-2 rounded-2xl bg-sand p-3 text-[13px] text-subtle"><Info className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden /><span>{children}</span></p>;
}

function ReviewRow({ label, value, onEdit }) {
  const { t } = useTranslation('dashboard');
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line py-3 last:border-0">
      <div className="min-w-0"><p className="text-xs font-extrabold uppercase tracking-wider text-subtle">{label}</p><p className="mt-0.5 whitespace-pre-line break-words text-[15px]">{value || <span className="italic text-subtle">{t('operatorExtra.profile.notAdded')}</span>}</p></div>
      <button type="button" onClick={onEdit} className="shrink-0 text-sm font-bold text-brand-ink hover:underline">{t('operatorExtra.profile.editBtn')}</button>
    </div>
  );
}

export default function Onboarding({ onCreated }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const steps = t('dashboard:operatorExtra.profile.allSteps', { returnObjects: true });
  const organiserTypes = getOrganiserTypes(t);
  const regTypes = getRegTypes(t);
  const { user } = useAuth();
  const navigate = useNavigate();
  const key = DRAFT_KEY(user?._id);
  const [form, setForm] = useState(() => {
    try { const saved = JSON.parse(localStorage.getItem(key)); if (saved) return { ...blank(user), ...saved, verify: { ...blank(user).verify, ...saved.verify } }; } catch { /* storage unavailable */ }
    return blank(user);
  });
  const [step, setStep] = useState(1);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState(null);

  // Saved draft: kept in this browser until the profile is submitted.
  useEffect(() => { if (!created) { try { localStorage.setItem(key, JSON.stringify(form)); } catch { /* storage unavailable */ } } }, [form, key, created]);

  const set = (k) => (e) => { const v = e?.target ? e.target.value : e; setForm((f) => ({ ...f, [k]: v })); setErrors((x) => ({ ...x, [k]: undefined })); };
  const setV = (k) => (e) => { const v = e.target.value; setForm((f) => ({ ...f, verify: { ...f.verify, [k]: v } })); setErrors((x) => ({ ...x, [k]: undefined })); };
  const next = () => {
    const e = validateStep(step, form, t);
    setErrors(e);
    if (Object.keys(e).length) { toast.error(t('dashboard:operatorExtra.profile.fixFieldsToast')); return; }
    setStep((s) => s + 1);
    window.scrollTo({ top: 0 });
  };
  const back = () => { setErrors({}); setStep((s) => Math.max(1, s - 1)); };
  const typeLabel = useMemo(() => organiserTypes.find((ot) => ot.value === form.organiserType)?.label, [organiserTypes, form.organiserType]);

  const submit = async () => {
    for (const s of [1, 2, 3, 4]) {
      const e = validateStep(s, form, t);
      if (Object.keys(e).length) { setErrors(e); setStep(s); toast.error(t('dashboard:operatorExtra.profile.fixBeforeSubmitToast')); return; }
    }
    setSaving(true);
    try {
      const { verify, ...profile } = form;
      const op = await api.post('/operator/profile', { ...profile, foundedYear: profile.foundedYear === '' ? '' : Number(profile.foundedYear) });
      let verification = null;
      if (verify.registrationNumber.trim()) {
        try { verification = await api.post('/operator/verification', verify); } catch (err) { toast.error(t('dashboard:operatorExtra.profile.verifyNotSavedToast', { msg: err.message })); }
      }
      try { localStorage.removeItem(key); } catch { /* storage unavailable */ }
      setCreated({ op, verification });
      setStep(6);
      window.scrollTo({ top: 0 });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };
  const finish = async (to) => { await onCreated?.(); navigate(to); };

  return (
    <div className="mx-auto max-w-2xl">
      <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-ink">{t('dashboard:operatorExtra.profile.eyebrow')}</p>
      <h1 className="mt-1 text-3xl font-extrabold sm:text-4xl">{step === 6 ? t('dashboard:operatorExtra.profile.onboardingHeadingDone') : t('dashboard:operatorExtra.profile.onboardingHeading')}</h1>
      <div className="mt-6"><Progress step={step} steps={steps} /></div>

      <Card className="mt-6 p-5 sm:p-7">
        {step === 1 && (
          <div className="space-y-6">
            <p className="flex items-start gap-2 rounded-2xl bg-success-bg px-3 py-2 text-sm font-semibold text-success"><Check className="mt-0.5 size-4 shrink-0" aria-hidden /><span className="min-w-0 break-all">{t('dashboard:operatorExtra.profile.accountCreatedFor', { email: user?.email })}</span></p>
            <Input label={t('dashboard:operatorExtra.profile.bizOrBrandLabel')} required value={form.businessName} onChange={set('businessName')} error={errors.businessName} placeholder={t('dashboard:operatorExtra.profile.bizPlaceholder')} hint={t('dashboard:operatorExtra.profile.reviewSub')} />
            <fieldset>
              <legend className="text-sm font-bold">{t('dashboard:operatorExtra.profile.typeLegend')} <span className="text-danger">*</span></legend>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {organiserTypes.map((ot) => (
                  <label key={ot.value} className={cx('flex cursor-pointer gap-3 rounded-2xl border p-4 transition has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand', form.organiserType === ot.value ? 'border-brand bg-peach/40 ring-2 ring-brand/20' : 'border-line bg-white hover:border-brand-soft')}>
                    <input type="radio" name="organiserType" value={ot.value} checked={form.organiserType === ot.value} onChange={() => set('organiserType')(ot.value)} className="sr-only" />
                    <ot.icon className={cx('mt-0.5 size-5 shrink-0', form.organiserType === ot.value ? 'text-brand-ink' : 'text-subtle')} aria-hidden />
                    <span><span className="block font-extrabold">{ot.label}</span><span className="block text-[13px] text-subtle">{ot.hint}</span></span>
                  </label>
                ))}
              </div>
              {errors.organiserType && <p className="mt-2 text-sm font-semibold text-danger" role="alert">{errors.organiserType}</p>}
            </fieldset>
            <Why>{t('dashboard:operatorExtra.profile.typeWhy')}</Why>
          </div>
        )}

        {step === 2 && (
          <div className="grid gap-5 sm:grid-cols-2">
            <Input label={t('dashboard:operatorExtra.profile.contactEmail')} type="email" required value={form.contactEmail} onChange={set('contactEmail')} error={errors.contactEmail} autoComplete="email" />
            <Input label={t('dashboard:operatorExtra.profile.contactPhone')} type="tel" required value={form.contactPhone} onChange={set('contactPhone')} error={errors.contactPhone} placeholder="+91 98765 43210" autoComplete="tel" />
            <Input label={t('dashboard:operatorExtra.profile.operateWhere')} required value={form.location} onChange={set('location')} error={errors.location} placeholder={t('dashboard:operatorExtra.profile.locationPlaceholder')} className="sm:col-span-2" hint={t('dashboard:operatorExtra.profile.basedInPlaceholder')} />
            <div className="sm:col-span-2"><Why>{t('dashboard:operatorExtra.profile.contactWhy')}</Why></div>
          </div>
        )}

        {step === 3 && (
          <div className="grid gap-5 sm:grid-cols-2">
            <Textarea label={t('dashboard:operatorExtra.profile.aboutTrips')} required rows={5} value={form.description} onChange={set('description')} error={errors.description} className="sm:col-span-2"
              placeholder={t('dashboard:operatorExtra.profile.aboutPlaceholder')}
              hint={`${form.description.trim().length} · ${t('dashboard:operatorExtra.profile.aboutHint')}`} />
            <Input label={t('dashboard:operatorExtra.profile.instagramLabel')} value={form.instagram} onChange={set('instagram')} placeholder="@yourhandle" />
            <Input label={t('dashboard:operatorExtra.profile.websiteLabel')} value={form.website} onChange={set('website')} error={errors.website} placeholder="https://" />
            <Input label={t('dashboard:operatorExtra.profile.foundedSinceLabel')} type="number" inputMode="numeric" value={form.foundedYear} onChange={set('foundedYear')} error={errors.foundedYear} placeholder="2021" />
            <div className="sm:col-span-2"><LogoPicker value={form.logoUrl} onChange={set('logoUrl')} /></div>
          </div>
        )}

        {step === 4 && (
          <div>
            <div className="flex gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-peach text-brand-ink"><ShieldCheck className="size-5" aria-hidden /></span>
              <div className="min-w-0">
                <h2 className="text-lg font-extrabold">{t('dashboard:operatorExtra.profile.verifyHeading')} <span className="text-sm font-semibold text-subtle">{t('dashboard:operatorExtra.profile.verifyOptional')}</span></h2>
                <p className="mt-1 text-[14px] text-subtle">{t('dashboard:operatorExtra.profile.verifyDesc')}</p>
              </div>
            </div>
            <div className="mt-5 grid gap-5 sm:grid-cols-2">
              <Select label={t('dashboard:operatorExtra.profile.regTypeLabel')} value={form.verify.registrationType} onChange={setV('registrationType')}>{regTypes.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
              <Input label={t('dashboard:operatorExtra.profile.regNumLabel')} value={form.verify.registrationNumber} onChange={setV('registrationNumber')} error={errors.registrationNumber} placeholder="e.g. UDYAM-MH-26-0001234" />
              <Input label={t('dashboard:operatorExtra.profile.legalNameLabel')} value={form.verify.legalName} onChange={setV('legalName')} hint={t('dashboard:operatorExtra.profile.legalNameHint')} />
              <Input label={t('dashboard:operatorExtra.profile.docLinkLabel')} value={form.verify.documentUrl} onChange={setV('documentUrl')} error={errors.documentUrl} placeholder={t('dashboard:operatorExtra.profile.docLinkPlaceholder')} />
            </div>
            <Why>{t('dashboard:operatorExtra.profile.verifyWhy')}</Why>
          </div>
        )}

        {step === 5 && (
          <div>
            <h2 className="text-lg font-extrabold">{t('dashboard:operatorExtra.profile.reviewHeading')}</h2>
            <p className="mt-1 text-sm text-subtle">{t('dashboard:operatorExtra.profile.reviewSub')}</p>
            <div className="mt-4">
              <ReviewRow label={t('dashboard:operatorExtra.profile.reviewBusiness')} value={[form.businessName, typeLabel].filter(Boolean).join(' · ')} onEdit={() => setStep(1)} />
              <ReviewRow label={t('dashboard:operatorExtra.profile.reviewContact')} value={[form.contactEmail, form.contactPhone, form.location].filter(Boolean).join('\n')} onEdit={() => setStep(2)} />
              <ReviewRow label={t('dashboard:operatorExtra.profile.reviewAbout')} value={form.description} onEdit={() => setStep(3)} />
              <ReviewRow label={t('dashboard:operatorExtra.profile.reviewLinks')} value={[form.instagram, form.website, form.foundedYear && t('dashboard:operatorExtra.profile.reviewSince', { year: form.foundedYear })].filter(Boolean).join(' · ')} onEdit={() => setStep(3)} />
              <ReviewRow label={t('dashboard:operatorExtra.profile.reviewVerify')} value={form.verify.registrationNumber ? `${regTypes.find(([v]) => v === form.verify.registrationType)?.[1]}: ${form.verify.registrationNumber}` : ''} onEdit={() => setStep(4)} />
            </div>
            <Why>{t('dashboard:operatorExtra.profile.reviewWhy')}</Why>
          </div>
        )}

        {step === 6 && created && (
          <div>
            <div className="space-y-2">
              <p className="flex items-start gap-2 text-[15px] font-bold"><Check className="mt-0.5 size-5 shrink-0 text-success" aria-hidden /><span>{t('dashboard:operatorExtra.profile.submittedBanner')}</span></p>
              <p className="flex items-start gap-2 text-[15px]"><Clock className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden /><span>{t('dashboard:operatorExtra.profile.approvalLabel')} <span className="font-bold">{t('dashboard:operatorExtra.profile.waitingReview')}</span>. {t('dashboard:operatorExtra.profile.publishingUnlocks')}</span></p>
              <p className="flex items-start gap-2 text-[15px]"><ShieldCheck className="mt-0.5 size-5 shrink-0 text-subtle" aria-hidden /><span>{t('dashboard:operatorExtra.profile.verificationLabel')} <span className="font-bold">{created.verification ? t('dashboard:operatorExtra.profile.detailsSubmittedWaiting') : t('dashboard:operatorExtra.profile.notSubmitted')}</span>. {t('dashboard:operatorExtra.profile.noBadgeUntil')}</span></p>
            </div>
            <h2 className="mt-8 text-xl font-extrabold">{t('dashboard:operatorExtra.profile.createFirstHeading')}</h2>
            <p className="mt-1 text-sm text-subtle">{t('dashboard:operatorExtra.profile.createFirstSub')}</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <button type="button" onClick={() => finish('/operator/studio')} className="rounded-2xl border border-line p-5 text-left transition hover:border-brand hover:bg-peach/30">
                <Sparkles className="size-6 text-brand" aria-hidden /><span className="mt-2 block font-extrabold">{t('dashboard:operatorExtra.profile.pasteDescTitle')}</span><span className="mt-1 block text-sm text-subtle">{t('dashboard:operatorExtra.profile.pasteDescHint')}</span>
              </button>
              <button type="button" onClick={() => finish('/operator/packages/new')} className="rounded-2xl border border-line p-5 text-left transition hover:border-brand hover:bg-peach/30">
                <PenLine className="size-6 text-brand" aria-hidden /><span className="mt-2 block font-extrabold">{t('dashboard:operatorExtra.profile.fillFormTitle')}</span><span className="mt-1 block text-sm text-subtle">{t('dashboard:operatorExtra.profile.fillFormHint')}</span>
              </button>
            </div>
            <button type="button" onClick={() => finish('/operator')} className="mt-4 text-sm font-bold text-subtle underline">{t('dashboard:operatorExtra.profile.doLaterBtn')}</button>
          </div>
        )}
      </Card>

      {step < 6 && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          {step > 1 ? <Button variant="ghost" onClick={back}><ArrowLeft className="size-4" />{t('common:back')}</Button> : <span className="text-xs text-subtle">{t('dashboard:operatorExtra.profile.savedLocallyNote')}</span>}
          <div className="flex flex-wrap gap-2">
            {step === 4 && !form.verify.registrationNumber && <Button variant="secondary" onClick={() => setStep(5)}>{t('dashboard:operatorExtra.profile.skipForNow')}</Button>}
            {step < 5 ? <Button onClick={next}>{t('common:next')}<ArrowRight className="size-4" /></Button> : <Button onClick={submit} loading={saving}>{t('dashboard:operatorExtra.profile.submitProfile')}</Button>}
          </div>
        </div>
      )}
    </div>
  );
}

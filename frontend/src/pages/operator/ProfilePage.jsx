import { useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Upload, ShieldCheck, Building2, ExternalLink, CheckCircle2, Edit3 } from 'lucide-react';
import api from '../../lib/api';
import { date } from '../../lib/format';
import { Badge, Button, Input, Textarea, Select, Field, Card, Notice, PageHeader, StatusBadge, SafeImage } from '../../components/ui';
import Onboarding, { getOrganiserTypes } from './Onboarding';
import AccountSecurityCard from '../../components/AccountSecurityCard';
import { httpUrlError, isPhone, safeEmailError } from '../../lib/validation';

const EMPTY = { businessName: '', organiserType: '', description: '', contactEmail: '', contactPhone: '', location: '', instagram: '', website: '', logoUrl: '', foundedYear: '' };

function validate(f, t) {
  const e = {};
  if (f.businessName.trim().length < 2) e.businessName = t('dashboard:operatorExtra.profile.bizNameRequired');
  if (f.description.trim().length < 30) e.description = t('dashboard:operatorExtra.profile.descMinError', { len: f.description.trim().length });
  if (safeEmailError(f.contactEmail, { required: true })) e.contactEmail = t('dashboard:operatorExtra.profile.emailInvalid');
  if (!isPhone(f.contactPhone)) e.contactPhone = t('dashboard:operatorExtra.profile.phoneInvalid');
  if (!f.location.trim()) e.location = t('dashboard:operatorExtra.profile.locationRequired');
  if (f.foundedYear !== '' && f.foundedYear != null) {
    const y = Number(f.foundedYear);
    if (!Number.isInteger(y) || y < 1950 || y > new Date().getFullYear()) e.foundedYear = t('dashboard:operatorExtra.profile.foundedYearError');
  }
  if (httpUrlError(f.website, { label: 'Website' })) e.website = t('dashboard:operatorExtra.profile.websiteError');
  return e;
}

export function LogoPicker({ value, onChange }) {
  const { t } = useTranslation('dashboard');
  const input = useRef(null);
  const [uploading, setUploading] = useState(false);
  const upload = async (file) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { toast.error(t('operatorExtra.profile.imgSizeError')); return; }
    const fd = new FormData();
    fd.append('image', file);
    setUploading(true);
    try {
      const { url } = await api.post('/uploads', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      onChange(url);
      toast.success(t('operatorExtra.profile.logoUploadedToast'));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setUploading(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <Field label={t('operatorExtra.profile.logoLabel')} hint={t('operatorExtra.profile.logoHint')}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="size-16 shrink-0 overflow-hidden rounded-2xl border border-line bg-sand">
          {value ? <SafeImage src={value} alt={t('operatorExtra.profile.logoAlt')} className="size-full" /> : <div className="grid size-full place-items-center text-subtle"><Building2 className="size-6" /></div>}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row">
          <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/avif" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
          <Button variant="secondary" size="sm" className="h-11 shrink-0" loading={uploading} onClick={() => input.current?.click()}><Upload className="size-4" />{t('operatorExtra.profile.uploadBtn')}</Button>
          <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="https://…" aria-label={t('operatorExtra.profile.logoUrlAria')}
            className="h-11 w-full min-w-0 rounded-xl border border-line bg-white px-3.5 text-base sm:text-[15px] focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/10" />
        </div>
      </div>
    </Field>
  );
}

function ProfileFields({ form, set, errors }) {
  const { t } = useTranslation('dashboard');
  const organiserTypes = getOrganiserTypes(t);
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Input label={t('operatorExtra.profile.bizNameLabel')} required value={form.businessName} onChange={set('businessName')} error={errors.businessName} placeholder={t('operatorExtra.profile.bizPlaceholder')} />
      <Select label={t('operatorExtra.profile.orgTypeLabel')} value={form.organiserType || ''} onChange={set('organiserType')}>
        <option value="">{t('operatorExtra.profile.choosePlaceholder')}</option>
        {organiserTypes.map((ot) => <option key={ot.value} value={ot.value}>{ot.label}</option>)}
      </Select>
      <Textarea label={t('operatorExtra.profile.aboutBusiness')} required rows={5} value={form.description} onChange={set('description')} error={errors.description} className="sm:col-span-2"
        hint={t('operatorExtra.profile.aboutHint')} />
      <Input label={t('operatorExtra.profile.contactEmail')} type="email" required value={form.contactEmail} onChange={set('contactEmail')} error={errors.contactEmail} />
      <Input label={t('operatorExtra.profile.contactPhone')} type="tel" required value={form.contactPhone} onChange={set('contactPhone')} error={errors.contactPhone} placeholder="+91 98xxx xxxxx" />
      <Input label={t('operatorExtra.profile.basedIn')} required value={form.location} onChange={set('location')} error={errors.location} placeholder={t('operatorExtra.profile.basedInPlaceholder')} />
      <Input label={t('operatorExtra.profile.operatingSinceLabel')} type="number" inputMode="numeric" value={form.foundedYear ?? ''} onChange={set('foundedYear')} error={errors.foundedYear} placeholder="2019" />
      <Input label={t('operatorExtra.profile.instagramLabel')} value={form.instagram} onChange={set('instagram')} placeholder="@yourhandle" />
      <Input label={t('operatorExtra.profile.websiteLabel')} value={form.website} onChange={set('website')} error={errors.website} placeholder="https://" />
      <div className="sm:col-span-2"><LogoPicker value={form.logoUrl} onChange={(v) => set('logoUrl')({ target: { value: v } })} /></div>
    </div>
  );
}

function useProfileForm(initial, t) {
  const [form, setForm] = useState(() => ({ ...EMPTY, ...Object.fromEntries(Object.entries(initial || {}).filter(([k]) => k in EMPTY).map(([k, v]) => [k, v ?? ''])) }));
  const [errors, setErrors] = useState({});
  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: undefined })); };
  const check = () => { const e = validate(form, t); setErrors(e); return Object.keys(e).length === 0; };
  const payload = () => ({ ...form, organiserType: form.organiserType || undefined, foundedYear: form.foundedYear === '' ? '' : Number(form.foundedYear) });
  return { form, set, errors, check, payload };
}

// eslint-disable-next-line react-refresh/only-export-components
export const REG_TYPES = [['gst', 'GST registration'], ['msme', 'MSME / Udyam'], ['company', 'Company / LLP registration'], ['tourism_license', 'State tourism licence'], ['other', 'Other']];

// eslint-disable-next-line react-refresh/only-export-components
export const getRegTypes = (t) => [
  ['gst', t('dashboard:operatorExtra.profile.regTypes.gst')],
  ['msme', t('dashboard:operatorExtra.profile.regTypes.msme')],
  ['company', t('dashboard:operatorExtra.profile.regTypes.company')],
  ['tourism_license', t('dashboard:operatorExtra.profile.regTypes.tourism_license')],
  ['other', t('dashboard:operatorExtra.profile.regTypes.other')],
];

function VerificationCard({ verification, onSubmitted }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const regTypes = getRegTypes(t);
  const [form, setForm] = useState({ registrationType: 'gst', registrationNumber: '', legalName: '', documentUrl: '', notes: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(!verification);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    if (form.registrationNumber.trim().length < 3) { setError(t('dashboard:operatorExtra.profile.regNumRequired')); return; }
    if (form.documentUrl && !/^https?:\/\//i.test(form.documentUrl)) { setError(t('dashboard:operatorExtra.profile.docLinkError')); return; }
    setError('');
    setSaving(true);
    try {
      await api.post('/operator/verification', form);
      toast.success(t('dashboard:operatorExtra.profile.verifySubmittedToast'));
      setShowForm(false);
      await onSubmitted?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card className="p-5 sm:p-7">
      <div className="flex items-start gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-peach text-brand-ink"><ShieldCheck className="size-5" /></div>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-extrabold">{t('dashboard:operatorExtra.profile.verifyHeading')}</h2>
          <p className="mt-1 text-[14px] text-subtle">{t('dashboard:operatorExtra.profile.verifyCardDesc')}</p>
        </div>
      </div>
      {verification && (
        <div className="mt-5 rounded-xl bg-sand p-4 text-[14px]">
          <div className="flex flex-wrap items-center gap-2"><span className="font-bold">{t('dashboard:operatorExtra.profile.latestSubmission')}</span><StatusBadge status={verification.status} /><span className="text-subtle">{date(verification.createdAt)}</span></div>
          <p className="mt-1.5 text-subtle">{regTypes.find(([v]) => v === verification.registrationType)?.[1]}: <span className="font-semibold text-ink">{verification.registrationNumber}</span></p>
          {verification.reviewNote && <p className="mt-1.5">{t('dashboard:operatorExtra.profile.reviewerNotePrefix', { note: verification.reviewNote })}</p>}
          {!showForm && verification.status !== 'submitted' && <Button variant="secondary" size="sm" className="mt-3" onClick={() => setShowForm(true)}>{t('dashboard:operatorExtra.profile.submitNewDetails')}</Button>}
        </div>
      )}
      {showForm && (
        <form onSubmit={submit} noValidate className="mt-5 grid gap-5 sm:grid-cols-2">
          <Select label={t('dashboard:operatorExtra.profile.regTypeLabel')} value={form.registrationType} onChange={set('registrationType')}>{regTypes.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
          <Input label={t('dashboard:operatorExtra.profile.regNumLabel')} required value={form.registrationNumber} onChange={set('registrationNumber')} error={error} />
          <Input label={t('dashboard:operatorExtra.profile.legalNameLabel')} value={form.legalName} onChange={set('legalName')} />
          <Input label={t('dashboard:operatorExtra.profile.docLinkLabel')} value={form.documentUrl} onChange={set('documentUrl')} placeholder={t('dashboard:operatorExtra.profile.docLinkPlaceholder')} />
          <Textarea label={t('dashboard:operatorExtra.profile.notesReviewerLabel')} rows={3} value={form.notes} onChange={set('notes')} className="sm:col-span-2" />
          <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">
            {verification && <Button variant="ghost" onClick={() => setShowForm(false)}>{t('common:cancel')}</Button>}
            <Button type="submit" loading={saving}>{t('dashboard:operatorExtra.profile.submitForVerify')}</Button>
          </div>
        </form>
      )}
    </Card>
  );
}

function ProfileForm({ operator, onSaved, onCancel }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const f = useProfileForm(operator, t);
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!f.check()) { toast.error(t('dashboard:operatorExtra.profile.fixFieldsToast')); return; }
    setSaving(true);
    try {
      await api.put('/operator/profile', f.payload());
      toast.success(operator.status === 'rejected' ? t('dashboard:operatorExtra.profile.profileUpdatedReviewToast') : t('dashboard:operatorExtra.profile.profileSavedToast'));
      await onSaved();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={submit} noValidate>
      <Card className="p-5 sm:p-7"><ProfileFields form={f.form} set={f.set} errors={f.errors} /></Card>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {onCancel && <Button variant="ghost" onClick={onCancel}>{t('common:cancel')}</Button>}
        <Button type="submit" loading={saving}>{t('dashboard:operatorExtra.profile.saveProfileBtn')}</Button>
      </div>
    </form>
  );
}

function EditProfile({ operator, verification, reloadOperator }) {
  const { t } = useTranslation('dashboard');
  const organiserTypes = getOrganiserTypes(t);
  const [editing, setEditing] = useState(true);
  const [savedOnce, setSavedOnce] = useState(false);
  const orgTypeLabel = organiserTypes.find((ot) => ot.value === operator.organiserType)?.label;

  const handleSaved = async () => {
    await reloadOperator();
    setSavedOnce(true);
    setEditing(false);
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t('operatorExtra.profile.pageTitle')} actions={operator.status === 'approved' && <Button variant="secondary" size="sm" to={`/organisers/${operator.slug}`}><ExternalLink className="size-4" />{t('operatorExtra.profile.viewPublicBtn')}</Button>}>
        {t('operatorExtra.profile.reviewSub')}
      </PageHeader>
      <Card className="flex flex-wrap items-center gap-3 p-5">
        <span className="text-sm font-bold">{t('operatorExtra.profile.listingApproval')}</span>
        <StatusBadge status={operator.status} />
        <span className="text-sm font-bold">{t('operatorExtra.profile.reviewVerify')}</span>
        {operator.verifiedAt && operator.status === 'approved' ? <StatusBadge status="verified" label={t('operatorExtra.profile.verifiedOrgLabel')} />
          : operator.verifiedAt ? <span className="text-[13px] text-subtle">{t('operatorExtra.profile.docsCheckedNote')}</span>
            : verification ? <StatusBadge status={verification.status} /> : <span className="text-[13px] text-subtle">{t('operatorExtra.profile.notSubmitted')}</span>}
        {operator.statusNote && <p className="w-full text-[14px] text-subtle">{t('operatorExtra.profile.noteFromTravex', { note: operator.statusNote })}</p>}
      </Card>
      {operator.status === 'rejected' && <Notice tone="danger">{t('operatorExtra.profile.rejectedResendNotice')}</Notice>}
      {editing ? (
        <ProfileForm
          key={operator.updatedAt}
          operator={operator}
          onSaved={handleSaved}
          onCancel={savedOnce ? () => setEditing(false) : undefined}
        />
      ) : (
        <Card className="p-5 sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="break-words text-lg font-extrabold">{operator.businessName}</h2>
                <Badge tone="success" icon={CheckCircle2}>{t('operatorExtra.profile.savedBadge')}</Badge>
                {orgTypeLabel && <Badge tone="brand">{orgTypeLabel}</Badge>}
              </div>
              <p className="mt-1 text-sm text-subtle">
                {operator.location}
                {operator.foundedYear ? ` · ${t('operatorExtra.profile.reviewSince', { year: operator.foundedYear })}` : ''}
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)} data-testid="edit-operator-profile-button">
              <Edit3 className="size-4" aria-hidden />{t('operatorExtra.profile.editProfileBtn')}
            </Button>
          </div>
          <p className="mt-3 text-[14px] leading-relaxed text-ink/85">{operator.description}</p>
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1.5 border-t border-line pt-3 text-sm text-subtle">
            <span className="break-all">{operator.contactEmail}</span>
            <span>{operator.contactPhone}</span>
            {operator.instagram && <span className="break-words">{operator.instagram}</span>}
            {operator.website && (/^https?:\/\//i.test(operator.website) ? (
              <a href={operator.website} target="_blank" rel="noreferrer" className="break-all font-semibold text-brand-ink hover:underline">
                {operator.website}
              </a>
            ) : <span>{operator.website}</span>)}
          </div>
        </Card>
      )}
      <VerificationCard key={verification?._id || 'none'} verification={verification} onSubmitted={reloadOperator} />
      <AccountSecurityCard />
    </div>
  );
}

export default function ProfilePage() {
  const { operator, verification, reloadOperator } = useOutletContext();
  if (!operator) return <Onboarding onCreated={reloadOperator} />;
  return <EditProfile key={operator._id} operator={operator} verification={verification} reloadOperator={reloadOperator} />;
}


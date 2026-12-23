import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  AlertCircle,
  AtSign,
  BadgeCheck,
  Briefcase,
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  KeyRound,
  Link2,
  Lock,
  Mail,
  Phone,
  RefreshCw,
  ShieldCheck,
  Upload,
  User,
  X,
  XCircle,
} from 'lucide-react';
import api from '../lib/api';
import { homeFor, useAuth } from '../lib/auth';
import { usePreferences } from '../lib/preferences';
import { shortDate } from '../lib/format';
import {
  emailDomainError,
  isPhone,
  nameError,
  optionalPhoneError,
  passwordError,
  PHONE_MAX_LENGTH,
  usernameError,
} from '../lib/validation';
import { PasswordStrengthMeter } from './PasswordStrengthMeter';
import { Badge, Button, Input, Notice, Select, Textarea, cx } from './ui';

const ORGANIZER_ROLE_OPTIONS = [
  { value: 'independent', label: 'Independent Organizer / Trip Leader' },
  { value: 'company', label: 'Travel Company / Tour Operator' },
  { value: 'community', label: 'College / Outdoor / Adventure Club' },
  { value: 'agency', label: 'Licensed Travel Agency' },
  { value: 'trip_leader', label: 'Expedition / Trek Leader' },
  { value: 'creator', label: 'Travel Creator / Group Host' },
];

const ID_PROOF_OPTIONS = [
  { value: '', label: 'Select ID or proof type (optional if uploading document/link)' },
  { value: 'gov_id', label: 'Government-Issued Photo ID (Aadhaar / Passport / PAN / DL)' },
  { value: 'business_reg', label: 'Business / MSME / GST Registration Certificate' },
  { value: 'tourism_license', label: 'Tourism Board / DOT Organizer License' },
  { value: 'club_letter', label: 'College / Club Authorization Letter' },
  { value: 'other', label: 'Other Supporting Proof' },
];

const ALLOWED_FILE_ACCEPT = 'image/jpeg,image/png,image/webp,image/avif,application/pdf,.pdf,.png,.jpg,.jpeg,.webp';

function roleLabel(roleValue, customLabel = '') {
  if (customLabel) return customLabel;
  return ORGANIZER_ROLE_OPTIONS.find((o) => o.value === roleValue)?.label || roleValue || 'Organizer';
}

function StatusBadgeChip({ status, label }) {
  if (status === 'approved') {
    return (
      <Badge tone="success" data-testid="org-status-badge-approved">
        <CheckCircle2 className="mr-1 size-3.5" aria-hidden />
        {label || 'Approved'}
      </Badge>
    );
  }
  if (status === 'rejected') {
    return (
      <Badge tone="danger" data-testid="org-status-badge-rejected">
        <XCircle className="mr-1 size-3.5" aria-hidden />
        {label || 'Rejected'}
      </Badge>
    );
  }
  return (
    <Badge tone="warning" data-testid="org-status-badge-pending">
      <Clock className="mr-1 size-3.5" aria-hidden />
      {label || 'Pending Approval'}
    </Badge>
  );
}

export default function OrganizerRegistrationFlow({
  initialApprovalToken = '',
  initialEmail = '',
  caps = null,
}) {
  const navigate = useNavigate();
  const { updateUser, loginWithGoogle } = useAuth();
  const { lang } = usePreferences();

  const [subMode, setSubMode] = useState(() => (initialApprovalToken ? 'complete' : 'submit'));
  const [serverError, setServerError] = useState('');

  // Submission form state
  const [form, setForm] = useState(() => ({
    fullName: '',
    email: initialEmail || '',
    phone: '',
    organizationName: '',
    organizerRole: 'independent',
    organizerRoleLabel: '',
    idProofType: '',
    idProofNumber: '',
    documentUrl: '',
    notes: '',
  }));
  const [files, setFiles] = useState([]);
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [submittedRecord, setSubmittedRecord] = useState(null);

  // Status check state
  const [statusEmail, setStatusEmail] = useState(() => initialEmail || '');
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusResult, setStatusResult] = useState(null);

  // Approval token & account creation state
  const [tokenInput, setTokenInput] = useState(() => initialApprovalToken || '');
  const [tokenEmail, setTokenEmail] = useState(() => initialEmail || '');
  const [tokenValidating, setTokenValidating] = useState(() => Boolean(initialApprovalToken));
  const [tokenError, setTokenError] = useState('');
  const [validatedRequest, setValidatedRequest] = useState(null);

  const [accountForm, setAccountForm] = useState({
    name: '',
    username: '',
    phone: '',
    password: '',
    confirmPassword: '',
  });
  const [accountErrors, setAccountErrors] = useState({});
  const [showPassword, setShowPassword] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  // Automatically validate approval token when coming from an approval email link.
  useEffect(() => {
    if (!initialApprovalToken) return undefined;
    let ignore = false;
    api.post('/auth/organizer-verification/validate-token', {
      token: initialApprovalToken,
      email: initialEmail || undefined,
    })
      .then((res) => {
        if (ignore) return;
        setValidatedRequest(res);
        setTokenEmail(res.email || initialEmail || '');
        setAccountForm((prev) => ({
          ...prev,
          name: prev.name || res.fullName || '',
          phone: prev.phone || res.phone || '',
        }));
        setTokenError('');
      })
      .catch((err) => {
        if (ignore) return;
        setValidatedRequest(null);
        setTokenError(err.message || 'This approval link is invalid or expired.');
      })
      .finally(() => {
        if (!ignore) setTokenValidating(false);
      });
    return () => {
      ignore = true;
    };
  }, [initialApprovalToken, initialEmail]);

  const setField = (k) => (e) => {
    const val = e.target.value;
    setForm((f) => ({ ...f, [k]: val }));
    setErrors((er) => ({ ...er, [k]: null }));
    setServerError('');
  };

  const handleFilePick = (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (!picked.length) return;
    const next = [...files];
    for (const file of picked) {
      if (next.length >= 3) {
        toast.error('You can upload at most 3 supporting documents.');
        break;
      }
      if (file.size > 5 * 1024 * 1024) {
        toast.error(`${file.name} exceeds the 5 MB file limit.`);
        continue;
      }
      next.push(file);
    }
    setFiles(next);
  };

  const removeFile = (index) => {
    setFiles((prev) => prev.filter((_, idx) => idx !== index));
  };

  const submitVerificationRequest = async (e) => {
    e.preventDefault();
    setServerError('');
    const nextErrors = {};
    const nameErr = nameError(form.fullName);
    if (nameErr) nextErrors.fullName = nameErr;
    const mailErr = emailDomainError(form.email);
    if (mailErr) nextErrors.email = mailErr;
    if (!form.phone.trim() || !isPhone(form.phone.trim())) {
      nextErrors.phone = 'Enter a valid 10–15 digit contact phone number.';
    }
    if (form.organizationName.trim().length < 2) {
      nextErrors.organizationName = 'Organization or club name is required (at least 2 characters).';
    }
    if (!form.organizerRole) {
      nextErrors.organizerRole = 'Select your organizer role.';
    }
    if (form.documentUrl.trim() && !/^https?:\/\/\S+/i.test(form.documentUrl.trim())) {
      nextErrors.documentUrl = 'Document URL must start with https:// or http://';
    }
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) return;

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('fullName', form.fullName.trim());
      fd.append('email', form.email.trim().toLowerCase());
      fd.append('phone', form.phone.trim());
      fd.append('organizationName', form.organizationName.trim());
      fd.append('organizerRole', form.organizerRole);
      if (form.organizerRoleLabel.trim()) fd.append('organizerRoleLabel', form.organizerRoleLabel.trim());
      if (form.idProofType) fd.append('idProofType', form.idProofType);
      if (form.idProofNumber.trim()) fd.append('idProofNumber', form.idProofNumber.trim());
      if (form.documentUrl.trim()) fd.append('documentUrl', form.documentUrl.trim());
      if (form.notes.trim()) fd.append('notes', form.notes.trim());
      for (const f of files) {
        fd.append('documents', f);
      }

      const data = await api.post('/auth/organizer-verification/request', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setSubmittedRecord(data);
      setStatusEmail(data.email || form.email.trim().toLowerCase());
      setStatusResult({ exists: true, ...data });
      setSubMode('submitted');
      toast.success('Verification request submitted — Pending Admin Approval.');
    } catch (err) {
      setServerError(err.message || 'Could not submit verification request.');
    } finally {
      setSubmitting(false);
    }
  };

  const checkVerificationStatus = async (e, overrideEmail) => {
    e?.preventDefault();
    const targetEmail = String(overrideEmail ?? statusEmail).trim().toLowerCase();
    const mailErr = emailDomainError(targetEmail);
    if (mailErr) {
      setServerError(mailErr);
      return;
    }
    setServerError('');
    setStatusLoading(true);
    try {
      const res = await api.get('/auth/organizer-verification/status', {
        params: { email: targetEmail },
      });
      setStatusResult(res);
    } catch (err) {
      setServerError(err.message || 'Could not check verification status.');
    } finally {
      setStatusLoading(false);
    }
  };

  const validateManualToken = async (e) => {
    e.preventDefault();
    setTokenError('');
    if (!tokenInput.trim()) {
      setTokenError('Paste the approval token from your approval link.');
      return;
    }
    setTokenValidating(true);
    try {
      const res = await api.post('/auth/organizer-verification/validate-token', {
        token: tokenInput.trim(),
        email: tokenEmail.trim() || undefined,
      });
      setValidatedRequest(res);
      setTokenEmail(res.email || tokenEmail);
      setAccountForm((prev) => ({
        ...prev,
        name: prev.name || res.fullName || '',
        phone: prev.phone || res.phone || '',
      }));
      toast.success('Approval token verified. Complete your organizer account below.');
    } catch (err) {
      setValidatedRequest(null);
      setTokenError(err.message || 'Invalid or expired approval token.');
    } finally {
      setTokenValidating(false);
    }
  };

  const completeApprovedAccount = async (e) => {
    e.preventDefault();
    setTokenError('');
    const nextErr = {};
    const nmErr = nameError(accountForm.name || validatedRequest?.fullName);
    if (nmErr) nextErr.name = nmErr;
    const unErr = usernameError(accountForm.username);
    if (unErr) nextErr.username = unErr;
    const phErr = optionalPhoneError(accountForm.phone);
    if (phErr) nextErr.phone = phErr;
    const pwErr = passwordError(accountForm.password);
    if (pwErr) nextErr.password = pwErr;
    if (accountForm.password !== accountForm.confirmPassword) {
      nextErr.confirmPassword = 'Passwords do not match.';
    }
    setAccountErrors(nextErr);
    if (Object.values(nextErr).some(Boolean)) return;

    setCompleting(true);
    try {
      const res = await api.post('/auth/organizer-verification/complete', {
        token: tokenInput.trim(),
        email: validatedRequest?.email || tokenEmail.trim() || undefined,
        name: (accountForm.name || validatedRequest?.fullName || '').trim(),
        username: accountForm.username.trim() || undefined,
        phone: accountForm.phone.trim() || undefined,
        password: accountForm.password,
      });
      if (res?.user) {
        updateUser(res.user);
        toast.success('Organizer account created! Welcome to TraveX.');
        navigate(homeFor(res.user), { replace: true });
      }
    } catch (err) {
      setTokenError(err.message || 'Could not complete organizer account setup.');
    } finally {
      setCompleting(false);
    }
  };

  const completeApprovedWithGoogle = async () => {
    if (!caps?.googleClientId || !window.google?.accounts?.oauth2) {
      setTokenError('Google Sign-In is still loading. Try again or set a password below.');
      return;
    }
    setGoogleBusy(true);
    setTokenError('');
    try {
      const accessToken = await new Promise((resolve, reject) => {
        const client = window.google.accounts.oauth2.initTokenClient({
          client_id: caps.googleClientId,
          scope: 'openid email profile',
          callback: (resp) => {
            if (resp?.access_token) resolve(resp.access_token);
            else reject(new Error(resp?.error_description || 'Google sign-in did not complete.'));
          },
          error_callback: () => reject(new Error('Google popup was closed or blocked.')),
        });
        client.requestAccessToken();
      });
      const user = await loginWithGoogle(
        { accessToken },
        'operator',
        lang,
        tokenInput.trim(),
      );
      toast.success('Approved organizer account activated via Google.');
      navigate(homeFor(user), { replace: true });
    } catch (err) {
      setTokenError(err.message || 'Google account completion failed.');
    } finally {
      setGoogleBusy(false);
    }
  };

  const startResubmitFromStatus = (record) => {
    setForm((prev) => ({
      ...prev,
      fullName: record?.fullName || prev.fullName,
      email: record?.email || statusEmail || prev.email,
      phone: record?.phone || prev.phone,
      organizationName: record?.organizationName || prev.organizationName,
      organizerRole: record?.organizerRole || prev.organizerRole,
      organizerRoleLabel: record?.organizerRoleLabel || prev.organizerRoleLabel,
    }));
    setServerError('');
    setSubmittedRecord(null);
    setSubMode('submit');
  };

  return (
    <div className="mt-4 space-y-5" data-testid="organizer-verification-flow">
      {/* Sub-navigation between Submit Request / Check Status / Complete Approved Account */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-line bg-sand/50 p-1.5" role="tablist" aria-label="Organizer verification steps">
        {[
          { id: 'submit', label: 'Request Verification' },
          { id: 'status', label: 'Check Status' },
          { id: 'complete', label: 'Activate Account' },
        ].map((tab) => {
          const active = subMode === tab.id || (subMode === 'submitted' && tab.id === 'submit');
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`org-flow-tab-${tab.id}`}
              onClick={() => {
                setServerError('');
                setTokenError('');
                setSubMode(tab.id);
              }}
              className={cx(
                'flex-1 rounded-xl px-3 py-2 text-xs font-extrabold transition sm:text-[13px]',
                active
                  ? 'bg-white text-ink shadow-xs'
                  : 'text-subtle hover:text-ink',
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Mode: Confirmation card right after submission */}
      {subMode === 'submitted' && submittedRecord && (
        <div className="space-y-4 rounded-2xl border border-warning/30 bg-warning-bg/30 p-5" data-testid="org-request-submitted-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-5 text-brand-ink" aria-hidden />
              <h2 className="font-display text-lg font-extrabold text-ink">Verification Request Received</h2>
            </div>
            <StatusBadgeChip status={submittedRecord.status} label={submittedRecord.statusLabel} />
          </div>

          <p className="text-sm leading-relaxed text-ink">
            {submittedRecord.message || 'Your organizer verification request has been submitted to the Admin Portal and is currently Pending Approval.'}
          </p>

          <dl className="grid grid-cols-1 gap-2 rounded-xl border border-line bg-white p-3.5 text-xs sm:grid-cols-2">
            <div>
              <dt className="font-semibold text-subtle">Applicant</dt>
              <dd className="mt-0.5 font-bold text-ink">{submittedRecord.fullName}</dd>
            </div>
            <div>
              <dt className="font-semibold text-subtle">Verified Email</dt>
              <dd className="mt-0.5 break-all font-bold text-ink">{submittedRecord.email}</dd>
            </div>
            <div>
              <dt className="font-semibold text-subtle">Organization / Club</dt>
              <dd className="mt-0.5 font-bold text-ink">{submittedRecord.organizationName}</dd>
            </div>
            <div>
              <dt className="font-semibold text-subtle">Role & Status</dt>
              <dd className="mt-0.5 font-bold text-ink">
                {roleLabel(submittedRecord.organizerRole, submittedRecord.organizerRoleLabel)} · {submittedRecord.statusLabel}
              </dd>
            </div>
          </dl>

          <Notice tone="info">
            Organizer accounts cannot be created or activated until an administrator reviews your submission. Once approved, we will email your secure activation link to <strong>{submittedRecord.email}</strong>.
          </Notice>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setSubMode('status');
                checkVerificationStatus(null, submittedRecord.email);
              }}
            >
              <RefreshCw className="size-3.5" />
              Check Approval Status
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setSubmittedRecord(null);
                setSubMode('submit');
              }}
            >
              Submit for Another Organization
            </Button>
          </div>
        </div>
      )}

      {/* Mode: Submit Organizer Verification Request */}
      {subMode === 'submit' && (
        <form onSubmit={submitVerificationRequest} className="space-y-4" noValidate data-testid="org-verification-request-form">
          <Notice tone="info">
            Organizer registration requires mandatory admin verification before creating an account or accessing the organizer portal.
          </Notice>

          {serverError && <Notice tone="danger">{serverError}</Notice>}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Full name"
              icon={User}
              required
              value={form.fullName}
              onChange={setField('fullName')}
              error={errors.fullName}
              placeholder="e.g. Asha Kulkarni"
              autoComplete="name"
              data-testid="org-req-fullName"
            />
            <Input
              label="Phone number"
              icon={Phone}
              required
              type="tel"
              inputMode="tel"
              maxLength={PHONE_MAX_LENGTH}
              value={form.phone}
              onChange={setField('phone')}
              error={errors.phone}
              placeholder="+91 98765 43210"
              autoComplete="tel"
              data-testid="org-req-phone"
            />
          </div>

          <Input
            label="Work or organizer email address"
            icon={Mail}
            required
            type="email"
            value={form.email}
            onChange={setField('email')}
            error={errors.email}
            placeholder="name@organization.com"
            autoComplete="email"
            hint="Your activation link will be sent exclusively to this verified email once approved."
            data-testid="org-req-email"
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Organization or club name"
              icon={Building2}
              required
              value={form.organizationName}
              onChange={setField('organizationName')}
              error={errors.organizationName}
              placeholder="e.g. Sahyadri Trekkers Club"
              data-testid="org-req-orgName"
            />
            <Select
              label="Organizer role"
              required
              value={form.organizerRole}
              onChange={setField('organizerRole')}
              error={errors.organizerRole}
              data-testid="org-req-role"
            >
              {ORGANIZER_ROLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </Select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              label="ID proof or registration type"
              value={form.idProofType}
              onChange={setField('idProofType')}
              data-testid="org-req-idType"
            >
              {ID_PROOF_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </Select>
            <Input
              label="ID / license / registration number"
              icon={BadgeCheck}
              value={form.idProofNumber}
              onChange={setField('idProofNumber')}
              placeholder="Optional reference number"
              data-testid="org-req-idNumber"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-[13px] font-bold text-ink">
              Supporting documents or ID proof <span className="font-normal text-subtle">(up to 3 files · PNG, JPEG, WebP, or PDF · max 5 MB each)</span>
            </label>
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-line bg-sand/40 px-4 py-4 text-center text-sm font-semibold text-ink transition hover:border-brand hover:bg-peach/20">
              <Upload className="size-4 text-brand-ink" aria-hidden />
              <span>{files.length >= 3 ? 'Maximum 3 files selected' : 'Click to attach ID card, club letter, or business certificate'}</span>
              <input
                type="file"
                className="sr-only"
                accept={ALLOWED_FILE_ACCEPT}
                multiple
                disabled={files.length >= 3}
                onChange={handleFilePick}
                data-testid="org-req-files"
              />
            </label>
            {files.length > 0 && (
              <ul className="space-y-1.5" data-testid="org-req-file-list">
                {files.map((f, idx) => (
                  <li key={`${f.name}-${idx}`} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-white px-3 py-2 text-xs">
                    <span className="flex min-w-0 items-center gap-2 font-semibold text-ink">
                      <FileCheck2 className="size-4 shrink-0 text-success" aria-hidden />
                      <span className="truncate">{f.name}</span>
                      <span className="shrink-0 text-subtle">({Math.max(1, Math.round(f.size / 1024))} KB)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => removeFile(idx)}
                      className="rounded-lg p-1 text-subtle hover:bg-sand hover:text-ink"
                      aria-label={`Remove ${f.name}`}
                    >
                      <X className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <Input
            label="Supporting document or organization website link"
            icon={Link2}
            type="url"
            value={form.documentUrl}
            onChange={setField('documentUrl')}
            error={errors.documentUrl}
            placeholder="https://example.org/verification-doc"
            data-testid="org-req-docUrl"
          />

          <Textarea
            label="Notes for the admin reviewer"
            rows={3}
            value={form.notes}
            onChange={setField('notes')}
            placeholder="Describe your trips, club/company background, or destination expertise..."
            data-testid="org-req-notes"
          />

          <Button type="submit" size="lg" className="w-full" loading={submitting} data-testid="org-req-submit-btn">
            <ShieldCheck className="size-4" />
            Submit Organizer Verification Request
          </Button>
        </form>
      )}

      {/* Mode: Status lookup */}
      {subMode === 'status' && (
        <div className="space-y-4" data-testid="org-status-panel">
          <form onSubmit={(e) => checkVerificationStatus(e)} className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="flex-1">
              <Input
                label="Email used in verification request"
                icon={Mail}
                type="email"
                value={statusEmail}
                onChange={(e) => {
                  setStatusEmail(e.target.value);
                  setServerError('');
                }}
                placeholder="name@organization.com"
                required
                data-testid="org-status-email"
              />
            </div>
            <Button type="submit" loading={statusLoading} className="sm:mb-[1px]" data-testid="org-status-check-btn">
              Check Status
            </Button>
          </form>

          {serverError && <Notice tone="danger">{serverError}</Notice>}

          {statusResult && !statusResult.exists && (
            <Notice tone="info">
              No organizer verification request found for <strong>{statusResult.email}</strong>. Submit a verification request first.
            </Notice>
          )}

          {statusResult && statusResult.exists && (
            <div className="space-y-3 rounded-2xl border border-line bg-white p-4 shadow-xs" data-testid="org-status-result-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-extrabold text-ink">{statusResult.organizationName}</p>
                  <p className="text-xs text-subtle">{statusResult.fullName} · {roleLabel(statusResult.organizerRole, statusResult.organizerRoleLabel)}</p>
                </div>
                <StatusBadgeChip status={statusResult.status} label={statusResult.statusLabel} />
              </div>

              <div className="text-xs text-subtle">
                Submitted {shortDate(statusResult.submittedAt)}
                {statusResult.reviewedAt ? ` · Reviewed ${shortDate(statusResult.reviewedAt)}` : ''}
              </div>

              {statusResult.status === 'pending' && (
                <Notice tone="warning">
                  Status: <strong>Pending Approval</strong>. An admin has not yet approved or rejected this request. Account creation remains disabled until approval.
                </Notice>
              )}

              {statusResult.status === 'approved' && (
                <div className="space-y-3">
                  <Notice tone="success">
                    {statusResult.accountCreated
                      ? 'Approved and account created! Sign in with your organizer credentials.'
                      : statusResult.tokenExpired
                        ? 'Your previous approval token expired before account creation. Submit a new verification request to receive a fresh approval link.'
                        : 'Approved! Use the link emailed to you or enter your approval token to finish setting up your organizer account.'}
                  </Notice>
                  {statusResult.accountCreated ? (
                    <Button type="button" size="sm" onClick={() => navigate('/login')}>
                      Go to Log In
                    </Button>
                  ) : statusResult.canCompleteAccount ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        setTokenEmail(statusResult.email);
                        setSubMode('complete');
                      }}
                    >
                      Complete Organizer Account Setup
                    </Button>
                  ) : (
                    <Button type="button" size="sm" variant="secondary" onClick={() => startResubmitFromStatus(statusResult)}>
                      Submit New Verification Request
                    </Button>
                  )}
                </div>
              )}

              {statusResult.status === 'rejected' && (
                <div className="space-y-3">
                  <Notice tone="danger">
                    <p className="font-bold">Request Rejected</p>
                    <p className="mt-1">Reason: {statusResult.rejectionReason || 'No reason provided.'}</p>
                  </Notice>
                  <Button type="button" size="sm" onClick={() => startResubmitFromStatus(statusResult)} data-testid="org-resubmit-btn">
                    Submit a New Verification Request
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Mode: Complete Account Setup using Expiring Approval Token */}
      {subMode === 'complete' && (
        <div className="space-y-4" data-testid="org-complete-account-panel">
          {tokenValidating && (
            <Notice tone="info">Verifying your organizer approval token...</Notice>
          )}

          {tokenError && <Notice tone="danger">{tokenError}</Notice>}

          {!validatedRequest ? (
            <form onSubmit={validateManualToken} className="space-y-3 rounded-2xl border border-line bg-white p-4">
              <p className="text-sm font-bold text-ink">Verify your admin approval token</p>
              <p className="text-xs text-subtle">
                Open the activation link from your approval email, or paste your email and approval token below.
              </p>
              <Input
                label="Approved organizer email"
                icon={Mail}
                type="email"
                value={tokenEmail}
                onChange={(e) => setTokenEmail(e.target.value)}
                placeholder="name@organization.com"
                data-testid="org-token-email-input"
              />
              <Input
                label="Approval token"
                icon={KeyRound}
                required
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="Paste approval token from your email link"
                data-testid="org-token-value-input"
              />
              <Button type="submit" className="w-full" loading={tokenValidating} data-testid="org-token-validate-btn">
                Verify Approval Token
              </Button>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="rounded-2xl border border-success/30 bg-success-bg/30 p-4" data-testid="org-approved-banner">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-extrabold text-ink">
                    <Briefcase className="size-4 text-success" aria-hidden />
                    <span>{validatedRequest.organizationName}</span>
                  </div>
                  <StatusBadgeChip status="approved" label="Approved" />
                </div>
                <p className="mt-1.5 text-xs text-ink">
                  Verified Email: <strong className="break-all">{validatedRequest.email}</strong>
                  {validatedRequest.approvalTokenExpiresAt && (
                    <span className="text-subtle"> · Link expires {shortDate(validatedRequest.approvalTokenExpiresAt)}</span>
                  )}
                </p>
              </div>

              {caps?.googleClientId && (
                <div className="space-y-2">
                  <Button
                    type="button"
                    variant="secondary"
                    className="w-full"
                    loading={googleBusy}
                    onClick={completeApprovedWithGoogle}
                    data-testid="org-complete-google-btn"
                  >
                    Activate Organizer Account with Google ({validatedRequest.email})
                  </Button>
                  <div className="flex items-center gap-3 text-[11px] font-bold uppercase tracking-wider text-subtle">
                    <span className="h-px flex-1 bg-line" />
                    <span>or set an organizer password</span>
                    <span className="h-px flex-1 bg-line" />
                  </div>
                </div>
              )}

              <form onSubmit={completeApprovedAccount} className="space-y-4" noValidate data-testid="org-complete-password-form">
                <div className="rounded-xl border border-line bg-sand/40 px-3.5 py-2.5 text-xs">
                  <span className="font-semibold text-subtle">Verified Email (locked): </span>
                  <span className="break-all font-extrabold text-ink">{validatedRequest.email}</span>
                </div>

                <Input
                  label="Full name"
                  icon={User}
                  required
                  value={accountForm.name}
                  onChange={(e) => {
                    setAccountForm((f) => ({ ...f, name: e.target.value }));
                    setAccountErrors((er) => ({ ...er, name: null }));
                  }}
                  error={accountErrors.name}
                  data-testid="org-complete-name"
                />

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Input
                    label="Username (optional)"
                    icon={AtSign}
                    value={accountForm.username}
                    onChange={(e) => {
                      setAccountForm((f) => ({ ...f, username: e.target.value }));
                      setAccountErrors((er) => ({ ...er, username: null }));
                    }}
                    error={accountErrors.username}
                    data-testid="org-complete-username"
                  />
                  <Input
                    label="Phone number"
                    icon={Phone}
                    type="tel"
                    inputMode="tel"
                    maxLength={PHONE_MAX_LENGTH}
                    value={accountForm.phone}
                    onChange={(e) => {
                      setAccountForm((f) => ({ ...f, phone: e.target.value }));
                      setAccountErrors((er) => ({ ...er, phone: null }));
                    }}
                    error={accountErrors.phone}
                    data-testid="org-complete-phone"
                  />
                </div>

                <div>
                  <div className="relative">
                    <Input
                      label="Create organizer password"
                      icon={Lock}
                      required
                      type={showPassword ? 'text' : 'password'}
                      value={accountForm.password}
                      onChange={(e) => {
                        setAccountForm((f) => ({ ...f, password: e.target.value }));
                        setAccountErrors((er) => ({ ...er, password: null }));
                      }}
                      error={accountErrors.password}
                      autoComplete="new-password"
                      data-testid="org-complete-password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-[34px] rounded-md p-1 text-subtle hover:text-ink"
                    >
                      {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                  <div className="mt-2">
                    <PasswordStrengthMeter password={accountForm.password} />
                  </div>
                </div>

                <Input
                  label="Confirm password"
                  icon={Lock}
                  required
                  type={showPassword ? 'text' : 'password'}
                  value={accountForm.confirmPassword}
                  onChange={(e) => {
                    setAccountForm((f) => ({ ...f, confirmPassword: e.target.value }));
                    setAccountErrors((er) => ({ ...er, confirmPassword: null }));
                  }}
                  error={accountErrors.confirmPassword}
                  autoComplete="new-password"
                  data-testid="org-complete-confirm-password"
                />

                <Button type="submit" size="lg" className="w-full" loading={completing} data-testid="org-complete-submit-btn">
                  Complete Organizer Account Creation
                </Button>
              </form>
            </div>
          )}

          <div className="text-center text-xs text-subtle">
            Already have an active organizer account?{' '}
            <Link to="/login" className="font-bold text-brand-ink hover:underline">
              Log in here
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

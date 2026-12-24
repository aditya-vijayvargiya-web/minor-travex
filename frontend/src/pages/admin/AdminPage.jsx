import { useState } from 'react';
import { Routes, Route, Link, Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  LayoutDashboard, Building2, Package, Ticket, Flag, Search, ExternalLink, ShieldCheck, Check, X,
  Users, MapPin, BarChart3, ScrollText, AlertTriangle, Plus, Ban, CheckCircle2, Star, EyeOff, RotateCcw,
  Eye, Pencil, UserCheck,
} from 'lucide-react';
import OrganizerVerificationRequestsTab from './OrganizerVerificationRequestsTab';
import DashboardShell from '../../components/DashboardShell';
import AccountSecurityCard from '../../components/AccountSecurityCard';
import BrevoEmailStatusPanel from '../../components/BrevoEmailStatusPanel';
import api from '../../lib/api';
import useAsync from '../../lib/useAsync';
import { getAuthCapabilities } from '../../lib/catalog';
import { money, numberFormat as formatNum, date, shortDate, dateTime } from '../../lib/format';
import { Button, Card, Badge, Input, Select, Textarea, StatusBadge, Spinner, ErrorState, EmptyState, PageHeader, Tabs, Modal, Stat, SafeImage } from '../../components/ui';
import { useDebounced } from '../operator/_shared';

function ReasonModal({ state, onClose }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  if (!state) return null;
  const submit = async () => {
    if (state.required && note.trim().length < 3) { toast.error(t('dashboard:adminExtra.addReasonToast')); return; }
    setSaving(true);
    try {
      await state.run(note.trim());
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={state.title} footer={<><Button variant="ghost" onClick={onClose}>{t('common:cancel')}</Button><Button variant={state.danger ? 'danger' : 'primary'} loading={saving} onClick={submit}>{state.confirm}</Button></>}>
      {state.body && <p className="mb-4 text-[15px] text-subtle">{state.body}</p>}
      <Textarea label={state.label || t('dashboard:adminExtra.noteLabel')} required={state.required} rows={4} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
    </Modal>
  );
}

function Overview() {
  const { t } = useTranslation('dashboard');
  const { data: s, error, loading, reload } = useAsync(() => api.get('/admin/stats'), []);
  const caps = useAsync(getAuthCapabilities, []);
  const audit = useAsync(() => api.get('/admin/optimization-audit'), []);
  if (loading && !s) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow={t('admin.eyebrow')} title={t('admin.overview')} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label={t('adminExtra.opsPending')} value={s.opsPending} icon={Building2} tone={s.opsPending ? 'warning' : undefined} />
        <Stat label="Organizer Requests Pending" value={s.orgRequestsPending || 0} icon={UserCheck} tone={s.orgRequestsPending ? 'warning' : undefined} />
        <Stat label={t('adminExtra.opsApproved')} value={s.opsApproved} icon={ShieldCheck} />
        <Stat label={t('adminExtra.pkgsPublished')} value={s.pkgsPublished} hint={t('adminExtra.pkgsTotalHint', { count: s.pkgsTotal })} icon={Package} />
        <Stat label={t('adminExtra.openReports')} value={s.reportsOpen} icon={Flag} tone={s.reportsOpen ? 'warning' : undefined} />
        <Stat label={t('adminExtra.registeredUsers')} value={s.users} hint={t('adminExtra.suspendedHint', { count: s.usersSuspended || 0 })} icon={Users} />
        <Stat label={t('adminExtra.bookingsLabel')} value={s.bookingsTotal} hint={t('adminExtra.awaitingOrgHint', { count: s.bookingsRequested })} icon={Ticket} />
        <Stat label={t('adminExtra.safetyShares')} value={s.sharesTotal || 0} icon={ScrollText} />
        <Stat label={t('adminExtra.notifFailures')} value={s.notificationFailures || 0} icon={AlertTriangle} tone={s.notificationFailures ? 'warning' : undefined} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" to="/admin/operators">{t('adminExtra.reviewOrgsBtn')}</Button>
        <Button size="sm" variant="secondary" to="/admin/users">{t('adminExtra.manageUsersBtn')}</Button>
        <Button size="sm" variant="secondary" to="/admin/reviews">{t('adminExtra.moderateReviewsBtn')}</Button>
        <Button size="sm" variant="secondary" to="/admin/analytics">{t('adminExtra.platformAnalyticsBtn')}</Button>
        <Button size="sm" variant="secondary" to="/admin/reports">{t('adminExtra.handleReportsBtn')}</Button>
      </div>
      {audit.data?.available && (
        <Card data-testid="admin-optimization-audit" className="p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-extrabold text-ink">Data Hygiene &amp; Optimization Audit</p>
            <div className="flex items-center gap-2">
              <Badge tone={audit.data.healthy ? 'success' : 'warning'}>
                {audit.data.healthy ? 'Healthy' : `${audit.data.recommendations?.length || 0} item(s) to review`}
              </Badge>
              <Button size="sm" variant="ghost" onClick={() => audit.reload({ silent: true })}>Refresh</Button>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-xl bg-ivory px-3 py-2">
              <p className="text-subtle">Past open departures</p>
              <p className="num text-base font-extrabold text-ink">{audit.data.totals?.staleOpenDepartures ?? 0}</p>
            </div>
            <div className="rounded-xl bg-ivory px-3 py-2">
              <p className="text-subtle">Seat counter mismatches</p>
              <p className="num text-base font-extrabold text-ink">{audit.data.totals?.inventoryMismatches ?? 0}</p>
            </div>
            <div className="rounded-xl bg-ivory px-3 py-2">
              <p className="text-subtle">Overlapping packages</p>
              <p className="num text-base font-extrabold text-ink">{audit.data.totals?.packagesWithOverlaps ?? 0}</p>
            </div>
            <div className="rounded-xl bg-ivory px-3 py-2">
              <p className="text-subtle">Packages w/ duplicates</p>
              <p className="num text-base font-extrabold text-ink">{audit.data.totals?.packagesWithDuplicates ?? 0}</p>
            </div>
            <div className="rounded-xl bg-ivory px-3 py-2">
              <p className="text-subtle">Expired cache entries</p>
              <p className="num text-base font-extrabold text-ink">{audit.data.totals?.expiredCacheEntries ?? 0}</p>
            </div>
          </div>
          {audit.data.recommendations?.length > 0 && (
            <ul className="mt-3 list-disc space-y-1 pl-5 text-xs font-semibold text-subtle">
              {audit.data.recommendations.map((rec, idx) => <li key={idx}>{rec}</li>)}
            </ul>
          )}
        </Card>
      )}
      <div className="grid gap-6 xl:grid-cols-2 xl:items-start">
        <AccountSecurityCard />
        <BrevoEmailStatusPanel
          allowReconfigure
          emailStatus={caps.data?.email}
          onGranted={() => caps.reload({ silent: true })}
          title={t('adminExtra.emailPanelTitle')}
        />
      </div>
    </div>
  );
}

function UserDetailModal({ userId, onClose }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const { data, error, loading, reload } = useAsync(
    () => (userId ? api.get(`/admin/users/${userId}`) : Promise.resolve(null)),
    [userId],
  );
  if (!userId) return null;
  const u = data?.user;
  const d = data?.dashboard;
  return (
    <Modal open onClose={onClose} title={t('dashboard:adminExtra.mgmt.userDashboardTitle')} className="max-w-2xl">
      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : u && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-extrabold">{u.name}</h3>
            <Badge tone="brand">{u.role}</Badge>
            <Badge tone={u.status === 'suspended' ? 'danger' : 'success'}>{u.status}</Badge>
          </div>
          <p className="break-all text-sm text-subtle">
            {u.email}{u.username ? ` · @${u.username}` : ''}{u.phone ? ` · ${u.phone}` : ''}
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Stat label={t('dashboard:adminExtra.mgmt.stats.bookings')} value={d.bookingsTotal} />
            <Stat label={t('dashboard:adminExtra.mgmt.stats.confirmed')} value={d.bookingsConfirmed} />
            <Stat label={t('dashboard:adminExtra.mgmt.stats.savedTrips')} value={d.savedTripsCount} />
            <Stat label={t('dashboard:adminExtra.mgmt.stats.savedPlans')} value={d.savedPlansCount} />
            <Stat label={t('dashboard:adminExtra.mgmt.stats.trustedContacts')} value={d.contactsCount} />
            <Stat label={t('dashboard:adminExtra.mgmt.stats.safetyShares')} value={d.sharesCount} />
          </div>
          {data.operators?.length > 0 && (
            <div>
              <h4 className="mb-2 text-sm font-extrabold">{t('dashboard:adminExtra.mgmt.sections.linkedProviders')}</h4>
              <div className="space-y-2">
                {data.operators.map((op) => (
                  <div key={op._id} className="flex items-center justify-between rounded-xl border border-line p-3 text-sm">
                    <div>
                      <p className="font-bold">{op.businessName}</p>
                      <p className="text-xs text-subtle">{op.location} · {op.contactEmail}</p>
                    </div>
                    <StatusBadge status={op.status} />
                  </div>
                ))}
              </div>
            </div>
          )}
          <div>
            <h4 className="mb-2 text-sm font-extrabold">{t('dashboard:adminExtra.mgmt.sections.recentBookings')}</h4>
            {data.recentBookings?.length ? (
              <ul className="divide-y divide-line rounded-xl border border-line text-sm">
                {data.recentBookings.map((b) => (
                  <li key={b._id} className="flex items-center justify-between gap-2 p-3">
                    <div className="min-w-0">
                      <p className="truncate font-bold">{b.package?.title || b.reference}</p>
                      <p className="text-xs text-subtle">{b.reference} · {shortDate(b.createdAt)}</p>
                    </div>
                    <StatusBadge status={b.status} />
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-subtle">{t('dashboard:adminExtra.mgmt.sections.noBookingsYet')}</p>}
          </div>
        </div>
      )}
    </Modal>
  );
}

function EditUserModal({ user, onClose, onSaved }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const [form, setForm] = useState({
    name: user?.name || '',
    username: user?.username || '',
    email: user?.email || '',
    phone: user?.phone || '',
    role: user?.role || 'traveler',
    status: user?.status || 'active',
    emailVerified: Boolean(user?.emailVerified),
    phoneVerified: Boolean(user?.phoneVerified),
  });
  const [saving, setSaving] = useState(false);
  if (!user) return null;

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.put(`/admin/users/${user._id}`, form);
      toast.success(t('dashboard:adminExtra.mgmt.userUpdatedToast'));
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('dashboard:adminExtra.mgmt.editUserTitle')}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>{t('common:cancel')}</Button>
          <Button type="submit" form="admin-edit-user-form" loading={saving}>{t('dashboard:adminExtra.mgmt.fields.saveChanges')}</Button>
        </>
      )}
    >
      <form id="admin-edit-user-form" onSubmit={save} className="space-y-3">
        <Input label={t('dashboard:adminExtra.mgmt.fields.name')} required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
        <Input label={t('dashboard:adminExtra.mgmt.fields.username')} value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} />
        <Input label={t('dashboard:adminExtra.mgmt.fields.email')} type="email" required value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
        <Input label={t('dashboard:adminExtra.mgmt.fields.phone')} value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
        <div className="grid grid-cols-2 gap-3">
          <Select label={t('dashboard:adminExtra.mgmt.fields.role')} value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}>
            <option value="traveler">{t('dashboard:adminExtra.usersTab')}</option>
            <option value="operator">{t('dashboard:adminExtra.organizersTab')}</option>
            <option value="admin">{t('dashboard:adminExtra.adminsTab')}</option>
          </Select>
          <Select label={t('dashboard:adminExtra.mgmt.fields.status')} value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
            <option value="active">{t('dashboard:adminExtra.activeTab')}</option>
            <option value="suspended">{t('dashboard:adminExtra.suspendedTab')}</option>
          </Select>
        </div>
        <div className="flex flex-wrap gap-4 pt-1 text-sm font-semibold">
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={form.emailVerified} onChange={(e) => setForm((f) => ({ ...f, emailVerified: e.target.checked }))} />
            {t('dashboard:adminExtra.mgmt.fields.emailVerified')}
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={form.phoneVerified} onChange={(e) => setForm((f) => ({ ...f, phoneVerified: e.target.checked }))} />
            {t('dashboard:adminExtra.mgmt.fields.phoneVerified')}
          </label>
        </div>
      </form>
    </Modal>
  );
}

function UsersTab() {
  const { t } = useTranslation('dashboard');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useAsync(
    () => api.get('/admin/users', { params: { role: role || undefined, status: status || undefined, q: dq || undefined } }),
    [role, status, dq]
  );
  const [modal, setModal] = useState(null);
  const [viewUserId, setViewUserId] = useState(null);
  const [editUser, setEditUser] = useState(null);
  const [busy, setBusy] = useState(null);

  const suspend = (u) => setModal({
    title: t('adminExtra.suspendTitle', { email: u.email }),
    confirm: t('adminExtra.suspendConfirm'),
    danger: true,
    required: true,
    label: t('adminExtra.suspendReasonLabel'),
    body: t('adminExtra.suspendBody'),
    run: async (reason) => {
      await api.post(`/admin/users/${u._id}/suspend`, { reason });
      toast.success(t('adminExtra.suspendedToast'));
      reload({ silent: true });
    },
  });

  const activate = async (u) => {
    setBusy(u._id);
    try {
      await api.post(`/admin/users/${u._id}/activate`);
      toast.success(t('adminExtra.reactivatedToast'));
      reload({ silent: true });
    } catch (e) { toast.error(e.message); } finally { setBusy(null); }
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t('admin.users')}>{t('adminExtra.usersSubtitle')}</PageHeader>
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 flex-wrap gap-2">
          <Tabs tabs={[{ value: '', label: t('adminExtra.allRoles') }, { value: 'traveler', label: t('adminExtra.usersTab') }, { value: 'operator', label: t('adminExtra.organizersTab') }, { value: 'admin', label: t('adminExtra.adminsTab') }]} value={role} onChange={setRole} className="max-w-full" />
          <Tabs tabs={[{ value: '', label: t('adminExtra.allStatuses') }, { value: 'active', label: t('adminExtra.activeTab') }, { value: 'suspended', label: t('adminExtra.suspendedTab') }]} value={status} onChange={setStatus} className="max-w-full" />
        </div>
        <Input icon={Search} placeholder={t('adminExtra.searchNameEmail')} value={q} onChange={(e) => setQ(e.target.value)} className="w-full md:w-72" />
      </div>
      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : data.length === 0 ? <EmptyState icon={Users} title={t('adminExtra.noUsersFound')} /> : (
        <div className="grid gap-3">
          {data.map((u) => (
            <Card key={u._id} className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="break-words font-extrabold">{u.name}</p>
                  <Badge tone="brand">{u.role === 'operator' ? t('adminExtra.userRoleOrg') : u.role === 'admin' ? t('adminExtra.adminsTab') : t('adminExtra.usersTab')}</Badge>
                  <Badge tone={u.status === 'suspended' ? 'danger' : 'success'}>{u.status === 'suspended' ? t('adminExtra.suspendedTab') : t('adminExtra.activeTab')}</Badge>
                  {u.isDemo && <Badge>{t('adminExtra.demoBadge')}</Badge>}
                </div>
                <p className="mt-0.5 break-all text-sm text-subtle">{u.email}{u.phone ? ` · ${u.phone}` : ''} · {t('adminExtra.joinedAt', { date: shortDate(u.createdAt) })}</p>
                {u.suspendedReason && <p className="mt-1 break-words text-xs font-semibold text-danger">{t('adminExtra.suspendedPrefix', { reason: u.suspendedReason })}</p>}
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => setViewUserId(u._id)}><Eye className="size-4" />{t('adminExtra.mgmt.viewDashboardBtn')}</Button>
                <Button size="sm" variant="ghost" onClick={() => setEditUser(u)}><Pencil className="size-4" />{t('adminExtra.mgmt.editBtn')}</Button>
                {u.role !== 'admin' && (
                  u.status === 'suspended'
                    ? <Button size="sm" variant="success" loading={busy === u._id} onClick={() => activate(u)}><CheckCircle2 className="size-4" />{t('adminExtra.activateBtn')}</Button>
                    : <Button size="sm" variant="danger" onClick={() => suspend(u)}><Ban className="size-4" />{t('adminExtra.suspendBtn')}</Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
      <ReasonModal state={modal} onClose={() => setModal(null)} />
      <UserDetailModal userId={viewUserId} onClose={() => setViewUserId(null)} />
      <EditUserModal user={editUser} onClose={() => setEditUser(null)} onSaved={() => reload({ silent: true })} />
    </div>
  );
}

function OperatorDetailModal({ operatorId, onClose }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const { data, error, loading, reload } = useAsync(
    () => (operatorId ? api.get(`/admin/operators/${operatorId}`) : Promise.resolve(null)),
    [operatorId],
  );
  if (!operatorId) return null;
  const op = data?.operator;
  const d = data?.dashboard;
  return (
    <Modal open onClose={onClose} title={t('dashboard:adminExtra.mgmt.opDashboardTitle')} className="max-w-3xl">
      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : op && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-extrabold">{op.businessName}</h3>
            <StatusBadge status={op.status} />
            {op.verifiedAt && <StatusBadge status="verified" />}
          </div>
          <p className="text-sm text-subtle">{op.location} · {op.contactEmail} · {op.contactPhone}</p>
          {op.owner && (
            <div className="rounded-xl bg-sand p-3 text-sm">
              <span className="font-bold">{t('dashboard:adminExtra.mgmt.sections.ownerAccount')}: </span>
              {op.owner.name} ({op.owner.email}) · <Badge tone={op.owner.status === 'suspended' ? 'danger' : 'success'}>{op.owner.status}</Badge>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Stat label={t('dashboard:adminExtra.mgmt.stats.packages')} value={d.packagesTotal} />
            <Stat label={t('dashboard:adminExtra.mgmt.stats.published')} value={d.pkgsPublished} />
            <Stat label={t('dashboard:adminExtra.mgmt.stats.departures')} value={d.departuresCount} />
            <Stat label={t('dashboard:adminExtra.mgmt.stats.bookings')} value={d.bookingsTotal} />
            <Stat label={t('dashboard:adminExtra.mgmt.stats.pendingRequests')} value={d.bookingsRequested} />
            <Stat label={t('dashboard:adminExtra.mgmt.stats.confirmed')} value={d.bookingsConfirmed} />
          </div>
          <div>
            <h4 className="mb-2 text-sm font-extrabold">{t('dashboard:adminExtra.mgmt.sections.packagesList')}</h4>
            {data.packages?.length ? (
              <ul className="divide-y divide-line rounded-xl border border-line text-sm">
                {data.packages.slice(0, 8).map((p) => (
                  <li key={p._id} className="flex items-center justify-between gap-2 p-3">
                    <div className="min-w-0">
                      <p className="truncate font-bold">{p.title}</p>
                      <p className="text-xs text-subtle">{p.destination} · {money(p.basePrice)}</p>
                    </div>
                    <StatusBadge status={p.status} />
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-subtle">{t('dashboard:adminExtra.mgmt.sections.noPackagesYet')}</p>}
          </div>
          <div>
            <h4 className="mb-2 text-sm font-extrabold">{t('dashboard:adminExtra.mgmt.sections.recentBookings')}</h4>
            {data.recentBookings?.length ? (
              <ul className="divide-y divide-line rounded-xl border border-line text-sm">
                {data.recentBookings.map((b) => (
                  <li key={b._id} className="flex items-center justify-between gap-2 p-3">
                    <div className="min-w-0">
                      <p className="truncate font-bold">{b.package?.title || b.reference}</p>
                      <p className="text-xs text-subtle">{b.user?.name || b.user?.email} · {shortDate(b.createdAt)}</p>
                    </div>
                    <StatusBadge status={b.status} />
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-subtle">{t('dashboard:adminExtra.mgmt.sections.noBookingsYet')}</p>}
          </div>
        </div>
      )}
    </Modal>
  );
}

function EditOperatorModal({ operator, onClose, onSaved }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const [form, setForm] = useState({
    businessName: operator?.businessName || '',
    organiserType: operator?.organiserType || '',
    contactEmail: operator?.contactEmail || '',
    contactPhone: operator?.contactPhone || '',
    location: operator?.location || '',
    website: operator?.website || '',
    instagram: operator?.instagram || '',
    foundedYear: operator?.foundedYear || '',
    status: operator?.status || 'pending',
    description: operator?.description || '',
  });
  const [saving, setSaving] = useState(false);
  if (!operator) return null;

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.put(`/admin/operators/${operator._id}`, form);
      toast.success(t('dashboard:adminExtra.mgmt.opUpdatedToast'));
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('dashboard:adminExtra.mgmt.editOpTitle')}
      className="max-w-2xl"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>{t('common:cancel')}</Button>
          <Button type="submit" form="admin-edit-op-form" loading={saving}>{t('dashboard:adminExtra.mgmt.fields.saveChanges')}</Button>
        </>
      )}
    >
      <form id="admin-edit-op-form" onSubmit={save} className="space-y-3">
        <Input label={t('dashboard:adminExtra.mgmt.fields.businessName')} required value={form.businessName} onChange={(e) => setForm((f) => ({ ...f, businessName: e.target.value }))} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select label={t('dashboard:adminExtra.mgmt.fields.organiserType')} value={form.organiserType} onChange={(e) => setForm((f) => ({ ...f, organiserType: e.target.value }))}>
            <option value="">—</option>
            <option value="independent">Independent</option>
            <option value="company">Company</option>
            <option value="community">Community</option>
            <option value="creator">Creator</option>
          </Select>
          <Select label={t('dashboard:adminExtra.mgmt.fields.status')} value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
            <option value="pending">{t('dashboard:adminExtra.pendingTab')}</option>
            <option value="approved">{t('dashboard:adminExtra.approvedTab')}</option>
            <option value="rejected">{t('dashboard:adminExtra.rejectedTab')}</option>
          </Select>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input label={t('dashboard:adminExtra.mgmt.fields.contactEmail')} type="email" value={form.contactEmail} onChange={(e) => setForm((f) => ({ ...f, contactEmail: e.target.value }))} />
          <Input label={t('dashboard:adminExtra.mgmt.fields.contactPhone')} value={form.contactPhone} onChange={(e) => setForm((f) => ({ ...f, contactPhone: e.target.value }))} />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input label={t('dashboard:adminExtra.mgmt.fields.location')} value={form.location} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} />
          <Input label={t('dashboard:adminExtra.mgmt.fields.foundedYear')} type="number" value={form.foundedYear} onChange={(e) => setForm((f) => ({ ...f, foundedYear: e.target.value }))} />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input label={t('dashboard:adminExtra.mgmt.fields.website')} value={form.website} onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))} />
          <Input label={t('dashboard:adminExtra.mgmt.fields.instagram')} value={form.instagram} onChange={(e) => setForm((f) => ({ ...f, instagram: e.target.value }))} />
        </div>
        <Textarea label={t('dashboard:adminExtra.mgmt.fields.description')} rows={3} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
      </form>
    </Modal>
  );
}

function Operators() {
  const { t } = useTranslation('dashboard');
  const [status, setStatus] = useState('pending');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useAsync(() => api.get('/admin/operators', { params: { status: status || undefined, q: dq || undefined } }), [status, dq]);
  const [modal, setModal] = useState(null);
  const [viewOpId, setViewOpId] = useState(null);
  const [editOp, setEditOp] = useState(null);
  const [busy, setBusy] = useState(null);

  const activateOp = async (op) => {
    setBusy(op._id);
    try { await api.post(`/admin/operators/${op._id}/activate`); toast.success(t('adminExtra.mgmt.providerActivatedToast', { name: op.businessName })); reload({ silent: true }); } catch (e) { toast.error(e.message); } finally { setBusy(null); }
  };
  const deactivateOp = (op) => setModal({
    title: t('adminExtra.mgmt.deactivateProviderTitle', { name: op.businessName }),
    confirm: t('adminExtra.mgmt.deactivateProviderBtn'),
    danger: true,
    required: true,
    label: t('adminExtra.reasonShownOrg'),
    body: t('adminExtra.mgmt.deactivateProviderBody'),
    run: async (note) => { await api.post(`/admin/operators/${op._id}/deactivate`, { note }); toast.success(t('adminExtra.mgmt.providerDeactivatedToast')); reload({ silent: true }); },
  });
  const reject = (op) => setModal({
    title: t('adminExtra.rejectOpTitle', { name: op.businessName }), confirm: t('adminExtra.rejectOpBtn'), danger: true, required: true, label: t('adminExtra.reasonShownOrg'),
    body: t('adminExtra.rejectOpBody'),
    run: async (note) => { await api.post(`/admin/operators/${op._id}/reject`, { note }); toast.success(t('adminExtra.opRejectedToast')); reload({ silent: true }); },
  });
  const verify = (op, decision) => setModal({
    title: decision === 'verified' ? t('adminExtra.verifyTitle') : t('adminExtra.rejectVerifyTitle'), confirm: decision === 'verified' ? t('adminExtra.markVerifiedBtn') : t('adminExtra.rejectVerifyBtn'),
    danger: decision !== 'verified', required: decision !== 'verified', label: t('adminExtra.reviewNoteLabel'),
    body: decision === 'verified' ? t('adminExtra.verifyBody') : t('adminExtra.rejectVerifyBody'),
    run: async (note) => { await api.post(`/admin/operators/${op._id}/verification`, { decision, note }); toast.success(t('adminExtra.verifyUpdatedToast')); reload({ silent: true }); },
  });

  return (
    <div className="space-y-6">
      <PageHeader title={t('admin.operators')}>{t('adminExtra.organizersSubtitle')}</PageHeader>
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Tabs tabs={[{ value: 'pending', label: t('adminExtra.pendingTab') }, { value: 'approved', label: t('adminExtra.approvedTab') }, { value: 'rejected', label: t('adminExtra.rejectedTab') }, { value: '', label: t('adminExtra.allTab') }]} value={status} onChange={setStatus} className="w-fit max-w-full" />
        <Input icon={Search} placeholder={t('adminExtra.mgmt.searchProviders')} value={q} onChange={(e) => setQ(e.target.value)} className="w-full md:w-72" />
      </div>
      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : data.length === 0 ? <EmptyState icon={Building2} title={t('adminExtra.noOrganizersFound')}>{t('adminExtra.emptyQueueDesc')}</EmptyState> : (
        <div className="grid gap-4">
          {data.map((op) => (
            <Card key={op._id} className="p-5">
              <div className="flex flex-col gap-4 sm:flex-row">
                <div className="size-14 shrink-0 overflow-hidden rounded-2xl bg-peach">
                  {op.logoUrl ? <SafeImage src={op.logoUrl} alt="" className="size-full" /> : <div className="grid size-full place-items-center text-lg font-extrabold text-brand-ink">{op.businessName[0]}</div>}
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="break-words text-lg font-extrabold">{op.businessName}</h3>
                    <StatusBadge status={op.status} />
                    {op.verifiedAt && <StatusBadge status="verified" />}
                    {op.isDemo && <Badge>{t('adminExtra.demoBadge')}</Badge>}
                  </div>
                  <p className="break-words text-[14px] text-subtle">{op.location} · {op.owner ? t('adminExtra.ownerLabel', { name: op.owner.name, email: op.owner.email }) : t('adminExtra.sampleProfile')} · {op.contactPhone} · {t('adminExtra.appliedAt', { date: date(op.createdAt) })}</p>
                  <p className="break-words text-[14px] leading-relaxed">{op.description}</p>
                  <p className="break-all text-[13px] font-semibold text-subtle">{t('adminExtra.pkgCounts', { total: op.packages.total, published: op.packages.published })}{op.instagram ? ` · ${op.instagram}` : ''}{op.website ? ` · ${op.website}` : ''}</p>
                  {op.statusNote && <p className="break-words text-[13px] text-subtle">{t('adminExtra.statusNotePrefix', { note: op.statusNote })}</p>}
                  <div className="rounded-xl bg-sand p-3 text-[13px]">
                    {op.verification ? (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        <span className="font-bold">{t('adminExtra.verificationLabel')}</span><StatusBadge status={op.verification.status} />
                        <span className="break-all">{op.verification.registrationType.toUpperCase()}: <span className="font-mono font-semibold">{op.verification.registrationNumber}</span></span>
                        {op.verification.legalName && <span>{op.verification.legalName}</span>}
                        {op.verification.documentUrl && <a href={op.verification.documentUrl} target="_blank" rel="noreferrer noopener" className="font-bold text-brand-ink underline">{t('adminExtra.documentLink')}</a>}
                        {op.verification.notes && <span className="w-full text-subtle">{op.verification.notes}</span>}
                      </div>
                    ) : <span className="text-subtle">{t('adminExtra.noVerifyDetails')}</span>}
                  </div>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
                <Button size="sm" variant="secondary" onClick={() => setViewOpId(op._id)}><Eye className="size-4" />{t('adminExtra.mgmt.viewDashboardBtn')}</Button>
                <Button size="sm" variant="ghost" onClick={() => setEditOp(op)}><Pencil className="size-4" />{t('adminExtra.mgmt.editBtn')}</Button>
                {op.status !== 'approved' && <Button size="sm" variant="success" loading={busy === op._id} onClick={() => activateOp(op)}><Check className="size-4" />{op.status === 'pending' ? t('adminExtra.approveBtn') : t('adminExtra.mgmt.activateProviderBtn')}</Button>}
                {op.status !== 'rejected' && <Button size="sm" variant="danger" onClick={() => (op.status === 'pending' ? reject(op) : deactivateOp(op))}><X className="size-4" />{op.status === 'pending' ? t('adminExtra.rejectBtn') : t('adminExtra.mgmt.deactivateProviderBtn')}</Button>}
                {op.verification && !op.verifiedAt && <Button size="sm" variant="secondary" onClick={() => verify(op, 'verified')}><ShieldCheck className="size-4" />{t('adminExtra.markVerifiedBtn')}</Button>}
                {op.verification && (op.verifiedAt || op.verification.status === 'submitted') && <Button size="sm" variant="ghost" onClick={() => verify(op, 'rejected')}>{t('adminExtra.rejectVerifyBtn')}</Button>}
                {op.status === 'approved' && <Button size="sm" variant="ghost" to={`/organisers/${op.slug}`}><ExternalLink className="size-4" />{t('adminExtra.publicPageBtn')}</Button>}
              </div>
            </Card>
          ))}
        </div>
      )}
      <ReasonModal state={modal} onClose={() => setModal(null)} />
      <OperatorDetailModal operatorId={viewOpId} onClose={() => setViewOpId(null)} />
      <EditOperatorModal operator={editOp} onClose={() => setEditOp(null)} onSaved={() => reload({ silent: true })} />
    </div>
  );
}

function Packages() {
  const { t } = useTranslation('dashboard');
  const [status, setStatus] = useState('published');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useAsync(() => api.get('/admin/packages', { params: { status: status || undefined, q: dq || undefined } }), [status, dq]);
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(null);

  const approve = async (p) => {
    setBusy(p._id);
    try { await api.post(`/admin/packages/${p._id}/approve`); toast.success(t('adminExtra.listingApprovedToast')); reload({ silent: true }); } catch (e) { toast.error(e.message); } finally { setBusy(null); }
  };
  const rejectPkg = (p) => setModal({
    title: t('adminExtra.rejectPkgTitle', { title: p.title }), confirm: t('adminExtra.rejectPkgBtn'), danger: true, required: true, label: t('adminExtra.reasonShownOrg'),
    body: t('adminExtra.rejectPkgBody'),
    run: async (note) => { await api.post(`/admin/packages/${p._id}/reject`, { note }); toast.success(t('adminExtra.listingRejectedToast')); reload({ silent: true }); },
  });
  const remove = (p) => setModal({
    title: t('adminExtra.removePkgTitle', { title: p.title }), confirm: t('adminExtra.removePkgBtn'), danger: true, required: true, label: t('adminExtra.reasonShownOrg'),
    body: t('adminExtra.removePkgBody'),
    run: async (reason) => { await api.post(`/admin/packages/${p._id}/remove`, { reason }); toast.success(t('adminExtra.listingRemovedToast')); reload({ silent: true }); },
  });
  const restore = async (p) => {
    setBusy(p._id);
    try { await api.post(`/admin/packages/${p._id}/restore`); toast.success(t('adminExtra.restoredUnpubToast')); reload({ silent: true }); } catch (e) { toast.error(e.message); } finally { setBusy(null); }
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t('adminExtra.listingsTitle')}>{t('adminExtra.listingsSubtitle')}</PageHeader>
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Tabs tabs={[{ value: 'published', label: t('operatorExtra.packages.tabs.published') }, { value: 'draft', label: t('adminExtra.draftsTab') }, { value: 'unpublished', label: t('adminExtra.unpublishedTab') }, { value: 'removed', label: t('adminExtra.removedTab') }, { value: '', label: t('adminExtra.allTab') }]} value={status} onChange={setStatus} className="w-fit max-w-full" />
        <Input icon={Search} placeholder={t('adminExtra.searchTitlesPlaceholder')} value={q} onChange={(e) => setQ(e.target.value)} className="w-full md:w-72" aria-label={t('adminExtra.searchListingsAria')} />
      </div>
      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : data.length === 0 ? <EmptyState icon={Package} title={t('adminExtra.noListingsFound')}>{t('adminExtra.noListingsDesc')}</EmptyState> : (
        <div className="grid gap-3">
          {data.map((p) => (
            <Card key={p._id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
              <SafeImage src={p.coverImage} alt="" widths={[200, 320]} sizes="120px" className="aspect-[16/9] w-full rounded-xl sm:w-32 sm:shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="break-words font-extrabold">{p.title}</p>
                  <StatusBadge status={p.status} />
                  {p.approvalStatus && <Badge tone={p.approvalStatus === 'rejected' ? 'danger' : p.approvalStatus === 'pending' ? 'warning' : 'success'}>{t(`adminExtra.${p.approvalStatus}Tab`, { defaultValue: p.approvalStatus })}</Badge>}
                  {p.source === 'ai' && <Badge tone="brand">{t('adminExtra.aiImportBadge')}</Badge>}
                  {p.isDemo && <Badge>{t('adminExtra.demoBadge')}</Badge>}
                </div>
                <p className="text-[13px] text-subtle">{p.operator?.businessName} · {p.destination || t('adminExtra.noDest')} · {p.basePrice != null ? money(p.basePrice, p.currency) : t('adminExtra.noPrice')} · {t('adminExtra.updatedAt', { date: shortDate(p.updatedAt) })}</p>
                {p.approvalNote && <p className="text-[13px] text-warning">{t('adminExtra.reviewNotePrefix', { note: p.approvalNote })}</p>}
                {p.removedReason && <p className="text-[13px] text-danger">{t('adminExtra.removedPrefix', { reason: p.removedReason })}</p>}
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Button size="sm" variant="ghost" to={`/trips/${p.slug}`}><ExternalLink className="size-4" />{t('adminExtra.previewBtn')}</Button>
                {p.approvalStatus !== 'approved' && <Button size="sm" variant="success" loading={busy === p._id} onClick={() => approve(p)}>{t('adminExtra.approveBtn')}</Button>}
                {p.status !== 'removed' && p.approvalStatus !== 'rejected' && <Button size="sm" variant="secondary" onClick={() => rejectPkg(p)}>{t('adminExtra.rejectBtn')}</Button>}
                {p.status === 'removed' ? <Button size="sm" variant="secondary" loading={busy === p._id} onClick={() => restore(p)}>{t('adminExtra.restoreBtn')}</Button> : <Button size="sm" variant="danger" onClick={() => remove(p)}>{t('adminExtra.removeBtn')}</Button>}
              </div>
            </Card>
          ))}
        </div>
      )}
      <ReasonModal state={modal} onClose={() => setModal(null)} />
    </div>
  );
}

function PlacesTab() {
  const { t } = useTranslation(['dashboard', 'common']);
  const [kind, setKind] = useState('');
  const { data, error, loading, reload } = useAsync(() => api.get('/admin/places', { params: { kind: kind || undefined } }), [kind]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', kind: 'destination', state: '', lat: '', lng: '', intro: '' });
  const [busy, setBusy] = useState(false);

  const create = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/admin/places', {
        name: form.name,
        kind: form.kind,
        state: form.state,
        intro: form.intro,
        coordinates: form.lat && form.lng ? { lat: Number(form.lat), lng: Number(form.lng) } : undefined,
      });
      toast.success(t('dashboard:adminExtra.locationAddedToast'));
      setOpen(false);
      setForm({ name: '', kind: 'destination', state: '', lat: '', lng: '', intro: '' });
      reload({ silent: true });
    } catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };

  const removePlace = async (p) => {
    try {
      await api.delete(`/admin/places/${p._id}`);
      toast.success(t('dashboard:adminExtra.deletedLocationToast', { name: p.name }));
      reload({ silent: true });
    } catch (err) { toast.error(err.message); }
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t('dashboard:adminExtra.placesTitle')} actions={<Button size="sm" onClick={() => setOpen(true)}><Plus className="size-4" />{t('dashboard:adminExtra.addLocationBtn')}</Button>}>
        {t('dashboard:adminExtra.placesDesc')}
      </PageHeader>
      <Tabs tabs={[{ value: '', label: t('dashboard:adminExtra.allTab') }, { value: 'city', label: t('dashboard:adminExtra.pickupCitiesTab') }, { value: 'destination', label: t('dashboard:adminExtra.destinationsTab') }]} value={kind} onChange={setKind} className="w-fit max-w-full" />
      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.map((p) => (
            <Card key={p._id} className="flex min-w-0 flex-col justify-between p-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-extrabold">{p.name}</p>
                  <Badge tone="brand">{p.kind === 'city' ? t('dashboard:adminExtra.locCityOption') : t('dashboard:adminExtra.locDestOption')}</Badge>
                  {p.featured && <Badge tone="success">{t('dashboard:adminExtra.featuredBadge')}</Badge>}
                </div>
                <p className="mt-1 text-xs text-subtle">{p.state}, {p.country}</p>
                {p.coordinates?.lat != null && <p className="mt-1 font-mono text-[11px] text-subtle">{p.coordinates.lat.toFixed(3)}, {p.coordinates.lng.toFixed(3)}</p>}
              </div>
              {!p.featured && (
                <div className="mt-3 flex justify-end border-t border-line pt-2">
                  <Button size="sm" variant="ghost" onClick={() => removePlace(p)}>{t('dashboard:adminExtra.deleteBtn')}</Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title={t('dashboard:adminExtra.addPlaceModalTitle')}>
        <form onSubmit={create} className="space-y-4">
          <Input label={t('dashboard:adminExtra.locNameLabel')} required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t('dashboard:adminExtra.locNamePlaceholder')} />
          <Select label={t('dashboard:adminExtra.locTypeLabel')} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
            <option value="destination">{t('dashboard:adminExtra.locDestOption')}</option>
            <option value="city">{t('dashboard:adminExtra.locCityOption')}</option>
          </Select>
          <Input label={t('dashboard:adminExtra.locStateLabel')} required value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} placeholder={t('dashboard:adminExtra.locStatePlaceholder')} />
          <div className="grid grid-cols-2 gap-3">
            <Input label={t('dashboard:adminExtra.locLatLabel')} type="number" step="any" value={form.lat} onChange={(e) => setForm({ ...form, lat: e.target.value })} placeholder="18.5204" />
            <Input label={t('dashboard:adminExtra.locLngLabel')} type="number" step="any" value={form.lng} onChange={(e) => setForm({ ...form, lng: e.target.value })} placeholder="73.8567" />
          </div>
          <Textarea label={t('dashboard:adminExtra.locIntroLabel')} rows={2} value={form.intro} onChange={(e) => setForm({ ...form, intro: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>{t('common:cancel')}</Button>
            <Button type="submit" loading={busy}>{t('dashboard:adminExtra.saveLocationBtn')}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function BookingDetailModal({ id, onClose, onChanged }) {
  const { t } = useTranslation('dashboard');
  const { data: b, error, loading, reload } = useAsync(() => (id ? api.get(`/admin/bookings/${id}`) : Promise.resolve(null)), [id]);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const interveneCancel = async () => {
    if (reason.trim().length < 5) { toast.error(t('adminExtra.cancelReasonMinToast')); return; }
    setBusy(true);
    try {
      await api.post(`/admin/bookings/${id}/cancel`, { reason: reason.trim() });
      toast.success(t('adminExtra.bookingCancelledToast'));
      setCancelling(false);
      setReason('');
      await reload({ silent: true });
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={Boolean(id)} onClose={onClose} title={b ? t('adminExtra.bookingModalTitle', { ref: b.reference }) : t('adminExtra.bookingDetailsTitle')} size="lg"
      footer={b && ['requested', 'confirmed'].includes(b.status) ? (
        cancelling ? (
          <>
            <Button variant="ghost" onClick={() => { setCancelling(false); setReason(''); }}>{t('adminExtra.backBtn')}</Button>
            <Button variant="danger" loading={busy} onClick={interveneCancel}>{t('adminExtra.confirmAdminCancel')}</Button>
          </>
        ) : (
          <Button variant="danger" onClick={() => setCancelling(true)}>{t('adminExtra.cancelAdminBtn')}</Button>
        )
      ) : null}>
      {loading && !b ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : b && (
        <div className="space-y-4 text-[14px]">
          <div className="flex flex-wrap items-center gap-2"><StatusBadge status={b.status} /><span className="text-xs text-subtle">{t('adminExtra.createdAt', { date: dateTime(b.createdAt) })}</span></div>
          {cancelling && (
            <Card className="space-y-2 bg-danger-bg/40 p-4">
              <p className="font-bold text-danger">{t('adminExtra.cancelConfirmTitle')}</p>
              <p className="text-xs text-subtle">{t('adminExtra.cancelConfirmBody')}</p>
              <Textarea label={t('adminExtra.auditReasonLabel')} required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Card>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Card className="min-w-0 p-4">
              <p className="text-xs font-bold uppercase text-subtle">{t('adminExtra.tripAndOrgHeading')}</p>
              <p className="mt-1 font-bold">{b.package?.title}</p>
              <p className="text-xs text-subtle">{b.operator?.businessName}</p>
              <p className="num mt-2 font-extrabold">{t('adminExtra.seatsCount', { count: b.seats })} · {money(b.totalAmount, b.currency)}</p>
            </Card>
            <Card className="min-w-0 p-4">
              <p className="text-xs font-bold uppercase text-subtle">{t('adminExtra.contactHeading')}</p>
              <p className="mt-1 font-bold">{b.contact.name}</p>
              <p className="break-all text-xs text-subtle">{b.contact.email}</p>
              <p className="text-xs text-subtle">{b.contact.phone}</p>
            </Card>
          </div>
          {b.payments?.length > 0 && (
            <div>
              <p className="mb-1.5 font-bold">{t('adminExtra.recordedOfflinePays')}</p>
              <ul className="divide-y divide-line rounded-xl border border-line">
                {b.payments.map((p) => (
                  <li key={p._id} className="flex flex-wrap justify-between gap-2 px-3 py-2 text-xs">
                    <span className="min-w-0 break-all"><strong className="num">{money(p.amount, p.currency)}</strong> · {p.method}{p.externalReference ? ` (${p.externalReference})` : ''}</span>
                    <span className="shrink-0 text-subtle">{dateTime(p.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {b.refunds?.length > 0 && (
            <div>
              <p className="mb-1.5 font-bold">{t('adminExtra.refundTrailHeading')}</p>
              <ul className="space-y-2">
                {b.refunds.map((r) => (
                  <li key={r._id} className="rounded-xl bg-sand p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2"><strong className="num">{money(r.amount, r.currency)}</strong><StatusBadge status={r.status} /></div>
                    {r.reason && <p className="mt-1 text-subtle">{t('adminExtra.reasonPrefix', { reason: r.reason })}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function Bookings() {
  const { t } = useTranslation('dashboard');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [focus, setFocus] = useState(null);
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useAsync(() => api.get('/admin/bookings', { params: { status: status || undefined, q: dq || undefined } }), [status, dq]);
  return (
    <div className="space-y-6">
      <PageHeader title={t('admin.bookings')}>{t('adminExtra.bookingsSubtitle')}</PageHeader>
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Tabs tabs={[{ value: '', label: t('adminExtra.allTab') }, { value: 'requested', label: t('adminExtra.requestedTab') }, { value: 'confirmed', label: t('adminExtra.confirmedTab') }, { value: 'rejected', label: t('adminExtra.declinedTab') }, { value: 'cancelled', label: t('adminExtra.cancelledTab') }, { value: 'expired', label: t('adminExtra.expiredTab') }]} value={status} onChange={setStatus} className="w-fit max-w-full" />
        <Input icon={Search} placeholder={t('adminExtra.searchBookingsPlaceholder')} value={q} onChange={(e) => setQ(e.target.value)} className="w-full md:w-72" aria-label={t('adminExtra.searchBookingsAria')} />
      </div>
      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : data.length === 0 ? <EmptyState icon={Ticket} title={t('adminExtra.noBookingsFound')}>{t('adminExtra.noBookingsDesc')}</EmptyState> : (
        <>
          <div className="hidden overflow-x-auto rounded-2xl border border-line bg-white lg:block" tabIndex={0} role="region" aria-label={t('adminExtra.bookingsTableAria')}>
            <table className="w-full min-w-[760px] text-left text-[14px]">
              <thead className="bg-sand/70 text-xs font-bold uppercase tracking-wider text-subtle"><tr><th className="px-4 py-3">{t('operatorExtra.bookings.colRef')}</th><th className="px-4 py-3">{t('operatorExtra.bookings.colTrip')}</th><th className="px-4 py-3">{t('adminExtra.colOrganizer')}</th><th className="px-4 py-3">{t('operatorExtra.bookings.colContact')}</th><th className="px-4 py-3 text-right">{t('adminExtra.colTotalPaid')}</th><th className="px-4 py-3">{t('operatorExtra.bookings.colStatus')}</th></tr></thead>
              <tbody className="divide-y divide-line">
                {data.map((b) => (
                  <tr key={b._id} onClick={() => setFocus(b._id)} className="cursor-pointer transition hover:bg-ivory">
                    <td className="px-4 py-3 whitespace-nowrap"><button type="button" className="font-mono text-[13px] font-bold hover:text-brand-ink" onClick={(e) => { e.stopPropagation(); setFocus(b._id); }}>{b.reference}</button><p className="text-xs text-subtle">{dateTime(b.createdAt)}</p></td>
                    <td className="max-w-[220px] px-4 py-3"><p className="truncate font-semibold">{b.package?.title}</p><p className="text-xs text-subtle">{b.departure && shortDate(b.departure.startDate)} · {t('adminExtra.seatsCount', { count: b.seats })}</p></td>
                    <td className="px-4 py-3">{b.operator?.businessName}</td>
                    <td className="max-w-[200px] px-4 py-3"><p className="truncate">{b.contact.name}</p><p className="truncate text-xs text-subtle">{b.contact.email}</p></td>
                    <td className="num px-4 py-3 text-right whitespace-nowrap"><p className="font-bold">{money(b.totalAmount, b.currency)}</p>{b.amountReceived > 0 && <p className="text-xs text-subtle">{t('adminExtra.paidSuffix', { amount: money(b.amountReceived, b.currency) })}</p>}</td>
                    <td className="px-4 py-3"><StatusBadge status={b.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2 lg:hidden">
            {data.map((b) => (
              <li key={b._id} className="min-w-0">
                <button type="button" onClick={() => setFocus(b._id)} className="h-full w-full rounded-2xl border border-line bg-white p-4 text-left transition hover:border-brand/40">
                  <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-mono text-[13px] font-bold">{b.reference}</span><StatusBadge status={b.status} /></div>
                  <p className="mt-2 break-words font-bold">{b.package?.title}</p>
                  <p className="text-[13px] text-subtle">{b.operator?.businessName} · {b.departure && shortDate(b.departure.startDate)} · {t('adminExtra.seatsCount', { count: b.seats })}</p>
                  <p className="mt-1 break-all text-xs text-subtle">{b.contact.name} · {b.contact.email}</p>
                  <p className="num mt-2 text-[14px] font-extrabold">{money(b.totalAmount, b.currency)}{b.amountReceived > 0 ? <span className="font-semibold text-subtle"> · {t('adminExtra.paidSuffix', { amount: money(b.amountReceived, b.currency) })}</span> : null}</p>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <BookingDetailModal key={focus || 'none'} id={focus} onClose={() => setFocus(null)} onChanged={() => reload({ silent: true })} />
    </div>
  );
}

function ReviewsTab() {
  const { t } = useTranslation('dashboard');
  const [hidden, setHidden] = useState('false');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useAsync(
    () => api.get('/admin/reviews', { params: { hidden: hidden || undefined, q: dq || undefined } }),
    [hidden, dq]
  );
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(null);

  const hideReview = (r) => setModal({
    title: t('adminExtra.hideReviewTitle'),
    confirm: t('adminExtra.hideReviewBtn'),
    danger: true,
    required: true,
    label: t('adminExtra.modReasonLabel'),
    body: t('adminExtra.hideReviewBody'),
    run: async (reason) => {
      await api.post(`/admin/reviews/${r._id}/hide`, { reason });
      toast.success(t('adminExtra.reviewHiddenToast'));
      reload({ silent: true });
    },
  });

  const restoreReview = async (r) => {
    setBusy(r._id);
    try {
      await api.post(`/admin/reviews/${r._id}/restore`);
      toast.success(t('adminExtra.reviewRestoredToast'));
      reload({ silent: true });
    } catch (e) { toast.error(e.message); } finally { setBusy(null); }
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t('admin.reviews')}>{t('adminExtra.reviewsSubtitle')}</PageHeader>
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Tabs tabs={[{ value: 'false', label: t('adminExtra.visibleTab') }, { value: 'true', label: t('adminExtra.hiddenTab') }, { value: '', label: t('adminExtra.allTab') }]} value={hidden} onChange={setHidden} className="w-fit max-w-full" />
        <Input icon={Search} placeholder={t('adminExtra.searchCommentsPlaceholder')} value={q} onChange={(e) => setQ(e.target.value)} className="w-full md:w-72" />
      </div>
      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : data.length === 0 ? (
        <EmptyState icon={Star} title={t('adminExtra.noReviewsFound')} />
      ) : (
        <div className="grid gap-3">
          {data.map((r) => (
            <Card key={r._id} className="p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <Badge tone="brand">{t('adminExtra.reviewRating', { rating: r.rating })}</Badge>
                  <Badge tone={r.hidden ? 'danger' : 'success'}>{r.hidden ? t('adminExtra.hiddenBadge') : t('adminExtra.publicBadge')}</Badge>
                  <span className="break-words text-sm font-bold">{r.package?.title || t('adminExtra.tripFallback')}</span>
                  <span className="break-all text-xs text-subtle">{t('adminExtra.byTravellerAt', { name: r.user?.name || t('adminExtra.travellerFallback'), email: r.user?.email || '', date: dateTime(r.createdAt) })}</span>
                </div>
                {r.hidden ? (
                  <Button size="sm" variant="secondary" loading={busy === r._id} onClick={() => restoreReview(r)}><RotateCcw className="size-4" />{t('adminExtra.restoreBtn')}</Button>
                ) : (
                  <Button size="sm" variant="danger" onClick={() => hideReview(r)}><EyeOff className="size-4" />{t('adminExtra.hideBtn')}</Button>
                )}
              </div>
              {r.comment && <p className="mt-2 rounded-xl bg-sand p-3 text-sm">{r.comment}</p>}
              {r.moderationReason && <p className="mt-2 text-xs text-subtle">{t('adminExtra.modNotePrefix', { reason: r.moderationReason })}</p>}
            </Card>
          ))}
        </div>
      )}
      <ReasonModal state={modal} onClose={() => setModal(null)} />
    </div>
  );
}

function Reports() {
  const { t } = useTranslation('dashboard');
  const reasons = t('adminExtra.reportReasons', { returnObjects: true });
  const [status, setStatus] = useState('open');
  const { data, error, loading, reload } = useAsync(() => api.get('/admin/reports', { params: { status: status || undefined } }), [status]);
  const [modal, setModal] = useState(null);
  const resolve = (r, next) => setModal({
    title: next === 'resolved' ? t('adminExtra.resolveReportTitle') : t('adminExtra.dismissReportTitle'), confirm: next === 'resolved' ? t('adminExtra.markResolvedBtn') : t('adminExtra.dismissBtn'), label: t('adminExtra.resolutionNoteLabel'),
    body: next === 'resolved' ? t('adminExtra.resolveBody') : undefined,
    run: async (note) => { await api.post(`/admin/reports/${r._id}/resolve`, { status: next, note }); toast.success(next === 'resolved' ? t('adminExtra.reportResolvedToast') : t('adminExtra.reportDismissedToast')); reload({ silent: true }); },
  });
  const moderateMsg = (msg, hide) => setModal({
    title: hide ? t('adminExtra.hideMsgTitle') : t('adminExtra.restoreMsgTitle'),
    confirm: hide ? t('adminExtra.hideMsgBtn') : t('adminExtra.restoreMsgBtn'),
    danger: hide,
    required: hide,
    label: t('adminExtra.modReasonLabel'),
    run: async (reason) => {
      await api.post(`/admin/messages/${msg._id}/${hide ? 'hide' : 'restore'}`, { reason });
      toast.success(hide ? t('adminExtra.msgHiddenToast') : t('adminExtra.msgRestoredToast'));
      reload({ silent: true });
    },
  });
  const targetLink = (r) => {
    if (!r.target) return null;
    if (r.targetType === 'package') return <Link to={`/trips/${r.target.slug}`} className="font-bold text-brand-ink hover:underline">{r.target.title}</Link>;
    if (r.targetType === 'operator') return <Link to={`/organisers/${r.target.slug}`} className="font-bold text-brand-ink hover:underline">{r.target.businessName}</Link>;
    if (r.targetType === 'message') return <p className="rounded-xl bg-ivory px-3 py-2 text-xs italic">“{r.target.body}” {r.target.hidden ? t('adminExtra.hiddenMarker') : ''}</p>;
    return null;
  };
  return (
    <div className="space-y-6">
      <PageHeader title={t('admin.reports')}>{t('adminExtra.reportsSubtitle')}</PageHeader>
      <Tabs tabs={[{ value: 'open', label: t('adminExtra.openTab') }, { value: 'resolved', label: t('adminExtra.resolvedTab') }, { value: 'dismissed', label: t('adminExtra.dismissedTab') }, { value: '', label: t('adminExtra.allTab') }]} value={status} onChange={setStatus} className="w-fit max-w-full" />
      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : data.length === 0 ? <EmptyState icon={Flag} title={t('adminExtra.noReportsTitle')}>{t('adminExtra.noReportsDesc')}</EmptyState> : (
        <div className="grid gap-3">
          {data.map((r) => (
            <Card key={r._id} className="p-4 sm:p-5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="warning">{reasons?.[r.reason] || r.reason}</Badge><StatusBadge status={r.status} />
                <span className="text-[13px] text-subtle">{t('adminExtra.reportMeta', { type: r.targetType, date: dateTime(r.createdAt), name: r.reporter?.name || '' })}</span>
              </div>
              <div className="mt-2 text-[14px]">{targetLink(r) || <span className="text-subtle">{t('adminExtra.targetPrefix', { type: r.targetType, id: String(r.targetId).slice(-6) })}</span>}</div>
              {r.details && <p className="mt-2 rounded-xl bg-sand p-3 text-[14px]">{r.details}</p>}
              {r.resolutionNote && <p className="mt-2 text-[13px] text-subtle">{t('adminExtra.resolutionPrefix', { note: r.resolutionNote })}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {r.targetType === 'message' && r.target && (
                  <Button size="sm" variant={r.target.hidden ? 'secondary' : 'danger'} onClick={() => moderateMsg(r.target, !r.target.hidden)}>
                    {r.target.hidden ? t('adminExtra.restoreMsgBtn') : t('adminExtra.hideMsgBtn')}
                  </Button>
                )}
                {r.status === 'open' && (
                  <>
                    <Button size="sm" onClick={() => resolve(r, 'resolved')}>{t('adminExtra.resolveBtn')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => resolve(r, 'dismissed')}>{t('adminExtra.dismissBtn')}</Button>
                  </>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
      <ReasonModal state={modal} onClose={() => setModal(null)} />
    </div>
  );
}

function AnalyticsTab() {
  const { t } = useTranslation('dashboard');
  const { data, error, loading, reload } = useAsync(() => api.get('/admin/analytics'), []);
  const { data: tourismStats } = useAsync(({ signal } = {}) => api.get('/discover/tourism-stats', { signal }), []);
  if (loading && !data) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  return (
    <div className="space-y-6">
      <PageHeader title={t('admin.analyticsHeading')}>{t('adminExtra.analyticsSubtitle')}</PageHeader>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label={t('adminExtra.trackedSearches')} value={data.totalSearches} icon={Search} />
        <Stat label={t('adminExtra.sharesSent')} value={data.sharesByStatus?.SENT || 0} icon={ScrollText} />
        <Stat label={t('adminExtra.sharesDelivered')} value={data.sharesByStatus?.DELIVERED || 0} icon={CheckCircle2} />
        <Stat label={t('adminExtra.shareFailures')} value={data.sharesByStatus?.FAILED || 0} icon={AlertTriangle} />
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="min-w-0 p-5">
          <h2 className="text-lg font-extrabold">{t('adminExtra.freqSearchedHeading')}</h2>
          {data.topDestinations.length === 0 ? <p className="mt-2 text-sm text-subtle">{t('adminExtra.noSearchesYet')}</p> : (
            <ul className="mt-3 divide-y divide-line">
              {data.topDestinations.map((d) => (
                <li key={d._id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0 truncate font-bold">{d.label}</span>
                  <Badge tone="brand" className="shrink-0">{t('adminExtra.searchesCount', { count: d.searches })}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="min-w-0 p-5">
          <h2 className="text-lg font-extrabold">{t('adminExtra.topViewedHeading')}</h2>
          {data.topViewed.length === 0 ? <p className="mt-2 text-sm text-subtle">{t('adminExtra.noViewsYet')}</p> : (
            <ul className="mt-3 divide-y divide-line">
              {data.topViewed.map((v) => (
                <li key={v._id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0 truncate font-bold">{v.title || t('adminExtra.tripFallback')}</span>
                  <Badge className="shrink-0">{t('adminExtra.viewsCount', { count: v.views })}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {tourismStats?.available && (
        <div className="space-y-4">
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-extrabold">{t('adminExtra.indiaStatsHeading')}</h2>
              <Badge>{tourismStats.license}</Badge>
            </div>
            <p className="mt-1 text-xs text-subtle">{tourismStats.disclaimer}</p>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Stat label={t('adminExtra.geoPlacesStat')} value={tourismStats.counts?.geoLocations || 0} icon={MapPin} />
              <Stat label={t('adminExtra.catalogDestsStat')} value={tourismStats.counts?.destinations || 0} icon={Building2} />
              <Stat label={t('adminExtra.verifiedPoisStat')} value={tourismStats.counts?.verifiedPois || 0} icon={ShieldCheck} />
              <Stat label={t('adminExtra.quarantinedPoisStat')} value={tourismStats.counts?.quarantinedSyntheticPois || 0} icon={Flag} />
            </div>
            <div className="mt-5 grid gap-6 xl:grid-cols-2">
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-ink">{t('adminExtra.topStatesHeading')}</h3>
                <ul className="mt-2 divide-y divide-line text-sm">
                  {(tourismStats.topStates2025 || []).slice(0, 8).map((st) => (
                    <li key={st.state} className="flex items-center justify-between gap-2 py-1.5">
                      <span className="min-w-0 truncate font-bold">{st.state}</span>
                      <span className="num shrink-0 text-xs text-subtle">
                        {formatNum(st.domesticVisits)}{t('adminExtra.dtvSuffix')}
                        {st.yoyDomesticPct != null && ` (${st.yoyDomesticPct >= 0 ? '+' : ''}${st.yoyDomesticPct}%)`}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-ink">{t('adminExtra.topMonumentsHeading')}</h3>
                <ul className="mt-2 divide-y divide-line text-sm">
                  {(tourismStats.topMonuments || []).slice(0, 8).map((m) => (
                    <li key={m.name} className="flex items-center justify-between gap-2 py-1.5">
                      <span className="min-w-0 truncate font-bold">{m.name}</span>
                      <span className="num shrink-0 text-xs text-subtle">
                        {t('adminExtra.visitsCount', { count: formatNum(m.totalVisits) })}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

function LogsAndErrorsTab() {
  const { t } = useTranslation('dashboard');
  const [view, setView] = useState('audit');
  const audit = useAsync(
    ({ signal } = {}) => (view === 'audit' ? api.get('/admin/audit-logs', { signal }) : Promise.resolve(null)),
    [view],
  );
  const errs = useAsync(
    ({ signal } = {}) => (view === 'errors' ? api.get('/admin/errors', { signal }) : Promise.resolve(null)),
    [view],
  );

  return (
    <div className="space-y-6">
      <PageHeader title={t('admin.logsHeading')}>{t('adminExtra.logsSubtitle')}</PageHeader>
      <Tabs tabs={[{ value: 'audit', label: t('adminExtra.auditLogsTab') }, { value: 'errors', label: t('adminExtra.apiErrorsTab') }]} value={view} onChange={setView} className="w-fit max-w-full" />
      {view === 'audit' ? (
        (audit.loading || !audit.data) ? <Spinner /> : audit.error ? <ErrorState error={audit.error} onRetry={audit.reload} /> : audit.data.length === 0 ? <EmptyState icon={ScrollText} title={t('adminExtra.noAuditLogs')} /> : (
          <div className="space-y-2">
            {audit.data.map((a) => (
              <Card key={a._id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                <div className="min-w-0 flex-1">
                  <Badge tone="brand">{a.action}</Badge>
                  <span className="ml-2 break-words font-bold">{a.summary}</span>
                  <p className="mt-0.5 break-all text-xs text-subtle">{a.actorEmail || t('adminExtra.systemActor')} ({a.actorRole})</p>
                </div>
                <span className="shrink-0 text-xs text-subtle">{dateTime(a.createdAt)}</span>
              </Card>
            ))}
          </div>
        )
      ) : (
        (errs.loading || !errs.data) ? <Spinner /> : errs.error ? <ErrorState error={errs.error} onRetry={errs.reload} /> : (
          <div className="space-y-6">
            <Card className="p-5">
              <h2 className="text-lg font-extrabold">{t('adminExtra.notifFailuresHeading')}</h2>
              {errs.data.notificationErrors.length === 0 ? <p className="mt-2 text-sm text-subtle">{t('adminExtra.noNotifFailures')}</p> : (
                <ul className="mt-3 divide-y divide-line text-sm">
                  {errs.data.notificationErrors.map((n) => (
                    <li key={n._id} className="py-2.5">
                      <p className="break-all font-bold text-danger">{t('adminExtra.channelTo', { channel: n.channel.toUpperCase(), recipient: n.recipient, provider: n.provider })}</p>
                      <p className="break-words text-xs text-ink/80">{n.errorMessage}</p>
                      <p className="text-xs text-subtle">{dateTime(n.createdAt)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card className="p-5">
              <h2 className="text-lg font-extrabold">{t('adminExtra.recentApiErrorsHeading')}</h2>
              {errs.data.apiErrors.length === 0 ? <p className="mt-2 text-sm text-subtle">{t('adminExtra.noApiErrors')}</p> : (
                <ul className="mt-3 divide-y divide-line text-sm">
                  {errs.data.apiErrors.map((e, i) => (
                    <li key={i} className="py-2">
                      <p className="break-all font-mono text-xs font-bold text-danger">{e.status} {e.method} {e.path}</p>
                      <p className="break-words text-xs text-subtle">{e.message} · {e.at}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        )
      )}
    </div>
  );
}

export default function AdminPage() {
  const { t } = useTranslation(['dashboard', 'common']);
  const nav = [
    { to: '/admin', label: t('dashboard:operator.overview'), icon: LayoutDashboard, end: true },
    { to: '/admin/users', label: t('dashboard:admin.users'), icon: Users },
    { to: '/admin/organizer-requests', label: 'Organizer Requests', icon: UserCheck },
    { to: '/admin/operators', label: t('dashboard:admin.operators'), icon: Building2 },
    { to: '/admin/packages', label: t('dashboard:admin.packages'), icon: Package },
    { to: '/admin/places', label: t('dashboard:admin.places'), icon: MapPin },
    { to: '/admin/bookings', label: t('dashboard:admin.bookings'), icon: Ticket },
    { to: '/admin/reviews', label: t('dashboard:admin.reviews'), icon: Star },
    { to: '/admin/reports', label: t('dashboard:admin.reports'), icon: Flag },
    { to: '/admin/analytics', label: t('dashboard:admin.analytics'), icon: BarChart3 },
    { to: '/admin/logs', label: t('dashboard:admin.logsAndErrors'), icon: ScrollText },
  ];
  return (
    <DashboardShell nav={nav} title={t('dashboard:admin.title')}>
      <Routes>
        <Route index element={<Overview />} />
        <Route path="users" element={<UsersTab />} />
        <Route path="organizer-requests" element={<OrganizerVerificationRequestsTab />} />
        <Route path="operators" element={<Operators />} />
        <Route path="packages" element={<Packages />} />
        <Route path="places" element={<PlacesTab />} />
        <Route path="bookings" element={<Bookings />} />
        <Route path="reviews" element={<ReviewsTab />} />
        <Route path="reports" element={<Reports />} />
        <Route path="analytics" element={<AnalyticsTab />} />
        <Route path="logs" element={<LogsAndErrorsTab />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </DashboardShell>
  );
}

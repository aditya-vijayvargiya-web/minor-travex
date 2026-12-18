import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Plus, Sparkles, Pencil, Eye, Trash2, CalendarDays, Users, Package, Copy, Archive, ArchiveRestore } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import api from '../../lib/api';
import useAsync from '../../lib/useAsync';
import { money, shortDate, duration } from '../../lib/format';
import { Button, Card, Badge, StatusBadge, Spinner, ErrorState, EmptyState, PageHeader, Tabs, Modal, SafeImage } from '../../components/ui';

const FILTERS = {
  all: () => true,
  published: (p) => p.status === 'published',
  drafts: (p) => p.status === 'draft' || p.status === 'unpublished',
  archived: (p) => p.status === 'archived',
  removed: (p) => p.status === 'removed',
};
const DONE = { publish: 'Trip is live on the marketplace', unpublish: 'Trip unpublished', archive: 'Package archived. Existing bookings are unaffected.', restore: 'Restored as a draft' };

export default function PackagesPage() {
  const { t } = useTranslation(['dashboard', 'common']);
  const { data, error, loading, reload } = useAsync(() => api.get('/operator/packages'), []);
  const [tab, setTab] = useState('all');
  const [busy, setBusy] = useState(null);
  const [toDelete, setToDelete] = useState(null);
  const navigate = useNavigate();

  const act = async (pkg, action) => {
    setBusy(`${pkg._id}:${action}`);
    try {
      const res = await api.post(`/operator/packages/${pkg._id}/${action}`);
      if (action === 'duplicate') { toast.success(t('dashboard:operatorExtra.packages.duplicateToast')); navigate(`/operator/packages/${res._id}`); return; }
      toast.success(t(`dashboard:operatorExtra.packages.done.${action}`, { defaultValue: DONE[action] }));
      await reload({ silent: true });
    } catch (err) {
      toast.error(err.message, { duration: 6000 });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy(`${toDelete._id}:delete`);
    try {
      await api.delete(`/operator/packages/${toDelete._id}`);
      toast.success(t('dashboard:operatorExtra.packages.deletedToast'));
      setToDelete(null);
      await reload({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const items = data || [];
  const tabs = [
    { value: 'all', label: t('common:all'), count: items.length },
    { value: 'published', label: t('dashboard:operatorExtra.packages.tabs.published'), count: items.filter(FILTERS.published).length },
    { value: 'drafts', label: t('dashboard:operatorExtra.packages.tabs.drafts'), count: items.filter(FILTERS.drafts).length },
    { value: 'archived', label: t('dashboard:operatorExtra.packages.tabs.archived'), count: items.filter(FILTERS.archived).length },
    { value: 'removed', label: t('dashboard:operatorExtra.packages.tabs.removed'), count: items.filter(FILTERS.removed).length },
  ].filter((item) => item.value !== 'removed' || item.count > 0);
  const shown = items.filter(FILTERS[tab]);

  return (
    <div className="space-y-6">
      <PageHeader title={t('dashboard:operator.packages')} actions={<>
        <Button variant="secondary" size="sm" to="/operator/studio"><Sparkles className="size-4" />{t('dashboard:operator.studio')}</Button>
        <Button size="sm" to="/operator/packages/new"><Plus className="size-4" />{t('common:add')}</Button>
      </>}>{t('common:partnersPage.subtitle')}</PageHeader>

      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : (
        <>
          <Tabs tabs={tabs} value={tab} onChange={setTab} className="w-fit max-w-full" />
          {shown.length === 0 ? (
            <EmptyState icon={Package} title={items.length ? t('dashboard:operatorExtra.packages.nothingHere') : t('dashboard:operatorExtra.packages.noPackagesYet')} action={!items.length && <div className="flex flex-wrap justify-center gap-2"><Button to="/operator/studio"><Sparkles className="size-4" />{t('dashboard:operatorExtra.packages.pasteDescription')}</Button><Button variant="secondary" to="/operator/packages/new"><Plus className="size-4" />{t('dashboard:operatorExtra.packages.createManually')}</Button></div>}>
              {items.length ? (tab === 'archived' ? t('dashboard:operatorExtra.packages.archivedEmptyHint') : t('dashboard:operatorExtra.packages.filterEmptyHint')) : t('dashboard:operatorExtra.packages.firstPkgHint')}
            </EmptyState>
          ) : (
            <div className="grid gap-4">
              {shown.map((p) => {
                const up = p.upcoming;
                return (
                  <Card key={p._id} className="flex flex-col overflow-hidden sm:flex-row">
                    <SafeImage src={p.coverImage} alt={p.title} widths={[320, 480]} sizes="(min-width:640px) 220px, 100vw" className="aspect-[16/9] w-full sm:aspect-auto sm:w-44 sm:shrink-0 lg:w-48 xl:w-56" />
                    <div className="flex min-w-0 flex-1 flex-col gap-3 p-4 sm:p-5">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={p.status} />
                        {p.source === 'ai' && <Badge tone="brand" icon={Sparkles}>{t('dashboard:operatorExtra.packages.aiImport')}</Badge>}
                        {p.pendingRequests > 0 && <Badge tone="warning">{t('dashboard:operatorExtra.packages.pendingReq', { count: p.pendingRequests })}</Badge>}
                      </div>
                      <div className="min-w-0">
                        <h3 className="break-words text-lg font-extrabold leading-snug">{p.title}</h3>
                        <p className="text-[14px] text-subtle">{[p.destination, duration(p.durationDays, p.durationNights), p.basePrice != null ? `${money(p.basePrice, p.currency)} ${t('dashboard:operatorExtra.packages.perPerson')}` : null].filter(Boolean).join(' · ')}</p>
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] font-semibold text-ink/80">
                        <span className="flex items-center gap-1"><CalendarDays className="size-4 shrink-0 text-brand" />{up ? t('dashboard:operatorExtra.packages.upcomingNext', { count: up.count, date: shortDate(up.next) }) : t('dashboard:operatorExtra.packages.noUpcoming')}</span>
                        {up && <span className="flex items-center gap-1"><Users className="size-4 shrink-0 text-brand" />{t('dashboard:operatorExtra.packages.seatsLeftRatio', { left: up.seatsLeft, total: up.capacity })}</span>}
                      </div>
                      {p.status === 'removed' && p.removedReason && <p className="text-[13px] text-danger">{t('dashboard:operatorExtra.packages.removedByMods', { reason: p.removedReason })}</p>}
                      <div className="mt-auto flex flex-wrap gap-2 pt-1">
                        {p.status !== 'removed' && p.status !== 'archived' && <Button size="sm" variant="secondary" to={`/operator/packages/${p._id}`}><Pencil className="size-4" />{t('dashboard:operatorExtra.packages.edit')}</Button>}
                        {p.status !== 'removed' && p.status !== 'archived' && <Button size="sm" variant="ghost" to={`/trips/${p.slug}`}><Eye className="size-4" />{p.status === 'published' ? t('dashboard:operatorExtra.packages.view') : t('dashboard:operatorExtra.packages.preview')}</Button>}
                        {(p.status === 'draft' || p.status === 'unpublished') && <Button size="sm" loading={busy === `${p._id}:publish`} onClick={() => act(p, 'publish')}>{t('dashboard:operatorExtra.packages.publish')}</Button>}
                        {p.status === 'published' && <Button size="sm" variant="ghost" loading={busy === `${p._id}:unpublish`} onClick={() => act(p, 'unpublish')}>{t('dashboard:operatorExtra.packages.unpublish')}</Button>}
                        {p.status !== 'removed' && <Button size="sm" variant="ghost" loading={busy === `${p._id}:duplicate`} onClick={() => act(p, 'duplicate')}><Copy className="size-4" />{t('dashboard:operatorExtra.packages.duplicate')}</Button>}
                        {p.status === 'archived'
                          ? <Button size="sm" variant="secondary" loading={busy === `${p._id}:restore`} onClick={() => act(p, 'restore')}><ArchiveRestore className="size-4" />{t('dashboard:operatorExtra.packages.restore')}</Button>
                          : p.status !== 'removed' && <Button size="sm" variant="ghost" loading={busy === `${p._id}:archive`} onClick={() => act(p, 'archive')}><Archive className="size-4" />{t('dashboard:operatorExtra.packages.archive')}</Button>}
                        {p.status !== 'published' && p.status !== 'removed' && <Button size="sm" variant="ghost" className="text-danger" onClick={() => setToDelete(p)}><Trash2 className="size-4" />{t('dashboard:operatorExtra.packages.delete')}</Button>}
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}

      <Modal open={Boolean(toDelete)} onClose={() => setToDelete(null)} title={t('dashboard:operatorExtra.packages.deleteTitle')} footer={<>
        <Button variant="ghost" onClick={() => setToDelete(null)}>{t('common:cancel')}</Button>
        <Button variant="danger" loading={busy === `${toDelete?._id}:delete`} onClick={remove}>{t('dashboard:operatorExtra.packages.deleteBtn')}</Button>
      </>}>
        <p className="text-[15px]">{t('dashboard:operatorExtra.packages.deleteBody', { title: toDelete?.title })}</p>
      </Modal>
    </div>
  );
}

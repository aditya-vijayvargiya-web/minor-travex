import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CheckSquare, ClipboardCheck, FileText, Luggage, Map, ShieldCheck, Smartphone, Square, Ticket,
} from 'lucide-react';
import { Badge, Button, cx } from '../ui';

const CAT_ICON = {
  documents: FileText,
  bookings: Ticket,
  packing: Luggage,
  permits: ShieldCheck,
  safety: ShieldCheck,
  offlineMaps: Map,
  connectivity: Smartphone,
};

export default function PlannerChecklistTab({
  checklist,
  checkedState = {},
  onToggleItem,
  onSavePlan,
  saving = false,
  savedId = null,
}) {
  const { t } = useTranslation('itinerary');
  const [catFilter, setCatFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const items = useMemo(() => {
    const raw = Array.isArray(checklist?.items) ? checklist.items : [];
    return raw.map((it) => ({
      ...it,
      checked: it.id in checkedState ? Boolean(checkedState[it.id]) : Boolean(it.checked),
    }));
  }, [checklist, checkedState]);

  const completedCount = items.filter((i) => i.checked).length;
  const pct = items.length ? Math.round((completedCount / items.length) * 100) : 0;

  const visibleItems = items.filter((it) => {
    if (catFilter !== 'all' && it.category !== catFilter) return false;
    if (statusFilter === 'pending' && it.checked) return false;
    if (statusFilter === 'done' && !it.checked) return false;
    return true;
  });

  const categories = checklist?.categories || [];

  return (
    <div data-testid="planner-checklist-tab" className="space-y-5">
      {/* Header + Progress */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[24px] border border-line bg-white p-4 sm:p-5">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-brand-ink">
            {t('checklist.eyebrow')}
          </p>
          <h2 className="mt-1 flex items-start sm:items-center gap-2 text-lg sm:text-xl font-extrabold text-ink">
            <ClipboardCheck className="mt-0.5 sm:mt-0 size-5 shrink-0 text-brand" aria-hidden />
            <span>{t('checklist.heading', { done: completedCount, total: items.length })}</span>
          </h2>
          <p className="mt-1 text-xs text-subtle">
            {t('checklist.subtitle')}
          </p>
          <div className="mt-3 h-2.5 w-full max-w-md overflow-hidden rounded-full bg-sand">
            <div
              className="h-full rounded-full bg-gradient-to-r from-brand to-[#0F766E] transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={pct === 100 ? 'success' : 'brand'}>{t('checklist.pctReady', { pct })}</Badge>
          {onSavePlan && (
            <Button size="sm" onClick={onSavePlan} loading={saving}>
              {savedId ? t('checklist.saveExisting') : t('checklist.saveNew')}
            </Button>
          )}
        </div>
      </div>

      {/* Category & Status Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-ivory/80 px-4 py-3">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setCatFilter('all')}
            className={cx(
              'rounded-full px-3 py-1 text-xs font-bold transition',
              catFilter === 'all' ? 'bg-ink text-white' : 'bg-white text-ink ring-1 ring-line hover:ring-brand',
            )}
          >
            {t('checklist.allCount', { count: items.length })}
          </button>
          {categories.map((cat) => {
            const count = items.filter((i) => i.category === cat.key).length;
            if (!count) return null;
            return (
              <button
                key={cat.key}
                type="button"
                onClick={() => setCatFilter(cat.key)}
                className={cx(
                  'min-h-8 rounded-full px-3 py-1 text-xs font-bold transition',
                  catFilter === cat.key ? 'bg-ink text-white' : 'bg-white text-ink ring-1 ring-line hover:ring-brand',
                )}
              >
                {cat.label} ({count})
              </button>
            );
          })}
        </div>

        <div className="inline-flex rounded-full bg-white p-0.5 ring-1 ring-line text-xs font-bold">
          {[
            ['all', t('checklist.statusAll')],
            ['pending', t('checklist.statusPending')],
            ['done', t('checklist.statusDone')],
          ].map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setStatusFilter(k)}
              className={cx('min-h-8 rounded-full px-3 py-1 transition', statusFilter === k ? 'bg-ink text-white' : 'text-subtle hover:text-ink')}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {/* Checklist Cards */}
      <div className="grid gap-3 md:grid-cols-2">
        {visibleItems.map((item) => {
          const Icon = CAT_ICON[item.category] || FileText;
          const catLabel = categories.find((c) => c.key === item.category)?.label || item.category;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onToggleItem(item.id, !item.checked)}
              aria-pressed={item.checked}
              data-testid={`checklist-item-${item.id}`}
              className={cx(
                'flex min-w-0 items-start gap-3 rounded-2xl border p-4 text-left transition',
                item.checked ? 'border-success/40 bg-success-bg/35' : 'border-line bg-white hover:border-brand',
              )}
            >
              <span className={cx('mt-0.5 shrink-0', item.checked ? 'text-success' : 'text-subtle')}>
                {item.checked ? <CheckSquare className="size-5" aria-hidden /> : <Square className="size-5" aria-hidden />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-full bg-sand px-2 py-0.5 text-[10px] font-extrabold uppercase text-ink">
                    <Icon className="size-3 text-brand" aria-hidden />
                    {catLabel}
                  </span>
                  <span className={cx(
                    'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                    item.priority === 'essential' ? 'bg-peach text-brand-ink' : 'bg-ivory text-subtle ring-1 ring-line',
                  )}>
                    {item.priority}
                  </span>
                </span>
                <span className={cx('mt-1.5 block text-sm font-extrabold', item.checked ? 'line-through text-subtle' : 'text-ink')}>
                  {item.title}
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-subtle">
                  {item.detail}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

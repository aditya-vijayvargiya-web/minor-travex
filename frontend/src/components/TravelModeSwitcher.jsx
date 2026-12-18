import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Compass, Route, Users } from 'lucide-react';
import { buildPlanUrlFromDraft, buildTripsUrlFromDraft, writeTravelDraft } from '../lib/travelDraft';
import { duration, money } from '../lib/format';
import { summarizeTravellerAges } from '../lib/validation';
import { cx } from './ui';

export default function TravelModeSwitcher({
  active = 'plan',
  draftSnapshot = null,
  onSelectMode = null,
  className = '',
}) {
  const { t } = useTranslation('common');
  const handlePersist = () => {
    if (draftSnapshot && typeof draftSnapshot === 'object') {
      writeTravelDraft(draftSnapshot);
    }
  };

  const tripsHref = buildTripsUrlFromDraft(draftSnapshot || {});
  const planHref = buildPlanUrlFromDraft(draftSnapshot || {});
  const ageSummary = Array.isArray(draftSnapshot?.travellerAges) && draftSnapshot.travellerAges.length
    ? summarizeTravellerAges(draftSnapshot.travellerAges)
    : null;
  const travCount = Number(draftSnapshot?.travellers);
  const travLabel = draftSnapshot?.travellers
    ? `${t('travelMode.travellerCount', { count: travCount })}${ageSummary?.allValid && ageSummary.summaryLabel ? ` (${ageSummary.summaryLabel})` : ''}`
    : '';
  const summaryBits = [
    draftSnapshot?.from && draftSnapshot?.to ? `${draftSnapshot.from} → ${draftSnapshot.to}` : (draftSnapshot?.to || draftSnapshot?.from || ''),
    draftSnapshot?.days ? duration(draftSnapshot.days) : '',
    travLabel,
    draftSnapshot?.budget ? `≤ ${money(Number(draftSnapshot.budget))}` : '',
  ].filter(Boolean);

  const btnCls = (selected) => cx(
    'inline-flex min-h-11 items-center gap-2 rounded-full px-4 py-2 text-xs font-extrabold transition sm:min-h-10 sm:text-sm',
    selected
      ? 'bg-ink text-white shadow-soft'
      : 'bg-ivory text-ink ring-1 ring-line hover:ring-brand',
  );

  return (
    <div
      role="group"
      aria-label={t('travelMode.optionsAria')}
      data-testid="travel-mode-switcher"
      className={cx('flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-white px-4 py-3 shadow-soft', className)}
    >
      <div className="flex flex-wrap items-center gap-2">
        {onSelectMode ? (
          <>
            <button
              type="button"
              aria-pressed={active === 'plan'}
              data-testid="mode-switch-plan-own"
              onClick={() => { handlePersist(); onSelectMode('plan'); }}
              className={btnCls(active === 'plan')}
            >
              <Route className={cx('size-4', active === 'plan' ? 'text-peach' : 'text-brand')} aria-hidden />
              <span>{t('travelMode.buildTitle')}</span>
            </button>
            <button
              type="button"
              aria-pressed={active === 'group'}
              data-testid="mode-switch-group-trips"
              onClick={() => { handlePersist(); onSelectMode('group'); }}
              className={btnCls(active === 'group')}
            >
              <Users className={cx('size-4', active === 'group' ? 'text-peach' : 'text-brand')} aria-hidden />
              <span>{t('travelMode.exploreTitle')}</span>
            </button>
          </>
        ) : (
          <>
            <Link
              to={planHref}
              onClick={handlePersist}
              data-testid="mode-switch-plan-own"
              className={btnCls(active === 'plan')}
            >
              <Route className={cx('size-4', active === 'plan' ? 'text-peach' : 'text-brand')} aria-hidden />
              <span>{t('travelMode.buildTitle')}</span>
            </Link>
            <Link
              to={tripsHref}
              onClick={handlePersist}
              data-testid="mode-switch-group-trips"
              className={btnCls(active === 'group')}
            >
              <Users className={cx('size-4', active === 'group' ? 'text-peach' : 'text-brand')} aria-hidden />
              <span>{t('travelMode.exploreTitle')}</span>
            </Link>
          </>
        )}
      </div>

      {summaryBits.length > 0 && (
        <p className="inline-flex min-w-0 items-start gap-1.5 text-xs font-semibold text-subtle [overflow-wrap:anywhere]">
          <Compass className="mt-0.5 size-3.5 shrink-0 text-brand" aria-hidden />
          <span className="min-w-0">{t('travelMode.preserved')} <strong className="text-ink">{summaryBits.join(' · ')}</strong></span>
        </p>
      )}
    </div>
  );
}

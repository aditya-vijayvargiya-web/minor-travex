import { useTranslation } from 'react-i18next';
import { CloudSun, Droplets, Wind } from 'lucide-react';
import { getPlaceWeather } from '../lib/discover';
import { getFormatLocale } from '../lib/format';
import useAsync from '../lib/useAsync';
import { cx } from './ui';

export default function DestinationWeatherCard({ place, className }) {
  const { t } = useTranslation('explore');
  const { data, loading } = useAsync(
    ({ signal }) => (place ? getPlaceWeather(place, { signal }) : Promise.resolve(null)),
    [place],
  );

  if (!place) return null;
  if (loading) return <div className={cx('h-32 animate-pulse rounded-[24px] bg-sand', className)} />;
  if (!data?.available) return null;

  return (
    <div className={cx('rounded-[24px] border border-line bg-white p-4 sm:p-6', className)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-peach text-brand-ink">
            <CloudSun className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-brand-ink">{t('weather.liveWeather')} · {data.place}</p>
            <p className="text-xl font-extrabold text-ink">
              {data.current?.tempC != null ? `${data.current.tempC}°C` : '—'} · <span className="text-base font-bold text-ink/75">{data.current?.condition}</span>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-bold text-ink/75">
          {data.current?.humidity != null && (
            <span className="inline-flex items-center gap-1"><Droplets className="size-3.5 shrink-0 text-brand" aria-hidden />{t('weather.humidity', { pct: data.current.humidity })}</span>
          )}
          {data.current?.windKmh != null && (
            <span className="inline-flex items-center gap-1"><Wind className="size-3.5 shrink-0 text-brand" aria-hidden />{t('weather.wind', { kmh: data.current.windKmh })}</span>
          )}
        </div>
      </div>

      {data.forecast?.length > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
          {data.forecast.map((d) => (
            <div key={d.date} className="min-w-0 rounded-2xl bg-white px-3 py-2.5 text-center ring-1 ring-line">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-ink/75">
                {new Date(`${d.date}T00:00:00`).toLocaleDateString(getFormatLocale(), { weekday: 'short', day: 'numeric', month: 'short' })}
              </p>
              <p className="num mt-1 whitespace-nowrap text-sm font-extrabold text-ink">{d.minC}° – {d.maxC}°C</p>
              <p className="mt-0.5 truncate text-[11px] font-semibold text-ink/75">{d.condition}</p>
            </div>
          ))}
        </div>
      )}

      <p className="mt-3 text-[11px] text-subtle">{t('weather.sourceLine', { source: data.source, tz: data.timezone })}</p>
    </div>
  );
}

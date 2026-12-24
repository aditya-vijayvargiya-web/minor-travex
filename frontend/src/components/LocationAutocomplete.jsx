import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LocateFixed, MapPin, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { autocompleteLocations, reverseLocation } from '../lib/planner';
import { cx } from './ui';

/* Reusable accessible location combobox backed by /api/locations/autocomplete (MongoDB directory
   + OpenStreetMap Nominatim/Photon) and optional browser geolocation -> /api/locations/reverse. */
export default function LocationAutocomplete({
  label,
  value = '',
  onChange,
  onSelect,
  placeholder,
  allowCurrentLocation = false,
  error,
  className = '',
  inputClassName = '',
}) {
  const { t } = useTranslation('common');
  const inputId = useId();
  const listId = `${inputId}-list`;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [items, setItems] = useState([]);
  const [active, setActive] = useState(-1);
  const timerRef = useRef(null);
  const reqIdRef = useRef(0);
  const abortRef = useRef(null);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    abortRef.current?.abort();
  }, []);

  const fetchSuggestions = (q) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    abortRef.current?.abort();
    const trimmed = String(q || '').trim();
    if (!trimmed) {
      setItems([]);
      setBusy(false);
      return;
    }
    const id = ++reqIdRef.current;
    setBusy(true);
    timerRef.current = setTimeout(async () => {
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const res = await autocompleteLocations(trimmed, { limit: 7, external: trimmed.length >= 2, signal: ctrl.signal });
        if (reqIdRef.current === id) {
          setItems(Array.isArray(res?.items) ? res.items : []);
          setActive(-1);
        }
      } catch (err) {
        if (err?.name === 'CanceledError' || err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') return;
        if (reqIdRef.current === id) setItems([]);
      } finally {
        if (reqIdRef.current === id) setBusy(false);
      }
    }, 220);
  };

  const handleInputChange = (e) => {
    const val = e.target.value;
    onChange?.(val);
    setOpen(true);
    fetchSuggestions(val);
  };

  const pickItem = (item) => {
    setOpen(false);
    setActive(-1);
    onChange?.(item.name);
    onSelect?.(item);
  };

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      toast.error(t('locationSearch.geoUnsupported'));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const loc = await reverseLocation(pos.coords.latitude, pos.coords.longitude);
          onChange?.(loc.name);
          onSelect?.(loc);
          toast.success(t('locationSearch.locationSet', { name: loc.name }));
        } catch (err) {
          toast.error(err.message || t('locationSearch.geoFailed'));
        } finally {
          setLocating(false);
        }
      },
      (err) => {
        setLocating(false);
        toast.error(err?.message || t('locationSearch.geoDenied'));
      },
      { enableHighAccuracy: false, timeout: 8000 },
    );
  };

  const handleKeyDown = (e) => {
    if (!open || !items.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(-1, a - 1));
    } else if (e.key === 'Enter') {
      if (active >= 0 && items[active]) {
        e.preventDefault();
        pickItem(items[active]);
      } else {
        setOpen(false);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const showDropdown = open && String(value || '').trim().length > 0 && (items.length > 0 || busy);

  return (
    <div className={cx('relative', className)}>
      {label && (
        <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <label htmlFor={inputId} className="text-xs font-extrabold uppercase tracking-wider text-subtle">
            {label}
          </label>
          {allowCurrentLocation && (
            <button
              type="button"
              onClick={useMyLocation}
              disabled={locating}
              className="inline-flex min-h-8 items-center gap-1 py-1 text-[11px] font-bold text-brand-ink hover:underline disabled:opacity-60"
            >
              {locating ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <LocateFixed className="size-3" aria-hidden />}
              {locating ? t('locationSearch.locating') : t('locationSearch.currentLocation')}
            </button>
          )}
        </div>
      )}
      <div className="relative">
        <MapPin className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-brand" aria-hidden />
        <input
          id={inputId}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-expanded={showDropdown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-invalid={error ? true : undefined}
          aria-activedescendant={active >= 0 ? `${listId}-opt-${active}` : undefined}
          value={value}
          onChange={handleInputChange}
          onFocus={() => { if (String(value || '').trim()) { setOpen(true); if (!items.length) fetchSuggestions(value); } }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder || t('locationSearch.placeholder')}
          className={cx(
            'h-11 w-full rounded-xl border bg-white pl-9 pr-3 text-base font-semibold text-ink focus:outline-none sm:text-sm',
            error ? 'border-danger focus:border-danger' : 'border-line focus:border-brand',
            inputClassName,
          )}
        />
      </div>
      {error && <p className="mt-1 text-xs font-semibold text-danger">{error}</p>}

      {showDropdown && (
        <ul
          id={listId}
          role="listbox"
          aria-label={label || t('locationSearch.placeholder')}
          className="absolute inset-x-0 top-full z-40 mt-1.5 max-h-[min(45dvh,15rem)] overflow-y-auto rounded-2xl border border-line bg-white p-1.5 shadow-lift"
        >
          {busy && !items.length ? (
            <li className="flex items-center gap-2 px-3 py-2.5 text-xs font-semibold text-subtle" role="option" aria-selected="false">
              <Loader2 className="size-3.5 animate-spin text-brand" aria-hidden />{t('locationSearch.searching')}
            </li>
          ) : (
            items.map((item, idx) => (
              <li
                key={`${item.label}-${idx}`}
                id={`${listId}-opt-${idx}`}
                role="option"
                aria-selected={active === idx}
                onMouseDown={(e) => { e.preventDefault(); pickItem(item); }}
                onMouseEnter={() => setActive(idx)}
                className={cx(
                  'flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-left transition',
                  active === idx ? 'bg-peach/70' : 'hover:bg-sand/60',
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-bold text-ink">{item.name}</span>
                  <span className="block truncate text-xs text-subtle">{item.label}</span>
                </span>
                <span className="shrink-0 rounded-full bg-sand px-2 py-0.5 text-[10px] font-bold text-subtle">
                  {item.source === 'directory' ? t('locationSearch.guideTag') : t('locationSearch.mapTag')}
                </span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

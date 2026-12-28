import { useCallback, useEffect, useRef, useState } from 'react';
import { usePreferencesOptional } from './preferences';

// Small data-fetching hook with cancellation: { data, error, loading, reload, setData }
export default function useAsync(fn, deps = [], { localized = false } = {}) {
  const [state, setState] = useState({ data: undefined, error: null, loading: true });
  const seq = useRef(0);
  const abortRef = useRef(null);
  const prefs = usePreferencesOptional();
  const activeLang = prefs?.activeDomLang || 'en';
  const prevLangRef = useRef(activeLang);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps);

  const reload = useCallback(async ({ silent } = {}) => {
    const id = ++seq.current;
    abortRef.current?.abort();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    abortRef.current = ctrl;
    if (!silent) setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await run(ctrl ? { signal: ctrl.signal } : undefined);
      if (id === seq.current) setState({ data, error: null, loading: false });
      return data;
    } catch (error) {
      if (error?.name === 'AbortError' || error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED') {
        return undefined;
      }
      if (id === seq.current) setState((s) => ({ ...s, error, loading: false }));
      return undefined;
    }
  }, [run]);

  useEffect(() => {
    const langChanged = prevLangRef.current !== activeLang;
    prevLangRef.current = activeLang;
    if (langChanged && !localized) return undefined;
    reload({ silent: langChanged });
    return undefined;
  }, [reload, activeLang, localized]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onRecovered = () => {
      setState((s) => {
        if (s.error) {
          queueMicrotask(() => reload({ silent: s.data !== undefined }));
        }
        return s;
      });
    };
    window.addEventListener('travex:server-recovered', onRecovered);
    return () => window.removeEventListener('travex:server-recovered', onRecovered);
  }, [reload]);

  useEffect(() => () => {
    abortRef.current?.abort();
  }, []);

  const setData = useCallback((updater) => setState((s) => ({ ...s, data: typeof updater === 'function' ? updater(s.data) : updater })), []);
  return { ...state, reload, setData };
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePreferencesOptional } from './preferences';

// Small data-fetching hook: { data, error, loading, reload, setData }
export default function useAsync(fn, deps = []) {
  const [state, setState] = useState({ data: undefined, error: null, loading: true });
  const seq = useRef(0);
  const prefs = usePreferencesOptional();
  const activeLang = prefs?.activeDomLang || 'en';
  const prevLangRef = useRef(activeLang);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps);

  const reload = useCallback(async ({ silent } = {}) => {
    const id = ++seq.current;
    if (!silent) setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await run();
      if (id === seq.current) setState({ data, error: null, loading: false });
      return data;
    } catch (error) {
      if (id === seq.current) setState((s) => ({ ...s, error, loading: false }));
      return undefined;
    }
  }, [run]);

  useEffect(() => {
    const langChanged = prevLangRef.current !== activeLang;
    prevLangRef.current = activeLang;
    reload({ silent: langChanged });
  }, [reload, activeLang]);

  const setData = useCallback((updater) => setState((s) => ({ ...s, data: typeof updater === 'function' ? updater(s.data) : updater })), []);
  return { ...state, reload, setData };
}

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

export default function ServerWakeupBanner() {
  const [waking, setWaking] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onStatus = (e) => {
      const next = e?.detail?.state === 'waking';
      setWaking(next);
    };
    window.addEventListener('travex:server-status', onStatus);
    return () => window.removeEventListener('travex:server-status', onStatus);
  }, []);

  if (!waking) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-4 z-[65] flex justify-center px-4"
    >
      <div className="pointer-events-auto inline-flex max-w-md items-center gap-2.5 rounded-full bg-ink/95 px-4 py-2.5 text-xs font-bold text-white shadow-lift ring-1 ring-white/15 backdrop-blur">
        <Loader2 className="size-4 shrink-0 animate-spin text-brand-soft" aria-hidden />
        <span>Waking up TraveX server — trips and data will load automatically…</span>
      </div>
    </div>
  );
}

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useStore } from '../../store';

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const media = matchMedia(query);
      media.addEventListener('change', notify);
      return () => media.removeEventListener('change', notify);
    },
    () => matchMedia(query).matches,
  );
}

/** Whole seconds until a moment on the server's clock, or null if there is none. */
export function useSecondsLeft(at: number | null): number | null {
  const offset = useStore((s) => s.clockOffset);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (at === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [at]);
  return at === null ? null : Math.max(0, Math.ceil((at - now - offset) / 1000));
}

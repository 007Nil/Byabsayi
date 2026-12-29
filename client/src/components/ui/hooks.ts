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

/**
 * Keeps the screen on. The browser takes the lock away whenever the page is hidden, so it is asked for
 * again on return. It may refuse, on a low battery or a page without HTTPS, and then nothing changes.
 */
export function useWakeLock(wanted: boolean): void {
  useEffect(() => {
    if (!wanted || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let ended = false;
    const acquire = async (): Promise<void> => {
      if (document.hidden || (lock && !lock.released)) return;
      try {
        const granted = await navigator.wakeLock.request('screen');
        if (ended) await granted.release();
        else lock = granted;
      } catch {
        // The screen turns off as it would anyway.
      }
    };
    const onVisible = (): void => void acquire();
    document.addEventListener('visibilitychange', onVisible);
    void acquire();
    return () => {
      ended = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => {});
    };
  }, [wanted]);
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

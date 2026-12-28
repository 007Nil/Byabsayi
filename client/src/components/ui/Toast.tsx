import { useEffect, useRef } from 'react';
import { hideToast, useStore } from '../../store';

const VISIBLE_MS = 4_000;

/** Errors, and news such as an auction's result. A popover, because that is the only way to appear above an open modal dialog. */
export function Toast() {
  const toast = useStore((s) => s.toast);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!toast || !element) return;
    element.showPopover();
    const timer = setTimeout(hideToast, VISIBLE_MS);
    return () => {
      clearTimeout(timer);
      element.hidePopover();
    };
  }, [toast]);

  return (
    <div
      ref={ref}
      popover="manual"
      role={toast?.tone === 'news' ? 'status' : 'alert'}
      className={`pointer-events-none inset-x-0 top-14 bottom-auto m-auto w-max max-w-[calc(100vw-2rem)] short:left-[min(100dvh,60vw)] short:max-w-[calc(40vw-1rem)] rounded-lg border px-4 py-2.5 text-center font-semibold shadow-xl ${toast?.tone === 'news' ? 'border-marigold-deep bg-marigold text-ink' : 'border-white/20 bg-ink text-paper'}`}
    >
      {toast?.text}
    </div>
  );
}

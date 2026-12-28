import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

interface Props {
  label: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  /** Fills a phone's whole screen, and is wider on larger ones. The content lays itself out in that height. */
  full?: boolean;
}

const SHEET = 'mt-auto mb-0 max-h-[88dvh] overflow-y-auto rounded-t-2xl sm:m-auto sm:max-w-sm sm:rounded-2xl';
const FULL = 'm-0 h-dvh max-h-none roomy:m-auto roomy:h-[min(46rem,92dvh)] roomy:max-w-3xl roomy:rounded-2xl';

/** A native modal dialog: a sheet from the bottom on phones, centred on larger screens. */
export function Dialog({ label, onClose, children, className = '', full = false }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
  }, []);

  return (
    // Escape is handled by the browser; the click handler only adds closing by tapping the backdrop.
    <dialog
      ref={ref}
      aria-label={label}
      onClose={(event) => event.target === event.currentTarget && onClose()}
      onClick={(event) => event.target === event.currentTarget && event.currentTarget.close()}
      className={`w-full max-w-none overscroll-contain bg-panel text-paper shadow-2xl ${full ? FULL : SHEET} ${className}`}
    >
      <div className={`relative ${full ? 'h-full' : ''}`}>
        {children}
        <button
          type="button"
          aria-label="Close"
          onClick={() => ref.current?.close()}
          className="absolute top-2 right-2 grid size-10 place-items-center rounded-full bg-black/30 text-white hover:bg-black/50"
        >
          <X size={20} aria-hidden />
        </button>
      </div>
    </dialog>
  );
}

import type { LogEntry } from '@byabsayi/shared';
import { useStore } from '../../store';

const SHOWN = 12;

/** The log, minus anything that would give away a roll whose dice are still turning. */
export function useVisibleLog(log: LogEntry[]): LogEntry[] {
  const hold = useStore((s) => s.logHold);
  return hold === null ? log : log.filter((entry) => entry.id <= hold);
}

/** Latest events, newest first, showing as many as fit. */
export function Feed({ log }: { log: LogEntry[] }) {
  const entries = useVisibleLog(log).slice(-SHOWN).reverse();
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-testid="feed">
      <p className="sr-only" aria-live="polite">
        {entries[0]?.text}
      </p>
      <ol className="min-h-0 flex-1 overflow-hidden mask-b-from-60% text-center text-soft" aria-label="Latest events">
        {entries.map((entry, i) => (
          <li key={entry.id} className={`py-0.5 leading-snug ${i === 0 ? 'font-semibold text-paper' : ''}`}>
            {entry.text}
          </li>
        ))}
      </ol>
    </div>
  );
}

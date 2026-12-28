import type { LogEntry } from '@byabsayi/shared';
import { useVisibleLog } from './Feed';

const time = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });

export function LogList({ log }: { log: LogEntry[] }) {
  const entries = useVisibleLog(log).toReversed();
  return (
    <ol className="h-full overflow-y-auto overscroll-contain p-3" aria-label="Game log" tabIndex={0}>
      {entries.map((entry) => (
        <li key={entry.id} className="flex gap-3 border-b border-line/50 py-1.5 leading-snug">
          <time className="tabular w-16 flex-none text-sm leading-[1.6] text-soft">{time.format(entry.at)}</time>
          <span>{entry.text}</span>
        </li>
      ))}
    </ol>
  );
}

import { HOW_TO_PLAY } from '../../game/howToPlay';
import { Dialog } from '../ui/Dialog';

/** The rules in short, over whatever screen is open. The game goes on behind it. */
export function HowToPlay({ onClose }: { onClose: () => void }) {
  return (
    <Dialog full label="How to play" onClose={onClose}>
      <div className="flex h-full flex-col">
        <h2 className="flex min-h-14 flex-none items-center pr-14 pl-4 font-display text-xl font-bold roomy:pl-6">How to play</h2>
        {/* Focusable, so that the arrow keys scroll it. */}
        <div
          tabIndex={0}
          role="region"
          aria-label="Rules"
          className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain border-t border-line p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] focus-visible:outline-offset-[-3px] roomy:p-6"
        >
          {HOW_TO_PLAY.map(({ title, points }) => (
            <section key={title}>
              <h3 className="font-display text-lg leading-tight font-bold text-marigold">{title}</h3>
              <ul className="tabular mt-1 list-disc space-y-1 pl-5 leading-snug marker:text-soft">
                {points.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </Dialog>
  );
}

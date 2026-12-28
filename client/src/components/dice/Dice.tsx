import { motion } from 'framer-motion';
import { useRef } from 'react';
import { DICE_MS } from '../../game/timeline';
import { useStore } from '../../store';

/** Grid cells (1-9) that hold a pip. */
const PIPS: Record<number, number[]> = {
  1: [5],
  2: [1, 9],
  3: [1, 5, 9],
  4: [1, 3, 7, 9],
  5: [1, 3, 5, 7, 9],
  6: [1, 3, 4, 6, 7, 9],
};

/** Where each face sits on the cube. Opposite faces add up to seven. */
const FACES: Record<number, string> = {
  1: 'rotateY(0deg)',
  2: 'rotateX(90deg)',
  3: 'rotateY(90deg)',
  4: 'rotateY(-90deg)',
  5: 'rotateX(-90deg)',
  6: 'rotateY(180deg)',
};

/** Cube rotation that turns each face to the viewer. */
const SHOW: Record<number, { x: number; y: number }> = {
  1: { x: 0, y: 0 },
  2: { x: -90, y: 0 },
  3: { x: 0, y: -90 },
  4: { x: 0, y: 90 },
  5: { x: 90, y: 0 },
  6: { x: 0, y: 180 },
};

export function Dice() {
  const roll = useStore((s) => s.roll);
  const [a, b] = roll?.dice ?? [6, 6];
  const spins = useSpins(roll?.id ?? null);

  return (
    <div
      role="img"
      aria-label={roll ? `Dice show ${a} and ${b}` : 'Dice'}
      data-dice={roll ? `${a},${b}` : ''}
      className="flex gap-[0.7em] p-[0.3em] text-[10cqw] [--die:1em] @2xl/board:text-[7.5cqw]"
    >
      <Die value={a} spins={spins} />
      <Die value={b} spins={-spins} />
    </div>
  );
}

/** Counts rolls since mounting, so each new one adds turns instead of rewinding the last. */
function useSpins(rollId: number | null): number {
  const last = useRef({ id: rollId, spins: 0 });
  if (last.current.id !== rollId) last.current = { id: rollId, spins: last.current.spins + 1 };
  return last.current.spins;
}

function Die({ value, spins }: { value: number; spins: number }) {
  const { x, y } = SHOW[value] ?? { x: 0, y: 0 };
  return (
    <div className="size-(--die) [perspective:6em]">
      <motion.div
        className="die relative size-full"
        initial={false}
        animate={{ rotateX: x + spins * 360, rotateY: y + spins * 720 }}
        transition={{ duration: (DICE_MS * 0.9) / 1000, ease: [0.2, 0.7, 0.3, 1] }}
      >
        {Object.entries(FACES).map(([face, rotation]) => (
          <div key={face} className="die-face" style={{ transform: `${rotation} translateZ(calc(var(--die) / 2))` }}>
            {(PIPS[Number(face)] ?? []).map((cell) => (
              <span key={cell} className="die-pip" style={{ gridArea: `${Math.ceil(cell / 3)} / ${((cell - 1) % 3) + 1}` }} />
            ))}
          </div>
        ))}
      </motion.div>
    </div>
  );
}

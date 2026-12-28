import type { Card } from '@byabsayi/shared';
import { CircleQuestionMark, Gift } from 'lucide-react';
import { motion } from 'framer-motion';

export function CardPanel({ card }: { card: Card }) {
  const chance = card.deck === 'CHANCE';
  const Icon = chance ? CircleQuestionMark : Gift;
  return (
    <div className="grid w-full flex-1 place-items-center @2xl/board:flex-none">
      <motion.div
        initial={{ rotateY: 90, opacity: 0 }}
        animate={{ rotateY: 0, opacity: 1 }}
        transition={{ duration: 0.35 }}
        role="status"
        className="w-full max-w-sm rounded-xl border-4 border-double border-paper-line bg-paper p-3 text-center text-ink shadow-xl @2xl/board:p-6"
      >
        <h3 className="flex items-center justify-center gap-1.5 font-display text-lg font-bold text-marigold-deep @2xl/board:text-2xl">
          <Icon className="size-[1.1em]" aria-hidden /> {chance ? 'Chance' : 'Community Chest'}
        </h3>
        <p className="mt-1 leading-snug font-semibold @2xl/board:text-xl">{card.text}</p>
      </motion.div>
    </div>
  );
}

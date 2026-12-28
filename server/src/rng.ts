import { randomInt } from 'node:crypto';
import type { Rng } from './engine/types.js';

export const cryptoRng: Rng = {
  die: () => randomInt(1, 7),
  int: (maxExclusive) => randomInt(maxExclusive),
};

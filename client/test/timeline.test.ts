import type { GameEvent } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DURATIONS } from '../../server/src/config.js';
import { DICE_MS, planCues, STEP_MS } from '../src/game/timeline';

const roll: GameEvent = { type: 'DICE_ROLLED', playerId: 'a', dice: [2, 1] };
const places = (events: GameEvent[]) => planCues(events, 'a').cues.flatMap((c) => (c.type === 'PLACE' ? [[c.at, c.tileId]] : []));

describe('planCues', () => {
  it('walks tile by tile after the dice settle, wrapping past Start', () => {
    const events: GameEvent[] = [roll, { type: 'MOVED', playerId: 'a', from: 34, to: 1, steps: 3 }];
    expect(places(events)).toEqual([
      [DICE_MS + STEP_MS, 35],
      [DICE_MS + STEP_MS * 2, 0],
      [DICE_MS + STEP_MS * 3, 1],
    ]);
    expect(planCues(events, 'a').duration).toBe(DICE_MS + STEP_MS * 3);
  });

  it('walks backwards for a negative move, wrapping below Start', () => {
    expect(places([{ type: 'MOVED', playerId: 'a', from: 1, to: 34, steps: -3 }]).map(([, tile]) => tile)).toEqual([0, 35, 34]);
  });

  it('sends a jailed token straight to jail', () => {
    expect(places([roll, { type: 'JAILED', playerId: 'a' }]).map(([, tile]) => tile)).toEqual([9]);
  });

  it('takes no time when nothing moves', () => {
    expect(planCues([{ type: 'AUCTION_BID', tileId: 1, playerId: 'a', amount: 100 }], 'a')).toEqual({
      cues: [{ at: 0, type: 'SOUND', sound: 'bid' }],
      duration: 0,
    });
  });

  it('plays money and turn sounds only for the player concerned', () => {
    const events: GameEvent[] = [
      { type: 'MONEY', from: 'a', to: 'b', amount: 50, reason: 'RENT' },
      { type: 'TURN_STARTED', playerId: 'b' },
    ];
    const sounds = (id: string | null) => planCues(events, id).cues.flatMap((c) => (c.type === 'SOUND' ? [c.sound] : []));
    expect(sounds('a')).toEqual(['cashOut']);
    expect(sounds('b')).toEqual(['cashIn', 'turn']);
    expect(sounds('c')).toEqual([]);
  });

  it('finishes every possible move before the server starts the next step', () => {
    const { moveBaseMs, moveStepMs } = DEFAULT_DURATIONS;
    for (let steps = 1; steps <= 35; steps++) {
      const { duration } = planCues([roll, { type: 'MOVED', playerId: 'a', from: 0, to: steps, steps }], 'a');
      expect(duration).toBeLessThan(moveBaseMs + steps * moveStepMs);
    }
  });
});

import { expect, it } from 'vitest';
import { endVoters, type Player } from '../src/index.js';

const NOW = 1_000;
const seat = (id: string, changes: Partial<Player> = {}) =>
  ({ id, isBot: false, bankrupt: false, connected: true, graceEndsAt: null, ...changes }) as Player;

it('lets people vote who are in the game and connected, or away for a short while', () => {
  const players = [
    seat('here'),
    seat('just away', { connected: false, graceEndsAt: NOW + 1 }),
    seat('away too long', { connected: false, graceEndsAt: NOW }),
    seat('gone', { connected: false }),
    seat('watching', { bankrupt: true }),
    seat('bot', { isBot: true }),
  ];
  expect(endVoters({ players }, NOW).map((p) => p.id)).toEqual(['here', 'just away']);
});

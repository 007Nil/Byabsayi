import { getTile, OWNABLE_TILES, type OwnableTile } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { Game } from '../../server/test/helpers.js';
import { deedGroups, stockText, unsoldCount, unsoldNote } from '../src/game/unsold';

const deed = (tileId: number) => getTile(tileId) as OwnableTile;
const ALL = OWNABLE_TILES.map((tile) => tile.id);
const group = (game: Game, label: string) => deedGroups(game.state).find((g) => g.label === label)!;
const holders = (game: Game, label: string) => group(game, label).holders.map(({ player, count }) => [player.id, count]);

describe('unsold deeds', () => {
  it('are all 25 at the start, in the order of the list, and none once all are sold', () => {
    const game = new Game();
    expect(unsoldCount(game.state)).toBe(25);
    const groups = deedGroups(game.state);
    expect(groups.map((g) => g.label)).toEqual(['Brown', 'Sky', 'Pink', 'Orange', 'Red', 'Blue', 'Railways', 'Airport', 'Utilities']);
    expect(groups.map((g) => g.unsold.length)).toEqual([3, 3, 3, 3, 3, 3, 4, 1, 2]);
    expect(groups.flatMap((g) => g.unsold.map((tile) => tile.id)).sort((a, b) => a - b)).toEqual(ALL);
    expect(groups.every((g) => g.holders.length === 0)).toBe(true);

    game.give('p1', ALL);
    expect(unsoldCount(game.state)).toBe(0);
    expect(deedGroups(game.state).every((g) => g.unsold.length === 0)).toBe(true);
  });

  it('come with who holds the rest of the group', () => {
    const game = new Game().give('p2', [5]).give('p0', [14, 31, 1]);
    expect(group(game, 'Railways').unsold.map((tile) => tile.id)).toEqual([22]);
    expect(holders(game, 'Railways')).toEqual([['p0', 2], ['p2', 1]]);
    expect(holders(game, 'Brown')).toEqual([['p0', 1]]);
    expect(holders(game, 'Airport')).toEqual([]);
  });

  it('reappear when a bankruptcy returns them to the bank', () => {
    const game = new Game().give('p0', [1, 24]).arrange((s) => {
      s.phase = 'ACTION_REQUIRED';
      s.players[0]!.cash = 0;
      s.pending = { type: 'DEBT_RESOLUTION', debts: [{ debtorId: 'p0', creditorId: 'BANK', amount: 9_000, reason: 'TAX' }], resume: { kind: 'MANAGE' } };
    });
    expect(unsoldCount(game.state)).toBe(23);
    game.do({ type: 'DECLARE_BANKRUPTCY', playerId: 'p0' });
    expect(unsoldCount(game.state)).toBe(25);
    expect(group(game, 'Airport').unsold.map((tile) => tile.id)).toEqual([24]);
    expect(holders(game, 'Brown')).toEqual([]);
  });
});

describe('the note on an unsold deed', () => {
  const note = (game: Game, tileId: number, animating = false, me = 'p0') => unsoldNote(game.state, me, deed(tileId), animating);

  it('says whose set it completes, only when one player has all the others', () => {
    const game = new Game().give('p1', [23, 25]);
    expect(note(game, 26)).toBe('Completes p1’s set');
    expect(note(game, 26, false, 'p1')).toBe('Completes your set');
    expect(note(new Game().give('p1', [23]), 26)).toBeNull();
    expect(note(new Game().give('p1', [23]).give('p2', [25]), 26)).toBeNull();
    expect(note(new Game(), 26)).toBeNull();
    // Railways, utilities and the airport are not sets.
    expect(note(new Game().give('p1', [5, 14, 22, 11]), 31)).toBeNull();
    expect(note(new Game().give('p1', [5, 14, 22, 11]), 29)).toBeNull();
  });

  it('says first what is happening to it, but not while tokens move', () => {
    const game = new Game().give('p1', [1, 3]).place('p0', 0).roll(1, 3);
    expect(game.state.pending).toMatchObject({ type: 'BUY_OR_AUCTION', tileId: 4 });
    expect(note(game, 4)).toBe('You are deciding');
    expect(note(game, 4, false, 'p1')).toBe('p0 is deciding');
    expect(note(game, 4, true)).toBe('Completes p1’s set');
    expect(note(game, 7)).toBeNull();
    game.do({ type: 'DECLINE', playerId: 'p0' });
    expect(note(game, 4)).toBe('In auction now');
    expect(note(game, 4, true)).toBe('Completes p1’s set');
  });
});

it('the bank’s buildings are counted in words', () => {
  const game = new Game();
  expect(stockText(game.state)).toBe('24 houses, 10 factories and 10 hotels');
  game.give('p0', ALL.slice(0, 9), { buildingLevel: 4 }).give('p1', [35], { buildingLevel: 5 });
  expect(stockText(game.state)).toBe('24 houses, 1 factory and 9 hotels');
});

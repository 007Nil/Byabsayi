import { bankStock, tierCost, type BuildingTier } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { Game } from './helpers.js';

const BROWN = [1, 3, 4];
const SKY = [7, 8, 10];
const PINK = [12, 13, 16];
const BLUE = [28, 32, 35];

const on = (type: 'BUILD' | 'SELL_BUILDING', tileId: number, playerId = 'p0') => ({ type, tileId, playerId }) as const;
const turnOf = (game: Game, playerId: string) =>
  game.arrange((s) => {
    s.phase = 'MANAGE_PROPERTIES';
    s.pending = null;
    s.currentPlayerId = playerId;
  });
/** Houses, factories and hotels the bank has left. */
const stock = (game: Game): number[] => {
  const { house, factory, hotel } = bankStock(game.state.properties);
  return [house, factory, hotel];
};
const level = (game: Game, tileId: number) => game.state.properties[tileId]?.buildingLevel;

describe('building from an empty site to a hotel and back', () => {
  it.each([
    [1, BROWN, 3_250, [500, 500, 500, 750, 1_000]],
    [28, BLUE, 13_000, [2_000, 2_000, 2_000, 3_000, 4_000]],
  ])('charges and refunds each step on tile %i exactly', (tileId, set, total, costs) => {
    const others = set.filter((id) => id !== tileId);
    const game = turnOf(new Game(2).cash('p0', total), 'p0');
    // The rest of the set stands level with the city, so only the city itself changes.
    const evenAt = (built: number) => game.give('p0', others, { buildingLevel: built }).give('p0', [tileId], { buildingLevel: built });
    let cash = total;
    for (const [i, cost] of costs.entries()) {
      evenAt(i).do(on('BUILD', tileId));
      cash -= cost;
      expect(level(game, tileId)).toBe(i + 1);
      expect(game.player('p0').cash).toBe(cash);
      expect(game.events).toContainEqual({ type: 'BUILDING_CHANGED', playerId: 'p0', tileId, buildingLevel: i + 1 });
      expect(game.state.log.at(-1)?.text).toContain(`built a ${['house', 'house', 'house', 'factory', 'hotel'][i]} in`);
    }
    expect(cash).toBe(0);
    expect(game.rejects(on('BUILD', tileId))).toBe('NOT_ALLOWED');
    for (let i = costs.length; i > 0; i--) {
      evenAt(i).do(on('SELL_BUILDING', tileId));
      cash += costs[i - 1]! / 2;
      expect(level(game, tileId)).toBe(i - 1);
      expect(game.player('p0').cash).toBe(cash);
      expect(game.state.log.at(-1)?.text).toContain(`sold a ${['house', 'house', 'house', 'factory', 'hotel'][i - 1]} in`);
    }
    expect(cash).toBe(total / 2);
    expect(game.rejects(on('SELL_BUILDING', tileId))).toBe('NOT_ALLOWED');
  });

  it('takes from and returns to the bank as a whole set goes up and down', () => {
    const game = turnOf(new Game(2).give('p0', BROWN).cash('p0', 9_750), 'p0');
    const each = (type: 'BUILD' | 'SELL_BUILDING') => {
      for (const id of BROWN) game.do(on(type, id));
      return stock(game);
    };
    expect([1, 2, 3, 4, 5].map(() => each('BUILD'))).toEqual([[21, 10, 10], [18, 10, 10], [15, 10, 10], [24, 7, 10], [24, 10, 7]]);
    expect(game.player('p0').cash).toBe(0);
    expect([4, 3, 2, 1, 0].map(() => each('SELL_BUILDING'))).toEqual([[24, 7, 10], [15, 10, 10], [18, 10, 10], [21, 10, 10], [24, 10, 10]]);
    expect(game.player('p0').cash).toBe(4_875);
  });

  it.each([
    // The levels of p1's brown, sky and pink sets and of its orange city empty that tier's pool.
    ['house', 0, 3, 3, 2, 0],
    ['factory', 3, 4, 4, 4, 4],
    ['hotel', 4, 5, 5, 5, 5],
  ] as const)('stops when the bank has no %s, whatever the cash', (tier, from, brown, sky, pink, orange) => {
    const game = turnOf(
      new Game(2)
        .give('p1', BROWN, { buildingLevel: brown })
        .give('p1', SKY, { buildingLevel: sky })
        .give('p1', PINK, { buildingLevel: pink })
        .give('p1', [17], { buildingLevel: orange })
        .give('p0', BLUE, { buildingLevel: from }),
      'p0',
    );
    expect(bankStock(game.state.properties)[tier as BuildingTier]).toBe(0);
    for (const cash of [0, 50_000]) expect(game.cash('p0', cash).rejects(on('BUILD', 28))).toBe('NOT_ALLOWED');
    expect(game.player('p0').cash).toBe(50_000);
    // One returned to the bank is enough.
    game.arrange((s) => void (s.properties[1]!.buildingLevel = 0)).do(on('BUILD', 28));
    expect(level(game, 28)).toBe(from + 1);
    expect(game.player('p0').cash).toBe(50_000 - tierCost('blue', from + 1));
  });
});

/** p0 has three blue hotels and no cash; p1 has every factory: stock 18/0/7. */
const noFactories = () =>
  new Game(2)
    .give('p0', BLUE, { buildingLevel: 5 })
    .give('p1', [...BROWN, ...SKY, ...PINK, 17], { buildingLevel: 4 })
    .give('p1', [19, 21], { buildingLevel: 3 })
    .cash('p0', 0);

/** p0 has three blue factories and no cash; p1 has every house: stock 0/7/10. */
const noHouses = () =>
  new Game(2)
    .give('p0', BLUE, { buildingLevel: 4 })
    .give('p1', [...BROWN, ...SKY], { buildingLevel: 3 })
    .give('p1', PINK, { buildingLevel: 2 })
    .cash('p0', 0);

describe('selling when the bank cannot supply the smaller buildings', () => {
  it('lets a hotel go with no factories left, and keeps them short until the excess is gone', () => {
    const game = turnOf(noFactories(), 'p0');
    expect(stock(game)).toEqual([18, 0, 7]);
    game.do(on('SELL_BUILDING', 35));
    expect(level(game, 35)).toBe(4);
    expect(game.player('p0').cash).toBe(2_000);
    expect(stock(game)).toEqual([18, 0, 8]);
    turnOf(game.cash('p1', 50_000), 'p1');
    expect(game.rejects(on('BUILD', 19, 'p1'))).toBe('NOT_ALLOWED');
    // Eleven factories stand against a pool of ten, so the first one freed only clears the excess.
    game.do(on('SELL_BUILDING', 1, 'p1'));
    expect(stock(game)[1]).toBe(0);
    expect(game.rejects(on('BUILD', 19, 'p1'))).toBe('NOT_ALLOWED');
    game.do(on('SELL_BUILDING', 3, 'p1'));
    expect(stock(game)[1]).toBe(1);
    game.do(on('BUILD', 19, 'p1'));
    expect(level(game, 19)).toBe(4);
  });

  it('lets factories go with no houses left', () => {
    const game = turnOf(noHouses(), 'p0');
    expect(stock(game)).toEqual([0, 7, 10]);
    game.do(on('SELL_BUILDING', 35));
    expect(level(game, 35)).toBe(3);
    expect(game.player('p0').cash).toBe(1_500);
    expect(stock(game)).toEqual([0, 8, 10]);
    expect(game.rejects(on('SELL_BUILDING', 35))).toBe('NOT_ALLOWED');
    game.do(on('SELL_BUILDING', 28)).do(on('SELL_BUILDING', 32));
    expect(game.player('p0').cash).toBe(4_500);
    expect(stock(game)).toEqual([0, 10, 10]);
    game.do(on('SELL_BUILDING', 35));
    expect(level(game, 35)).toBe(2);
    expect(game.player('p0').cash).toBe(5_500);

    turnOf(game.cash('p1', 50_000), 'p1');
    expect(game.rejects(on('BUILD', 12, 'p1'))).toBe('NOT_ALLOWED');
    // Houses are over their pool, which is no reason to refuse a factory.
    game.do(on('BUILD', 1, 'p1'));
    expect(game.player('p1').cash).toBe(49_250);
    expect(stock(game)[0]).toBe(0);
  });

  it('raises the cash for a debt that timed out', () => {
    const factories = noHouses().roll(2, 4);
    const owed = factories.state.deadline!;
    factories.expire();
    expect(BLUE.map((id) => level(factories, id))).toEqual([3, 3, 4]);
    expect(factories.player('p0').cash).toBe(1_000);
    expect(stock(factories)).toEqual([0, 9, 10]);
    expect(factories.state.phase).toBe('MANAGE_PROPERTIES');
    expect(factories.state.deadline?.id).not.toBe(owed.id);
    expect(factories.state.deadline!.at).toBeGreaterThan(factories.now);

    const hotels = noFactories().roll(2, 4).expire();
    expect(BLUE.map((id) => level(hotels, id))).toEqual([4, 5, 5]);
    expect(hotels.player('p0')).toMatchObject({ cash: 0, bankrupt: false });
  });
});

describe('bankruptcy with factories and hotels', () => {
  const builtBrown = () => new Game(3).give('p0', [1], { buildingLevel: 5 }).give('p0', [3, 4], { buildingLevel: 4 }).cash('p0', 100);
  const bankrupt = { type: 'DECLARE_BANKRUPTCY', playerId: 'p0' } as const;

  it('pays the creditor half of every tier and returns the buildings to the bank', () => {
    const game = builtBrown().give('p1', [28, 32], { buildingLevel: 4 }).give('p1', [35], { buildingLevel: 5 }).place('p0', 28).roll(3, 4);
    expect(game.debts[0]).toMatchObject({ creditorId: 'p1', amount: 20_000 });
    expect(stock(game)).toEqual([24, 6, 8]);
    game.do(bankrupt);
    // 100 in hand, 1,625 for the hotel city and 1,125 for each factory city.
    expect(game.player('p1').cash).toBe(18_975);
    for (const id of BROWN) expect(game.state.properties[id]).toEqual({ ownerId: 'p1', buildingLevel: 0, mortgaged: false });
    expect(stock(game)).toEqual([24, 8, 9]);
  });

  it('gives nobody anything when the bank is owed', () => {
    const game = builtBrown().roll(2, 4);
    expect(game.debts[0]).toMatchObject({ creditorId: 'BANK', amount: 2_000 });
    game.do(bankrupt);
    expect(game.state.players.map((p) => p.cash)).toEqual([0, 15_000, 15_000]);
    for (const id of BROWN) expect(game.state.properties[id]).toEqual({ ownerId: null, buildingLevel: 0, mortgaged: false });
    expect(stock(game)).toEqual([24, 10, 10]);
  });
});

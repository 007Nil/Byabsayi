import { describe, expect, it } from 'vitest';
import { getTile, isOwnable, OWNABLE_TILES, richestFirst, wealthOf, type Player, type PropertyState } from '../src/index.js';

type Owned = Partial<PropertyState> & { ownerId: string };

function board(cash: Record<string, number>, owned: Record<number, Owned>, bankrupt: string[] = []) {
  const players = Object.entries(cash).map(([id, amount]) => ({ id, cash: amount, bankrupt: bankrupt.includes(id) }) as Player);
  const properties = Object.fromEntries(
    OWNABLE_TILES.map((tile): [number, PropertyState] => [tile.id, { ownerId: null, buildingLevel: 0, mortgaged: false, ...owned[tile.id] }]),
  );
  return { players, properties };
}

const priceOf = (id: number): number => {
  const tile = getTile(id);
  return isOwnable(tile) ? tile.price : 0;
};
const order = (state: ReturnType<typeof board>) => richestFirst(state).map((p) => p.id);

describe('wealth', () => {
  it('is cash, deeds at their price, and buildings at all they cost to put up', () => {
    const state = board({ a: 700, b: 50 }, { 1: { ownerId: 'a', buildingLevel: 5 }, 3: { ownerId: 'a', buildingLevel: 4 }, 4: { ownerId: 'a', buildingLevel: 2 }, 5: { ownerId: 'a' }, 7: { ownerId: 'b' } });
    // Brown: 500 a house, 750 for the factory that replaces three of them, 1,000 for the hotel.
    const buildings = 3 * 500 + 750 + 1000 + (3 * 500 + 750) + 2 * 500;
    const deeds = priceOf(1) + priceOf(3) + priceOf(4) + priceOf(5);
    expect(wealthOf(state, 'a')).toEqual({ cash: 700, deeds, buildings, total: 700 + deeds + buildings });
    expect(wealthOf(state, 'b')).toEqual({ cash: 50, deeds: priceOf(7), buildings: 0, total: 50 + priceOf(7) });
    expect(wealthOf(state, 'nobody').total).toBe(0);
  });

  it('counts a mortgaged deed at its price less what redeeming it costs, so redeeming changes nothing', () => {
    for (const tile of OWNABLE_TILES) {
      const redeem = tile.mortgageValue + Math.ceil(tile.mortgageValue / 10);
      const mortgaged = wealthOf(board({ a: 5_000 }, { [tile.id]: { ownerId: 'a', mortgaged: true } }), 'a');
      const redeemed = wealthOf(board({ a: 5_000 - redeem }, { [tile.id]: { ownerId: 'a' } }), 'a');
      expect(mortgaged.deeds).toBe(tile.price - redeem);
      expect(mortgaged.deeds).toBeGreaterThanOrEqual(0);
      expect(mortgaged.total).toBe(redeemed.total);
    }
  });
});

describe('the ranking', () => {
  it('puts the richest first and leaves out whoever is bankrupt', () => {
    expect(order(board({ a: 100, b: 300, c: 0, d: 200 }, { 7: { ownerId: 'a' } }, ['c']))).toEqual(['a', 'b', 'd']);
  });

  it('settles a tie by cash, then by the number of deeds, then for the later seat', () => {
    expect(order(board({ a: 1_000, b: 1_000 + priceOf(7) }, { 7: { ownerId: 'a' } }))).toEqual(['b', 'a']);
    // One deed against two of the same worth, with the same cash.
    const pairs = OWNABLE_TILES.flatMap((x) => OWNABLE_TILES.flatMap((y) => OWNABLE_TILES.filter((z) => x.id < y.id && x !== z && y !== z && x.price + y.price === z.price).map((z) => [x.id, y.id, z.id] as const)));
    const [x, y, z] = pairs[0]!;
    expect(order(board({ a: 10, b: 10 }, { [x]: { ownerId: 'a' }, [y]: { ownerId: 'a' }, [z]: { ownerId: 'b' } }))).toEqual(['a', 'b']);
    expect(order(board({ a: 10, b: 10, c: 10 }, {}))).toEqual(['c', 'b', 'a']);
  });
});

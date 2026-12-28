import { describe, expect, it } from 'vitest';
import {
  bankStock,
  buildingsAt,
  buildingsValue,
  buildProblem,
  citiesInGroup,
  COLOR_GROUPS,
  OWNABLE_TILES,
  raisableCash,
  saleValue,
  tierCost,
  type CityGroup,
  type GameState,
} from '../src/index.js';

const GROUPS = Object.keys(COLOR_GROUPS) as CityGroup[];

/** A board where p0 owns everything, with the given building levels by tile id. */
const board = (levels: Record<number, number> = {}): GameState['properties'] =>
  Object.fromEntries(OWNABLE_TILES.map(({ id }) => [id, { ownerId: 'p0', buildingLevel: levels[id] ?? 0, mortgaged: false }]));

const withCash = (cash: number, properties = board()) =>
  ({ properties, players: [{ id: 'p0', cash }] }) as unknown as Pick<GameState, 'properties' | 'players'>;

describe('building costs', () => {
  it('rise from house to factory to hotel in every group', () => {
    const costs = (group: CityGroup) => [1, 2, 3, 4, 5].map((level) => tierCost(group, level));
    expect(costs('brown')).toEqual([500, 500, 500, 750, 1000]);
    expect(costs('sky')).toEqual([800, 800, 800, 1200, 1600]);
    expect(costs('pink')).toEqual([1000, 1000, 1000, 1500, 2000]);
    expect(costs('orange')).toEqual([1200, 1200, 1200, 1800, 2400]);
    expect(costs('red')).toEqual([1500, 1500, 1500, 2250, 3000]);
    expect(costs('blue')).toEqual([2000, 2000, 2000, 3000, 4000]);
  });

  it('refuse a level that does not exist instead of answering NaN', () => {
    for (const level of [0, 6, -1, 1.5, NaN]) expect(() => tierCost('brown', level)).toThrow(RangeError);
  });

  it('come back at half, one tier at a time', () => {
    expect([1, 2, 3, 4, 5].map((level) => saleValue('brown', level))).toEqual([250, 250, 250, 375, 500]);
    expect([0, 1, 2, 3, 4, 5].map((level) => buildingsValue('brown', level))).toEqual([0, 250, 500, 750, 1125, 1625]);
    expect(buildingsValue('blue', 5)).toBe(6_500);
    for (const group of GROUPS) {
      const spent = [1, 2, 3, 4, 5].reduce((sum, level) => sum + tierCost(group, level), 0);
      expect(buildingsValue(group, 5)).toBe(spent / 2);
    }
  });

  it('count towards what a player can raise', () => {
    const properties = Object.fromEntries([28, 32, 35].map((id) => [id, { ownerId: 'p0', buildingLevel: 5, mortgaged: false }]));
    // Three hotels at 6,500, plus mortgages of 1,600, 1,800 and 2,000.
    expect(raisableCash({ properties }, 'p0')).toBe(24_900);
  });
});

describe('the bank\'s stock', () => {
  it('counts what stands at each level, each tier replacing the one before', () => {
    expect([0, 1, 2, 3, 4, 5].map((level) => bankStock(board({ 1: level })))).toEqual([
      { house: 24, factory: 10, hotel: 10 },
      { house: 23, factory: 10, hotel: 10 },
      { house: 22, factory: 10, hotel: 10 },
      { house: 21, factory: 10, hotel: 10 },
      { house: 24, factory: 9, hotel: 10 },
      { house: 24, factory: 10, hotel: 9 },
    ]);
    expect(buildingsAt(3)).toEqual({ tier: 'house', count: 3 });
  });

  it('never falls below nothing, though sales may put more on the board than the pool holds', () => {
    const all = (level: number) => bankStock(board(Object.fromEntries(GROUPS.flatMap((g) => citiesInGroup(g).map(({ id }) => [id, level])))));
    expect(all(3).house).toBe(0);
    expect(all(4).factory).toBe(0);
    expect(all(5).hotel).toBe(0);
  });
});

describe('why building is refused', () => {
  const code = (state: ReturnType<typeof withCash>, tileId = 1, playerId = 'p0') => buildProblem(state, playerId, tileId)?.code ?? null;

  it('names the first thing in the way', () => {
    expect(code(withCash(500))).toBeNull();
    expect(code(withCash(499))).toBe('INSUFFICIENT_FUNDS');
    expect(code(withCash(500), 0)).toBe('INVALID_TILE');
    expect(code(withCash(500), 99)).toBe('INVALID_TILE');
    expect(code(withCash(500), 5)).toBe('INVALID_TILE');
    expect(code(withCash(500), 1, 'p1')).toBe('NOT_OWNER');
    expect(buildProblem(withCash(0, board({ 1: 5, 3: 5, 4: 5 })), 'p0', 1)?.message).toContain('already has a hotel');
    expect(buildProblem(withCash(0, board({ 1: 1 })), 'p0', 1)?.message).toContain('evenly');
  });

  it('puts an empty bank before an empty pocket', () => {
    const noFactories = board({ 1: 3, 3: 3, 4: 3, ...Object.fromEntries([7, 8, 10, 12, 13, 16, 17, 19, 21, 23].map((id) => [id, 4])) });
    expect(buildProblem(withCash(0, noFactories), 'p0', 1)).toEqual({ code: 'NOT_ALLOWED', message: 'The bank has no factories left.' });
  });
});

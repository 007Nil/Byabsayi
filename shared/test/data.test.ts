import { describe, expect, it } from 'vitest';
import { BOARD, COLOR_GROUPS, DECKS, OWNABLE_TILES, citiesInGroup, parseBoard, parseColorGroups, parseDeck, unmortgageCost } from '../src/index.js';

const cloneBoard = () => structuredClone(BOARD) as unknown as Record<string, unknown>[];
const cloneDeck = () => structuredClone(DECKS.CHANCE) as unknown as Record<string, unknown>[];

describe('board data', () => {
  it('matches the agreed layout', () => {
    expect(BOARD.map((tile) => tile.name)).toEqual([
      'Start', 'Guwahati', 'Community Chest', 'Bhubaneswar', 'Patna', 'Northern Railway', 'Income Tax', 'Jaipur', 'Indore',
      'Jail / Rest House', 'Lucknow', 'State Electricity Board', 'Chandigarh', 'Kochi', 'Eastern Railway', 'Chance', 'Surat', 'Ahmedabad',
      'Club', 'Pune', 'Community Chest', 'Hyderabad', 'Southern Railway', 'Goa', 'International Airport', 'Kolkata', 'Chennai',
      'Go to Jail', 'Bengaluru', 'Municipal Water Works', 'Community Chest', 'Western Railway', 'Delhi', 'Chance', 'Wealth Tax', 'Mumbai',
    ]);
    expect([0, 9, 18, 27].map((id) => BOARD[id]?.type)).toEqual(['START', 'JAIL', 'CLUB', 'GO_TO_JAIL']);
    expect(OWNABLE_TILES).toHaveLength(25);
  });

  it('groups the cities as designed', () => {
    const ids = (group: Parameters<typeof citiesInGroup>[0]) => citiesInGroup(group).map((city) => city.id);
    expect(ids('brown')).toEqual([1, 3, 4]);
    expect(ids('sky')).toEqual([7, 8, 10]);
    expect(ids('pink')).toEqual([12, 13, 16]);
    expect(ids('orange')).toEqual([17, 19, 21]);
    expect(ids('red')).toEqual([23, 25, 26]);
    expect(ids('blue')).toEqual([28, 32, 35]);
  });

  it('prices cities upwards from Guwahati to Mumbai', () => {
    const prices = BOARD.flatMap((tile) => (tile.type === 'CITY' ? [tile.price] : []));
    expect(prices[0]).toBe(600);
    expect(prices.at(-1)).toBe(4000);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
  });

  it('has 12-16 cards per deck with one jail-free card each', () => {
    for (const deck of Object.values(DECKS)) {
      expect(deck.length).toBeGreaterThanOrEqual(12);
      expect(deck.length).toBeLessThanOrEqual(16);
      expect(deck.filter((card) => card.effect.type === 'JAIL_FREE')).toHaveLength(1);
    }
  });

  it('rounds mortgage interest up', () => {
    expect(unmortgageCost(300)).toBe(330);
    expect(unmortgageCost(655)).toBe(721);
  });
});

describe('data validation', () => {
  it.each([
    ['a missing tile', (b: Record<string, unknown>[]) => b.pop(), /36 tiles/],
    ['a wrong id', (b: Record<string, unknown>[]) => (b[3]!.id = 4), /has id 4/],
    ['an unknown group', (b: Record<string, unknown>[]) => (b[1]!.group = 'mauve'), /unknown group/],
    ['an unbalanced group', (b: Record<string, unknown>[]) => (b[1]!.group = 'sky'), /group brown/],
    ['a short rent table', (b: Record<string, unknown>[]) => (b[1]!.rent = [1, 2]), /needs 6 amounts/],
    ['an unknown type', (b: Record<string, unknown>[]) => (b[2]!.type = 'CASINO'), /unknown type/],
  ])('rejects a board with %s', (_name, corrupt, message) => {
    const board = cloneBoard();
    corrupt(board);
    expect(() => parseBoard(board)).toThrow(message);
  });

  it.each([
    ['a missing target tile', { type: 'MOVE_TO', tileId: 99 }, /missing tile/],
    ['its own deck as target', { type: 'MOVE_TO', tileId: 15 }, /own deck/],
    ['zero steps', { type: 'MOVE_BY', steps: 0 }, /invalid steps/],
    ['no factory repair cost', { type: 'REPAIRS', perHouse: 250, perHotel: 1000 }, /invalid repair costs/],
    ['an unknown effect', { type: 'EXPLODE' }, /unknown effect/],
  ])('rejects a card with %s', (_name, effect, message) => {
    const deck = cloneDeck();
    deck[0]!.effect = effect;
    expect(() => parseDeck(deck, 'CHANCE', [...BOARD])).toThrow(message);
  });

  it.each([
    ['no list', () => null, /not an object/],
    ['a missing group', ({ sky: _, ...rest }: Record<string, unknown>) => rest, /group sky has no building costs/],
    ['an unknown group', (groups: Record<string, unknown>) => ({ ...groups, mauve: groups.sky }), /unknown colour group mauve/],
    ['a missing tier', (groups: Record<string, unknown>) => ({ ...groups, red: { house: 1500, hotel: 3000 } }), /red needs an even factory cost/],
    ['an odd cost', (groups: Record<string, unknown>) => ({ ...groups, red: { house: 1500, factory: 2251, hotel: 3000 } }), /red needs an even factory cost/],
    ['a free hotel', (groups: Record<string, unknown>) => ({ ...groups, red: { house: 1500, factory: 2250, hotel: 0 } }), /red needs an even hotel cost/],
    ['a cost in text', (groups: Record<string, unknown>) => ({ ...groups, red: { house: '1500', factory: 2250, hotel: 3000 } }), /red needs an even house cost/],
  ])('rejects building costs with %s', (_name, corrupt, message) => {
    expect(() => parseColorGroups(corrupt(structuredClone(COLOR_GROUPS)))).toThrow(message);
  });

  it('rejects duplicate card ids', () => {
    const deck = cloneDeck();
    expect(() => parseDeck([...deck, deck[0]], 'CHANCE', [...BOARD])).toThrow(/duplicate/);
  });
});

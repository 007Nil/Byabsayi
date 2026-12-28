import { describe, expect, it } from 'vitest';
import { Game } from './helpers.js';

const managing = (game: Game) => game.arrange((s) => void (s.phase = 'MANAGE_PROPERTIES'));
const on = (type: 'BUILD' | 'SELL_BUILDING' | 'MORTGAGE' | 'UNMORTGAGE', tileId: number, playerId = 'p0') => ({ type, tileId, playerId });

describe('building', () => {
  it('needs the full set', () => {
    const game = managing(new Game().give('p0', [1, 3]));
    expect(game.rejects(on('BUILD', 1))).toBe('NOT_ALLOWED');
    expect(game.rejects(on('BUILD', 4))).toBe('NOT_OWNER');
    expect(game.rejects(on('BUILD', 0))).toBe('INVALID_TILE');
    expect(managing(new Game().give('p0', [5])).rejects(on('BUILD', 5))).toBe('INVALID_TILE');
  });

  it('must be even, up to a hotel', () => {
    const game = managing(new Game().give('p0', [1, 3, 4])).do(on('BUILD', 1));
    expect(game.player('p0').cash).toBe(14500);
    expect(game.rejects(on('BUILD', 1))).toBe('NOT_ALLOWED');
    game.do(on('BUILD', 3)).do(on('BUILD', 4)).do(on('BUILD', 1));
    expect(game.state.properties[1]?.buildingLevel).toBe(2);

    game.give('p0', [1, 3, 4], { buildingLevel: 4 }).do(on('BUILD', 1));
    expect(game.state.properties[1]?.buildingLevel).toBe(5);
    expect(game.rejects(on('BUILD', 1))).toBe('NOT_ALLOWED');
  });

  it('is blocked by a mortgage in the set, by cash, and outside MANAGE_PROPERTIES', () => {
    const game = managing(new Game().give('p0', [1, 3]).give('p0', [4], { mortgaged: true }));
    expect(game.rejects(on('BUILD', 1))).toBe('NOT_ALLOWED');
    game.give('p0', [4]).cash('p0', 499);
    expect(game.rejects(on('BUILD', 1))).toBe('INSUFFICIENT_FUNDS');
    expect(game.rejects(on('BUILD', 1, 'p1'))).toBe('NOT_YOUR_TURN');
    expect(new Game().give('p0', [1, 3, 4]).rejects(on('BUILD', 1))).toBe('WRONG_PHASE');
  });

  it('sells evenly for half the cost', () => {
    const game = managing(new Game().give('p0', [1, 3], { buildingLevel: 1 }).give('p0', [4], { buildingLevel: 2 }));
    expect(game.rejects(on('SELL_BUILDING', 1))).toBe('NOT_ALLOWED');
    game.do(on('SELL_BUILDING', 4));
    expect(game.player('p0').cash).toBe(15250);
    expect(game.state.properties[4]?.buildingLevel).toBe(1);
  });
});

describe('mortgages', () => {
  it('pays half the price and costs 10% interest to redeem', () => {
    const game = managing(new Game().give('p0', [35])).do(on('MORTGAGE', 35));
    expect(game.player('p0').cash).toBe(17000);
    expect(game.rejects(on('MORTGAGE', 35))).toBe('NOT_ALLOWED');
    game.do(on('UNMORTGAGE', 35));
    expect(game.player('p0').cash).toBe(14800);
    expect(game.rejects(on('UNMORTGAGE', 35))).toBe('NOT_ALLOWED');
  });

  it('is refused while the set has buildings', () => {
    const game = managing(new Game().give('p0', [1, 3]).give('p0', [4], { buildingLevel: 1 }));
    expect(game.rejects(on('MORTGAGE', 1))).toBe('NOT_ALLOWED');
  });
});

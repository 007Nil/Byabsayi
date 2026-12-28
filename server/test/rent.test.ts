import { describe, expect, it } from 'vitest';
import { calculateRent } from '../src/engine/rent.js';
import { Game } from './helpers.js';

const rent = (game: Game, tileId: number, dice = 7) => calculateRent(game.state.properties, tileId, dice);

describe('rent calculation', () => {
  it('charges base rent, doubled for an unimproved full set', () => {
    const game = new Game().give('p1', [1, 3]);
    expect(rent(game, 1)).toBe(40);
    game.give('p1', [4]);
    expect(rent(game, 1)).toBe(80);
  });

  it('charges the building tier without doubling', () => {
    const game = new Game().give('p1', [28, 32]).give('p1', [35]);
    for (const [buildingLevel, expected] of [[1, 2000], [2, 6000], [3, 14000], [4, 17000], [5, 20000]] as const) {
      game.give('p1', [35], { buildingLevel });
      expect(rent(game, 35)).toBe(expected);
    }
    expect(rent(game, 28)).toBe(600);
  });

  it('rises with every level, from the bare site to the hotel', () => {
    const at = (buildingLevel: number) => rent(new Game().give('p1', [3, 4]).give('p1', [1], { buildingLevel }), 1);
    expect([0, 1, 2, 3, 4, 5].map(at)).toEqual([80, 200, 600, 1800, 3200, 4500]);
  });

  it('scales railways by count and leaves the airport out of it', () => {
    const game = new Game().give('p1', [5, 24]);
    expect(rent(game, 5)).toBe(250);
    game.give('p1', [14]);
    expect(rent(game, 5)).toBe(500);
    game.give('p1', [22, 31]);
    expect(rent(game, 5)).toBe(2000);
    expect(rent(game, 24)).toBe(500);
  });

  it('multiplies the dice for utilities', () => {
    const game = new Game().give('p1', [11]);
    expect(rent(game, 11, 9)).toBe(360);
    game.give('p1', [29]);
    expect(rent(game, 11, 9)).toBe(900);
  });

  it('charges nothing for mortgaged, unowned or special tiles', () => {
    const game = new Game().give('p1', [1], { mortgaged: true });
    expect(rent(game, 1)).toBe(0);
    expect(rent(game, 3)).toBe(0);
    expect(rent(game, 0)).toBe(0);
  });
});

describe('landing on owned property', () => {
  it('pays rent automatically, even to a jailed owner', () => {
    const game = new Game().give('p1', [7]).jail('p1').roll(3, 4);
    expect(game.player('p0').cash).toBe(14920);
    expect(game.player('p1').cash).toBe(15080);
    expect(game.state.phase).toBe('MANAGE_PROPERTIES');
  });

  it('charges nothing on your own property', () => {
    const game = new Game().give('p0', [7]).roll(3, 4);
    expect(game.player('p0').cash).toBe(15000);
    expect(game.state.phase).toBe('MANAGE_PROPERTIES');
  });
});

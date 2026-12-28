import { describe, expect, it } from 'vitest';
import { durations, Game } from './helpers.js';

describe('cards', () => {
  it('shows the card, then applies it and puts it at the bottom of the deck', () => {
    const game = new Game().drawChance('chance-01');
    expect(game.state.pending).toMatchObject({ type: 'CARD', card: { id: 'chance-01' } });
    expect(game.state.deadline).toMatchObject({ kind: 'CARD', at: game.now + durations.cardMs });
    expect(game.player('p0').cash).toBe(15000);
    game.expire();
    expect(game.player('p0').cash).toBe(16500);
    expect(game.state.phase).toBe('MANAGE_PROPERTIES');
    expect(game.state.secret.decks.CHANCE.at(-1)).toBe('chance-01');
  });

  it('moves forward to a tile, paying the salary only when Start is passed', () => {
    const noPass = new Game().drawChance('chance-03').expire();
    expect(noPass.player('p0')).toMatchObject({ position: 35, cash: 15000 });
    expect(noPass.state.phase).toBe('MOVING');
    expect(noPass.expire().state.pending).toEqual({ type: 'BUY_OR_AUCTION', tileId: 35 });

    const pass = new Game().stack('chance-04').place('p0', 30).roll(1, 2).expire();
    expect(pass.player('p0')).toMatchObject({ position: 14, cash: 17000 });

    const toStart = new Game().drawChance('chance-05').expire();
    expect(toStart.player('p0')).toMatchObject({ position: 0, cash: 17000 });
  });

  it('moves backwards without a salary and resolves the new tile', () => {
    const game = new Game().drawChance('chance-06').expire();
    expect(game.player('p0')).toMatchObject({ position: 12, cash: 15000 });
    expect(game.expire().state.pending).toEqual({ type: 'BUY_OR_AUCTION', tileId: 12 });
  });

  it('can chain into another card', () => {
    const game = new Game().stack('chance-06').stack('chest-01').place('p0', 30).roll(1, 2).expire().expire();
    expect(game.state.pending).toMatchObject({ type: 'CARD', card: { id: 'chest-01' } });
  });

  it('sends the player to jail without a salary, cancelling doubles', () => {
    const game = new Game().stack('chance-07').place('p0', 11).roll(2, 2).expire();
    expect(game.player('p0')).toMatchObject({ position: 9, cash: 15000, jail: { inJail: true } });
    expect(game.endTurn().state.currentPlayerId).toBe('p1');
  });

  it('collects from and pays each player still in the game', () => {
    const collect = new Game(4).arrange((s) => void (s.players[3]!.bankrupt = true)).stack('chest-02').roll(1, 1).expire();
    expect(collect.state.players.map((p) => p.cash)).toEqual([15400, 14800, 14800, 15000]);
    const pay = new Game().drawChance('chance-10').expire();
    expect(pay.state.players.map((p) => p.cash)).toEqual([14600, 15200, 15200]);
  });

  it('charges repairs per house, factory and hotel', () => {
    const built = () =>
      new Game()
        .give('p0', [1, 3], { buildingLevel: 3 })
        .give('p0', [4, 32, 35], { buildingLevel: 4 })
        .give('p0', [28], { buildingLevel: 5 });
    // Six houses, three factories and a hotel.
    expect(built().drawChance('chance-09').expire().player('p0').cash).toBe(9_950);
    const chest = built().stack('chest-09').place('p0', 17).roll(1, 2).expire();
    expect(chest.player('p0').cash).toBe(10_900);
  });
});

import { describe, expect, it } from 'vitest';
import { durations, Game } from './helpers.js';

const settle = (playerId: string) => ({ type: 'SETTLE_DEBT', playerId }) as const;
const bankrupt = (playerId: string) => ({ type: 'DECLARE_BANKRUPTCY', playerId }) as const;
const mortgage = (playerId: string, tileId: number) => ({ type: 'MORTGAGE', playerId, tileId }) as const;
const forfeit = (playerId: string) => ({ type: 'FORFEIT', playerId }) as const;

/** p0 lands on p1's Mumbai hotel (rent 20,000). */
const hugeRent = (players = 3) =>
  new Game(players).give('p1', [28, 32], { buildingLevel: 4 }).give('p1', [35], { buildingLevel: 5 }).place('p0', 28);

/** Everyone owes p0 200 for the birthday card. */
const birthday = (players: number, prepare: (game: Game) => void) => {
  const game = new Game(players).stack('chest-02');
  prepare(game);
  return game.place('p0', 17).roll(1, 2).expire();
};

describe('debt to one creditor', () => {
  it('lets only the debtor act, and only to raise cash or give up', () => {
    const game = hugeRent().give('p0', [26]).give('p2', [5]).cash('p0', 19000).roll(3, 4);
    expect(game.debts).toEqual([{ debtorId: 'p0', creditorId: 'p1', amount: 20000, reason: 'RENT' }]);
    expect(game.rejects(settle('p0'))).toBe('INSUFFICIENT_FUNDS');
    expect(game.rejects(settle('p1'))).toBe('NOT_YOUR_TURN');
    expect(game.rejects(mortgage('p2', 5))).toBe('NOT_YOUR_TURN');
    expect(game.rejects({ type: 'BUILD', playerId: 'p0', tileId: 26 })).toBe('WRONG_PHASE');
    expect(game.rejects({ type: 'END_TURN', playerId: 'p0' })).toBe('WRONG_PHASE');
    game.do(mortgage('p0', 26)).do(settle('p0'));
    expect(game.player('p0').cash).toBe(500);
    expect(game.player('p1').cash).toBe(35000);
    expect(game.state).toMatchObject({ phase: 'MANAGE_PROPERTIES', currentPlayerId: 'p0' });
  });

  it('hands everything to the creditor on bankruptcy', () => {
    const game = hugeRent()
      .give('p0', [1, 3, 4], { buildingLevel: 1 })
      .give('p0', [5], { mortgaged: true })
      .arrange((s) => {
        s.secret.decks.CHANCE = s.secret.decks.CHANCE.filter((id) => id !== 'chance-08');
        s.secret.heldJailCards.p0 = ['chance-08'];
        s.players[0]!.jailFreeCards = 1;
      })
      .roll(3, 4)
      .do(bankrupt('p0'));
    expect(game.player('p0')).toMatchObject({ bankrupt: true, cash: 0, jailFreeCards: 0 });
    expect(game.player('p1')).toMatchObject({ cash: 15000 + 15000 + 750, jailFreeCards: 1 });
    expect(game.state.properties[1]).toEqual({ ownerId: 'p1', buildingLevel: 0, mortgaged: false });
    expect(game.state.properties[5]).toEqual({ ownerId: 'p1', buildingLevel: 0, mortgaged: true });
    expect(game.state.secret.heldJailCards.p1).toEqual(['chance-08']);
    expect(game.state).toMatchObject({ phase: 'ROLL_DICE', currentPlayerId: 'p1' });
  });

  it('ends the turn even when the bankrupt player rolled doubles', () => {
    const game = hugeRent().place('p0', 27).roll(4, 4).do(bankrupt('p0'));
    expect(game.state).toMatchObject({ phase: 'ROLL_DICE', currentPlayerId: 'p1', doublesCount: 0 });
  });

  it('returns assets to the bank when the bank is the creditor', () => {
    const game = new Game().give('p0', [5], { mortgaged: true }).give('p0', [1]).cash('p0', 10)
      .arrange((s) => {
        s.secret.decks.COMMUNITY_CHEST = s.secret.decks.COMMUNITY_CHEST.filter((id) => id !== 'chest-07');
        s.secret.heldJailCards.p0 = ['chest-07'];
        s.players[0]!.jailFreeCards = 1;
      })
      .roll(2, 4).do(bankrupt('p0'));
    expect(game.state.properties[5]).toEqual({ ownerId: null, buildingLevel: 0, mortgaged: false });
    expect(game.state.properties[1]?.ownerId).toBeNull();
    expect(game.state.secret.decks.COMMUNITY_CHEST.at(-1)).toBe('chest-07');
    expect(game.state.players.map((p) => p.cash)).toEqual([0, 15000, 15000]);
  });

  it('ends the game when one player is left', () => {
    const game = hugeRent(2).roll(3, 4).do(bankrupt('p0'));
    expect(game.state).toMatchObject({ phase: 'GAME_OVER', winnerId: 'p1', pending: null, deadline: null });
    expect(game.eventTypes().at(-1)).toBe('GAME_OVER');
    expect(game.rejects({ type: 'ROLL', playerId: 'p1' })).toBe('WRONG_PHASE');
  });
});

describe('debt timeouts', () => {
  it('liquidates just enough and pays', () => {
    const game = new Game().give('p0', [1, 35]).give('p0', [7, 8, 10], { buildingLevel: 1 }).cash('p0', 1800).roll(2, 4).expire();
    expect(game.player('p0').cash).toBe(100);
    expect(game.state.properties[1]?.mortgaged).toBe(true);
    expect(game.state.properties[35]?.mortgaged).toBe(false);
    expect(game.state.properties[7]?.buildingLevel).toBe(1);
    expect(game.state.phase).toBe('MANAGE_PROPERTIES');
  });

  it('sells buildings evenly when mortgages are not enough', () => {
    const game = new Game().give('p0', [7, 8], { buildingLevel: 2 }).give('p0', [10], { buildingLevel: 3 }).cash('p0', 1000).roll(2, 4).expire();
    // Raising 1,000 takes three sales at 400 each, always from the tallest city.
    expect([7, 8, 10].map((id) => game.state.properties[id]?.buildingLevel).sort()).toEqual([1, 1, 2]);
    expect(game.player('p0').cash).toBe(200);
  });

  it('declares bankruptcy when liquidation falls short', () => {
    const game = hugeRent().give('p0', [1]).cash('p0', 100).roll(3, 4).expire();
    expect(game.player('p0').bankrupt).toBe(true);
    expect(game.state.properties[1]).toEqual({ ownerId: 'p1', buildingLevel: 0, mortgaged: true });
    expect(game.player('p1').cash).toBe(15400);
  });
});

describe('several debtors', () => {
  it('collects what is affordable now and queues the rest in seat order', () => {
    const game = birthday(4, (g) => g.cash('p1', 50).give('p1', [1]).cash('p3', 0).give('p3', [3]));
    expect(game.player('p0').cash).toBe(15200);
    expect(game.debts.map((d) => d.debtorId)).toEqual(['p1', 'p3']);
    expect(game.rejects(mortgage('p3', 3))).toBe('NOT_YOUR_TURN');
    game.now += 10_000;
    game.do(mortgage('p1', 1)).do(settle('p1'));
    expect(game.debts.map((d) => d.debtorId)).toEqual(['p3']);
    expect(game.state.deadline!.at).toBe(game.now + durations.decisionMs);
    game.do(bankrupt('p3'));
    expect(game.player('p0').cash).toBe(15400);
    expect(game.state.properties[3]?.ownerId).toBe('p0');
    expect(game.state).toMatchObject({ phase: 'MANAGE_PROPERTIES', currentPlayerId: 'p0' });
  });

  it('redirects debts to the bank when the creditor leaves, then advances the turn', () => {
    const game = birthday(4, (g) => g.cash('p1', 0).give('p1', [1]).cash('p2', 0));
    const { deadline } = game.state;
    game.do(forfeit('p0'));
    expect(game.debts.map((d) => d.creditorId)).toEqual(['BANK', 'BANK']);
    expect(game.state.deadline).toEqual(deadline);
    game.do(mortgage('p1', 1)).do(settle('p1')).do(bankrupt('p2'));
    expect(game.player('p0').cash).toBe(0);
    expect(game.state).toMatchObject({ phase: 'ROLL_DICE', currentPlayerId: 'p1' });
  });

  it('drops a queued debtor who leaves, with their assets going to the bank', () => {
    const game = birthday(4, (g) => g.cash('p1', 0).cash('p3', 0).give('p3', [3]));
    game.do(forfeit('p3'));
    expect(game.debts.map((d) => d.debtorId)).toEqual(['p1']);
    expect(game.state.properties[3]?.ownerId).toBeNull();
  });

  it('gives the active debtor\'s assets to their creditor when they leave', () => {
    const game = birthday(3, (g) => g.cash('p1', 0).give('p1', [1]));
    game.do(forfeit('p1'));
    expect(game.state.properties[1]?.ownerId).toBe('p0');
    expect(game.state.phase).toBe('MANAGE_PROPERTIES');
  });
});

describe('several creditors', () => {
  it('pays who it can, then cancels the remaining debts on bankruptcy', () => {
    const game = new Game(4).cash('p0', 250).give('p0', [1]).drawChance('chance-10').expire();
    expect(game.state.players.map((p) => p.cash)).toEqual([50, 15200, 15000, 15000]);
    expect(game.debts.map((d) => d.creditorId)).toEqual(['p2', 'p3']);
    game.do(bankrupt('p0'));
    expect(game.state.players.map((p) => p.cash)).toEqual([0, 15200, 15050, 15000]);
    expect(game.state.properties[1]?.ownerId).toBe('p2');
    expect(game.state).toMatchObject({ phase: 'ROLL_DICE', currentPlayerId: 'p1', pending: null });
  });

  it('settles later debts automatically once affordable', () => {
    const game = new Game(4).cash('p0', 0).give('p0', [35]).drawChance('chance-10').expire();
    expect(game.debts).toHaveLength(3);
    game.do(mortgage('p0', 35)).do(settle('p0'));
    expect(game.player('p0').cash).toBe(1400);
    expect(game.state.phase).toBe('MANAGE_PROPERTIES');
  });
});

describe('leaving mid-game', () => {
  it('advances the turn when the current player leaves, and ignores it for others', () => {
    const game = new Game(4).give('p0', [5]).do(forfeit('p2'));
    expect(game.state.currentPlayerId).toBe('p0');
    game.do(forfeit('p0'));
    expect(game.state.properties[5]?.ownerId).toBeNull();
    expect(game.state.currentPlayerId).toBe('p1');
    expect(game.player('p1').isHost).toBe(true);
    game.arrange((s) => void (s.phase = 'MANAGE_PROPERTIES')).endTurn();
    expect(game.state.currentPlayerId).toBe('p3');
  });

  it('keeps a shown jail-free card in the deck if its drawer leaves', () => {
    const game = new Game().drawChance('chance-08').do(forfeit('p0'));
    expect(game.state.secret.decks.CHANCE).toContain('chance-08');
    expect(game.state).toMatchObject({ phase: 'ROLL_DICE', currentPlayerId: 'p1' });
  });
});

import { describe, expect, it } from 'vitest';
import { Game } from '../../server/test/helpers.js';
import { pageTitle } from '../src/game/attention';
import { noticeFor } from '../src/game/notices';
import { mayRemove, removalText } from '../src/game/removal';

describe('the title of the tab', () => {
  const titles = (game: Game) => ['p0', 'p1', 'p2'].map((id) => pageTitle(game.state, id));
  const [MINE, AUCTION, NAME] = ['Your turn - Byabsayi', 'Auction - Byabsayi', 'Byabsayi'];

  it('says so on the screen of the player who is waited for, and on no other', () => {
    expect(titles(new Game(3))).toEqual([MINE, NAME, NAME]);
    // The debtor, not the player whose turn it is.
    const debt = new Game(3).arrange((s) => {
      s.phase = 'ACTION_REQUIRED';
      s.pending = { type: 'DEBT_RESOLUTION', debts: [{ debtorId: 'p2', creditorId: 'p0', amount: 9, reason: 'CARD' }], resume: { kind: 'MANAGE' } };
    });
    expect(titles(debt)).toEqual([NAME, NAME, MINE]);
  });

  it('calls everyone who can still bid to an auction', () => {
    const auction = new Game(3).place('p0', 4).roll(1, 2).do({ type: 'DECLINE', playerId: 'p0' }).do({ type: 'BID', playerId: 'p1', tileId: 7, amount: 100 });
    expect(titles(auction)).toEqual([AUCTION, NAME, AUCTION]);
  });

  it('is only the name when nothing is asked of anyone', () => {
    expect(titles(new Game(3, { started: false }))).toEqual([NAME, NAME, NAME]);
    expect(titles(new Game(2).do({ type: 'FORFEIT', playerId: 'p0' }))).toEqual([NAME, NAME, NAME]);
    expect(pageTitle(null, 'p0')).toBe(NAME);
    expect(pageTitle(new Game(2).state, null)).toBe(NAME);
  });
});

describe('removing a player', () => {
  it('is offered exactly when the server would allow it', () => {
    const game = new Game(4, { started: false }).do({ type: 'ADD_BOT', playerId: 'p0', botId: 'bot' }).do({ type: 'START', playerId: 'p0' });
    game.do({ type: 'FORFEIT', playerId: 'p2' }).do({ type: 'SET_CONNECTED', playerId: 'p3', connected: false });
    for (const { id: playerId } of game.state.players) {
      for (const { id: targetId } of game.state.players) {
        const request = { type: 'REMOVE_PLAYER', playerId, targetId } as const;
        const copy = Object.assign(new Game(2), { state: game.state, now: game.now });
        if (mayRemove(game.player(playerId), game.player(targetId))) expect(() => copy.do(request)).not.toThrow();
        else expect(() => copy.rejects(request)).not.toThrow();
      }
    }
  });

  it('promises a bot only if there is a game to play on', () => {
    const lobby = new Game(2, { started: false });
    expect(removalText(lobby.state, lobby.player('p1'))).toBe('They cannot come back to this room.');
    const game = new Game(3);
    expect(removalText(game.state, game.player('p1'))).toContain('A bot will play on');
    game.do({ type: 'REMOVE_PLAYER', playerId: 'p0', targetId: 'p1' });
    expect(noticeFor(game.events, game.state, 'p2')).toBe('p1 was removed by the host. A bot plays on.');
  });
});

it('announces the last round of a short game, and no other', () => {
  const { state } = new Game(2, { roundLimit: 20 });
  expect(noticeFor([{ type: 'ROUND_STARTED', round: 20 }], state, 'p0')).toContain('Last round!');
  expect(noticeFor([{ type: 'ROUND_STARTED', round: 19 }], state, 'p0')).toBeNull();
});

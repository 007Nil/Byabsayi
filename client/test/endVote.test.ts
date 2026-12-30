import { describe, expect, it } from 'vitest';
import { durations, Game } from '../../server/test/helpers.js';
import { endVoteView } from '../src/game/endVote';
import { noticeFor } from '../src/game/notices';
import { planCues } from '../src/game/timeline';

const ask = (playerId: string) => ({ type: 'PROPOSE_END', playerId }) as const;
const answer = (playerId: string, agree: boolean) => ({ type: 'ANSWER_END', playerId, agree }) as const;
const view = (game: Game, id: string) => endVoteView(game.state, id, game.now);
const notices = (game: Game) => ['p0', 'p1', 'p2'].map((id) => noticeFor(game.events, game.state, id));

describe('a vote to end the game', () => {
  it('is shown to each player as it concerns them', () => {
    const game = new Game(4).do({ type: 'FORFEIT', playerId: 'p3' });
    expect(view(game, 'p0')).toBeNull();
    game.do(ask('p0'));
    expect(view(game, 'p0')).toEqual({ title: 'You asked to end the game', count: '1 of 3 agreed.', outlook: 'Waiting for p1, p2.', canAgree: false, canRefuse: true });
    expect(view(game, 'p1')).toEqual({ title: 'p0 asks to end the game', count: '1 of 3 agreed.', outlook: 'If all do, the richest wins.', canAgree: true, canRefuse: true });
    // Somebody who is out only sees how it goes.
    expect(view(game, 'p3')).toEqual({ title: 'p0 asks to end the game', count: '1 of 3 agreed.', outlook: 'Waiting for p1, p2.', canAgree: false, canRefuse: false });
    game.do(answer('p1', true)).do(answer('p2', true));
    expect(view(game, 'p0')).toBeNull();
  });

  it('says what the game still waits for once it is agreed', () => {
    const auction = new Game(2).place('p0', 4).roll(1, 2).do({ type: 'DECLINE', playerId: 'p0' }).do(ask('p0')).do(answer('p1', true));
    expect(view(auction, 'p0')).toEqual({ title: 'Everyone agreed to end the game', count: null, outlook: 'It ends after this auction.', canAgree: false, canRefuse: false });
    const moving = new Game(2).do({ type: 'ROLL', playerId: 'p0' }, 1, 2).do(ask('p0')).do(answer('p1', true));
    expect(view(moving, 'p1')!.outlook).toBe('It ends after this move.');
  });

  it('never waits for somebody without a name, or for nobody', () => {
    const game = new Game(2).do(ask('p0')).do({ type: 'SET_CONNECTED', playerId: 'p1', connected: false });
    game.now += durations.graceMs;
    expect(view(game, 'p0')).toMatchObject({ count: '1 of 1 agreed.', outlook: 'The game ends with the next move.' });
    game.do({ type: 'SET_CONNECTED', playerId: 'p0', connected: false });
    game.now += durations.graceMs;
    expect(view(game, 'p2')).toMatchObject({ count: null, outlook: 'Waiting for the players to come back.' });
  });

  it('is announced to the others, with a sound for the request', () => {
    const game = new Game(3).do(ask('p0'));
    expect(notices(game)).toEqual([null, 'p0 asks to end the game', 'p0 asks to end the game']);
    expect(planCues(game.events, 'p0').cues).toEqual([]);
    expect(planCues(game.events, 'p1')).toEqual({ cues: [{ at: 0, type: 'SOUND', sound: 'card' }], duration: 0 });
    expect(notices(game.do(answer('p1', true)))).toEqual([null, null, null]);
    expect(notices(game.do(answer('p2', false)))).toEqual(['p2 wants to keep playing', 'p2 wants to keep playing', null]);
    expect(noticeFor([{ type: 'END_LAPSED' }], game.state, 'p0')).toContain('Not everyone agreed');
  });
});

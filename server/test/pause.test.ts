import { describe, expect, it } from 'vitest';
import { Game } from './helpers.js';

const connect = (playerId: string, connected: boolean) => ({ type: 'SET_CONNECTED', playerId, connected }) as const;
const leave = (playerId: string) => ({ type: 'FORFEIT', playerId }) as const;

/** `humans` people, then `bots` bots, with the game started. */
function table(humans: number, bots: number): Game {
  const game = new Game(humans, { started: false });
  for (let i = 0; i < bots; i++) game.do({ type: 'ADD_BOT', playerId: 'p0', botId: `bot${i}` });
  return game.do({ type: 'START', playerId: 'p0' });
}

/** Takes a player out without disconnecting them. */
const eliminate = (game: Game, playerId: string) =>
  game.arrange((s) => {
    const player = s.players.find((p) => p.id === playerId)!;
    Object.assign(player, { bankrupt: true, cash: 0, place: s.players.filter((p) => !p.bankrupt).length });
    if (s.currentPlayerId === playerId) s.currentPlayerId = s.players.find((p) => !p.bankrupt)!.id;
  });

describe('the clock with bots at the table', () => {
  it('stops while the only human is away, and gives the time back', () => {
    const game = table(1, 2);
    const { at } = game.state.deadline!;
    game.now += 1_000;
    game.do(connect('p0', false));
    expect(game.state.deadline).toBeNull();
    game.now += 500_000;
    game.do(connect('p0', true));
    expect(game.state.deadline!.at).toBe(at + 500_000);
  });

  it('keeps running for an eliminated human who watches, and stops when they go', () => {
    const game = eliminate(table(1, 3), 'p0').do(connect('bot0', true));
    expect(game.state.deadline).not.toBeNull();
    expect(game.do(connect('p0', false)).state.deadline).toBeNull();
    expect(game.do(connect('p0', true)).state.deadline).not.toBeNull();
    expect(game.do(leave('p0')).state.deadline).toBeNull();
  });

  it('stays stopped when players who are still in are away and only a spectator is connected', () => {
    const game = eliminate(table(2, 2), 'p1').do(connect('p0', false));
    expect(game.state.deadline).toBeNull();
  });

  it('lets a spectator watch once the last absent player has left for good', () => {
    const game = eliminate(table(2, 2), 'p1').do(connect('p0', false)).do(leave('p0'));
    expect(game.state.phase).not.toBe('GAME_OVER');
    expect(game.state.deadline).not.toBeNull();
  });
});

describe('bots in the lobby', () => {
  it('get distinct names, colours and avatars, and never become host', () => {
    const game = new Game(1, { started: false });
    for (let i = 0; i < 5; i++) game.do({ type: 'ADD_BOT', playerId: 'p0', botId: `bot${i}` });
    const { players } = game.state;
    for (const key of ['name', 'color', 'avatar'] as const) expect(new Set(players.map((p) => p[key])).size).toBe(6);
    expect(players.filter((p) => p.isBot && p.connected && !p.isHost)).toHaveLength(5);
    expect(game.rejects({ type: 'ADD_BOT', playerId: 'p0', botId: 'extra' })).toBe('ROOM_FULL');
    game.do(leave('p0'));
    expect(game.state.players.some((p) => p.isHost)).toBe(false);
  });

  it('hand the room to a human, not a bot, when the host leaves', () => {
    const game = new Game(1, { started: false }).do({ type: 'ADD_BOT', playerId: 'p0', botId: 'bot' });
    game.do({ type: 'ADD_PLAYER', playerId: 'late', name: 'late', avatar: 'kite', color: 'pink' }).do(leave('p0'));
    expect(game.state.players.find((p) => p.isHost)?.id).toBe('late');
  });

  it('are managed by the host only, before the start only', () => {
    const game = new Game(2, { started: false }).do({ type: 'ADD_BOT', playerId: 'p0', botId: 'bot' });
    expect(game.rejects({ type: 'ADD_BOT', playerId: 'p1', botId: 'b2' })).toBe('NOT_HOST');
    expect(game.rejects({ type: 'REMOVE_BOT', playerId: 'p1', botId: 'bot' })).toBe('NOT_HOST');
    expect(game.rejects({ type: 'REMOVE_BOT', playerId: 'p0', botId: 'p1' })).toBe('NOT_ALLOWED');
    game.do({ type: 'REMOVE_BOT', playerId: 'p0', botId: 'bot' });
    expect(game.state.players.map((p) => p.id)).toEqual(['p0', 'p1']);
    game.do({ type: 'START', playerId: 'p0' });
    expect(game.rejects({ type: 'ADD_BOT', playerId: 'p0', botId: 'b3' })).toBe('GAME_IN_PROGRESS');
  });
});

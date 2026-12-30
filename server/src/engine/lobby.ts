import {
  AVATARS,
  MIN_PLAYERS,
  OWNABLE_TILES,
  PLAYER_COLORS,
  type Avatar,
  type GameSettings,
  type GameState,
  type Player,
  type PlayerColor,
  type RoundLimit,
} from '@byabsayi/shared';
import { nameKey } from '../text.js';
import { shuffledDeck } from './cards.js';
import { emit, log, type Ctx } from './context.js';
import { beginRound } from './turn.js';
import { RuleError, type EngineState, type NewGame } from './types.js';

export function createGame({ roomCode, settings }: NewGame): EngineState {
  return {
    roomCode,
    version: 0,
    settings: { roundLimit: null, ...settings },
    phase: 'LOBBY',
    pending: null,
    players: [],
    currentPlayerId: null,
    turn: 0,
    round: 0,
    dice: null,
    doublesCount: 0,
    properties: Object.fromEntries(
      OWNABLE_TILES.map((tile) => [tile.id, { ownerId: null, buildingLevel: 0, mortgaged: false }]),
    ),
    trades: [],
    pastTrades: [],
    endVote: null,
    log: [],
    deadline: null,
    winnerId: null,
    secret: { decks: { CHANCE: [], COMMUNITY_CHEST: [] }, heldJailCards: {}, stepSeq: 0, stepEndsAt: 0, tradeSeq: 0, pausedAt: null, endAsked: {} },
  };
}

export function freeColors(state: Pick<GameState, 'players'>): PlayerColor[] {
  return PLAYER_COLORS.filter((color) => !state.players.some((p) => p.color === color));
}

function isNameTaken({ players }: EngineState, name: string): boolean {
  const key = nameKey(name);
  return players.some((p) => nameKey(p.name) === key);
}

/** The avatar asked for if nobody has it, or else the first that is free. There are more avatars than seats. */
function availableAvatar({ players }: EngineState, wanted: Avatar): Avatar {
  const isFree = (avatar: Avatar): boolean => !players.some((p) => p.avatar === avatar);
  return isFree(wanted) ? wanted : (AVATARS.find(isFree) ?? wanted);
}

const freshStart = ({ startingCash }: GameSettings) =>
  ({
    cash: startingCash,
    position: 0,
    jail: { inJail: false, attempts: 0 },
    jailFreeCards: 0,
    bankrupt: false,
    place: null,
    skippedTurns: 0,
  }) satisfies Partial<Player>;

type NewPlayer = Pick<Player, 'name' | 'avatar' | 'color'> & { playerId: string };

export function addPlayer(ctx: Ctx, newcomer: NewPlayer): void {
  seat(ctx, newcomer, false);
}

function seat(ctx: Ctx, newcomer: NewPlayer, isBot: boolean): void {
  const { state } = ctx;
  if (state.phase !== 'LOBBY') throw new RuleError('GAME_IN_PROGRESS', 'This game has already started.');
  if (state.players.length >= state.settings.maxPlayers) throw new RuleError('ROOM_FULL', 'This room is full.');
  if (isNameTaken(state, newcomer.name)) {
    throw new RuleError('NAME_TAKEN', 'Someone in this room already has that name. Choose another.');
  }
  if (!freeColors(state).includes(newcomer.color)) throw new RuleError('COLOR_TAKEN', 'That colour is taken.');
  state.players.push({
    id: newcomer.playerId,
    name: newcomer.name,
    avatar: availableAvatar(state, newcomer.avatar),
    color: newcomer.color,
    isBot,
    isHost: state.players.length === 0,
    connected: true,
    graceEndsAt: null,
    ...freshStart(state.settings),
  });
  emit(ctx, { type: 'PLAYER_JOINED', playerId: newcomer.playerId });
  log(ctx, `${newcomer.name} joined.`);
}

const BOT_NAMES = [
  'Aarav', 'Diya', 'Farhan', 'Gurpreet', 'Ishita', 'Kabir', 'Lakshmi', 'Meera', 'Nikhil', 'Pooja', 'Rohan', 'Sunita',
  'Tanvi', 'Vikram', 'Zoya',
];

function requireHostInLobby(state: EngineState, player: Player, toDo = 'add or remove bots'): void {
  if (state.phase !== 'LOBBY') throw new RuleError('GAME_IN_PROGRESS', 'This game has already started.');
  if (!player.isHost) throw new RuleError('NOT_HOST', `Only the host can ${toDo}.`);
}

export function addBot(ctx: Ctx, host: Player, botId: string): void {
  const { state } = ctx;
  requireHostInLobby(state, host);
  const pick = <T>(items: readonly T[]): T => {
    const item = items[ctx.rng.int(items.length)];
    if (item === undefined) throw new RuleError('ROOM_FULL', 'This room is full.');
    return item;
  };
  const newcomer = {
    playerId: botId,
    name: pick(BOT_NAMES.filter((name) => !isNameTaken(state, name))),
    avatar: pick(AVATARS.filter((avatar) => !state.players.some((p) => p.avatar === avatar))),
    color: pick(freeColors(state)),
  };
  seat(ctx, newcomer, true);
}

export function removeBot(ctx: Ctx, host: Player, botId: string): void {
  requireHostInLobby(ctx.state, host);
  const bot = ctx.state.players.find((p) => p.id === botId);
  if (!bot?.isBot) throw new RuleError('NOT_ALLOWED', 'That seat is not a bot.');
  removeFromLobby(ctx, bot);
}

export function setRoundLimit(ctx: Ctx, host: Player, roundLimit: RoundLimit): void {
  requireHostInLobby(ctx.state, host, 'choose the length of the game');
  ctx.state.settings.roundLimit = roundLimit;
  emit(ctx, { type: 'SETTINGS_CHANGED' });
}

export function removeFromLobby(ctx: Ctx, player: Player): void {
  ctx.state.players = ctx.state.players.filter((p) => p.id !== player.id);
  emit(ctx, { type: 'PLAYER_LEFT', playerId: player.id });
  log(ctx, `${player.name} left.`);
}

/**
 * Takes a finished game back to the lobby, with its settings and everyone who is still here. A player who
 * only lost their connection keeps the grace period they had left; whoever left is dropped.
 */
export function reopenLobby(ctx: Ctx, player: Player): void {
  const { state } = ctx;
  if (state.phase !== 'GAME_OVER') throw new RuleError('WRONG_PHASE', 'This game is not over yet.');
  if (!player.isHost) throw new RuleError('NOT_HOST', 'Only the host can start another game.');
  const isStillHere = (p: Player): boolean => p.connected || (p.graceEndsAt !== null && p.graceEndsAt > ctx.now);
  const { players, version, log: entries, secret } = state;
  Object.assign(state, createGame(state), {
    players: players.filter(isStillHere).map((p) => ({ ...p, ...freshStart(state.settings) })),
    version,
    log: entries,
  });
  // These only ever count up, so nothing left over from the last game can match anything in the next.
  Object.assign(state.secret, { stepSeq: secret.stepSeq + 1, tradeSeq: secret.tradeSeq, pausedAt: secret.pausedAt });
  emit(ctx, { type: 'LOBBY_REOPENED' });
  log(ctx, `${player.name} set up another game.`);
}

export function startGame(ctx: Ctx, player: Player): void {
  const { state } = ctx;
  if (state.phase !== 'LOBBY') throw new RuleError('WRONG_PHASE', 'The game has already started.');
  if (!player.isHost) throw new RuleError('NOT_HOST', 'Only the host can start the game.');
  const [first] = state.players;
  if (!first || state.players.length < MIN_PLAYERS) {
    throw new RuleError('NOT_ENOUGH_PLAYERS', `You need at least ${MIN_PLAYERS} players.`);
  }
  state.secret.decks = {
    CHANCE: shuffledDeck('CHANCE', ctx.rng),
    COMMUNITY_CHEST: shuffledDeck('COMMUNITY_CHEST', ctx.rng),
  };
  emit(ctx, { type: 'GAME_STARTED' });
  log(ctx, 'The game has started.');
  beginRound(ctx, first);
}

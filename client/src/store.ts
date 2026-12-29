import type { ChatMessage, GameState, GameUpdate, TradeOffer } from '@byabsayi/shared';
import { create } from 'zustand';
import { playSound } from './audio/sounds';
import { noticeFor } from './game/notices';
import { planCues, type Cue } from './game/timeline';
import { loadMuted, loadMutedPlayers, saveMuted, saveMutedPlayers } from './net/storage';

export type Connection =
  /** No seat, or not trying to use one. */
  | 'idle'
  /** Has a seat and is waiting to be let back into it. Nothing may be sent yet. */
  | 'connecting'
  | 'ready'
  /** Another tab or device took this seat. */
  | 'replaced';

export type Panel = 'players' | 'deeds' | 'chat' | 'log';

/** Which deeds the deeds panel lists. */
export type DeedsView = 'mine' | 'available';

export interface Roll {
  id: number;
  playerId: string | null;
  dice: [number, number];
}

/** The offer being written. */
export interface TradeDraft {
  toId: string | null;
  /** The offer it answers, if any. */
  counterTo: TradeOffer | null;
}

export interface ToastMessage {
  id: number;
  text: string;
  tone: 'error' | 'news';
}

interface Store {
  connection: Connection;
  playerId: string | null;
  game: GameState | null;
  /** Server clock minus local clock. */
  clockOffset: number;
  /** Where each token is drawn. Lags behind `game` while tokens walk. */
  positions: Record<string, number>;
  roll: Roll | null;
  /** True while dice or tokens are still moving. */
  animating: boolean;
  /** Feed entries newer than this stay hidden until the dice land. */
  logHold: number | null;
  chat: ChatMessage[];
  /** Messages from others that arrived while the chat was closed. */
  unread: number;
  /** The open tab of the side panel or drawer. Null means closed on phones and the default tab on desktop. */
  panel: Panel | null;
  deedsView: DeedsView;
  toast: ToastMessage | null;
  /** Shown on the home screen until the player takes another seat. */
  homeNotice: string | null;
  /** The sound is off. */
  muted: boolean;
  /** Ids of players whose chat is hidden, on this screen only. */
  mutedPlayers: string[];
  openTile: number | null;
  tradeDraft: TradeDraft | null;
  /** Whose deeds stand out on the board: a player's id, or UNSOLD in game/spotlight.ts for those without an owner. */
  spotlight: string | null;
  /** True for a moment while the deeds should catch the eye. */
  deedsNudged: boolean;
}

export const useStore = create<Store>(() => ({
  connection: 'idle',
  playerId: null,
  game: null,
  clockOffset: 0,
  positions: {},
  roll: null,
  animating: false,
  logHold: null,
  chat: [],
  unread: 0,
  panel: null,
  deedsView: 'mine',
  toast: null,
  homeNotice: null,
  muted: loadMuted(),
  mutedPlayers: [],
  openTile: null,
  tradeDraft: null,
  spotlight: null,
  deedsNudged: false,
}));

const { getState: get, setState: set } = useStore;
const CHAT_LIMIT = 100;
/** A backlog longer than this is skipped, so a slow device cannot fall ever further behind the game. */
const MAX_LAG_MS = 3_000;

let timers: ReturnType<typeof setTimeout>[] = [];
let busyUntil = 0;
let nextId = 1;

const truePositions = (game: GameState): Record<string, number> =>
  Object.fromEntries(game.players.map((p) => [p.id, p.position]));

/** Drops any animation in progress and shows things where they really are. */
function snap(): void {
  timers.forEach(clearTimeout);
  timers = [];
  busyUntil = 0;
  const { game } = get();
  set({ positions: game ? truePositions(game) : {}, animating: false, logHold: null });
}

function runCue(cue: Cue): void {
  switch (cue.type) {
    case 'ROLL':
      return set({ roll: { id: nextId++, playerId: cue.playerId, dice: cue.dice } });
    case 'PLACE':
      return set((s) => ({ positions: { ...s.positions, [cue.playerId]: cue.tileId } }));
    case 'SOUND':
      if (!get().muted) playSound(cue.sound);
  }
}

export function applyUpdate({ state, events, serverNow }: GameUpdate): void {
  const previous = get().game;
  const isLobbyReopened = state.phase === 'LOBBY' && previous !== null && previous.phase !== 'LOBBY';
  const isSnapshot = events.length === 0 || previous?.roomCode !== state.roomCode || isLobbyReopened;
  set({ game: state, clockOffset: serverNow - Date.now() });
  if (previous?.roomCode !== state.roomCode) set({ mutedPlayers: loadMutedPlayers(state.roomCode) });
  // Nothing of the last game may still be open when the next one starts. Chat goes on.
  if (isLobbyReopened) set({ panel: null, deedsView: 'mine', openTile: null, tradeDraft: null, spotlight: null });

  if (isSnapshot) {
    set({ roll: state.dice ? { id: nextId++, playerId: state.currentPlayerId, dice: state.dice } : null });
    snap();
    return;
  }

  const notice = noticeFor(events, state, get().playerId);
  if (notice) showToast(notice, 'news');

  const { cues, duration } = planCues(events, get().playerId);
  // A hidden tab throttles timers, so walking tokens would fall ever further behind.
  if (document.hidden) {
    cues.filter((cue) => cue.type !== 'PLACE').forEach(runCue);
    snap();
    return;
  }

  if (busyUntil - Date.now() > MAX_LAG_MS) {
    snap();
    return;
  }

  const wait = Math.max(0, busyUntil - Date.now());
  if (duration > 0) {
    busyUntil = Date.now() + wait + duration;
    set((s) => ({ animating: true, logHold: s.logHold ?? previous?.log.at(-1)?.id ?? 0 }));
  }
  for (const cue of cues) {
    if (wait + cue.at === 0) runCue(cue);
    else timers.push(setTimeout(() => runCue(cue), wait + cue.at));
  }
  if (busyUntil <= Date.now()) snap();
  else if (duration > 0) {
    timers.push(
      setTimeout(() => {
        if (Date.now() >= busyUntil - 5) snap();
      }, wait + duration),
    );
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) snap();
});

export function addChat(message: ChatMessage): void {
  set((s) => ({
    chat: [...s.chat, message].slice(-CHAT_LIMIT),
    unread: s.panel === 'chat' || message.playerId === s.playerId || s.mutedPlayers.includes(message.playerId) ? s.unread : s.unread + 1,
  }));
}

/** Hides a player's chat, past and future, or shows it again. Nobody else is told. */
export function toggleMutedPlayer(playerId: string): void {
  const { game, mutedPlayers, chat, unread, playerId: myId } = get();
  if (!game) return;
  const isMuted = mutedPlayers.includes(playerId);
  const ids = isMuted ? mutedPlayers.filter((id) => id !== playerId) : [...mutedPlayers, playerId];
  saveMutedPlayers(game.roomCode, ids);
  // The unread messages are the latest that could be seen. Those from this player no longer can.
  const waiting = unread > 0 ? chat.filter((m) => m.playerId !== myId && !mutedPlayers.includes(m.playerId)).slice(-unread) : [];
  set({ mutedPlayers: ids, unread: waiting.filter((m) => !ids.includes(m.playerId)).length });
}

export const openPanel = (panel: Panel | null): void => set((s) => ({ panel, unread: panel === 'chat' ? 0 : s.unread }));

export const viewDeeds = (deedsView: DeedsView): void => set({ deedsView });

export function showToast(text: string, tone: ToastMessage['tone'] = 'error'): void {
  set({ toast: { id: nextId++, text, tone } });
}
export const hideToast = (): void => set({ toast: null });
export const openTile = (tileId: number | null): void => set({ openTile: tileId });
export const draftTrade = (tradeDraft: TradeDraft | null): void => set({ tradeDraft });

export const setSpotlight = (spotlight: string | null): void => set({ spotlight });
/** Ends the spotlight unless it has moved to someone else. */
export const endSpotlight = (of: string): void => set((s) => (s.spotlight === of ? { spotlight: null } : {}));

/** Lights deeds on the board, out from under a phone's drawer. */
export function showOnBoard(spotlight: string): void {
  openPanel(null);
  setSpotlight(spotlight);
}

const NUDGE_MS = 1_800;
let nudgeTimer: ReturnType<typeof setTimeout> | undefined;

/** Opens the player's own deeds and draws attention to them, which matters when they are open already. */
export function showDeeds(): void {
  openPanel('deeds');
  set({ deedsView: 'mine', deedsNudged: true });
  clearTimeout(nudgeTimer);
  nudgeTimer = setTimeout(() => set({ deedsNudged: false }), NUDGE_MS);
}

export function toggleMuted(): void {
  const muted = !get().muted;
  saveMuted(muted);
  set({ muted });
}

/** Back to the home screen. */
export function resetGame(): void {
  set({ connection: 'idle', playerId: null, game: null, chat: [], mutedPlayers: [], unread: 0, panel: null, deedsView: 'mine', roll: null, openTile: null, tradeDraft: null, spotlight: null });
  snap();
}

export const useMe = () => useStore((s) => s.game?.players.find((p) => p.id === s.playerId) ?? null);

import type {
  Ack,
  AckFailure,
  AckResult,
  ClientToServerEvents,
  PlayerProfile,
  RoomClosedReason,
  RoomSettings,
  SeatCredentials,
  ServerToClientEvents,
} from '@byabsayi/shared';
import { io, type Socket } from 'socket.io-client';
import { addChat, applyUpdate, resetGame, showToast, useStore } from '../store';
import { mustReload } from './build';
import { browserId, keepChat, loadSeat, markReloaded, reloadedFor, saveSeat, takeChat } from './storage';

const ACK_TIMEOUT_MS = 6_000;
const RETRY_MS = 4_000;

const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io({
  transports: ['websocket'],
  autoConnect: false,
  reconnectionDelayMax: 3_000,
});

type ResultOf<E extends keyof ClientToServerEvents> =
  Parameters<ClientToServerEvents[E]> extends [...unknown[], Ack<infer T>] ? AckResult<T> : never;
type PayloadOf<E extends keyof ClientToServerEvents> =
  Parameters<ClientToServerEvents[E]> extends [infer P, Ack<never>] ? [payload: P] : [];

const offline: AckFailure = { ok: false, code: 'INTERNAL', message: 'You are offline. Reconnecting…' };

/** Sends now or fails now. Never leaves a request in socket.io's buffer to be replayed later. */
async function emit<E extends keyof ClientToServerEvents>(event: E, ...payload: PayloadOf<E>): Promise<ResultOf<E>> {
  if (!socket.connected) return offline as ResultOf<E>;
  try {
    const raw = socket.timeout(ACK_TIMEOUT_MS) as unknown as { emitWithAck(event: string, ...args: unknown[]): Promise<unknown> };
    return (await raw.emitWithAck(event, ...payload)) as ResultOf<E>;
  } catch {
    return { ok: false, code: 'INTERNAL', message: 'The server did not answer. Try again.' } as ResultOf<E>;
  }
}

/** A move in the game. Blocked until this connection holds its seat; failures appear as a toast. */
export async function send<E extends keyof ClientToServerEvents>(event: E, ...payload: PayloadOf<E>): Promise<boolean> {
  const result: AckResult<unknown> =
    useStore.getState().connection === 'ready' ? await emit(event, ...payload) : offline;
  if (!result.ok) showToast(result.message);
  return result.ok;
}

/** The build this page came from. Missing in development. */
const pageBuild = document.querySelector<HTMLMetaElement>('meta[name="build"]')?.content ?? null;
let serverBuild: string | null = null;
/** True while asking for a new seat, which a reload would leave behind unclaimed. */
let takingSeat = false;

/** An old page may not understand a newer server. Coming back to the seat makes the change hardly noticeable. */
function reloadIfOutdated(): void {
  // A seat that could not be stored would be lost.
  if (takingSeat || !seat || loadSeat()?.playerToken !== seat.playerToken) return;
  if (!serverBuild || !mustReload(pageBuild, serverBuild, reloadedFor()) || !markReloaded(serverBuild)) return;
  keepChat(seat.roomCode, useStore.getState().chat);
  location.reload();
}

let seat: SeatCredentials | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;

function forgetSeat(): void {
  clearTimeout(retry);
  seat = null;
  saveSeat(null);
  resetGame();
}

async function reclaimSeat(): Promise<void> {
  if (!seat) return;
  const claimed = seat;
  const result = await emit('room:rejoin', { roomCode: claimed.roomCode, playerToken: claimed.playerToken, browserId: browserId() });
  // The connection may have dropped, or the player left, while waiting.
  if (seat !== claimed || !socket.connected) return;
  if (result.ok) {
    useStore.setState({ connection: 'ready', playerId: result.data.playerId });
  } else if (result.code === 'REMOVED') {
    loseRoom('REMOVED');
  } else if (result.code === 'ROOM_NOT_FOUND' || result.code === 'INVALID_TOKEN') {
    forgetSeat();
    showToast('That game has ended, or your seat was given up.');
  } else {
    retry = setTimeout(() => void reclaimSeat(), RETRY_MS);
  }
}

socket.on('connect', () => void reclaimSeat());
/** The server closes connections that go without a seat for too long. True once it has closed the last one. */
let closedByServer = false;

socket.on('disconnect', (reason) => {
  clearTimeout(retry);
  closedByServer = reason === 'io server disconnect';
  if (useStore.getState().connection === 'ready') useStore.setState({ connection: 'connecting' });
  // Socket.io does not reopen those itself. With no seat to return to there is no hurry: the next
  // Create or Join reconnects.
  if (closedByServer && useStore.getState().connection === 'connecting') socket.connect();
});
socket.on('server:build', (buildId) => {
  serverBuild = buildId;
  reloadIfOutdated();
});
socket.on('game:update', applyUpdate);
socket.on('chat:message', addChat);
const CLOSED_NOTICES: Record<RoomClosedReason, string> = {
  LOBBY_EXPIRED: 'Your room was closed because its game did not start in time. Create a new room when everyone is ready.',
  REMOVED: 'The host removed you from their room, and you cannot join it again. You can still create a room of your own, or join another.',
};
/** Back to the home screen, which says why. Not a toast, because the player may be looking away. */
function loseRoom(reason: RoomClosedReason): void {
  forgetSeat();
  useStore.setState({ homeNotice: CLOSED_NOTICES[reason] });
}
socket.on('room:closed', loseRoom);
socket.on('session:replaced', () => {
  // Stop here. Reconnecting on its own would make two tabs evict each other forever.
  useStore.setState({ connection: 'replaced' });
  socket.disconnect();
});

/** Phones suspend background tabs without closing the socket cleanly, so check as soon as we are back. */
document.addEventListener('visibilitychange', () => {
  const { connection } = useStore.getState();
  if (!document.hidden && !socket.connected && connection === 'connecting') socket.connect();
});

/** Removes the invitation from the address, so a refresh returns to the seat instead of the invitation. */
function clearInvite(): void {
  if (location.search) history.replaceState(null, '', location.pathname);
}

/** Returns to a saved seat. */
export function resume(saved: SeatCredentials): void {
  seat = saved;
  clearInvite();
  useStore.setState({ connection: 'connecting', playerId: saved.playerId });
  if (socket.connected) void reclaimSeat();
  else socket.connect();
}

/** Takes this tab's seat back after another tab claimed it. */
export function takeSeatBack(): void {
  if (seat) resume(seat);
}

function connected(): Promise<boolean> {
  if (socket.connected) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (ok: boolean) => (): void => {
      clearTimeout(timer);
      socket.off('connect', onConnect);
      resolve(ok);
    };
    const onConnect = finish(true);
    const timer = setTimeout(finish(false), ACK_TIMEOUT_MS);
    socket.on('connect', onConnect);
    socket.connect();
  });
}

async function takeSeat(request: () => Promise<AckResult<SeatCredentials>>): Promise<AckResult<SeatCredentials>> {
  takingSeat = true;
  try {
    return await requestSeat(request);
  } finally {
    takingSeat = false;
    reloadIfOutdated();
  }
}

async function requestSeat(request: () => Promise<AckResult<SeatCredentials>>): Promise<AckResult<SeatCredentials>> {
  if (!(await connected())) return { ok: false, code: 'INTERNAL', message: 'Cannot reach the game server. Try again.' };
  closedByServer = false;
  let result = await request();
  // Closed for idling just as the player pressed the button. The server had not seen the request, or
  // there would be a seat and it would not have closed the connection.
  if (!result.ok && closedByServer && (await connected())) result = await request();
  if (result.ok) {
    seat = result.data;
    saveSeat(seat);
    clearInvite();
    useStore.setState({ connection: 'ready', playerId: seat.playerId, homeNotice: null });
  } else if (result.code === 'INTERNAL') {
    // The server may have given us a seat we never heard about. Drop it, or every retry would be refused.
    socket.disconnect();
  }
  return result;
}

export const createRoom = (profile: PlayerProfile, settings: RoomSettings) =>
  takeSeat(() => emit('room:create', { ...profile, settings, browserId: browserId() }));

export const joinRoom = (profile: PlayerProfile, roomCode: string) =>
  takeSeat(() => emit('room:join', { ...profile, roomCode, browserId: browserId() }));

export async function leaveRoom(): Promise<void> {
  if (await send('room:leave')) forgetSeat();
}

/** Leaves a finished game. The result no longer matters, so this works offline too. */
export function goHome(): void {
  if (socket.connected) void emit('room:leave');
  forgetSeat();
}

export const invitedRoom = (): string | null => new URLSearchParams(location.search).get('room')?.toUpperCase() ?? null;

/** On load, go straight back to the game in progress, unless the link invites the player elsewhere. */
export function start(): void {
  const saved = loadSeat();
  const invited = invitedRoom();
  if (!saved || (invited && invited !== saved.roomCode)) return;
  useStore.setState({ chat: takeChat(saved.roomCode) });
  resume(saved);
}

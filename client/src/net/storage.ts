import { AVATARS, PLAYER_COLORS, type ChatMessage, type PlayerProfile, type SeatCredentials } from '@byabsayi/shared';

const SEAT_KEY = 'byabsayi.seat';
const PROFILE_KEY = 'byabsayi.profile';
const MUTED_KEY = 'byabsayi.muted';
const MUTED_PLAYERS_KEY = 'byabsayi.mutedPlayers';
const BROWSER_KEY = 'byabsayi.browser';
/** These two belong to one tab, so they are kept in its session. */
const RELOADED_KEY = 'byabsayi.reloadedFor';
const CHAT_KEY = 'byabsayi.chat';

/** Storage can be blocked (private modes, embedded views). The game still works, just without memory. */
function read(key: string, storage: () => Storage = () => localStorage): unknown {
  try {
    return JSON.parse(storage().getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function write(key: string, value: unknown, storage: () => Storage = () => localStorage): void {
  try {
    if (value === null) storage().removeItem(key);
    else storage().setItem(key, JSON.stringify(value));
  } catch {
    // Nothing useful to do.
  }
}

export function loadSeat(): SeatCredentials | null {
  const seat = read(SEAT_KEY) as Partial<SeatCredentials> | null;
  return seat?.roomCode && seat.playerId && seat.playerToken ? (seat as SeatCredentials) : null;
}
export const saveSeat = (seat: SeatCredentials | null): void => write(SEAT_KEY, seat);

export function loadProfile(): PlayerProfile {
  const saved = read(PROFILE_KEY) as Partial<PlayerProfile> | null;
  return {
    name: typeof saved?.name === 'string' ? saved.name : '',
    avatar: AVATARS.find((a) => a === saved?.avatar) ?? AVATARS[Math.floor(Math.random() * AVATARS.length)] ?? 'elephant',
    color: PLAYER_COLORS.find((c) => c === saved?.color) ?? PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)] ?? 'red',
  };
}
export const saveProfile = (profile: PlayerProfile): void => write(PROFILE_KEY, profile);

export const loadMuted = (): boolean => read(MUTED_KEY) === true;
export const saveMuted = (muted: boolean): void => write(MUTED_KEY, muted);

/** Whose chat this player hid, in the last room where they did. */
export function loadMutedPlayers(roomCode: string): string[] {
  const saved = read(MUTED_PLAYERS_KEY) as { roomCode?: unknown; ids?: unknown } | null;
  return saved?.roomCode === roomCode && Array.isArray(saved.ids) ? saved.ids.filter((id) => typeof id === 'string') : [];
}
export const saveMutedPlayers = (roomCode: string, ids: string[]): void => write(MUTED_PLAYERS_KEY, { roomCode, ids });

let browser: string | null = null;

/** A random name for this browser, so that a room can recognise a player its host removed. */
export function browserId(): string {
  const saved = browser ?? read(BROWSER_KEY);
  if (typeof saved === 'string' && /^[0-9a-f]{32}$/.test(saved)) return (browser = saved);
  // Not randomUUID, which is missing on a page without HTTPS.
  browser = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  write(BROWSER_KEY, browser);
  return browser;
}

const session = (): Storage => sessionStorage;

/** The server's build that this tab last reloaded for. */
export function reloadedFor(): string | null {
  const build = read(RELOADED_KEY, session);
  return typeof build === 'string' ? build : null;
}

/** Reports whether it was remembered. Without that, a page could go on reloading for ever. */
export function markReloaded(buildId: string): boolean {
  write(RELOADED_KEY, buildId, session);
  return reloadedFor() === buildId;
}

/** The server does not keep chat, so it is carried over when the page reloads itself. */
export const keepChat = (roomCode: string, chat: ChatMessage[]): void => write(CHAT_KEY, { roomCode, chat }, session);

export function takeChat(roomCode: string): ChatMessage[] {
  const kept = read(CHAT_KEY, session) as { roomCode?: unknown; chat?: unknown } | null;
  write(CHAT_KEY, null, session);
  return kept?.roomCode === roomCode && Array.isArray(kept.chat) ? (kept.chat as ChatMessage[]) : [];
}

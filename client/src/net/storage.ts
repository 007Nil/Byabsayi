import { AVATARS, PLAYER_COLORS, type PlayerProfile, type SeatCredentials } from '@byabsayi/shared';

const SEAT_KEY = 'byabsayi.seat';
const PROFILE_KEY = 'byabsayi.profile';
const MUTED_KEY = 'byabsayi.muted';

/** Storage can be blocked (private modes, embedded views). The game still works, just without memory. */
function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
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

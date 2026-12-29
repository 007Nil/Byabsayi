import {
  AVATARS,
  isNameTooLong,
  MAX_NAME_LENGTH,
  MAX_NAME_UNITS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PLAYER_COLORS,
  ROOM_CODE_LENGTH,
  STARTING_CASH_OPTIONS,
  type PlayerColor,
  type PlayerProfile,
  type StartingCash,
} from '@byabsayi/shared';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AVATAR_EMOJI, PLAYER_HEX, rupees } from '../../game/theme';
import { createRoom, invitedRoom, joinRoom, resume } from '../../net/client';
import { loadProfile, loadSeat, saveProfile } from '../../net/storage';
import { useStore } from '../../store';
import { HowToPlay } from '../help/HowToPlay';
import { Button } from '../ui/Button';

const SEAT_COUNTS = Array.from({ length: MAX_PLAYERS - MIN_PLAYERS + 1 }, (_, i) => MIN_PLAYERS + i);

const NAME_TOO_LONG = `Use at most ${MAX_NAME_LENGTH} letters in your name.`;

const title = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1).replace('-', ' ');

export function Home() {
  const [invited] = useState(invitedRoom);
  const [savedSeat] = useState(loadSeat);
  const homeNotice = useStore((s) => s.homeNotice);
  const [profile, setProfile] = useState<PlayerProfile>(loadProfile);
  const [mode, setMode] = useState<'create' | 'join'>(invited ? 'join' : 'create');
  const [code, setCode] = useState(invited ?? '');
  const [startingCash, setStartingCash] = useState<StartingCash>(STARTING_CASH_OPTIONS[0]);
  const [maxPlayers, setMaxPlayers] = useState(4);
  /** Colours still free in the room we tried to join, once we know. */
  const [freeColors, setFreeColors] = useState<PlayerColor[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const errorBox = useRef<HTMLParagraphElement>(null);
  // On a phone on its side the reason would otherwise appear below the screen.
  useEffect(() => {
    errorBox.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);

  const update = (change: Partial<PlayerProfile>): void => setProfile((p) => ({ ...p, ...change }));
  const colorTaken = (color: PlayerColor): boolean => mode === 'join' && freeColors !== null && !freeColors.includes(color);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    const cleaned = { ...profile, name: profile.name.trim() };
    if (!cleaned.name) return setError('Enter your name first.');
    if (isNameTooLong(cleaned.name)) return setError(NAME_TOO_LONG);
    if (mode === 'join' && code.length !== ROOM_CODE_LENGTH) return setError(`A room code has ${ROOM_CODE_LENGTH} characters.`);
    saveProfile(cleaned);
    setError(null);
    setBusy(true);
    const result = mode === 'create' ? await createRoom(cleaned, { startingCash, maxPlayers }) : await joinRoom(cleaned, code);
    setBusy(false);
    if (result.ok) return;

    const [free] = result.freeColors ?? [];
    if (result.code === 'COLOR_TAKEN' && result.freeColors && free) {
      setFreeColors(result.freeColors);
      update({ color: free });
      setError(`${title(cleaned.color)} is taken in this room. We picked ${free} for you: join again, or choose another.`);
    } else {
      setError(result.message);
    }
  }

  return (
    <main className="jaali min-h-dvh px-4 py-3 sm:py-10">
      <div className="mx-auto max-w-md">
        <header className="relative mb-3 text-center sm:mb-5">
          <h1 className="font-display text-4xl leading-none sm:text-5xl font-extrabold text-marigold">Byabsayi</h1>
          <p className="text-soft sm:mt-1 sm:text-lg">The Indian business board game, with friends</p>
          {/* Beside the title, where it takes no height from the form. */}
          <Button className="absolute -top-2 right-0 max-w-17 px-2! text-sm sm:top-0 sm:max-w-none" onClick={() => setReading(true)}>
            How to play
          </Button>
        </header>
        {reading && <HowToPlay onClose={() => setReading(false)} />}

        {homeNotice && (
          <p role="status" className="mb-4 rounded-xl border border-marigold bg-raised p-3 font-semibold">
            {homeNotice}
          </p>
        )}

        {savedSeat && (
          <section className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-line bg-raised p-3">
            <p>
              You still have a seat in room <strong className="tracking-wider">{savedSeat.roomCode}</strong>.
            </p>
            <Button onClick={() => resume(savedSeat)}>Go back</Button>
          </section>
        )}

        <form onSubmit={(event) => void submit(event)} noValidate className="space-y-2.5 rounded-2xl bg-ground/90 p-3 sm:space-y-4 shadow-xl sm:p-6">
          <label className="block">
            <span className="font-bold">Your name</span>
            {/* Cutting the text short instead would disturb keyboards that compose letters from several keys. */}
            <span role="status" className="float-right text-sm leading-6 text-marigold">
              {isNameTooLong(profile.name.trim()) && `At most ${MAX_NAME_LENGTH} letters`}
            </span>
            <input
              value={profile.name}
              onChange={(event) => update({ name: event.target.value })}
              maxLength={MAX_NAME_UNITS}
              autoComplete="nickname"
              className="mt-1 block min-h-11 w-full rounded-lg border border-line bg-panel px-3 text-lg"
            />
          </label>

          <Choices legend="Token" className="grid-cols-8">
            {AVATARS.map((avatar) => (
              <Choice key={avatar} name="avatar" label={title(avatar)} checked={profile.avatar === avatar} onSelect={() => update({ avatar })}>
                <span aria-hidden className="text-2xl leading-none">
                  {AVATAR_EMOJI[avatar]}
                </span>
              </Choice>
            ))}
          </Choices>

          <Choices legend="Colour" className="grid-cols-8">
            {PLAYER_COLORS.map((color) => (
              <Choice
                key={color}
                name="color"
                label={title(color)}
                checked={profile.color === color}
                disabled={colorTaken(color)}
                onSelect={() => update({ color })}
              >
                <span aria-hidden className="size-6 rounded-full" style={{ background: PLAYER_HEX[color] }} />
              </Choice>
            ))}
          </Choices>

          <Choices legend="Game" className="grid-cols-2">
            {(['create', 'join'] as const).map((value) => (
              <Choice
                key={value}
                name="mode"
                checked={mode === value}
                onSelect={() => {
                  setMode(value);
                  setError(null);
                }}
              >
                {value === 'create' ? 'Create a room' : 'Join a room'}
              </Choice>
            ))}
          </Choices>

          {mode === 'join' ? (
            <label className="block">
              <span className="font-bold">Room code</span>
              <input
                value={code}
                onChange={(event) => {
                  setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, ROOM_CODE_LENGTH));
                  setFreeColors(null);
                }}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                className="mt-1 block min-h-12 w-full rounded-lg border border-line bg-panel px-3 text-center font-display text-3xl font-bold tracking-[0.3em] uppercase"
              />
            </label>
          ) : (
            <>
              <Choices legend="Starting cash" className="grid-cols-2">
                {STARTING_CASH_OPTIONS.map((cash) => (
                  <Choice key={cash} name="cash" checked={startingCash === cash} onSelect={() => setStartingCash(cash)}>
                    {rupees(cash)}
                  </Choice>
                ))}
              </Choices>
              <Choices legend="Seats" className="grid-cols-5">
                {SEAT_COUNTS.map((count) => (
                  <Choice key={count} name="seats" checked={maxPlayers === count} onSelect={() => setMaxPlayers(count)}>
                    {count}
                  </Choice>
                ))}
              </Choices>
            </>
          )}

          {error && (
            <p ref={errorBox} role="alert" className="scroll-mb-20 rounded-lg bg-chilli px-3 py-2 font-semibold text-white">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" disabled={busy} className="w-full text-lg short:sticky short:bottom-3">
            {busy ? 'Connecting…' : mode === 'create' ? 'Create room' : 'Join room'}
          </Button>
        </form>
      </div>
    </main>
  );
}

function Choices({ legend, className, children }: { legend: string; className: string; children: ReactNode }) {
  return (
    <fieldset>
      <legend className="font-bold sm:mb-1">{legend}</legend>
      <div className={`grid gap-1.5 ${className}`}>{children}</div>
    </fieldset>
  );
}

interface ChoiceProps {
  name: string;
  /** Needed when the content is only a picture. */
  label?: string;
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: ReactNode;
}

/** A real radio button, so arrow keys and screen readers work, drawn as a tile. */
function Choice({ name, label, checked, disabled = false, onSelect, children }: ChoiceProps) {
  return (
    <label
      title={label}
      className="grid min-h-11 cursor-pointer place-items-center rounded-lg border-2 border-line bg-panel font-bold has-checked:border-marigold has-checked:bg-raised has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-marigold has-disabled:cursor-not-allowed has-disabled:opacity-25"
    >
      <input type="radio" name={name} aria-label={label} checked={checked} disabled={disabled} onChange={onSelect} className="sr-only" />
      {children}
    </label>
  );
}

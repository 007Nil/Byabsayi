import { chmodSync, closeSync, fchmodSync, fsyncSync, openSync, readFileSync, renameSync, statSync, writeSync } from 'node:fs';
import { open, rename } from 'node:fs/promises';
import { z } from 'zod';
import { parseSavedRoom, type SavedRoom } from './savedState.js';
import { SingleTimer } from './timers.js';

/*
 * Keeps unfinished games in one file, so that restarting the server does not end them. The file holds
 * seat tokens and the cards still to come: whoever reads it can take over any seat. It is readable only
 * by the server's own user, and nothing from it may be served or logged.
 */

/** Raise this when a file written by the older code could no longer be understood. */
const SAVE_VERSION = 1;
const PRIVATE = 0o600;
const MAX_FILE_BYTES = 256 * 1024 * 1024;

const saveFile = z.object({ version: z.literal(SAVE_VERSION), savedAt: z.int().positive(), rooms: z.array(z.unknown()) });

const reasonOf = (error: unknown): string => (error instanceof Error ? ((error as NodeJS.ErrnoException).code ?? error.name) : 'unknown error');

/**
 * Hands every usable saved room to `restore`. Never throws: whatever is wrong with the file, the server
 * has to start. A file that cannot be used in full is moved aside, because the next save would replace it.
 * Returns whether saving to `path` is safe, which it is not while that file is still there.
 */
export function loadGames(path: string, restore: (room: SavedRoom, savedAt: number) => void): boolean {
  let text: string;
  try {
    const { size } = statSync(path);
    if (size > MAX_FILE_BYTES) {
      console.error('Saved games were ignored: the file is too large');
      return setAside(path);
    }
    text = readFileSync(path, 'utf8');
  } catch (error) {
    // Normal on the first start.
    if (reasonOf(error) === 'ENOENT') return true;
    console.error(`Saved games could not be read: ${reasonOf(error)}`);
    return setAside(path);
  }

  let refused = 0;
  let restored = 0;
  try {
    const { savedAt, rooms } = saveFile.parse(JSON.parse(text));
    for (const raw of rooms) {
      try {
        const parsed = parseSavedRoom(raw);
        if ('problem' in parsed) {
          refused += 1;
          console.error(`A saved game was refused: ${parsed.problem}`);
          continue;
        }
        // A clock that was set back must not hand out negative time.
        restore(parsed.room, Math.min(savedAt, Date.now()));
        restored += 1;
      } catch (error) {
        refused += 1;
        console.error(`A saved game could not be restored: ${reasonOf(error)}`);
      }
    }
    if (restored > 0) console.log(`Restored ${restored} saved ${restored === 1 ? 'game' : 'games'}`);
  } catch {
    // The parser's own message quotes the file.
    refused += 1;
    console.error('Saved games were ignored: the file is damaged or from another version');
  }
  return refused === 0 || setAside(path);
}

/** Renames the file, which also works for one that cannot be read. Returns whether it is out of the way. */
function setAside(path: string): boolean {
  const refused = `${path}.refused`;
  try {
    // A folder can only be there by mistake, and is not ours to move.
    if (!statSync(path).isFile()) throw new Error('not a file');
    renameSync(path, refused);
  } catch (error) {
    console.error(`The refused file could not be moved aside: ${reasonOf(error)}. It is left as it is, so games are NOT saved until this is fixed and the server restarted`);
    return false;
  }
  console.error('The refused file was kept, with .refused added to its name');
  try {
    chmodSync(refused, PRIVATE);
  } catch (error) {
    console.error(`The refused file could not be made private: ${reasonOf(error)}`);
  }
  return true;
}

/**
 * Saves some time after each change, and once more on the way out. The file is written beside the old
 * one and then renamed, so it is always whole. A save that fails is only logged and tried again later.
 */
export class GameSaver {
  readonly #path: string;
  readonly #collect: () => SavedRoom[];
  readonly #delayMs: number;
  readonly #timer = new SingleTimer();
  #writing: Promise<void> | null = null;
  #failing = false;
  #finished = false;

  constructor(path: string, collect: () => SavedRoom[], delayMs: number) {
    this.#path = path;
    this.#collect = collect;
    this.#delayMs = delayMs;
  }

  /** Something changed. Until the next save, further changes add nothing. */
  touch(): void {
    if (this.#finished || this.#timer.isSet) return;
    this.#timer.set(Date.now() + this.#delayMs, () => void this.#save());
  }

  /**
   * Saves for the last time, without letting anything else happen in between. Whatever the caller does
   * before its next pause, such as disconnecting everyone, comes after what was saved.
   */
  async finish(): Promise<void> {
    if (this.#finished) return;
    // An earlier save finishing late would replace this one.
    while (this.#writing) await this.#writing;
    this.#finished = true;
    this.#timer.clear();
    this.saveNow();
  }

  /** Saves before returning. */
  saveNow(): void {
    try {
      const temporary = this.#temporaryPath;
      const file = openSync(temporary, 'w', PRIVATE);
      try {
        // The mode above is ignored for a file left behind by a crash.
        fchmodSync(file, PRIVATE);
        const bytes = Buffer.from(this.#contents());
        for (let written = 0; written < bytes.length; ) written += writeSync(file, bytes, written);
        fsyncSync(file);
      } finally {
        closeSync(file);
      }
      renameSync(temporary, this.#path);
      this.#report(null);
    } catch (error) {
      this.#report(error);
    }
  }

  get #temporaryPath(): string {
    return `${this.#path}.tmp`;
  }

  #contents(): string {
    return JSON.stringify({ version: SAVE_VERSION, savedAt: Date.now(), rooms: this.#collect() });
  }

  /** Lets play go on while the disk is busy. */
  async #save(): Promise<void> {
    if (this.#writing) return this.touch();
    this.#writing = this.#write();
    await this.#writing;
    this.#writing = null;
  }

  async #write(): Promise<void> {
    try {
      const temporary = this.#temporaryPath;
      const contents = this.#contents();
      const file = await open(temporary, 'w', PRIVATE);
      try {
        await file.chmod(PRIVATE);
        await file.writeFile(contents);
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, this.#path);
      this.#report(null);
    } catch (error) {
      this.#report(error);
      this.touch();
    }
  }

  /** Logs the first of several failures in a row, and the end of them. */
  #report(error: unknown): void {
    if (error !== null && !this.#failing) console.error(`Games could not be saved: ${reasonOf(error)}. Play goes on, but a restart would lose them`);
    if (error === null && this.#failing) console.log('Games are being saved again');
    this.#failing = error !== null;
  }
}

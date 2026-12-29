import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The id that client/vite.config.ts writes into the page, or null for a page without one. */
export function buildIdOf(clientDir: string): string | null {
  try {
    return /<meta name="build" content="([\w-]{1,64})"/.exec(readFileSync(join(clientDir, 'index.html'), 'utf8'))?.[1] ?? null;
  } catch {
    return null;
  }
}

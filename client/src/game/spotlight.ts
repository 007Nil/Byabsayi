import type { GameState } from '@byabsayi/shared';

/** Lights the deeds nobody has bought, where a player's id would light theirs. */
export const UNSOLD = 'BANK';

/**
 * The tiles to keep lit while the rest of the board dims, or null to dim nothing. With nothing to
 * light that is null too, so the whole board can never go dim.
 */
export function litTiles(properties: GameState['properties'], spotlight: string | null): Set<number> | null {
  if (spotlight === null) return null;
  const lit = Object.entries(properties).filter(([, { ownerId }]) => (ownerId ?? UNSOLD) === spotlight);
  return lit.length > 0 ? new Set(lit.map(([tileId]) => Number(tileId))) : null;
}

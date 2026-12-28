import { BOARD_SIZE } from '@byabsayi/shared';

const SIDE = BOARD_SIZE / 4;
const LAST = SIDE + 1;
/** Corners are this many times as deep as the other tiles are wide. */
export const CORNER = 1.5;
const UNITS = 2 * CORNER + SIDE - 1;

export type Edge = 'bottom' | 'left' | 'top' | 'right';

export interface Cell {
  row: number;
  col: number;
  edge: Edge;
  corner: boolean;
}

/** Grid cell (1-based) of a tile. Start is bottom right and play runs clockwise. */
export function cellOf(tileId: number): Cell {
  const along = tileId % SIDE;
  const corner = along === 0;
  switch (Math.floor(tileId / SIDE)) {
    case 0:
      return { row: LAST, col: LAST - along, edge: 'bottom', corner };
    case 1:
      return { row: LAST - along, col: 1, edge: 'left', corner };
    case 2:
      return { row: 1, col: 1 + along, edge: 'top', corner };
    default:
      return { row: 1 + along, col: LAST, edge: 'right', corner };
  }
}

function centreOf(line: number): number {
  if (line === 1) return CORNER / 2;
  if (line === LAST) return UNITS - CORNER / 2;
  return CORNER + line - 1.5;
}

/** Centre of a tile as percentages of the board. */
export function tileCentre(tileId: number): { x: number; y: number } {
  const { row, col } = cellOf(tileId);
  return { x: (centreOf(col) / UNITS) * 100, y: (centreOf(row) / UNITS) * 100 };
}

export const GRID_TEMPLATE = `${CORNER}fr repeat(${SIDE - 1}, 1fr) ${CORNER}fr`;

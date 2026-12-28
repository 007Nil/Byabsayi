import { BOARD_SIZE } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { cellOf, tileCentre } from '../src/game/layout';

const tiles = Array.from({ length: BOARD_SIZE }, (_, id) => id);

describe('board layout', () => {
  it('gives every tile its own cell on the edge of a 10x10 grid', () => {
    const cells = tiles.map(cellOf);
    expect(new Set(cells.map(({ row, col }) => `${row},${col}`)).size).toBe(BOARD_SIZE);
    for (const { row, col } of cells) {
      expect([row, col].some((line) => line === 1 || line === 10)).toBe(true);
      expect(Math.min(row, col)).toBeGreaterThanOrEqual(1);
      expect(Math.max(row, col)).toBeLessThanOrEqual(10);
    }
  });

  it('puts Start bottom right and runs clockwise', () => {
    expect([0, 9, 18, 27].map(cellOf)).toEqual([
      { row: 10, col: 10, edge: 'bottom', corner: true },
      { row: 10, col: 1, edge: 'left', corner: true },
      { row: 1, col: 1, edge: 'top', corner: true },
      { row: 1, col: 10, edge: 'right', corner: true },
    ]);
    expect(cellOf(1)).toMatchObject({ row: 10, col: 9 });
    expect(cellOf(35)).toMatchObject({ row: 9, col: 10 });
  });

  it('places neighbouring tiles one tile apart, and one and a quarter from a corner', () => {
    const unit = 100 / 11;
    for (const id of tiles) {
      const here = tileCentre(id);
      const next = tileCentre((id + 1) % BOARD_SIZE);
      const distance = Math.hypot(next.x - here.x, next.y - here.y);
      const besideCorner = cellOf(id).corner || cellOf((id + 1) % BOARD_SIZE).corner;
      expect(distance).toBeCloseTo(besideCorner ? unit * 1.25 : unit);
    }
  });
});

import { OWNABLE_TILES } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { Game } from '../../server/test/helpers.js';
import { litTiles, UNSOLD } from '../src/game/spotlight';

const ALL = OWNABLE_TILES.map((tile) => tile.id);

describe('the lit tiles', () => {
  const { properties } = new Game().give('p0', [1, 24]).give('p1', [3]).state;

  it('are a player’s deeds, or the unsold ones', () => {
    expect(litTiles(properties, 'p0')).toEqual(new Set([1, 24]));
    expect(litTiles(properties, 'p1')).toEqual(new Set([3]));
    expect(litTiles(properties, UNSOLD)).toEqual(new Set(ALL.filter((id) => ![1, 3, 24].includes(id))));
  });

  it('are null, so that nothing dims, when there is nothing to light', () => {
    expect(litTiles(properties, null)).toBeNull();
    expect(litTiles(properties, 'p2')).toBeNull();
    expect(litTiles(properties, 'gone')).toBeNull();
    expect(litTiles(new Game().give('p0', ALL).state.properties, UNSOLD)).toBeNull();
  });
});

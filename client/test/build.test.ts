import { describe, expect, it } from 'vitest';
import { mustReload } from '../src/net/build';

describe('reloading an outdated page', () => {
  it('happens once for each new build of the server', () => {
    expect(mustReload('a', 'a', null)).toBe(false);
    expect(mustReload('a', 'b', null)).toBe(true);
    // The reload brought the old page again, from some cache.
    expect(mustReload('a', 'b', 'b')).toBe(false);
    expect(mustReload('a', 'c', 'b')).toBe(true);
  });

  it('never happens in development, where the page has no build', () => {
    expect(mustReload(null, 'b', null)).toBe(false);
  });
});

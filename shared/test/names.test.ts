import { afterEach, describe, expect, it, vi } from 'vitest';
import { isNameTooLong, MAX_NAME_LENGTH, MAX_NAME_UNITS } from '../src/index.js';

/** Each is one letter to a reader, however many characters it takes. */
const LETTERS = ['a', 'é', 'e\u0301', 'कि', 'र्म', 'লো', '🐯', '👩‍🚀', '🇮🇳'];

afterEach(() => vi.unstubAllGlobals());

describe('the length of a name', () => {
  it('is counted in visible letters', () => {
    for (const letter of LETTERS) {
      const longest = Math.min(MAX_NAME_LENGTH, Math.floor(MAX_NAME_UNITS / letter.length));
      expect(isNameTooLong(letter.repeat(longest)), letter).toBe(false);
      expect(isNameTooLong(letter.repeat(MAX_NAME_LENGTH + 1)), letter).toBe(true);
    }
    // 21 characters, but only 14 letters or fewer.
    const name = 'चन्द्रशेखर वेंकटरमणन्';
    expect(name.length).toBeGreaterThan(MAX_NAME_LENGTH);
    expect(isNameTooLong(name)).toBe(false);
  });

  it('is also limited in characters, which a few letters can use up', () => {
    const family = '👨‍👩‍👧‍👦';
    expect(isNameTooLong(family.repeat(9))).toBe(false);
    expect(isNameTooLong(family.repeat(10))).toBe(true);
    expect(isNameTooLong(`a${'\u0301'.repeat(MAX_NAME_UNITS)}`)).toBe(true);
  });

  it('comes close in browsers that cannot find letters themselves', () => {
    vi.stubGlobal('Intl', { ...Intl, Segmenter: undefined });
    expect(isNameTooLong('कि'.repeat(20))).toBe(false);
    expect(isNameTooLong('कि'.repeat(21))).toBe(true);
    expect(isNameTooLong('x'.repeat(21))).toBe(true);
  });
});

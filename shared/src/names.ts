import { MAX_NAME_LENGTH, MAX_NAME_UNITS } from './constants.js';

/**
 * Letters as a reader counts them. A vowel sign or a conjunct in an Indian script belongs to its letter,
 * and an emoji made of several characters is one.
 */
function countLetters(text: string): number {
  // Missing in browsers from before 2024, where leaving out marks and joiners comes close.
  if (typeof Intl.Segmenter !== 'function') return [...text.replace(/[\p{M}\p{Cf}]/gu, '')].length;
  return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].length;
}

/** Whether a name has too many letters, or too many characters in all however few letters they make. */
export function isNameTooLong(name: string): boolean {
  return name.length > MAX_NAME_UNITS || countLetters(name) > MAX_NAME_LENGTH;
}

/** Joiners shape letters in Indian scripts and hold some emoji together, so they are kept. */
const JOINER = '[\\u200C\\u200D]';
const WHITESPACE = '\\t\\n\\v\\f\\r\\u0085';
/**
 * Everything that draws nothing or reorders the text around it: control and format characters, fillers,
 * the blank Braille pattern, and private or broken characters. Joiners and the emoji variation selector
 * U+FE0F are the exceptions.
 */
const INVISIBLE = new RegExp(`(?!${JOINER}|\\uFE0F|[${WHITESPACE}])[\\p{Cc}\\p{Cf}\\p{Co}\\p{Cs}\\p{Default_Ignorable_Code_Point}\\u2800]`, 'gu');
/** U+FE0F does something only after a character that has an emoji form. */
const STRAY_SELECTOR = /(?<!\p{Emoji})\uFE0F/gu;
const REPEATED_JOINERS = new RegExp(`(${JOINER})${JOINER}+`, 'gu');
/** Real words in Hindi, Bengali, Tamil and Malayalam put at most three marks on a letter. */
const MAX_MARKS = 4;
const EXCESS_MARKS = new RegExp(`((?:\\p{M}${JOINER}?){${MAX_MARKS}})(?:\\p{M}${JOINER}?)+`, 'gu');
const LEADING_MARKS = new RegExp(`^(?:\\p{M}|${JOINER}|\\s)+`, 'u');
const VISIBLE = /[\p{L}\p{N}\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
const ONLY_JOINERS = new RegExp(`^(?:${JOINER}|\\s)*$`, 'u');

/** Text from a player, made safe to show to others: one line, nothing hidden, no towers of accents. */
export function cleanText(text: string): string {
  return text
    .replace(INVISIBLE, '')
    .replace(STRAY_SELECTOR, '')
    .replace(REPEATED_JOINERS, '$1')
    .replace(/[\s\u0085]+/gu, ' ')
    .normalize('NFC')
    .replace(EXCESS_MARKS, '$1')
    .replace(LEADING_MARKS, '')
    .trimEnd();
}

/** Whether cleaned text has a letter, number or emoji to recognise it by. */
export const hasVisibleCharacter = (cleaned: string): boolean => VISIBLE.test(cleaned);

/** Whether cleaned text would show nothing at all. */
export const isBlank = (cleaned: string): boolean => ONLY_JOINERS.test(cleaned);

/** Names with the same key look the same, or nearly so. */
export function nameKey(name: string): string {
  // Going through upper case first also matches letters with two lower-case forms, such as ß and ss.
  return name.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '').toUpperCase().toLowerCase();
}

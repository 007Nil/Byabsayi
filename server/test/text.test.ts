import { describe, expect, it } from 'vitest';
import { nameKey } from '../src/text.js';
import { chatSchema, joinRoomSchema } from '../src/sockets/validation.js';
import { Game } from './helpers.js';

const parse = (name: string) => joinRoomSchema.safeParse({ name, avatar: 'kite', color: 'blue', roomCode: 'ABCDE' });
const nameOf = (typed: string): string | null => parse(typed).data?.name ?? null;
const chatOf = (text: string): string | null => chatSchema.safeParse({ text }).data?.text ?? null;

describe('names', () => {
  it('keep real names in Indian scripts, and emoji, exactly as they are', () => {
    const names = [
      'Asha', "D'Souza", 'José', 'Anne-Marie 2',
      'श्रीनिवास', 'लक्ष्मी', 'कृष्णा', 'ज्ञानेश्वर', 'हर्षवर्धन', 'मुहम्मद हुसैन',
      'সৌমিত্র', 'চট্টোপাধ্যায়', 'রবীন্দ্রনাথ', 'লক্ষ্মী', 'শ্রেষ্ঠা', 'র‍্যাচেল',
      'ஸ்ரீநிவாசன்', 'கிருஷ்ணமூர்த்தி', 'லக்ஷ்மி',
      'ശ്രീലക്ഷ്മി', 'കൃഷ്ണൻകുട്ടി', 'അവന്‍', 'രാധാകൃഷ്ണൻ',
      '🐯', '👩‍🚀 Asha', '❤️', '🇮🇳', '👨‍👩‍👧‍👦', '👍🏽', '7️⃣',
    ].map((name) => name.normalize('NFC'));
    for (const name of names) expect(nameOf(name), name).toBe(name);
  });

  it('lose what cannot be seen, and extra space', () => {
    const hidden = ['\u200B', '\u2060', '\uFEFF', '\u00AD', '\u202E', '\u2066', '\u2069', '\u200E', '\u0000', '\u001B', '\u0085', '\u115F', '\u3164', '\uFFA0', '\u034F', '\u2800', '\u180E', '\uFE00', '\u{E0041}', '\uD800', '\uE000'];
    for (const character of hidden) {
      const code = character.codePointAt(0)!.toString(16);
      if (character !== '\u0085') expect(nameOf(`As${character}ha`), code).toBe('Asha');
      expect(nameOf(character.repeat(3)), code).toBeNull();
    }
    expect(nameOf('  Asha \t\n\u00A0\u3000 Rao ')).toBe('Asha Rao');
    expect(nameOf('Asha \u200B Rao')).toBe('Asha Rao');
    expect(nameOf('Asha\uFE0F')).toBe('Asha');
    expect(nameOf('Jose\u200B\u0301')).toBe('José');
  });

  it('need a letter, number or emoji', () => {
    for (const name of ['', '   ', '\u200D', '\u200C\u200D\u200C', '...', '-_-', '\u0301', '\u093E\u0902', '\uFE0F']) expect(nameOf(name), JSON.stringify(name)).toBeNull();
    expect(parse('...').error?.issues[0]?.message).toMatch(/letter, number or emoji/);
  });

  it('cannot stack marks, even around joiners', () => {
    expect(nameOf(`q${'\u0323'.repeat(15)}`)).toBe(`q${'\u0323'.repeat(4)}`);
    expect(nameOf(`q${'\u0323\u200D'.repeat(9)}x`)).toBe(`q${'\u0323\u200D'.repeat(4)}x`);
    expect(nameOf('\u0301\u0301Asha')).toBe('Asha');
  });

  it('are limited in length, but not because cleaning lengthened them', () => {
    expect(nameOf('x'.repeat(20))).toBe('x'.repeat(20));
    expect(nameOf('x'.repeat(21))).toBeNull();
    // Bengali RRA is two characters in its standard form.
    expect(nameOf('\u09DC'.repeat(20))).toBe('\u09A1\u09BC'.repeat(20));
  });

  it('are measured in visible letters, up to a number of characters', () => {
    expect(nameOf('কি'.repeat(20))).toBe('কি'.repeat(20));
    expect(nameOf('কি'.repeat(21))).toBeNull();
    expect(parse('কি'.repeat(21)).error?.issues[0]?.message).toBe('Use at most 20 characters.');
    expect(nameOf('👨‍👩‍👧‍👦'.repeat(9))).toBe('👨‍👩‍👧‍👦'.repeat(9));
    expect(nameOf('👨‍👩‍👧‍👦'.repeat(10))).toBeNull();
  });
});

describe('chat', () => {
  it('is cleaned the same way, but may be punctuation only', () => {
    expect(chatOf(' ha\u202Eha\u200B \n ok ')).toBe('haha ok');
    expect(chatOf('?!')).toBe('?!');
    expect(chatOf('নমস্কার 👩‍🚀')).toBe('নমস্কার 👩‍🚀');
    for (const text of ['\u200B', '\u200D', ' \u200C ']) expect(chatOf(text)).toBeNull();
  });
});

describe('a name already in the room', () => {
  const join = (name: string) => ({ type: 'ADD_PLAYER', playerId: 'new', name, avatar: 'kite', color: 'pink' }) as const;
  const lobbyWith = (name: string) => new Game(1, { started: false }).arrange((s) => void (s.players[0]!.name = name));

  it('is refused whatever its case, width or hidden joiners', () => {
    for (const [taken, wanted] of [['Asha', 'ASHA'], ['Asha', 'Ａｓｈａ'], ['Asha', 'As\u200Dha'], ['राम', 'रा\u200Cम'], ['1', '1\uFE0F'], ['Strauß', 'STRAUSS']] as const) {
      expect(lobbyWith(taken).rejects(join(wanted)), wanted).toBe('NAME_TAKEN');
    }
    expect(lobbyWith('Asha').do(join('Asha 2')).state.players).toHaveLength(2);
    expect(nameKey('राम')).not.toBe(nameKey('रमा'));
  });

  it('is never given to a bot, nor taken from one', () => {
    const game = lobbyWith('ＡＡＲＡＶ').do({ type: 'ADD_BOT', playerId: 'p0', botId: 'b1' });
    const bot = game.state.players[1]!;
    // The first bot name is Aarav, and these tests always pick the first that is free.
    expect(bot.name).toBe('Diya');
    expect(game.rejects(join('diya'))).toBe('NAME_TAKEN');
  });
});

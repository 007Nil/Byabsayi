import { expect, it } from 'vitest';
import { inviteLink } from '../src/game/invite';

it('invites to the path the game is served at', () => {
  expect(inviteLink('ABCDE', { origin: 'https://game.example', pathname: '/byabsayi/' })).toBe('https://game.example/byabsayi/?room=ABCDE');
  expect(inviteLink('ABCDE', { origin: 'http://localhost:3001', pathname: '/' })).toBe('http://localhost:3001/?room=ABCDE');
});

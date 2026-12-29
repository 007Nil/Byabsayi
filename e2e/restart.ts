/**
 * The server restarts in the middle of a game, with a phone and a desktop playing: both keep their
 * seats, what they own and their chat. Then it comes back with a newer client, and each page reloads
 * itself exactly once, even if it keeps getting the old page.
 */
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { CLIENT_DIR, DESKTOP, PHONE, scriptedRng, startGame } from './harness.js';

const folder = mkdtempSync(join(tmpdir(), 'byabsayi-e2e-'));
const { dice, rng } = scriptedRng('chance-14');
const game = await startGame(
  {
    rng,
    saveFile: join(folder, 'games.json'),
    durations: { decisionMs: 600_000, graceMs: 600_000, auctionMs: 600_000, moveBaseMs: 50, moveStepMs: 0, cardMs: 300 },
  },
  'restart',
);
const { state, until, shoot } = game;
const JAIPUR = 7;

const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
const player = (name: string) => state().players.find((p) => p.name === name)!;
/** Copies the built client under another build's id. */
function otherBuild(id: string): string {
  const copy = join(folder, id);
  cpSync(CLIENT_DIR, copy, { recursive: true });
  const page = join(copy, 'index.html');
  const html = readFileSync(page, 'utf8');
  const changed = html.replace(/(<meta name="build" content=")[^"]*/, `$1${id}`);
  assert.notEqual(changed, html, 'the built page has no build id');
  writeFileSync(page, changed);
  return copy;
}

try {
  const [phone, desk] = [await game.openPage(PHONE), await game.openPage(DESKTOP)];
  const loads = new Map<Page, number>([[phone, 0], [desk, 0]]);
  for (const page of loads.keys()) page.on('load', () => loads.set(page, loads.get(page)! + 1));
  const loadCounts = () => [...loads.values()];
  const bothBack = async (): Promise<void> => {
    await until('both are back in their seats', () => game.app.rooms.size === 1 && state().players.every((p) => p.connected));
    for (const page of [phone, desk]) {
      await page.getByTestId('turn').waitFor();
      await page.getByText('Connection lost').waitFor({ state: 'detached' });
    }
  };

  await phone.goto(game.url);
  await phone.getByLabel('Your name').fill('Asha');
  await phone.getByRole('radio', { name: 'Red' }).check({ force: true });
  await click(phone, 'Create room');
  const code = (await phone.getByTestId('room-code').textContent())!.trim();
  game.setCode(code);
  await desk.goto(`${game.url}/?room=${code}`);
  await desk.getByLabel('Your name').fill('Ravi');
  await desk.getByRole('radio', { name: 'Blue' }).check({ force: true });
  await click(desk, 'Join room');
  await click(phone, 'Start game');

  dice.push(3, 4);
  await click(phone, /^Roll/);
  await until('Asha can buy Jaipur', () => state().pending?.type === 'BUY_OR_AUCTION');
  await click(phone, /^Buy/);
  await until('Asha owns Jaipur', () => state().properties[JAIPUR]?.ownerId === player('Asha').id);
  await click(desk, /^Chat/);
  await desk.getByRole('textbox').fill('Good start!');
  await desk.keyboard.press('Enter');
  await desk.getByText('Good start!').waitFor();
  const before = state();

  await game.restart({}, 1_500);
  await bothBack();
  assert.deepEqual(state().players.map((p) => [p.id, p.cash, p.position]), before.players.map((p) => [p.id, p.cash, p.position]));
  assert.equal(state().properties[JAIPUR]?.ownerId, player('Asha').id);
  assert.deepEqual(loadCounts(), [1, 1], 'the same client must not reload');
  await desk.getByText('Good start!').waitFor();
  await shoot(phone, 'after-restart-phone');
  await shoot(desk, 'after-restart-desktop');

  // The game goes on where it was.
  await click(phone, 'End turn');
  await until('it is Ravi’s turn', () => state().currentPlayerId === player('Ravi').id);

  await game.restart({ clientDir: otherBuild('newer') });
  await until('both pages reloaded', () => loadCounts().every((count) => count === 2));
  await bothBack();
  assert.equal(await desk.locator('meta[name="build"]').getAttribute('content'), 'newer');
  await click(desk, /^Chat/);
  await desk.getByText('Good start!').waitFor();
  await shoot(desk, 'after-update-desktop');

  // As if a cache on the way kept serving the page they have: the server finds its own id in the comment,
  // the browser does not. They reload once and then play on with the old page.
  const stale = otherBuild('stale');
  const html = readFileSync(join(stale, 'index.html'), 'utf8');
  writeFileSync(join(stale, 'index.html'), html.replace('<meta name="build" content="stale">', '<!-- <meta name="build" content="newest"> --><meta name="build" content="newer">'));
  await game.restart({ clientDir: stale });
  await until('both pages reloaded again', () => loadCounts().every((count) => count === 3));
  await bothBack();
  await desk.waitForTimeout(2_000);
  assert.deepEqual(loadCounts(), [3, 3], 'a page went on reloading');
  assert.equal(await desk.locator('meta[name="build"]').getAttribute('content'), 'newer');

  await phone.getByTestId('turn').waitFor();
  dice.push(3, 5);
  await click(desk, /^Roll/);
  await until('Ravi moved', () => player('Ravi').position === 8);
  await phone.getByText(/Ravi rolled 3 and 5/).first().waitFor({ state: 'attached' });

  // The browser reports whatever the pages asked for while the server was down.
  assert.deepEqual(game.errors.filter((error) => !/WebSocket connection to .* failed|ERR_CONNECTION_REFUSED/.test(error)), []);
  console.log('Passed: seats, deeds and chat survive restarts, and pages update themselves once');
  await game.finish();
} catch (error) {
  await game.finish(error);
} finally {
  rmSync(folder, { recursive: true, force: true });
}

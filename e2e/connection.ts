/**
 * What the home screen does when the server ends things: a connection without a seat, a room whose
 * game never starts, a name that is taken. Also that the security headers reach the browser and work.
 */
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { DESKTOP, PHONE, startGame } from './harness.js';

const game = await startGame({ lifetimes: { lobbyMs: 8_000 }, connectionLimits: { seatlessMs: 600 } }, 'connection');
const { app, shoot } = game;

const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();

async function waitFor(what: string, condition: () => boolean): Promise<void> {
  const end = Date.now() + 10_000;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function assertQuietHome(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Create room' }).or(page.getByRole('button', { name: 'Join room' })).waitFor();
  assert.equal(await page.getByRole('alert').filter({ hasText: /\S/ }).count(), 0, 'the home screen shows an error');
  assert.equal(await page.getByText(/Connection lost|Reconnecting/).count(), 0, 'the home screen talks about the connection');
}

try {
  const [asha, ravi] = [await game.openPage(PHONE), await game.openPage(DESKTOP)];
  const response = await asha.goto(game.url);
  assert.match(response!.headers()['content-security-policy']!, /default-src 'self'/);
  await asha.getByText('If the server restarts or is updated, games in progress end.').waitFor();
  await asha.getByLabel('Your name').fill('Asha');
  await asha.getByRole('radio', { name: 'Red' }).check({ force: true });

  // Left at home, the connection is closed, and the next room is created as if nothing happened.
  await click(asha, 'Create room');
  await click(asha, 'Leave room');
  await waitFor('the idle connection is closed', () => app.connections.total === 0);
  await asha.waitForTimeout(1_000);
  assert.equal(app.connections.total, 0, 'the page reconnected with nothing to do');
  await assertQuietHome(asha);
  await shoot(asha, 'home-after-idle');
  await click(asha, 'Create room');
  const code = (await asha.getByTestId('room-code').textContent())!.trim();

  await ravi.goto(`${game.url}/?room=${code}`);
  await ravi.getByLabel('Your name').fill('ASHA');
  await ravi.getByRole('radio', { name: 'Blue' }).check({ force: true });
  await click(ravi, 'Join room');
  await ravi.getByRole('alert').filter({ hasText: 'already has that name' }).waitFor();
  await shoot(ravi, 'name-taken');
  await ravi.getByLabel('Your name').fill('...');
  await click(ravi, 'Join room');
  await ravi.getByRole('alert').filter({ hasText: 'at least one letter' }).waitFor();
  await ravi.getByLabel('Your name').fill('রবি');
  await click(ravi, 'Join room');
  await asha.getByText('রবি').waitFor();

  // The connection is closed for idling while this page is busy, so it presses Join without knowing.
  const late = await game.openPage(DESKTOP);
  await late.goto(`${game.url}/?room=${code}`);
  await late.getByLabel('Your name').fill('...');
  await late.getByRole('radio', { name: 'Green' }).check({ force: true });
  await click(late, 'Join room');
  await late.getByRole('alert').filter({ hasText: 'at least one letter' }).waitFor();
  await late.getByLabel('Your name').fill('Late');
  await late.evaluate(() => {
    for (const end = Date.now() + 1_000; Date.now() < end; );
    document.querySelector('form')!.requestSubmit();
  });
  await late.getByText('Waiting for Asha').waitFor();

  // Nobody presses Start.
  for (const page of [asha, ravi, late]) {
    await page.getByRole('status').filter({ hasText: 'did not start in time' }).waitFor();
    await assertQuietHome(page);
  }
  await shoot(asha, 'lobby-expired');
  assert.equal(app.rooms.size, 0);
  await waitFor('their connections are closed', () => app.connections.total === 0);
  await click(asha, 'Create room');
  await asha.getByTestId('room-code').waitFor();
  assert.equal(await asha.getByText('did not start in time').count(), 0);
  await click(asha, 'Leave room');
  assert.equal(await asha.getByText('did not start in time').count(), 0);
  assert.deepEqual(game.errors, []);

  // The policy is enforced, and a violation would have been among the errors above.
  const ran = await asha.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.injected = true';
    document.head.append(script);
    return 'injected' in window;
  });
  assert.equal(ran, false, 'an inline script ran');
  await waitFor('the violation is reported', () => game.errors.some((error) => error.includes('Content Security Policy')));
  console.log('Passed: idle connections, expired rooms, refused names and the content security policy');
  await game.finish();
} catch (error) {
  await game.finish(error);
}

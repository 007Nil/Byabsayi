/**
 * Plays a whole two-player game through the real interface in Chrome: one desktop window and one
 * phone, on its own server with seeded dice. Run with `npm run test:e2e`.
 *
 * The argument, `desktop` or `phone`, says who creates the room and so plays first. The dice are the
 * same either way, so running both puts each screen through both sides of the game.
 *
 * E2E_SHOTS=<folder> saves screenshots; CHROME=<path> picks the browser.
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OWNABLE_TILES, type GameState } from '@byabsayi/shared';
import { chromium, type Page } from 'playwright-core';
import { createApp } from '../server/src/app.js';
import type { PlayerIntent } from '../server/src/engine/types.js';
import { findGame, nextIntent, seededRng } from './policy.js';

const hostOn = process.argv[2] ?? 'desktop';
assert.ok(hostOn === 'desktop' || hostOn === 'phone', 'Usage: run.ts [desktop|phone]');
const shots = process.env.E2E_SHOTS && join(process.env.E2E_SHOTS, `${hostOn}-first`);
const rupees = (amount: number): string => `₹${new Intl.NumberFormat('en-IN').format(amount)}`;

async function waitUntil(what: string, condition: () => boolean | Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > end) throw new Error(`Timed out waiting until ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** A relay whose connections can be cut, to imitate a phone losing its network. */
async function startRelay(targetPort: number) {
  const open = new Set<Socket>();
  let down = false;
  const relay = createServer((client) => {
    if (down) return void client.destroy();
    const upstream = connect(targetPort, '127.0.0.1');
    for (const socket of [client, upstream]) {
      open.add(socket);
      socket.on('error', () => socket.destroy());
      socket.on('close', () => {
        open.delete(socket);
        client.destroy();
        upstream.destroy();
      });
    }
    client.pipe(upstream).pipe(client);
  });
  await new Promise<void>((resolve) => relay.listen(0, '127.0.0.1', resolve));
  const cut = (): void => {
    down = true;
    open.forEach((socket) => socket.destroy());
  };
  return {
    port: (relay.address() as AddressInfo).port,
    cut,
    restore: () => void (down = false),
    close: () => {
      cut();
      relay.close();
    },
  };
}

const NEEDED = ['BUY', 'DECLINE', 'BID', 'PASS', 'BUILD', 'MORTGAGE', 'SETTLE_DEBT', 'DECLARE_BANKRUPTCY'] as const;
const forecast = findGame(NEEDED);
console.log(`Seed ${forecast.seed}: ${forecast.actions} actions to bankruptcy`);

const app = createApp({
  corsOrigins: [],
  clientDir: fileURLToPath(new URL('../client/dist', import.meta.url)),
  rng: seededRng(forecast.seed),
  // Nothing may time out, or the game would leave its script. Only the automatic steps are short.
  durations: { decisionMs: 600_000, graceMs: 600_000, auctionMs: 600_000, moveBaseMs: 50, moveStepMs: 0, cardMs: shots ? 2_500 : 300 },
});
await new Promise<void>((resolve) => app.http.listen(0, '127.0.0.1', resolve));
const serverPort = (app.http.address() as AddressInfo).port;
const relay = await startRelay(serverPort);
const urls = { desktop: `http://127.0.0.1:${serverPort}`, phone: `http://127.0.0.1:${relay.port}` };
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });

const consoleErrors: string[] = [];
/** While the network is cut on purpose, failed connections are expected. */
let networkDown = false;

async function openPage(name: string, width: number, height: number, phone: boolean): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone, deviceScaleFactor: phone ? 2 : 1 });
  const page = await context.newPage();
  watch(page, name);
  return page;
}

/** Pages whose newest WebSocket is open and in use. */
const onWebSocket = new Set<Page>();

function watch(page: Page, name: string): void {
  page.on('websocket', (ws) => {
    onWebSocket.delete(page);
    ws.on('framereceived', () => void onWebSocket.add(page));
  });
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => consoleErrors.push(`${name}: ${error.stack ?? error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error' && !networkDown) consoleErrors.push(`${name}: ${message.text()}`);
  });
}

if (shots) mkdirSync(shots, { recursive: true });
const taken = new Set<string>();

async function shoot(name: string): Promise<void> {
  if (!shots || taken.has(name)) return;
  taken.add(name);
  // Let dialogs, cards and fonts settle.
  await desk.waitForTimeout(450);
  await Promise.all([
    desk.screenshot({ path: join(shots, `${name}-desktop.png`) }),
    phone.screenshot({ path: join(shots, `${name}-phone.png`) }),
  ]);
}

async function assertNoSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(overflow, 0, 'the page must not scroll sideways');
}

/** The main action has to be on screen as it stands, big enough to tap, with nothing on top of it. */
async function tapMain(page: Page, name: RegExp | string): Promise<void> {
  const button = page.getByRole('button', { name, exact: typeof name === 'string' }).first();
  await button.waitFor();
  const box = await button.boundingBox();
  const viewport = page.viewportSize()!;
  assert.ok(box && box.y >= 0 && box.y + box.height <= viewport.height && box.x >= 0 && box.x + box.width <= viewport.width, `${name} is off screen`);
  assert.ok(box.height >= 40, `${name} is only ${box.height}px high`);
  assert.equal(await page.evaluate(() => scrollY), 0, 'the page had to scroll');
  await button.click();
}

let desk!: Page;
let phone!: Page;
let deskId = '';
let roomCode = '';

const state = (): GameState => app.rooms.get(roomCode)!.publicState;
const pageOf = (playerId: string): Page => (playerId === deskId ? desk : phone);

/** Opens a deed the way each player would: from the board on desktop, from the drawer on the phone. */
async function useDeed(page: Page, tileId: number, control: RegExp): Promise<void> {
  if (page === desk) await page.locator(`[data-tile="${tileId}"]`).click();
  else {
    const tab = page.getByRole('button', { name: 'Deeds', exact: true });
    if ((await tab.getAttribute('aria-expanded')) !== 'true') await tab.click();
    await page.locator(`[data-deed="${tileId}"]`).click();
  }
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  const version = state().version;
  await shoot(`deed-${control.source.replace(/\W/g, '').toLowerCase()}`);
  await dialog.getByRole('button', { name: control }).click();
  await waitUntil('the server answered', () => state().version > version);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await dialog.waitFor({ state: 'detached' });
  if (page === phone) await page.getByRole('button', { name: 'Close drawer' }).click();
}

async function perform(intent: PlayerIntent): Promise<void> {
  const page = pageOf(intent.playerId);
  switch (intent.type) {
    case 'ROLL':
      return tapMain(page, /^Roll (dice|for doubles)$/);
    case 'END_TURN':
      return tapMain(page, /^(End turn|Roll again)$/);
    case 'JAIL_PAY':
      return tapMain(page, 'Pay ₹500');
    case 'JAIL_USE_CARD':
      return tapMain(page, 'Use card');
    case 'BUY':
      return tapMain(page, /^Buy for/);
    case 'DECLINE':
      return tapMain(page, 'Send to auction');
    case 'BID':
      return tapMain(page, `Bid ${rupees(intent.amount)}`);
    case 'PASS':
      return tapMain(page, 'Pass');
    case 'SETTLE_DEBT':
      return tapMain(page, /^Pay ₹/);
    case 'DECLARE_BANKRUPTCY':
      await tapMain(page, 'Declare bankruptcy');
      await shoot('bankruptcy-confirm');
      return page.getByRole('button', { name: 'Go bankrupt' }).click();
    case 'BUILD':
      return useDeed(page, intent.tileId, /^Build (house|factory|hotel)/);
    case 'SELL_BUILDING':
      return useDeed(page, intent.tileId, /^Sell building/);
    case 'MORTGAGE':
      return useDeed(page, intent.tileId, /^Mortgage/);
    case 'UNMORTGAGE':
      return useDeed(page, intent.tileId, /^Redeem/);
    default:
      throw new Error(`No control for ${intent.type}`);
  }
}

const ownersShown = (page: Page): Promise<string> =>
  page.evaluate(
    (ids) => ids.map((id) => `${id}: ${document.querySelector(`[data-tile="${id}"] [data-owner]`)?.getAttribute('data-owner') ?? null}`).join(),
    OWNABLE_TILES.map((tile) => tile.id),
  );

/** On small screens the owner's plate leaves only just enough room for the names. */
async function assertNamesClear(): Promise<void> {
  const original = phone.viewportSize()!;
  for (const [width, height] of [[375, 667], [320, 568]] as const) {
    await phone.setViewportSize({ width, height });
    await phone.waitForTimeout(200);
    const { checked, covered } = await phone.evaluate(() => {
      const covered: string[] = [];
      let checked = 0;
      for (const plate of document.querySelectorAll('[data-tile] > [data-owner]')) {
        const tile = plate.parentElement!;
        const name = [...tile.querySelectorAll('span')].find((span) => span !== plate && !plate.contains(span) && !span.children.length && span.textContent && span.checkVisibility());
        if (!name) continue;
        checked += 1;
        const text = document.createRange();
        text.selectNodeContents(name);
        const a = text.getBoundingClientRect();
        // The plate and, on a city, the band of its set.
        const strips = [...tile.children].filter((child) => (child as HTMLElement).style.background);
        for (const other of strips) {
          const b = other.getBoundingClientRect();
          const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (across > 0 && down > 0) covered.push(`${name.textContent} by ${Math.min(across, down).toFixed(2)}px`);
        }
      }
      return { checked, covered };
    });
    assert.ok(checked > 0, 'no owned tile shows a name');
    assert.deepEqual(covered, [], `names are covered at ${width}x${height}`);
  }
  await phone.setViewportSize(original);
}

/** The list of unsold deeds holds exactly those, and leads back to the player's own. */
async function checkAvailable(): Promise<void> {
  const unsold = OWNABLE_TILES.flatMap(({ id }) => (state().properties[id]!.ownerId === null ? [`${id}`] : []));
  await desk.getByRole('button', { name: `Available ${unsold.length} deeds` }).click();
  await desk.getByRole('heading', { name: `${unsold.length} of 25 left` }).waitFor();
  const listed = await desk.locator('[data-unsold]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-unsold')!));
  assert.deepEqual(listed.sort(), unsold.sort());
  assert.equal(await desk.locator('[data-deed]').count(), 0);
  await shoot('available');
  await desk.getByRole('button', { name: 'My deeds' }).click();
  await desk.getByRole('list', { name: 'My deeds' }).waitFor();
  assert.equal(await desk.locator('[data-unsold]').count(), 0);
}

/** Both screens must agree with the server about every wallet, every token and every owner. */
async function assertScreensMatch(): Promise<void> {
  const { players, properties } = state();
  const owners = OWNABLE_TILES.map(({ id }) => `${id}: ${properties[id]!.ownerId}`).join();
  for (const page of [desk, phone]) {
    for (const player of players) {
      const entry = page.getByRole('list', { name: 'Players' }).first().getByRole('button').nth(players.indexOf(player));
      const text = async (): Promise<string> => `${await entry.getAttribute('aria-label')} ${await entry.textContent()}`;
      await waitUntil(`${player.name} shows ${rupees(player.cash)}`, async () => (await text()).includes(rupees(player.cash)));
      const token = page.locator(`[data-token="${player.id}"]`);
      await waitUntil(`${player.name}'s token is on ${player.position}`, async () => (await token.getAttribute('data-at')) === `${player.position}`);
    }
    await waitUntil('every deed shows its owner', async () => (await ownersShown(page)) === owners);
  }
}

/** The first player creates the room; the second follows the invitation link. */
async function enterRoom(): Promise<void> {
  desk = await openPage('desktop', 1440, 900, false);
  phone = await openPage('phone', 375, 667, true);
  await desk.goto(urls.desktop);
  await phone.goto(urls.phone);
  await phone.getByRole('button', { name: 'Create room' }).waitFor();
  await assertNoSidewaysScroll(phone);
  const create = await phone.getByRole('button', { name: 'Create room' }).boundingBox();
  assert.ok(create && create.y + create.height <= 667, 'Create room is off screen');
  await shoot('home');

  const [host, guest] = hostOn === 'desktop' ? [desk, phone] : [phone, desk];
  await host.getByLabel('Your name').fill('Asha');
  await host.getByRole('radio', { name: 'Tiger' }).check({ force: true });
  await host.getByRole('radio', { name: 'Red' }).check({ force: true });
  await host.getByRole('button', { name: 'Create room' }).click();
  roomCode = (await host.getByTestId('room-code').textContent())!.trim();
  const hostId = state().players[0]!.id;

  // An invitation link fills in the code; a taken colour is swapped for a free one.
  await guest.goto(`${guest === desk ? urls.desktop : urls.phone}/?room=${roomCode}`);
  assert.equal(await guest.getByLabel('Room code').inputValue(), roomCode);
  await guest.getByLabel('Your name').fill('Ravi');
  await guest.getByRole('radio', { name: 'Kite' }).check({ force: true });
  await guest.getByRole('radio', { name: 'Red' }).check({ force: true });
  await guest.getByRole('button', { name: 'Join room' }).click();
  await guest.getByRole('alert').filter({ hasText: 'Red is taken' }).waitFor();
  await shoot('colour-taken');
  await guest.getByRole('radio', { name: 'Blue' }).check({ force: true });
  await guest.getByRole('button', { name: 'Join room' }).click();
  await guest.getByText('Waiting for Asha').waitFor();
  await assertNoSidewaysScroll(phone);
  await shoot('waiting-room');
  deskId = state().players.find((p) => (p.id === hostId) === (hostOn === 'desktop'))!.id;
  await host.getByRole('button', { name: 'Start game' }).click();
  await Promise.all([desk, phone].map((page) => page.getByTestId('turn').waitFor()));
}

/** Refresh, second tab and lost connection, all in the middle of the phone player's turn. */
async function checkSeatRecovery(): Promise<void> {
  const before = state();
  const phoneId = before.currentPlayerId!;
  await phone.reload();
  await phone.getByRole('heading', { name: 'Your turn' }).waitFor();
  assert.equal(state().currentPlayerId, phoneId);
  assert.equal(state().phase, before.phase);
  assert.equal(state().players.length, 2);

  const second = await phone.context().newPage();
  watch(second, 'second tab');
  await second.goto(phone.url());
  await second.getByRole('heading', { name: 'Your turn' }).waitFor();
  await phone.getByRole('heading', { name: 'Playing in another tab' }).waitFor();
  const settled = state().version;
  await phone.waitForTimeout(4_000);
  assert.equal(state().version, settled, 'two tabs kept taking the seat from each other');
  assert.ok(await phone.getByRole('heading', { name: 'Playing in another tab' }).isVisible());
  await shoot('replaced');
  await phone.getByRole('button', { name: 'Play here instead' }).click();
  await phone.getByRole('heading', { name: 'Your turn' }).waitFor();
  await second.getByRole('heading', { name: 'Playing in another tab' }).waitFor();
  await second.close();

  // Cut while connecting, the page would show nothing being lost.
  await waitUntil('the phone uses a WebSocket', () => onWebSocket.has(phone));
  await phone.waitForTimeout(200);
  networkDown = true;
  relay.cut();
  await phone.getByText('Connection lost').waitFor();
  await desk.getByText(/Away \d+s/).waitFor();
  await shoot('reconnecting');
  relay.restore();
  await phone.getByText('Connection lost').waitFor({ state: 'detached' });
  await waitUntil('the phone is back', () => state().players.every((p) => p.connected));
  networkDown = false;
  assert.equal(state().currentPlayerId, phoneId);
}

async function checkChat(): Promise<void> {
  await desk.getByRole('button', { name: 'Chat' }).click();
  await desk.getByLabel('Message', { exact: true }).fill('Namaste Ravi');
  await desk.keyboard.press('Enter');
  await phone.getByLabel('1 unread').waitFor();
  await phone.getByRole('button', { name: /Chat/ }).click();
  await phone.getByText('Namaste Ravi').waitFor();
  assert.equal(await phone.getByLabel('1 unread').count(), 0);
  await shoot('chat');
  await phone.getByRole('button', { name: 'Close drawer' }).click();
  await desk.getByRole('button', { name: 'Deeds', exact: true }).click();
}

async function playToTheEnd(): Promise<void> {
  const done = new Set<PlayerIntent['type']>();
  let checkedNames = false;
  let checkedAvailable = false;
  let recovered = false;
  for (let actions = 0; state().phase !== 'GAME_OVER'; ) {
    const now = state();
    if (now.phase === 'MOVING' || now.pending?.type === 'CARD') {
      if (now.pending?.type === 'CARD' && shots && !taken.has('card')) {
        await desk.getByRole('heading', { name: /^(Chance|Community Chest)$/ }).waitFor();
        await shoot('card');
      }
      await waitUntil('the move is over', () => state().version > now.version);
      continue;
    }
    const intent = nextIntent(now)!;
    const phonesTurn = now.currentPlayerId !== deskId;
    if (!recovered && phonesTurn && now.phase === 'MANAGE_PROPERTIES') {
      recovered = true;
      await checkSeatRecovery();
      await checkChat();
    }
    if (intent.type === 'BUY' || (intent.type === 'BID' && now.pending?.type === 'AUCTION' && now.pending.auction.highBid > 0)) {
      await pageOf(intent.playerId).getByRole('button', { name: /^(Buy for|Bid)/ }).first().waitFor();
      await shoot(intent.type === 'BUY' ? 'buying' : 'auction');
    }
    if (now.pending?.type === 'DEBT_RESOLUTION') {
      await pageOf(intent.playerId).getByRole('button', { name: 'Declare bankruptcy' }).waitFor();
      await shoot('debt');
      if (intent.type === 'MORTGAGE' && intent.playerId !== deskId && !taken.has('drawer-debt')) {
        await tapMain(phone, 'Raise cash');
        await shoot('drawer-debt');
      }
    }
    await perform(intent);
    // After doubles, one tap both ends the move and rolls again.
    const current = now.players.find((p) => p.id === now.currentPlayerId)!;
    const steps = intent.type === 'END_TURN' && now.doublesCount > 0 && !current.jail.inJail ? 2 : 1;
    await waitUntil(`${intent.type} took effect`, () => state().version >= now.version + steps);
    done.add(intent.type);
    actions += steps;
    // The turn has passed on, so nothing moves until the next tap.
    if (intent.type === 'END_TURN' && steps === 1) {
      await assertScreensMatch();
      await assertNoSidewaysScroll(phone);
      const { properties } = state();
      if (!checkedAvailable && Object.values(properties).filter((p) => p.ownerId !== null).length >= 10) {
        await checkAvailable();
        checkedAvailable = true;
      }
      if (actions > forecast.actions * 0.6) {
        await shoot('mid-game');
        if (!checkedNames) await assertNamesClear();
        checkedNames = true;
      }
    }
    assert.ok(actions <= forecast.actions, 'the game left its script');
  }
  assert.ok(checkedAvailable, 'the unsold deeds were never checked');
  assert.ok(checkedNames, 'the names on the board were never checked');
  for (const type of NEEDED) assert.ok(done.has(type), `${type} never happened`);
}

try {
  await enterRoom();
  await assertScreensMatch();
  await playToTheEnd();
  const winner = state().players.find((p) => p.id === state().winnerId)!;
  for (const page of [desk, phone]) await page.getByRole('dialog').getByRole('heading', { name: `${winner.name} wins!` }).waitFor();
  await shoot('game-over');
  await phone.getByRole('dialog').getByRole('button', { name: 'See the board' }).click();
  await desk.getByRole('dialog').getByRole('button', { name: 'See the board' }).click();
  await shoot('game-over-board');
  await phone.getByRole('button', { name: 'Back to home' }).click();
  await phone.getByRole('button', { name: 'Create room' }).waitFor();
  assert.deepEqual(consoleErrors, []);
  console.log(`Passed with the ${hostOn} going first: ${winner.name} won, with no console errors`);
} catch (error) {
  process.exitCode = 1;
  console.error(error);
  if (consoleErrors.length > 0) console.error('Console errors:', consoleErrors);
  if (shots) {
    taken.delete('failure');
    await shoot('failure').catch(() => {});
  }
} finally {
  await browser.close();
  relay.close();
  await app.close();
}

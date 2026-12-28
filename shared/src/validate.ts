import { BOARD_SIZE, JAIL_TILE_ID, START_TILE_ID } from './constants.js';
import type { CityGroup, Tile, TierCosts } from './types/board.js';
import type { Card, DeckName } from './types/cards.js';

type Raw = Record<string, unknown>;

const GROUPS: readonly CityGroup[] = ['brown', 'sky', 'pink', 'orange', 'red', 'blue'];
const TIERS = ['house', 'factory', 'hotel'] as const;
const CITIES_PER_GROUP = 3;
const EXPECTED_COUNTS: Record<string, number> = {
  CITY: GROUPS.length * CITIES_PER_GROUP,
  RAILWAY: 4,
  AIRPORT: 1,
  UTILITY: 2,
  START: 1,
  JAIL: 1,
  CLUB: 1,
  GO_TO_JAIL: 1,
};

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`Invalid game data: ${message}`);
}

const isRecord = (value: unknown): value is Raw => typeof value === 'object' && value !== null;
const isAmount = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0;
const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function checkAmounts(value: unknown, length: number, where: string): void {
  check(Array.isArray(value) && value.length === length && value.every(isAmount), `${where} needs ${length} amounts`);
  check(
    (value as number[]).every((n, i, all) => i === 0 || n > (all[i - 1] as number)),
    `${where} must increase`,
  );
}

function checkTile(raw: unknown, index: number): void {
  check(isRecord(raw), `tile ${index} is not an object`);
  const where = `tile ${index}`;
  check(raw.id === index, `${where} has id ${String(raw.id)}`);
  check(isText(raw.name), `${where} has no name`);

  switch (raw.type) {
    case 'CITY':
      check(GROUPS.includes(raw.group as CityGroup), `${where} has unknown group`);
      checkAmounts(raw.rent, 6, `${where} rent`);
      break;
    case 'RAILWAY':
      checkAmounts(raw.rent, 4, `${where} rent`);
      break;
    case 'AIRPORT':
      check(isAmount(raw.rent), `${where} has invalid rent`);
      break;
    case 'UTILITY':
      checkAmounts(raw.diceMultiplier, 2, `${where} diceMultiplier`);
      break;
    case 'TAX':
      check(isAmount(raw.amount), `${where} has invalid amount`);
      return;
    case 'START':
    case 'JAIL':
    case 'CLUB':
    case 'GO_TO_JAIL':
    case 'CHANCE':
    case 'COMMUNITY_CHEST':
      return;
    default:
      check(false, `${where} has unknown type ${String(raw.type)}`);
  }
  check(isAmount(raw.price), `${where} has invalid price`);
  check(raw.mortgageValue === raw.price / 2, `${where} mortgageValue must be half its price`);
}

/** Checks the static board JSON and returns it typed. Throws on the first problem. */
export function parseBoard(raw: unknown): Tile[] {
  check(Array.isArray(raw) && raw.length === BOARD_SIZE, `board must have ${BOARD_SIZE} tiles`);
  raw.forEach(checkTile);
  const board = raw as Tile[];

  for (const [type, expected] of Object.entries(EXPECTED_COUNTS)) {
    const actual = board.filter((tile) => tile.type === type).length;
    check(actual === expected, `expected ${expected} ${type} tiles, found ${actual}`);
  }
  for (const group of GROUPS) {
    const size = board.filter((tile) => tile.type === 'CITY' && tile.group === group).length;
    check(size === CITIES_PER_GROUP, `group ${group} must have ${CITIES_PER_GROUP} cities, found ${size}`);
  }
  check(board[START_TILE_ID]?.type === 'START', `Start must be tile ${START_TILE_ID}`);
  check(board[JAIL_TILE_ID]?.type === 'JAIL', `Jail must be tile ${JAIL_TILE_ID}`);
  return board;
}

/** Checks the building costs of every colour group and returns them typed. Throws on the first problem. */
export function parseColorGroups(raw: unknown): Record<CityGroup, TierCosts> {
  check(isRecord(raw), 'colour groups are not an object');
  for (const group of Object.keys(raw)) check(GROUPS.includes(group as CityGroup), `unknown colour group ${group}`);
  for (const group of GROUPS) {
    const costs = raw[group];
    check(isRecord(costs), `group ${group} has no building costs`);
    for (const tier of TIERS) {
      const cost = costs[tier];
      // Selling pays back half, which must stay a whole number of rupees.
      check(isAmount(cost) && cost % 2 === 0, `group ${group} needs an even ${tier} cost`);
    }
  }
  return raw as Record<CityGroup, TierCosts>;
}

function checkEffect(effect: unknown, deck: DeckName, board: Tile[], where: string): void {
  check(isRecord(effect), `${where} has no effect`);
  const isNonZeroInt = (value: unknown) => Number.isInteger(value) && value !== 0;
  switch (effect.type) {
    case 'MONEY':
    case 'MONEY_EACH_PLAYER':
      check(isNonZeroInt(effect.amount), `${where} has invalid amount`);
      break;
    case 'MOVE_TO': {
      const target = board[effect.tileId as number];
      check(target !== undefined, `${where} targets a missing tile`);
      // Moving to the tile the card was drawn on would be a zero-step move.
      check(target.type !== deck, `${where} targets its own deck's tile`);
      break;
    }
    case 'MOVE_BY':
      check(isNonZeroInt(effect.steps) && Math.abs(effect.steps as number) < BOARD_SIZE, `${where} has invalid steps`);
      break;
    case 'REPAIRS':
      check([effect.perHouse, effect.perFactory, effect.perHotel].every(isAmount), `${where} has invalid repair costs`);
      break;
    case 'GO_TO_JAIL':
    case 'JAIL_FREE':
      break;
    default:
      check(false, `${where} has unknown effect ${String(effect.type)}`);
  }
}

/** Checks one card deck's JSON and returns it typed. Throws on the first problem. */
export function parseDeck(raw: unknown, deck: DeckName, board: Tile[]): Card[] {
  check(Array.isArray(raw) && raw.length > 0, `${deck} deck is empty`);
  const ids = new Set<string>();
  for (const card of raw as unknown[]) {
    check(isRecord(card) && isText(card.id) && isText(card.text), `${deck} has a malformed card`);
    check(card.deck === deck, `card ${card.id} is in the wrong deck`);
    check(!ids.has(card.id), `duplicate card id ${card.id}`);
    ids.add(card.id);
    checkEffect(card.effect, deck, board, `card ${card.id}`);
  }
  return raw as Card[];
}

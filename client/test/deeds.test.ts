import { bankStock, buildProblem, citiesInGroup, isOwnable, BOARD, OWNABLE_TILES, raisableCash, unmortgageCost, type CityGroup, type OwnableTile } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { autoLiquidate } from '../../server/src/engine/building.js';
import { applyAction } from '../../server/src/engine/reducer.js';
import { calculateRent } from '../../server/src/engine/rent.js';
import type { EngineState } from '../../server/src/engine/types.js';
import { durations, Game, scriptedRng } from '../../server/test/helpers.js';
import { deedActions, type DeedAction } from '../src/game/availability';
import { deedHint, rentTiers } from '../src/game/deed';

const INTENTS = { build: 'BUILD', sellBuilding: 'SELL_BUILDING', mortgage: 'MORTGAGE', unmortgage: 'UNMORTGAGE' } as const satisfies Record<DeedAction, string>;
const ACTIONS = Object.keys(INTENTS) as DeedAction[];
const GROUPS: CityGroup[] = ['brown', 'sky', 'pink', 'orange', 'red', 'blue'];
const STATES = 200;

function seededRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A legal but arbitrary position: any ownership, even building, mortgages and phase. */
function randomState(seed: number): EngineState {
  const random = seededRandom(seed);
  const int = (max: number): number => Math.floor(random() * max);
  const game = new Game(3);
  game.arrange((s) => {
    for (const player of s.players) player.cash = random() < 0.4 ? int(1_500) : int(20_000);
    for (const tile of OWNABLE_TILES) {
      const owner = int(4);
      s.properties[tile.id] = { ownerId: owner < 3 ? `p${owner}` : null, buildingLevel: 0, mortgaged: owner < 3 && random() < 0.25 };
    }
    for (const group of GROUPS.filter(() => random() < 0.6)) {
      const ownerId = `p${int(3)}`;
      const level = int(6);
      const mortgages = level === 0 && random() < 0.5;
      for (const city of citiesInGroup(group)) {
        const buildingLevel = level > 0 && random() < 0.5 ? level - 1 : level;
        s.properties[city.id] = { ownerId, buildingLevel, mortgaged: mortgages && random() < 0.5 };
      }
    }
    s.currentPlayerId = `p${int(3)}`;
    const phase = random();
    if (phase < 0.55) s.phase = 'MANAGE_PROPERTIES';
    else if (phase < 0.9) {
      s.phase = 'ACTION_REQUIRED';
      const debt = { debtorId: `p${int(3)}`, creditorId: 'BANK', amount: 5_000, reason: 'TAX' } as const;
      s.pending = { type: 'DEBT_RESOLUTION', debts: [debt], resume: { kind: 'MANAGE' } };
    }
  });
  return game.state;
}

/** Levels of every set, in the order of GROUPS, that leave the bank without one or two of the tiers. */
const SHORTAGES = {
  house: [3, 3, 2, 2, 0, 1],
  factory: [4, 4, 4, 4, 3, 2],
  hotel: [5, 5, 5, 5, 4, 3],
  'house and factory': [3, 3, 3, 4, 4, 4],
};

/** Random states almost never empty the bank, so these start from one and vary who owns what, their cash and the phase. */
function shortageState(seed: number, levels: number[]): EngineState {
  const state = randomState(seed);
  const random = seededRandom(seed * 31);
  for (const [i, group] of GROUPS.entries()) {
    const ownerId = `p${Math.floor(random() * 3)}`;
    const uneven = random() < 0.3 ? 1 : 0;
    for (const [j, city] of citiesInGroup(group).entries()) {
      state.properties[city.id] = { ownerId, buildingLevel: Math.min(5, levels[i]! + (j === 0 ? uneven : 0)), mortgaged: false };
    }
  }
  return state;
}

const shortages = Object.values(SHORTAGES).flatMap((levels) => Array.from({ length: 25 }, (_, seed) => shortageState(seed + 1, levels)));
const states = [...Array.from({ length: STATES }, (_, seed) => randomState(seed + 1)), ...shortages];

describe('deed controls', () => {
  it('are enabled exactly when the server would accept the request', { timeout: 120_000 }, () => {
    const accepted = new Map<DeedAction, number>();
    for (const [index, state] of states.entries()) {
      for (const { id: playerId } of state.players) {
        for (const tile of BOARD) {
          const offered = deedActions(state, playerId, tile.id);
          for (const action of ACTIONS) {
            const result = applyAction(state, { type: INTENTS[action], playerId, tileId: tile.id }, { rng: scriptedRng(), now: 1_000_000, durations });
            const ok = result.error === undefined;
            if (ok) accepted.set(action, (accepted.get(action) ?? 0) + 1);
            if (ok !== offered.has(action)) {
              throw new Error(`State ${index}: ${playerId} ${action} ${tile.name}: server ${ok ? 'accepts' : 'refuses'}, client disagrees`);
            }
          }
        }
      }
    }
    // The comparison means nothing unless every action was legal many times.
    for (const action of ACTIONS) expect(accepted.get(action)).toBeGreaterThan(50);
  });

  it('are tested where only the bank\'s stock is in the way', () => {
    const refused = { house: 0, factory: 0, hotel: 0 };
    for (const state of shortages) {
      const { currentPlayerId, properties } = state;
      if (state.phase !== 'MANAGE_PROPERTIES') continue;
      for (const { id } of OWNABLE_TILES) {
        const problem = buildProblem(state, currentPlayerId!, id);
        if (!problem?.message.startsWith('The bank has no')) continue;
        expect(deedActions(state, currentPlayerId!, id).has('build')).toBe(false);
        const { buildingLevel } = properties[id]!;
        const tier = buildingLevel < 3 ? 'house' : buildingLevel === 3 ? 'factory' : 'hotel';
        expect(bankStock(properties)[tier]).toBe(0);
        expect(deedHint(state, currentPlayerId!, BOARD[id] as OwnableTile)).toContain('The bank has no');
        refused[tier] += 1;
      }
    }
    for (const count of Object.values(refused)) expect(count).toBeGreaterThan(5);
  });

  it('report exactly the cash that selling everything would raise', () => {
    for (const state of states) {
      for (const { id } of state.players) {
        const draft = structuredClone(state);
        const player = draft.players.find((p) => p.id === id)!;
        const before = player.cash;
        autoLiquidate({ state: draft, events: [], rng: scriptedRng(), now: 0, durations }, player, Infinity);
        expect(raisableCash(state, id)).toBe(player.cash - before);
      }
    }
  });

  it('explain themselves when building is refused', () => {
    const game = new Game(2).give('p0', [1, 3]).arrange((s) => void (s.phase = 'MANAGE_PROPERTIES'));
    const guwahati = BOARD[1] as OwnableTile;
    expect(deedHint(game.state, 'p0', guwahati)).toContain('Own all 3 cities');
    game.give('p0', [1, 3, 4]);
    expect(deedHint(game.state, 'p0', guwahati)).toBeNull();
    expect(deedHint(game.state, 'p1', guwahati)).toBeNull();
  });

  it('say what redeeming costs, when it can be done and what is missing', () => {
    // Guwahati is mortgaged for ₹300, outside a full set.
    const game = new Game(2).give('p0', [1], { mortgaged: true }).arrange((s) => void (s.phase = 'MANAGE_PROPERTIES'));
    const guwahati = BOARD[1] as OwnableTile;
    expect(deedHint(game.state, 'p0', guwahati)).toBe('You can redeem this for ₹330 now, before you end your turn.');
    expect(deedHint(game.cash('p0', 329).state, 'p0', guwahati)).toBe('You can redeem this for ₹330 now, before you end your turn. You need ₹1 more.');
    const later = 'You can redeem this for ₹330 on your own turn, after moving and before End turn.';
    expect(deedHint(game.cash('p0', 330).arrange((s) => void (s.phase = 'ROLL_DICE')).state, 'p0', guwahati)).toBe(later);
    game.arrange((s) => void Object.assign(s, { phase: 'MANAGE_PROPERTIES', currentPlayerId: 'p1' }));
    expect(deedHint(game.state, 'p0', guwahati)).toBe(later);
    expect(deedHint(game.cash('p0', 0).state, 'p0', guwahati)).toBe(`${later} You need ₹330 more.`);
  });

  it('promise redeeming exactly when the button works', () => {
    let promised = 0;
    for (const state of states) {
      for (const tile of OWNABLE_TILES) {
        const { ownerId, mortgaged } = state.properties[tile.id]!;
        if (!ownerId || !mortgaged) continue;
        const hint = deedHint(state, ownerId, tile)!;
        const canRedeem = hint.includes(' now, ') && !hint.includes(' more.');
        expect(canRedeem).toBe(deedActions(state, ownerId, tile.id).has('unmortgage'));
        expect(hint).toContain(unmortgageCost(tile.mortgageValue).toLocaleString('en-IN'));
        if (canRedeem) promised += 1;
      }
    }
    expect(promised).toBeGreaterThan(50);
  });
});

describe('rent table', () => {
  it('highlights the rent the server would charge', () => {
    const diceTotal = 7;
    for (const state of states) {
      for (const tile of BOARD.filter(isOwnable)) {
        const current = rentTiers(state, tile).filter((tier) => tier.current);
        const rent = calculateRent(state.properties, tile.id, diceTotal);
        if (rent === 0) expect(current).toEqual([]);
        else expect(current.map((tier) => tier.value * (tile.type === 'UTILITY' ? diceTotal : 1))).toEqual([rent]);
      }
    }
  });
});

import { BOARD, isOwnable, JAIL_FINE, MORTGAGE_INTEREST_PERCENT, SHORT_GAME_ROUNDS, START_SALARY, unmortgageCost } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { HOW_TO_PLAY } from '../src/game/howToPlay';
import { rupees } from '../src/game/theme';

const textOf = (title: string): string => HOW_TO_PLAY.find((section) => section.title === title)!.points.join('\n');

describe('how to play', () => {
  it('covers every part of the game, with no number missing', () => {
    expect(HOW_TO_PLAY.map((section) => section.title)).toEqual(['Winning', 'Short game', 'Your turn', 'Buying and auctions', 'Rent', 'Building', 'Mortgages', 'Trading', 'Jail']);
    for (const { title, points } of HOW_TO_PLAY) {
      expect(points.length, title).toBeGreaterThan(0);
      for (const point of points) expect(point).not.toMatch(/undefined|NaN|Infinity|₹0\b|: ,|\b0 times/);
    }
  });

  it('gives the numbers the game plays by', () => {
    expect(textOf('Your turn')).toContain(rupees(START_SALARY));
    expect(textOf('Jail')).toContain(rupees(JAIL_FINE));
    expect(textOf('Short game')).toContain(`after ${SHORT_GAME_ROUNDS} rounds`);
    const railway = BOARD.find((tile) => tile.type === 'RAILWAY')!;
    for (const rent of railway.rent) expect(textOf('Rent')).toContain(rupees(rent));
    for (const tile of BOARD) if (tile.type === 'TAX') expect(textOf('Rent')).toContain(`${tile.name} ${rupees(tile.amount)}`);
    expect(textOf('Mortgages')).toContain(`plus ${MORTGAGE_INTEREST_PERCENT}%: ${rupees(unmortgageCost(railway.mortgageValue))}`);
  });

  it('may give one rent for all railways, because they share it, as the utilities do', () => {
    const rents = (type: string) => new Set(BOARD.filter((tile) => tile.type === type).map((tile) => JSON.stringify(tile.type === 'UTILITY' ? tile.diceMultiplier : isOwnable(tile) && tile.rent)));
    expect(rents('RAILWAY').size).toBe(1);
    expect(rents('UTILITY').size).toBe(1);
  });
});

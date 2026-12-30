import {
  BOARD,
  BUILDING_POOL,
  citiesInGroup,
  COLOR_GROUPS,
  FACTORY_LEVEL,
  JAIL_FINE,
  MAX_CONSECUTIVE_DOUBLES,
  MAX_JAIL_ATTEMPTS,
  MAX_SKIPPED_TURNS,
  MIN_BID_INCREMENT,
  MORTGAGE_INTEREST_PERCENT,
  SHORT_GAME_ROUNDS,
  START_SALARY,
  unmortgageCost,
  type CityGroup,
  type OwnableTile,
  type Tile,
} from '@byabsayi/shared';
import { rupees } from './theme';

export interface RulesSection {
  title: string;
  points: string[];
}

const ofType = <Type extends Tile['type']>(type: Type) => BOARD.filter((tile): tile is Extract<Tile, { type: Type }> => tile.type === type);

/** The board's four railways share one rent table, and its two utilities another. */
const railwayRents = ofType('RAILWAY')[0]?.rent ?? [];
const [oneUtility, bothUtilities] = ofType('UTILITY')[0]?.diceMultiplier ?? [0, 0];
const airport = ofType('AIRPORT')[0];
const taxes = ofType('TAX').map((tax) => `${tax.name} ${rupees(tax.amount)}`);
const citiesPerColour = citiesInGroup('brown').length;
const groups = Object.keys(COLOR_GROUPS) as CityGroup[];
const houseCosts = groups.map((group) => COLOR_GROUPS[group].house);
const example = BOARD.find((tile): tile is OwnableTile => 'price' in tile && tile.type === 'RAILWAY');

/** The rules in short. Every number comes from the data the game itself plays by. */
export const HOW_TO_PLAY: readonly RulesSection[] = [
  {
    title: 'Winning',
    points: [
      'Buy deeds, collect rent and build. A player who cannot pay is out, and the last one left wins.',
      'To stop early, press Leave game at the top, then Ask to end the game. If everyone who is online and still in the game agrees, the richest player wins, counted as in a short game. Bots do not vote, but they can win.',
      'Play goes on while the others decide. A request lapses after about one round, or as soon as anyone wants to keep playing.',
      'Leaving on your own puts you out, and your property goes to the bank.',
    ],
  },
  {
    title: 'Short game',
    points: [
      `The host can choose a short game in the waiting room. It ends after ${SHORT_GAME_ROUNDS} rounds, and the richest player wins. If only one is left before that, they win at once.`,
      'In a round everyone still in the game has one turn. A missed turn counts, and extra rolls for doubles belong to the same turn.',
      'You are worth your cash, your deeds at their price and your buildings at what they cost. A mortgaged deed counts for its price less the cost of redeeming it. Jail-free cards count for nothing.',
      'The last turn is played to its end, with any auction or debt. Open trade offers lapse.',
      'If two are worth the same, the one with more cash is ahead, then the one with more deeds, then the one who took their turns later.',
    ],
  },
  {
    title: 'Your turn',
    points: [
      `Roll the dice and move. Passing or landing on Start earns ${rupees(START_SALARY)}.`,
      'Once you have moved you can build, trade, mortgage and redeem. Then press End turn.',
      `Doubles give you another roll, but ${MAX_CONSECUTIVE_DOUBLES} doubles in a row send you to jail.`,
      `Every decision has a time limit. If you lose your connection your seat is kept, but after missing ${MAX_SKIPPED_TURNS} turns in a row you are out.`,
      'The host can remove a player. A bot then plays on in that seat, with all they own.',
    ],
  },
  {
    title: 'Buying and auctions',
    points: [
      'Land on a deed nobody owns and you can buy it at its price, or send it to auction.',
      `Everyone can bid in an auction, you included. Each bid is at least ${rupees(MIN_BID_INCREMENT)} above the last, and a late bid adds a little time.`,
      'If nobody bids, the deed stays unsold.',
    ],
  },
  {
    title: 'Rent',
    points: [
      'Landing on someone else’s deed costs you rent, which is paid by itself. Tap any tile to see its rent.',
      `Owning all ${citiesPerColour} cities of a colour doubles their rent while they have no buildings.`,
      `Railways charge more the more of them one player has: ${railwayRents.map(rupees).join(', ')}.`,
      `Utilities charge ${oneUtility} times the dice, or ${bothUtilities} times for the owner of both.${airport ? ` The airport is always ${rupees(airport.rent)}.` : ''}`,
      `Taxes go to the bank: ${taxes.join(', ')}.`,
    ],
  },
  {
    title: 'Building',
    points: [
      `Own all ${citiesPerColour} cities of a colour, none of them mortgaged, and you can build there on your turn.`,
      `Each city goes from 1 to ${FACTORY_LEVEL - 1} houses, then a factory, then a hotel. Keep the cities of a colour within one step of each other.`,
      `A house costs ${rupees(Math.min(...houseCosts))} to ${rupees(Math.max(...houseCosts))}, depending on the colour. Selling a building pays back half.`,
      `The bank has ${BUILDING_POOL.house} houses, ${BUILDING_POOL.factory} factories and ${BUILDING_POOL.hotel} hotels for everyone.`,
    ],
  },
  {
    title: 'Mortgages',
    points: [
      'Short of cash? Open Deeds, tap a deed, then Mortgage. The bank pays you half its price, and it earns no rent until you redeem it.',
      'Sell every building of the colour first.',
      `Redeeming costs what the bank paid you plus ${MORTGAGE_INTEREST_PERCENT}%${example ? `: ${rupees(unmortgageCost(example.mortgageValue))} for a deed mortgaged for ${rupees(example.mortgageValue)}` : ''}. You can do it on your own turn, after moving and before End turn.`,
      'If you owe more than you have, sell buildings or mortgage deeds to raise it. If that is not enough you are bankrupt, and all you own goes to whoever you owe.',
    ],
  },
  {
    title: 'Trading',
    points: [
      'On your turn, after moving, you can offer anyone a trade of cash, deeds and jail-free cards. Others can make you offers then too.',
      'An offer ends with the turn. Cities of a colour with buildings cannot be traded.',
    ],
  },
  {
    title: 'Jail',
    points: [
      `To get out, roll doubles, pay ${rupees(JAIL_FINE)} or use a jail-free card.`,
      `After ${MAX_JAIL_ATTEMPTS} tries without doubles you have to pay. You still collect rent while in jail.`,
      'Landing on Jail by an ordinary move is only a visit.',
    ],
  },
];

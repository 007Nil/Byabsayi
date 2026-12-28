import type { Avatar, CityGroup, PlayerColor } from '@byabsayi/shared';

export const GROUP_COLORS: Record<CityGroup, string> = {
  brown: '#8b5a3c',
  sky: '#5ab6dd',
  pink: '#d4528c',
  orange: '#ec8427',
  red: '#cf3a30',
  blue: '#2d4fa1',
};

export const PLAYER_HEX: Record<PlayerColor, string> = {
  red: '#e5484d',
  blue: '#3f7fe8',
  green: '#2aa35f',
  yellow: '#eec02f',
  purple: '#9263d8',
  orange: '#ef7f2c',
  teal: '#16a5a5',
  pink: '#ea6cad',
};

export const AVATAR_EMOJI: Record<Avatar, string> = {
  elephant: '🐘',
  tiger: '🐯',
  peacock: '🦚',
  autorickshaw: '🛺',
  lotus: '🪷',
  kite: '🪁',
  'cricket-bat': '🏏',
  'steam-engine': '🚂',
};

/** Names short enough for a phone-sized tile. */
export const SHORT_NAMES: Record<number, string> = {
  1: 'GUW', 3: 'BBSR', 4: 'PAT', 5: 'North', 7: 'JAI', 8: 'IND', 10: 'LKO', 12: 'CHD', 13: 'KOC', 14: 'East',
  16: 'SUR', 17: 'AMD', 19: 'PUNE', 21: 'HYD', 22: 'South', 23: 'GOA', 25: 'KOL', 26: 'CHE', 28: 'BLR', 31: 'West',
  32: 'DEL', 35: 'MUM',
};

const indianDigits = new Intl.NumberFormat('en-IN');
export const rupees = (amount: number): string => `₹${indianDigits.format(amount)}`;

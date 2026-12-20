// Card and hand naming for the World Poker Club protocol, where a card is an
// index 0-51: rank = index % 13 (0 is a two, 12 an ace), suit = floor(index / 13).

const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const RANK_NAMES = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace'];
const RANKS_PER_SUIT = RANKS.length;
// Hand history notation: one character per rank ("T" for ten) and a suit letter.
const RANK_CODES = '23456789TJQKA';

// The captured traffic confirms the rank and suit arithmetic (pairs and flushes
// line up) but never names the suits, so this order is an assumption. If the
// suits look swapped against the game table, reorder this one list.
const SUITS = [
  { symbol: '♣', code: 'c', name: 'clubs', isRed: false },
  { symbol: '♦', code: 'd', name: 'diamonds', isRed: true },
  { symbol: '♥', code: 'h', name: 'hearts', isRed: true },
  { symbol: '♠', code: 's', name: 'spades', isRed: false },
];

// Indexes 0-6 are confirmed by captured hands; the rest follow the standard ranking.
const HAND_TYPES = [
  'High card',
  'Pair',
  'Two pair',
  'Three of a kind',
  'Straight',
  'Flush',
  'Full house',
  'Four of a kind',
  'Straight flush',
  'Royal flush',
];

/**
 * @param {number} index card index 0-51
 * @returns {{ label: string, name: string, isRed: boolean }}
 */
export function describeCard(index) {
  const rank = index % RANKS_PER_SUIT;
  const suit = SUITS[Math.floor(index / RANKS_PER_SUIT)];
  if (!suit || !Number.isInteger(index) || index < 0) return { label: '?', name: 'Unknown card', isRed: false };
  return { label: `${RANKS[rank]}${suit.symbol}`, name: `${RANK_NAMES[rank]} of ${suit.name}`, isRed: suit.isRed };
}

/**
 * @param {number} index card index 0-51
 * @returns {string} the card in hand history notation, such as "Ah" or "Td"
 */
export function cardCode(index) {
  const suit = SUITS[Math.floor(index / RANKS_PER_SUIT)];
  if (!suit || !Number.isInteger(index) || index < 0) return '??';
  return `${RANK_CODES[index % RANKS_PER_SUIT]}${suit.code}`;
}

/** @param {number | null} type */
export function handTypeName(type) {
  return HAND_TYPES[type] ?? null;
}

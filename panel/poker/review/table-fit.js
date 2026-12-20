// Does the game solved in GTOpen fit the table being played? The review is only as
// good as that fit, so the panel says what the table looks like and what to build.

// The same margins GTOpen uses for its own note on stack depth.
const TOO_SHALLOW = 0.7;
const TOO_DEEP = 1.5;
const ROUND_TO_BB = 5;

const median = (numbers) => {
  const sorted = [...numbers].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const mostCommon = (values) => {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];
};

// The stack in play for the player in one hand, in big blinds, or null when it cannot be told.
function stackInPlay(hand, isHero) {
  const heroId = hand.playerIds.find(isHero);
  const mine = hand.startStacks[heroId];
  const others = hand.playerIds.filter((playerId) => playerId !== heroId).map((playerId) => hand.startStacks[playerId]);
  if (!hand.smallBlind || mine === undefined || others.length === 0 || others.includes(undefined)) return null;
  return Math.min(mine, Math.max(...others)) / (hand.smallBlind * 2);
}

/**
 * What the table looks like over the hands the player was dealt into.
 * @param {object[]} hands hands from the poker tracker
 * @param {(playerId: string) => boolean} isHero
 * @returns {{ players: number, stack: number } | null} the usual number of players and the usual stack in
 *   play in big blinds; null before a hand says either
 */
export function tableProfile(hands, isHero) {
  const played = hands.filter((hand) => hand.finished && hand.heroCards);
  const stacks = played.map((hand) => stackInPlay(hand, isHero)).filter((stack) => stack !== null);
  if (stacks.length === 0) return null;
  return { players: mostCommon(played.map((hand) => hand.playerIds.length)), stack: median(stacks) };
}

/**
 * @param {{ players: number, stack: number }} table from `tableProfile`
 * @param {{ seats: number, stack: number } | null} game the game open in GTOpen, when a review has read it
 * @returns {string} one or two sentences for the review panel
 */
export function describeFit(table, game) {
  const stack = Math.max(ROUND_TO_BB, Math.round(table.stack / ROUND_TO_BB) * ROUND_TO_BB);
  const seen = `Your table: ${table.players} players, about ${stack} bb in play.`;
  const toBuild = `a ${table.players}-seat game at about ${stack} bb`;
  if (!game) return `${seen} In GTOpen’s Preflop Lab, solve ${toBuild} to review against.`;

  const solved = `GTOpen’s game: ${game.seats} seats at ${Math.round(game.stack)} bb.`;
  if (game.seats < table.players) return `${seen} ${solved} It has too few seats: solve ${toBuild}.`;
  const isFarInDepth = table.stack < game.stack * TOO_SHALLOW || table.stack > game.stack * TOO_DEEP;
  if (isFarInDepth) return `${seen} ${solved} The depth is far off: solve ${toBuild}, or save one and tick Match stack depth.`;
  if (game.seats > table.players) return `${seen} ${solved} It fits in depth; a ${table.players}-seat game would fit the table better.`;
  return `${seen} ${solved} It fits.`;
}

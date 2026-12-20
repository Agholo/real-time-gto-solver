// Matching a hand to a solved game of its own stack depth.
//
// GTOpen answers from the one game open in its Preflop Lab, solved at one stack
// depth. Its saved games can cover other depths, but a saved game only shows its
// settings once it is opened, and opening one takes the place of the game that is
// open. So before the first one is opened here, the open game is saved under a name
// of its own: nothing the player had open is lost, and it stays one of the choices.

/** The name the game that was open is kept under, in GTOpen's saved preflop games. */
export const KEPT_GAME = 'WS Inspector open game';

/**
 * @typedef {{ name: string, config: object, iteration: number }} SolvedGame
 */

/**
 * The stack in play for the player, in big blinds: their own, or the largest of the others when that is
 * smaller, since chips nobody can call do not change how the hand should be played.
 * @param {object} hand the hand as GTOpen's reader returns it
 */
export function effectiveStack(hand) {
  const others = hand.seats.filter((_, seat) => seat !== hand.hero).map((seat) => seat.stack);
  return Math.min(hand.seats[hand.hero].stack, Math.max(...others));
}

/**
 * The game whose stack is closest to `stack`, as a ratio: 150 bb is as far from 100 as from 225. Only
 * games with a seat for every player of the hand are considered; the first of two equally close wins.
 * @param {SolvedGame[]} games
 * @param {number} stack big blinds
 * @param {number} players how many players the hand had
 * @returns {SolvedGame | null}
 */
export function closestGame(games, stack, players) {
  const distance = (game) => Math.abs(Math.log(game.config.stack / stack));
  let closest = null;
  for (const game of games) {
    if (game.config.positions.length < players) continue;
    if (!closest || distance(game) < distance(closest)) closest = game;
  }
  return closest;
}

/**
 * @param {ReturnType<import('./gtopen-client.js').createGtopenClient>} client
 */
export function createGameLibrary(client) {
  /** @type {Map<string, SolvedGame>} */
  const games = new Map();
  let openName = null;

  const isKnownAsOpen = (open) => {
    const known = games.get(openName);
    return Boolean(known) && known.iteration === open.iteration && JSON.stringify(known.config) === JSON.stringify(open.config);
  };

  return {
    /**
     * The solved games to choose from: the one open in the Preflop Lab, first, and every saved one.
     * @param {{ config: object, iteration: number }} open the game open in GTOpen right now
     * @returns {Promise<SolvedGame[]>}
     */
    async read(open) {
      // Also true after the player opened or solved something in GTOpen since the last review.
      if (!isKnownAsOpen(open)) {
        await client.saveOpenGame(KEPT_GAME);
        games.set(KEPT_GAME, { name: KEPT_GAME, config: open.config, iteration: open.iteration });
        openName = KEPT_GAME;
      }
      const names = await client.savedGames();
      for (const name of names) {
        if (games.has(name)) continue;
        const { config, iteration } = await client.openSavedGame(name);
        openName = name;
        games.set(name, { name, config, iteration });
      }
      for (const name of games.keys()) {
        if (name !== KEPT_GAME && !names.includes(name)) games.delete(name);
      }
      // A game saved before it was solved has no answers to give.
      return [...games.values()].filter((game) => game.iteration > 0);
    },
    /**
     * Opens the game in GTOpen unless it is the one open already.
     * @param {SolvedGame} game
     * @returns {Promise<object>} its settings
     */
    async use(game) {
      if (openName !== game.name) {
        await client.openSavedGame(game.name);
        openName = game.name;
      }
      return game.config;
    },
  };
}

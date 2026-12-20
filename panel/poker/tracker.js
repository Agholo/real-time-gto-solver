// Rebuilds poker hands from the table events of the World Poker Club protocol
// (crazypanda.games): JSON messages named game_started, game_move_finished, ...
//
// It only keeps what the game table itself shows a player: their own cards, the
// board, everyone's actions, cards shown at showdown, pots and winners. The
// `cards_info` field of game_end, which rates every hand including folded
// ones, is deliberately not read.

const MOVE_KIND = { 1: 'fold', 2: 'check', 4: 'call', 8: 'raise', 16: 'show', 32: 'muck' };
const FIRST_ROUND = 1;

const sum = (values) => values.reduce((total, value) => total + value, 0);

/** Player ids are "<user id>_<session>"; the user id stays the same when a player rejoins. */
export const userKeyOf = (playerId) => playerId.split('_')[0];

export function createPokerTracker() {
  // user key -> display name. Kept by user, not by the id of one sitting: a player who leaves and comes
  // back gets a new id, and a name learned late should show on the hands played before it.
  const names = new Map();
  /** player id -> chips in front of a seated player, as of the latest message */
  const tableStacks = new Map();
  // The users at the table right now: everybody the table listed, dealt in or saw act, less those who left.
  const seated = new Set();
  let hands = [];
  let current = null;
  let heroPrefix = null;
  let lastTurn = null;
  let identityVersion = 0;

  function setHero(playerId) {
    const prefix = userKeyOf(playerId);
    if (prefix === heroPrefix) return;
    heroPrefix = prefix;
    identityVersion += 1;
  }

  function addPlayer(client) {
    if (typeof client?.id !== 'string') return;
    rememberName(userKeyOf(client.id), client.user?.name);
    setStack(client.id, client.cash);
    seated.add(userKeyOf(client.id));
    identityVersion += 1;
  }

  // Returns whether this told us something new.
  function rememberName(userKey, name) {
    if (typeof name !== 'string' || name === '' || names.get(userKey) === name) return false;
    names.set(userKey, name);
    identityVersion += 1;
    return true;
  }

  // Somebody writing in the chat is named there too, which helps when the table introduced them before
  // recording began. A chat user's id is the user part of a player id.
  function rememberChatter(user) {
    return user?.id !== undefined && rememberName(String(user.id), user.name);
  }

  function setStack(playerId, chips) {
    if (typeof playerId !== 'string' || typeof chips !== 'number') return;
    tableStacks.set(playerId, chips);
    seated.add(userKeyOf(playerId));
  }

  // Runs for every table message, so stacks stay current even between tracked hands.
  // Returns whether the message is one that carries stacks.
  function trackStacks(message) {
    switch (message.name) {
      case 'game_start_move':
      case 'game_move_finished':
        setStack(message.id, message.cash);
        return true;
      case 'game_cash_set':
        setStack(message.client, message.value);
        return true;
      case 'game_round_finished':
        setStack(message.return_pot?.id, message.return_pot?.cash);
        return true;
      case 'game_end':
        for (const win of message.wins ?? []) win.winners.forEach((winner) => setStack(winner.id, winner.cash));
        return true;
      case 'table_user_left':
        if (typeof message.client === 'string') seated.delete(userKeyOf(message.client));
        return tableStacks.delete(message.client);
      default:
        return false;
    }
  }

  const isHero = (playerId) => heroPrefix !== null && userKeyOf(playerId) === heroPrefix;

  // What each player sat with when the cards were dealt. The player's own stack is sent with the deal.
  function stacksAtDeal(message) {
    const playerIds = message.players ?? [];
    setStack(playerIds.find(isHero), message.cash);
    const known = playerIds.filter((playerId) => tableStacks.has(playerId));
    return Object.fromEntries(known.map((playerId) => [playerId, tableStacks.get(playerId)]));
  }

  function startHand(message, at) {
    for (const playerId of message.players ?? []) seated.add(userKeyOf(playerId));
    current = {
      id: message.match_id,
      number: hands.length + 1,
      startedAt: at,
      smallBlind: message.sb_value ?? null,
      playerIds: message.players ?? [],
      // An empty list is no hand: without cards the player is only watching.
      heroCards: message.my_cards?.length ? message.my_cards : null,
      heroStackStart: message.cash ?? null,
      heroHandType: message.my_hand?.type ?? null,
      board: [],
      streets: [{ round: FIRST_ROUND, cards: [], actions: [] }],
      pot: 0,
      // Stack when the hand began, and after the player's latest move in it.
      startStacks: stacksAtDeal(message),
      stacks: {},
      shown: {},
      winners: [],
      allFolded: false,
      finished: false,
    };
    hands.push(current);
  }

  function addMove(message) {
    const street = current.streets.at(-1);
    const kind = moveKind(message, street);
    const previous = street.actions.at(-1);
    // The server repeats a muck once the showdown timer runs out.
    if (previous && previous.playerId === message.id && previous.kind === kind && kind === 'muck') return;
    street.actions.push({
      playerId: message.id,
      kind,
      amount: message.add_coins ?? 0,
      total: message.total_coins ?? 0,
      isAllIn: message.cash === 0,
      isAuto: message.reason !== undefined,
      // The extra blind a player posts when joining mid-orbit, on top of the regular two.
      isExtraBlind: Boolean(message.force_blind),
    });
    // A first move states the starting stack exactly, so it overrides the one carried over from the table.
    if (current.stacks[message.id] === undefined) {
      current.startStacks[message.id] = message.cash + (message.add_coins ?? 0);
    }
    current.stacks[message.id] = message.cash;
  }

  function moveKind(message, street) {
    if (message.blind || message.force_blind) return 'blind';
    const kind = MOVE_KIND[message.type] ?? 'other';
    if (kind !== 'raise') return kind;
    return street.actions.some((action) => action.amount > 0) ? 'raise' : 'bet';
  }

  function finishRound(message) {
    current.pot = message.pot_info ? sum(message.pot_info.map((pot) => pot.cash)) : sum(message.pots ?? []);
    const returned = message.return_pot;
    if (returned) current.stacks[returned.id] = returned.cash;
  }

  function startRound(message) {
    const cards = message.table_cards ?? [];
    current.streets.push({ round: message.round, cards, actions: [] });
    current.board.push(...cards);
    current.heroHandType = message.my_hand?.type ?? current.heroHandType;
  }

  function endHand(message) {
    current.winners = (message.wins ?? []).flatMap((win) =>
      win.winners.map((winner) => {
        current.stacks[winner.id] = winner.cash;
        return {
          playerId: winner.id,
          // each_value is one winner's share, so a split pot lists the same amount per winner.
          amount: win.each_value,
          isSplit: win.winners.length > 1,
          handType: winner.hand?.type ?? null,
          handCards: winner.hand?.cards ?? [],
        };
      }),
    );
    current.allFolded = Boolean(message.all_folded);
    current.finished = true;
    current = null;
  }

  // Events for a hand that was already running when capture began are skipped.
  const handEvents = {
    game_move_finished: addMove,
    game_round_finished: finishRound,
    game_round_started: startRound,
    game_show_player_cards: (message) => {
      current.shown[message.id] = message.cards;
    },
    // Sent when a hand stops early; it carries the whole board.
    game_muck_round_finished: (message) => {
      const cards = message.table_cards ?? [];
      if (cards.length > current.board.length) current.board = cards;
    },
    game_end: endHand,
  };

  const tableEvents = {
    room_table_entered: (message) => {
      // Sitting down at a table, this one or another after a switch: the list it sends is who is here now.
      seated.clear();
      tableStacks.clear();
      (message.table?.clients ?? []).forEach(addPlayer);
      (message.chat_messages ?? []).forEach((chat) => rememberChatter(chat.user));
    },
    table_user_entered: (message) => addPlayer(message.client),
    game_started: startHand,
    game_start_move: (message) => {
      lastTurn = { playerId: message.id, token: message.T };
    },
  };

  function applyReceived(message, at) {
    const stacksChanged = trackStacks(message);
    // The login reply has no name and describes the signed-in player.
    if (message.name === undefined && typeof message.client?.id === 'string' && message.client.user) {
      setHero(message.client.id);
      return true;
    }
    // The chat is busy; it only matters to the views when it names somebody new.
    if (message.name === 'chat_message') return rememberChatter(message.msg?.user) || stacksChanged;
    if (Object.hasOwn(tableEvents, message.name)) {
      tableEvents[message.name](message, at);
      return true;
    }
    if (current && Object.hasOwn(handEvents, message.name)) {
      handEvents[message.name](message);
      return true;
    }
    return stacksChanged;
  }

  // A move the player sends echoes the token of the turn it answers.
  function applySent(message) {
    const isMove = typeof message.T === 'number' && 'type' in message;
    if (!isMove || lastTurn?.token !== message.T) return false;
    setHero(lastTurn.playerId);
    return true;
  }

  /** @returns {{ status: 'watching' | 'playing' | 'unknown' | 'won' | 'lost' | 'even', net: number | null }} */
  function resultOf(hand) {
    if (!hand.heroCards) return { status: 'watching', net: null };
    if (!hand.finished) return { status: 'playing', net: null };
    const heroId = hand.playerIds.find(isHero);
    if (!heroId) return { status: 'unknown', net: null };
    const net = (hand.stacks[heroId] ?? hand.heroStackStart) - hand.heroStackStart;
    if (hand.winners.some((winner) => winner.playerId === heroId)) return { status: 'won', net };
    return { status: net < 0 ? 'lost' : 'even', net };
  }

  function getSummary() {
    const summary = { handsSeen: hands.length, handsPlayed: 0, handsWon: 0, net: 0, biggestPot: 0, series: [] };
    for (const hand of hands) {
      summary.biggestPot = Math.max(summary.biggestPot, hand.pot);
      const result = resultOf(hand);
      if (result.net === null) continue;
      summary.handsPlayed += 1;
      summary.handsWon += result.status === 'won' ? 1 : 0;
      summary.net += result.net;
      summary.series.push({ handNumber: hand.number, delta: result.net, total: summary.net });
    }
    return summary;
  }

  return {
    /**
     * @param {object} message JSON content of a frame
     * @param {{ direction: string, at: number }} frame
     * @returns {boolean} whether anything the views show has changed
     */
    apply(message, { direction, at }) {
      return direction === 'sent' ? applySent(message) : applyReceived(message, at);
    },
    clear() {
      hands = [];
      current = null;
    },
    /** The finished hands and who played them, as plain data to keep for later. */
    snapshot: () => ({ hands: hands.filter((hand) => hand.finished), players: [...names], heroPrefix }),
    /** Takes the place of whatever the tracker holds with what `snapshot` returned earlier. */
    restore(saved) {
      hands = saved.hands;
      current = null;
      names.clear();
      // A session saved earlier listed names by player id; the user part of it is the same key.
      saved.players.forEach(([playerId, name]) => rememberName(userKeyOf(playerId), name));
      tableStacks.clear();
      // A session put away has no table any more; the players of its last hand stand for it.
      seated.clear();
      for (const playerId of hands.at(-1)?.playerIds ?? []) seated.add(userKeyOf(playerId));
      heroPrefix = saved.heroPrefix;
      identityVersion += 1;
    },
    getHands: () => hands,
    getSummary,
    resultOf,
    isHero,
    playerName: (playerId) => names.get(userKeyOf(playerId)) ?? null,
    /** Whether the player is at the table now (for a saved session: was in its last hand). */
    isSeated: (playerId) => seated.has(userKeyOf(playerId)),
    /** Chips in front of a seated player right now, or null once they have left or if never seen. */
    stackOf: (playerId) => tableStacks.get(playerId) ?? null,
    /** Changes when names or the player's own identity change, so cached rows can be redrawn. */
    getIdentityVersion: () => identityVersion,
  };
}

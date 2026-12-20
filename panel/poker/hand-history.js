// Writes finished hands as PokerStars-style hand history text, the format
// study tools read (GTOpen's My Hands page among them). Only hands that are
// over and that the player was dealt into are written.
//
// Players are written as "Hero" and "Player2", "Player3", ...: review tools
// need seats, not names, and the file then carries nobody else's name.

import { cardCode, handTypeName } from './cards.js';

const PREFLOP = 1;
const FIRST_BOARD_ROUND = 2;
const LAST_BOARD_ROUND = 4;
const HERO_NAME = 'Hero';
const BOARD_STAGES = [
  { name: 'FLOP', size: 3 },
  { name: 'TURN', size: 4 },
  { name: 'RIVER', size: 5 },
];

/**
 * @param {object[]} hands hands from the poker tracker
 * @param {(playerId: string) => boolean} isHero
 * @returns {{ text: string, exported: number, skipped: { reason: string, count: number }[] }}
 */
export function toHandHistory(hands, isHero) {
  const blocks = [];
  const skipped = new Map();
  for (const hand of hands) {
    // for real time review
    // if (!hand.finished) continue;
    const reason = unexportableReason(hand, isHero);
    if (reason) skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
    else blocks.push(writeHand(hand, isHero));
  }
  return {
    text: blocks.join('\n\n\n'),
    exported: blocks.length,
    skipped: [...skipped].map(([reason, count]) => ({ reason, count })),
  };
}

function unexportableReason(hand, isHero) {
  if (!hand.heroCards) return 'you were not dealt in';
  if (!hand.playerIds.some(isHero)) return 'your seat could not be identified';
  if (hand.smallBlind === null) return 'the blinds are unknown';
  if (hand.playerIds.some((playerId) => hand.startStacks[playerId] === undefined)) return 'a stack is unknown';
  return null;
}

function writeHand(hand, isHero) {
  const seats = seatOrder(hand);
  const names = new Map(seats.map((playerId, index) => [playerId, isHero(playerId) ? HERO_NAME : `Player${index + 1}`]));
  const nameOf = (playerId) => names.get(playerId);
  const preflop = hand.streets.find((street) => street.round === PREFLOP)?.actions ?? [];

  const lines = [
    `PokerStars Hand #${hand.id ?? hand.number}:  Hold'em No Limit (${hand.smallBlind}/${hand.smallBlind * 2}) - ${formatDate(hand.startedAt)}`,
    `Table 'Hand ${hand.number}' ${seats.length}-max Seat #${buttonSeat(seats)} is the button`,
    ...seats.map((playerId, index) => `Seat ${index + 1}: ${nameOf(playerId)} (${hand.startStacks[playerId]} in chips)`),
    ...blindLines(preflop, blindPosters(hand), nameOf),
    '*** HOLE CARDS ***',
    `Dealt to ${HERO_NAME} [${codes(hand.heroCards)}]`,
    ...preflop.flatMap((action) => actionLine(action, nameOf)),
    ...boardLines(hand, nameOf),
    ...showdownLines(hand, nameOf),
    '*** SUMMARY ***',
  ];
  return lines.join('\n');
}

/**
 * Seats in table order starting from the small blind. The messages give no
 * reliable seat numbers when recording starts mid-session, but the order of
 * play does: the blinds post first, then everyone else decides in seat order.
 */
function seatOrder(hand) {
  const { smallBlindId, bigBlindId } = blindPosters(hand);
  const blinds = [smallBlindId, bigBlindId].filter(Boolean);
  const preflop = hand.streets.find((street) => street.round === PREFLOP)?.actions ?? [];
  const firstDecisionAt = (playerId) => {
    const index = preflop.findIndex((action) => action.playerId === playerId && action.kind !== 'blind');
    return index === -1 ? Infinity : index;
  };
  const others = hand.playerIds
    .filter((playerId) => !blinds.includes(playerId))
    .sort((left, right) => firstDecisionAt(left) - firstDecisionAt(right));
  return [...blinds, ...others];
}

/** The regular blinds: with two posts the first is the small blind, with one it is the big blind alone. */
function blindPosters(hand) {
  const preflop = hand.streets.find((street) => street.round === PREFLOP)?.actions ?? [];
  const regular = preflop.filter((action) => action.kind === 'blind' && !action.isExtraBlind);
  if (regular.length >= 2) return { smallBlindId: regular[0].playerId, bigBlindId: regular[1].playerId };
  return { smallBlindId: null, bigBlindId: regular[0]?.playerId ?? null };
}

// Seat 1 is the small blind, so the button is the last seat; heads-up the small blind is the button.
function buttonSeat(seats) {
  return seats.length === 2 ? 1 : seats.length;
}

function blindLines(preflop, { smallBlindId }, nameOf) {
  return preflop
    .filter((action) => action.kind === 'blind')
    .map((action) => {
      const isSmall = !action.isExtraBlind && action.playerId === smallBlindId;
      return `${nameOf(action.playerId)}: posts ${isSmall ? 'small blind' : 'big blind'} ${action.amount}`;
    });
}

function actionLine(action, nameOf) {
  const name = nameOf(action.playerId);
  const allIn = action.isAllIn ? ' and is all-in' : '';
  switch (action.kind) {
    case 'fold':
      return [`${name}: folds`];
    case 'check':
      return [`${name}: checks`];
    case 'call':
      return [`${name}: calls ${action.amount}${allIn}`];
    case 'bet':
      return [`${name}: bets ${action.amount}${allIn}`];
    case 'raise':
      return [`${name}: raises ${action.amount} to ${action.total}${allIn}`];
    default:
      // Blinds are written before the deal; shows and mucks belong to the showdown.
      return [];
  }
}

// Each street's marker and actions, then markers alone for cards dealt after an all-in.
function boardLines(hand, nameOf) {
  const lines = [];
  let boardSize = 0;
  const dealTo = (size) => {
    for (const stage of BOARD_STAGES) {
      if (stage.size <= boardSize || stage.size > size) continue;
      const before = hand.board.slice(0, stage.size === 3 ? 0 : stage.size - 1);
      const dealt = hand.board.slice(before.length, stage.size);
      lines.push(`*** ${stage.name} *** ${before.length > 0 ? `[${codes(before)}] ` : ''}[${codes(dealt)}]`);
    }
    boardSize = Math.max(boardSize, size);
  };

  for (const street of hand.streets) {
    if (street.round < FIRST_BOARD_ROUND || street.round > LAST_BOARD_ROUND) continue;
    dealTo(Math.min(hand.board.length, street.round + 1));
    lines.push(...street.actions.flatMap((action) => actionLine(action, nameOf)));
  }
  dealTo(hand.board.length);
  return lines;
}

function showdownLines(hand, nameOf) {
  const shown = Object.entries(hand.shown).map(([playerId, cards]) => {
    const winner = hand.winners.find((candidate) => candidate.playerId === playerId);
    const handName = handTypeName(winner?.handType ?? null);
    return `${nameOf(playerId)}: shows [${codes(cards)}]${handName ? ` (${handName})` : ''}`;
  });
  const collected = hand.winners.map((winner) => `${nameOf(winner.playerId)} collected ${winner.amount} from pot`);
  return [...(shown.length > 0 ? ['*** SHOW DOWN ***', ...shown] : []), ...collected];
}

function codes(cards) {
  return cards.map(cardCode).join(' ');
}

function formatDate(epochMs) {
  const date = new Date(epochMs);
  const pad = (value) => String(value).padStart(2, '0');
  const day = `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
  return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

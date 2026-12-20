// Development-only stand-in for a local GTOpen: answers the calls the review makes,
// so the review UI can be worked on in a normal tab without GTOpen running.
// Load it from the console of the dev page:  await import('/dev/fake-gtopen.js')
// It replaces `fetch` for GTOpen's address only and exposes `window.fakeGtopen`.

const CLASSES = 169;
const ones = new Array(CLASSES).fill(1);
const perClass = (values) => values.flatMap((value) => new Array(CLASSES).fill(value));
const HERO = '100_AAAA';
const ANNA = '200_BBBB';

const ACTIONS = [
  { label: 'Fold', kind: 'fold', to: 0, freq: 0.1 },
  { label: 'Limp 1', kind: 'call', to: 1, freq: 0.6 },
  { label: 'Raise 2.5', kind: 'raise', to: 2.5, freq: 0.3 },
];
const actionNode = (actor, position, strategy) => ({
  kind: 'action', actor, actor_pos: position, pot: 1.5, actions: ACTIONS,
  strategy: perClass(strategy), reach: ones, branch_probability: 1, strategy_note: null,
});
const NODES = {
  '': actionNode(0, 'SB', [0.1, 0.62, 0.28]),
  2: actionNode(1, 'BB', [0.6, 0.3, 0.1]),
  '2,0': { kind: 'terminal', live: [true, false] },
  '2,1': { kind: 'flop', live: [true, true], exportable: true, reaches_all: [ones, ones] },
};
const FLOP_ANSWER = {
  ok: true,
  exploit_pct: 0.8,
  decisions: [{
    street: 0,
    actions: [{ label: 'Check', kind: 'check', amount: 0 }, { label: 'Bet 1.65', kind: 'bet', amount: 1.65 }],
    freqs: [0.4, 0.6], mine: [0.98, 0.02], held: 1, chosen: 1, evs: [3, 2.5], loss: 0.5, aside: false,
  }],
  cut: null,
};
const gameAt = (stack) => ({ state: 'stopped', iteration: 400, config: { positions: ['SB', 'BB'], ante: 0, posts: [0.5, 1], stack } });

const state = { calls: [], open: gameAt(100), saved: new Map(), jobs: [], polls: 0, pollsToSolve: 2 };

function answer(path, body) {
  if (path === '/api/preflop/session') return state.open;
  if (path === '/api/preflop/node') return NODES[body.path.join(',')];
  if (path === '/api/preflop/action-evs') return body.path.length === 0 ? { evs: perClass([0, 0.3, 0.05]) } : null;
  if (path === '/api/preflop/export') return { range_oop: 'AA,KK,AKs', range_ip: 'AKo,QQ,JJ', pot_bb: 5, eff_stack_bb: 97.5, rake_pct: 0, rake_cap: 0 };
  if (path === '/api/preflop/saves') return [...state.saved.keys()];
  if (path === '/api/preflop/save') return state.saved.set(body.name, state.open) && { ok: true };
  if (path === '/api/preflop/load') return (state.open = state.saved.get(body.name));
  if (path === '/api/hands/run') {
    state.jobs = body.jobs;
    state.polls = 0;
    return { ok: true };
  }
  if (path === '/api/hands/status') {
    state.polls += 1;
    const isRunning = state.polls < state.pollsToSolve;
    return { running: isRunning, name: 'WS Inspector review', done: isRunning ? 0 : state.jobs.length, total: state.jobs.length, error: '' };
  }
  if (path === '/api/hands/get') return { results: Object.fromEntries(state.jobs.map((job) => [job.id, FLOP_ANSWER])) };
  if (path === '/api/hands/stop') return (state.jobs = []) && { ok: true };
  return { ok: true };
}

const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (url, options = {}) => {
  const { host, pathname } = new URL(url, location.href);
  if (host !== '127.0.0.1:3737' && !state.extraHosts?.includes(host)) return realFetch(url, options);
  const body = options.body ? JSON.parse(options.body) : null;
  state.calls.push(`${options.method ?? 'GET'} ${pathname}${body?.name ? ` ${body.name}` : ''}`);
  return new Response(JSON.stringify(answer(pathname, body)), { status: 200, headers: { 'Content-Type': 'application/json' } });
};

const move = (id, type, cash, extra = {}) => ({ name: 'game_move_finished', id, type, cash, ...extra });

/** Table messages of a heads-up hand: the player raises; the other folds, or calls and folds the flop. */
function hand(number, { seesFlop = false, raiseTo = 2500 } = {}) {
  const behind = 100000 - raiseTo;
  const start = [
    { name: 'game_started', match_id: `M-${number}`, players: [HERO, ANNA], my_cards: [51, 37], cash: 100000, sb_value: 500 },
    move(HERO, 8, 99500, { add_coins: 500, total_coins: 500, blind: 1 }),
    move(ANNA, 8, 99000, { add_coins: 1000, total_coins: 1000, blind: 1 }),
    move(HERO, 8, behind, { add_coins: raiseTo - 500, total_coins: raiseTo }),
  ];
  if (!seesFlop) {
    return [...start, move(ANNA, 1, 99000), { name: 'game_end', all_folded: 1, wins: [{ each_value: raiseTo + 1000, winners: [{ id: HERO, cash: 101000 }] }] }];
  }
  return [
    ...start,
    move(ANNA, 4, behind, { add_coins: raiseTo - 1000, total_coins: raiseTo }),
    { name: 'game_round_finished', round: 1, pot_info: [{ id: 0, cash: raiseTo * 2 }] },
    { name: 'game_round_started', round: 2, table_cards: [10, 20, 30] },
    move(ANNA, 2, behind),
    move(HERO, 8, behind - 1650, { add_coins: 1650, total_coins: 1650 }),
    move(ANNA, 1, behind),
    { name: 'game_end', all_folded: 1, wins: [{ each_value: raiseTo * 2 + 1650, winners: [{ id: HERO, cash: 100000 + raiseTo }] }] },
  ];
}

/** Feeds table messages to the panel through its Import JSON control, as a saved capture would be. */
async function importHands(messages) {
  const now = Date.now();
  const frames = [{ client: { id: HERO, user: {} } }, ...messages].map((message, index) => ({
    connectionKey: 'page:1', direction: 'received', at: now + index, opcode: 1, payload: JSON.stringify(message),
  }));
  const capture = { connections: [{ key: 'page:1', url: 'wss://table.example.test/ws', openedAt: now, status: 'open' }], frames };
  const transfer = new DataTransfer();
  transfer.items.add(new File([JSON.stringify(capture)], 'hands.json', { type: 'application/json' }));
  const input = document.getElementById('import-file');
  input.files = transfer.files;
  input.dispatchEvent(new Event('change'));
  await new Promise((resolve) => setTimeout(resolve, 400));
  document.getElementById('view-poker').click();
  await new Promise((resolve) => setTimeout(resolve, 200));
}

globalThis.fakeGtopen = { state, gameAt, hand, importHands };

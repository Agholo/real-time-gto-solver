// The part of a review after the flop. GTOpen has no ready solve to read there, so a
// hand that two players took to the flop is handed to its hands worker, which solves
// that one flop and prices each of the player's decisions on it. The same steps as
// GTOpen's own My Hands page, for one hand at a time.
//
// Only hands that are over get here (see review.js).

import { flopJob, streetWord } from '../../vendor/gtopen/hand_check.js';
import { summariseDecision } from './decision.js';

/** The name GTOpen keeps this panel's flop answers under, in its saves/hands folder. */
export const FLOP_SESSION = 'WS Inspector review';
const POLL_MS = 1500;
/** After the flop an action counts as solved from this share of the range (GTOpen's own line). */
const PLAYED_SHARE = 0.05;
// How far each flop is solved. GTOpen's own check goes to 0.3% of the pot in up to 600 rounds. Measured on
// an M1 Max without a graphics card, a deep single-raised pot took about 3 seconds a round: 3% of the pot
// after 60 rounds, so half an hour for the full 600. The panel stops at 1% or 100 rounds (about 5 minutes
// there), and shows the accuracy each flop reached. Small trees get to 1% in seconds.
const SOLVE_LIMITS = { target: 1, max_iterations: 100 };

const defaultWait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A flop that is `queued` is solved as soon as GTOpen is free; one that is `held` waits until the player
 * asks for it, because its pot was under their limit.
 * @typedef {{ status: 'queued' | 'held', job: object, position: string }
 *   | { status: 'reviewed', decisions: import('./decision.js').ReviewedDecision[], stoppedBecause: string | null,
 *       accuracy: number | null }  `accuracy`: how close the flop solve got, in percent of the pot
 *   | { status: 'skipped' | 'failed', reason: string }} FlopReview
 */

/**
 * What to ask GTOpen about a hand's play after the flop.
 * @param {object} hand the hand as GTOpen's reader returns it
 * @param {object} walk the result of walking the hand's preflop play down the game
 * @param {object} config the solved game's settings
 * @param {(path: number[]) => Promise<object>} flopSetup ranges, pot and stacks where the preflop play ends
 * @param {string} jobId the id GTOpen files the answer under
 * @returns {Promise<FlopReview | null>} null when the player has no flop play to check in this hand
 */
export async function planFlopReview(hand, walk, config, flopSetup, jobId) {
  const hasFlopPlay = !walk.cut && walk.end.kind !== 'folded' && hand.board.length >= 3;
  if (!hasFlopPlay) return null;

  let job;
  try {
    const setup = walk.end.two ? await flopSetup(walk.path) : null;
    job = flopJob(hand, setup, { held: walk.end.held, offset: config.positions.length - hand.n });
  } catch {
    return { status: 'skipped', reason: 'this flop cannot be built from the game' };
  }
  if (job.skip) return { status: 'skipped', reason: job.skip };

  // `added` is a note for GTOpen's own page; its server takes no such field.
  const { added: _added, ...sendable } = job;
  return { status: 'queued', job: { ...sendable, id: jobId }, position: job.spot.positions[job.hero] };
}

/** The pot at the flop of a hand that waits for its solve, in big blinds. */
export const flopPotOf = (flop) => flop.job.spot.starting_pot;

/**
 * Keeps a flop out of the queue when its pot is under the player's limit: a flop solve is slow, and the
 * small pots matter least.
 * @param {FlopReview | null} flop
 * @param {number} minPot big blinds
 * @returns {FlopReview | null}
 */
export function heldIfSmall(flop, minPot) {
  return flop?.status === 'queued' && flopPotOf(flop) < minPot ? { ...flop, status: 'held' } : flop;
}

/**
 * Has GTOpen solve the flop of each job and returns its answer per job id. GTOpen runs one such check
 * at a time, so this resolves when the whole batch is done.
 * @param {ReturnType<import('./gtopen-client.js').createGtopenClient>} client
 * @param {object[]} jobs
 * @param {{ onProgress?: (done: number, total: number) => void, wait?: (ms: number) => Promise<void> }} [options]
 * @returns {Promise<Record<string, object>>}
 * @throws when GTOpen is unreachable, busy with another check, or the check fails as a whole
 */
export async function runFlopChecks(client, jobs, { onProgress = () => {}, wait = defaultWait } = {}) {
  await client.startFlopCheck(FLOP_SESSION, jobs, SOLVE_LIMITS);
  let status;
  do {
    await wait(POLL_MS);
    status = await client.flopCheckStatus();
    onProgress(status.done, status.total);
  } while (status.running && status.name === FLOP_SESSION);

  if (status.name === FLOP_SESSION && status.error) throw new Error(status.error);
  const { results } = await client.flopCheckResults(FLOP_SESSION);
  return results ?? {};
}

/**
 * @param {object} result GTOpen's answer for one flop
 * @param {string} position the player's seat name
 * @returns {FlopReview}
 */
export function readFlopResult(result, position) {
  if (!result.ok) return { status: 'failed', reason: result.error ?? 'GTOpen could not solve this flop' };
  return {
    status: 'reviewed',
    decisions: result.decisions.map((decision) => summariseDecision(decision, { position, playedShare: PLAYED_SHARE })),
    stoppedBecause: result.cut ? describeCut(result.cut) : null,
    accuracy: Number.isFinite(result.exploit_pct) ? result.exploit_pct : null,
  };
}

// Why the check stopped before the hand did.
function describeCut(cut) {
  const where = streetWord(cut.street);
  if (cut.who !== 'other') return `the hand leaves the solved tree ${where}: ${cut.why}`;
  const action = String(cut.action ?? 'play').toLowerCase();
  const share = Math.round((cut.freq ?? 0) * 100);
  return `the other player’s ${action} ${where} is one the solve makes ${share}% of the time, so nothing after it is solved`;
}

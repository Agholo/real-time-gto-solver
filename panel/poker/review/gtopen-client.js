// Calls to a GTOpen solver running on this machine (https://github.com/MatthewPDingle/GTOpen).
// These are the endpoints its own My Hands page uses to check a hand. The first
// three only read the game open in the Preflop Lab. The flop check goes further:
// it starts flop solves in GTOpen and has it keep the answers in saves/hands.
// Matching stack depth saves the open game and opens saved ones in its place.

import { readSeatGame, readSeatView } from '../../vendor/gtopen/seat_names.js';
import { DEFAULT_ADDRESS } from './gtopen-address.js';
// A busy solver answers slowly, so this is generous.
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_DETAIL_CHARS = 180;

export class ReviewServerError extends Error {
  /**
   * @param {string} message
   * @param {number} status HTTP status, or 0 when the server gave no answer
   */
  constructor(message, status) {
    super(message);
    this.name = 'ReviewServerError';
    this.status = status;
  }
}

/**
 * @param {{ baseUrl?: string, fetchImpl?: typeof fetch }} [options]
 */
export function createGtopenClient({ baseUrl: firstBaseUrl = DEFAULT_ADDRESS, fetchImpl } = {}) {
  let baseUrl = firstBaseUrl;
  // Looked up per call, so the page's fetch is used as it is at that moment.
  const send = fetchImpl ?? ((...args) => globalThis.fetch(...args));

  async function request(method, path, body) {
    const options = { method, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) };
    if (body !== undefined) {
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(body);
    }

    let response;
    try {
      response = await send(`${baseUrl}${path}`, options);
    } catch (error) {
      const reason = error?.name === 'TimeoutError' ? 'did not answer in time' : 'is not reachable';
      throw new ReviewServerError(`GTOpen ${reason} at ${baseUrl}`, 0);
    }
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).trim().split('\n')[0].slice(0, MAX_DETAIL_CHARS);
      throw new ReviewServerError(detail || `GTOpen answered with status ${response.status}`, response.status);
    }
    return response.json();
  }

  return {
    /** Points the client at GTOpen on another address, for the calls made from now on. */
    setBaseUrl(address) {
      baseUrl = address;
    },
    /** The game open in GTOpen's Preflop Lab: `{ config, state, iteration, ... }`. */
    game: () => request('GET', '/api/preflop/session').then(readSeatGame),
    /** The decision point reached by a list of action indexes from the start of the hand. */
    node: (path) => request('POST', '/api/preflop/node', { path }).then(readSeatView),
    /** What each action is worth to each hand class at that decision point. */
    actionEvs: (path) => request('POST', '/api/preflop/action-evs', { path }),
    /** Names of the preflop games saved in GTOpen, newest first. */
    savedGames: () => request('GET', '/api/preflop/saves'),
    /** Opens a saved game in the Preflop Lab, in place of the one open there: `{ config, iteration, ... }`. */
    openSavedGame: (name) => request('POST', '/api/preflop/load', { name }).then(readSeatGame),
    /** Saves the game open in the Preflop Lab under `name`, over a save of that name. */
    saveOpenGame: (name) => request('POST', '/api/preflop/save', { name }),
    /** The two ranges, the pot and the stacks at a flop that two players reach by that path. */
    flopSetup: (path) => request('POST', '/api/preflop/export', { path }),
    /**
     * Starts solving the flop of each job; the answers are kept in GTOpen under `name`. A flop is solved
     * until it is within `target` percent of the pot of an exact answer, or `max_iterations` rounds are done.
     */
    startFlopCheck: (name, jobs, { target, max_iterations }) =>
      request('POST', '/api/hands/run', { name, jobs, target, max_iterations }),
    /** The check that is running or ran last: `{ running, name, done, total, error }`. */
    flopCheckStatus: () => request('GET', '/api/hands/status'),
    /** `{ results }`: GTOpen's answer per job id, for the checks kept under `name`. */
    flopCheckResults: (name) => request('POST', '/api/hands/get', { name, results_only: true }),
    /** Stops the check that is running; the flops it has not reached get no answer. */
    stopFlopCheck: () => request('POST', '/api/hands/stop'),
    /** Drops the answers kept under `name`. */
    dropFlopChecks: (name) => request('POST', '/api/hands/delete', { name }),
  };
}

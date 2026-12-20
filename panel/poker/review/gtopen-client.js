// Calls to a GTOpen solver running on this machine (https://github.com/MatthewPDingle/GTOpen).
// Only the three read-only endpoints its own My Hands page uses to check a
// hand before the flop are called; nothing is built, solved or saved there.

import { readSeatGame, readSeatView } from '../../vendor/gtopen/seat_names.js';

export const DEFAULT_BASE_URL = 'http://127.0.0.1:3737';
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
export function createGtopenClient({ baseUrl = DEFAULT_BASE_URL, fetchImpl } = {}) {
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
    baseUrl,
    /** The game open in GTOpen's Preflop Lab: `{ config, state, iteration, ... }`. */
    game: () => request('GET', '/api/preflop/session').then(readSeatGame),
    /** The decision point reached by a list of action indexes from the start of the hand. */
    node: (path) => request('POST', '/api/preflop/node', { path }).then(readSeatView),
    /** What each action is worth to each hand class at that decision point. */
    actionEvs: (path) => request('POST', '/api/preflop/action-evs', { path }),
  };
}

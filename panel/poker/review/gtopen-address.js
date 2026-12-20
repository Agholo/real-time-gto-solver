// Where GTOpen is reached. By default on this computer; the toolbar popup can point the
// extension at GTOpen on another one, for a PC with a graphics card that solves faster.

export const DEFAULT_ADDRESS = 'http://127.0.0.1:3737';
const STORAGE_KEY = 'gtopenAddress';
const DEFAULT_PORT = 3737;

/**
 * The address as the extension uses it: scheme, host and port, nothing else.
 * @param {string} text what the player typed, such as "192.168.1.20" or "http://gaming-pc:3737/"
 * @returns {string | null} null when it is not an http address of one host
 */
export function normaliseAddress(text) {
  const typed = String(text ?? '').trim();
  if (typed === '') return null;
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `http://${typed}`);
  } catch {
    return null;
  }
  // GTOpen serves plain http. Anything with a login, a path or a query is not a bare address.
  const isBare = url.username === '' && url.password === '' && url.search === '' && url.hash === '' && url.pathname === '/';
  if (url.protocol !== 'http:' || !isBare || url.hostname === '') return null;
  return `http://${url.hostname}:${url.port || DEFAULT_PORT}`;
}

/** The host permission Chrome has to grant before the extension may call that address. */
export const permissionFor = (address) => `${address.replace(/:\d+$/, '')}/*`;

export const isThisComputer = (address) => address === DEFAULT_ADDRESS;

/** The address chosen in the popup, or the default. Outside the extension there is nothing stored. */
export async function readAddress() {
  const stored = await globalThis.chrome?.storage?.local.get(STORAGE_KEY);
  return normaliseAddress(stored?.[STORAGE_KEY]) ?? DEFAULT_ADDRESS;
}

/** @param {string} address a normalised address */
export async function saveAddress(address) {
  await chrome.storage.local.set({ [STORAGE_KEY]: address });
}

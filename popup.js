// The toolbar popup: how to open the panel, and where the review reaches GTOpen.
// Chrome only grants a new host from a page like this one, on a click.

import { DEFAULT_ADDRESS, isThisComputer, normaliseAddress, permissionFor, readAddress, saveAddress } from './panel/poker/review/gtopen-address.js';

const form = document.getElementById('gtopen-form');
const input = document.getElementById('gtopen-address');
const status = document.getElementById('gtopen-status');

const SAVED_TEXT = 'Saved. Close and reopen DevTools to use it.';

input.value = await readAddress();

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const address = normaliseAddress(input.value || DEFAULT_ADDRESS);
  if (!address) {
    status.textContent = 'That is not an address GTOpen can be at. Use a form like 192.168.1.20 or http://gaming-pc:3737.';
    return;
  }
  // This computer's address is granted with the extension itself.
  const isAllowed = isThisComputer(address) || (await chrome.permissions.request({ origins: [permissionFor(address)] }));
  if (!isAllowed) {
    status.textContent = 'Not saved: Chrome was not allowed to reach that address.';
    return;
  }
  await saveAddress(address);
  input.value = address;
  status.textContent = SAVED_TEXT;
});

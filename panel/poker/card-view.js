// A playing card as a small chip, shared by the hand history and the review panel.

import { el } from '../dom.js';
import { describeCard } from './cards.js';

/** @param {number} index card index 0-51 */
export function renderCard(index) {
  const card = describeCard(index);
  return el('span', { class: card.isRed ? 'card card-red' : 'card', role: 'img', 'aria-label': card.name, text: card.label });
}

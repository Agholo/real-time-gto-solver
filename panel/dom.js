/**
 * @param {string} tag
 * @param {Record<string, string | number>} [attributes] `class` and `text` set className and textContent
 * @param {(Node | string)[]} [children]
 */
export function el(tag, attributes = {}, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name === 'class') node.className = value;
    else if (name === 'text') node.textContent = value;
    else node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}

const REVOKE_DELAY_MS = 1000;

/** Saves text as a file through the browser's download flow. */
export function downloadText(filename, text, type = 'text/plain') {
  const link = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: filename });
  link.click();
  // Revoking in the same task can cancel the download before it starts.
  setTimeout(() => URL.revokeObjectURL(link.href), REVOKE_DELAY_MS);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // DevTools panels are often denied the async clipboard; fall back to a selection copy.
    const field = el('textarea', { class: 'visually-hidden' });
    field.value = text;
    document.body.append(field);
    field.select();
    document.execCommand('copy');
    field.remove();
  }
}

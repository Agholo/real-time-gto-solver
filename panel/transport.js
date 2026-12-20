// The panel's link to the capture worker. Outside an extension (the page
// served over plain http during development) a mock transport replays sample
// traffic so the UI can be worked on without loading the extension.

const PORT_NAME = 'ws-inspector';

/**
 * @typedef {object} Transport
 * @property {() => void} start
 * @property {() => void} stop
 * @property {() => void} reloadPage
 * @property {(listener: (message: object) => void) => void} onMessage
 * @property {(listener: () => void) => void} onNavigated
 * @property {(listener: (theme: 'dark' | 'light') => void) => void} onTheme
 */

/** @returns {Promise<Transport>} */
export async function createTransport() {
  if (globalThis.chrome?.devtools) return createChromeTransport();
  const { createMockTransport } = await import('../dev/mock-transport.js');
  return createMockTransport();
}

function createChromeTransport() {
  const { inspectedWindow, network, panels } = chrome.devtools;
  let port = null;
  let listener = () => {};

  function connect() {
    port = chrome.runtime.connect({ name: PORT_NAME });
    port.onMessage.addListener((message) => listener(message));
    port.onDisconnect.addListener(() => {
      port = null;
      listener({ type: 'stopped', reason: 'worker_disconnected' });
    });
  }

  const toTheme = (themeName) => (themeName === 'dark' ? 'dark' : 'light');

  return {
    start() {
      if (!port) connect();
      port.postMessage({ type: 'start', tabId: inspectedWindow.tabId });
    },
    stop() {
      port?.postMessage({ type: 'stop' });
    },
    reloadPage() {
      inspectedWindow.reload();
    },
    onMessage(nextListener) {
      listener = nextListener;
    },
    onNavigated(navigatedListener) {
      network.onNavigated.addListener(() => navigatedListener());
    },
    onTheme(themeListener) {
      themeListener(toTheme(panels.themeName));
      panels.setThemeChangeHandler?.((themeName) => themeListener(toTheme(themeName)));
    },
  };
}

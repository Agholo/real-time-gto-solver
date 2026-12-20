// Capture worker. A DevTools panel cannot call chrome.debugger itself, so it
// opens a port here and this worker attaches to the inspected tab and forwards
// the WebSocket events of the Chrome DevTools Protocol back over that port.

const PORT_NAME = 'ws-inspector';
const PROTOCOL_VERSION = '1.3';
const WEBSOCKET_EVENT_PREFIX = 'Network.webSocket';
const AUTO_ATTACH = { autoAttach: true, waitForDebuggerOnStart: false, flatten: true };

/** tabId -> port of the panel inspecting that tab */
const panels = new Map();

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PORT_NAME) return;
  let tabId = null;

  port.onMessage.addListener((message) => {
    if (message.type === 'start') {
      tabId = message.tabId;
      startCapture(tabId, port);
    }
    if (message.type === 'stop' && tabId !== null) {
      stopCapture(tabId);
    }
  });

  port.onDisconnect.addListener(() => {
    if (tabId !== null) stopCapture(tabId);
  });
});

chrome.debugger.onEvent.addListener((source, method, params) => {
  const port = panels.get(source.tabId);
  if (!port) return;

  if (method === 'Target.attachedToTarget') {
    enableChildSession({ tabId: source.tabId, sessionId: params.sessionId });
    return;
  }
  if (!method.startsWith(WEBSOCKET_EVENT_PREFIX)) return;

  port.postMessage({
    type: 'event',
    method,
    params,
    sessionId: source.sessionId ?? null,
    at: Date.now(),
  });
});

chrome.debugger.onDetach.addListener((source, reason) => {
  const port = panels.get(source.tabId);
  if (!port) return;
  panels.delete(source.tabId);
  port.postMessage({ type: 'stopped', reason });
});

async function startCapture(tabId, port) {
  const target = { tabId };
  // Drops a session this extension left behind (a worker restart, a repeated
  // start). It cannot detach another extension's debugger; attach reports that.
  await chrome.debugger.detach(target).catch(() => {});
  try {
    await chrome.debugger.attach(target, PROTOCOL_VERSION);
    panels.set(tabId, port);
    await chrome.debugger.sendCommand(target, 'Network.enable');
    port.postMessage({ type: 'started' });
  } catch (error) {
    panels.delete(tabId);
    port.postMessage({ type: 'error', message: error.message });
    return;
  }
  // Workers and cross-origin iframes are separate targets with their own
  // sockets. Failing to reach them must not break capture for the page itself.
  await chrome.debugger.sendCommand(target, 'Target.setAutoAttach', AUTO_ATTACH).catch(() => {});
}

async function enableChildSession(session) {
  try {
    await chrome.debugger.sendCommand(session, 'Network.enable');
    await chrome.debugger.sendCommand(session, 'Target.setAutoAttach', AUTO_ATTACH);
  } catch {
    // The target went away, or it has no Network domain. Nothing to capture.
  }
}

async function stopCapture(tabId) {
  const port = panels.get(tabId);
  if (!port) return;
  panels.delete(tabId);
  await chrome.debugger.detach({ tabId }).catch(() => {});
  try {
    port.postMessage({ type: 'stopped', reason: 'stopped_by_panel' });
  } catch {
    // The panel closed, which is why capture is stopping.
  }
}

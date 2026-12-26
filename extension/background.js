import { PLAYER_WINDOW } from './lib/handover.js';

// Opened from here instead of with openPanelOnActionClick, because a click handled here also gives
// access to the tab (activeTab). Without that, Chrome only allows pictures of a page with access to all sites.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId });
  chrome.runtime.sendMessage({ type: 'icon', tabId: tab.id }).catch(() => {}); // the panel may not be open yet
});

// Closing the panel also closes the player in it. YouTube does not allow a player nobody can see, so the
// music goes on in a small window of its own. The panel sends what is playing here every second, which
// also keeps this worker awake to notice the closing.
const WIDTH = 340;
const HEIGHT = 480;
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'panel') return;
  let state = null;
  port.onMessage.addListener((message) => { state = message; });
  port.onDisconnect.addListener(() => { if (state && !state.paused) openPlayerWindow(state); });
});

async function openPlayerWindow(state) {
  await chrome.storage.session.set({ handover: state });
  await new Promise((resolve) => setTimeout(resolve, 300)); // time for a closing window to be gone, or a reloading panel to be back
  const { handover } = await chrome.storage.session.get('handover');
  if (!handover) return; // the panel is back and has taken it
  try {
    const { left, top, width } = await chrome.windows.get(state.panelWindowId);
    if (state.reading) await chrome.tabs.get(state.reading.tabId);
    await chrome.windows.create({
      url: PLAYER_WINDOW, type: 'popup', width: WIDTH, height: HEIGHT,
      left: Math.max(0, left + width - WIDTH - 16), top: Math.max(0, top + 80),
    });
  } catch { // the whole browser window was closed, not just the panel
    await chrome.storage.session.remove('handover');
  }
}

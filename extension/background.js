// Opened from here instead of with openPanelOnActionClick, because a click handled here also gives
// access to the tab (activeTab). Without that, Chrome only allows pictures of a page with access to all sites.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId });
  chrome.runtime.sendMessage({ type: 'icon', tabId: tab.id }).catch(() => {}); // the panel may not be open yet
});

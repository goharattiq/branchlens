/** Opens `url` in a new tab: through the tabs API in the extension, `window.open` anywhere else. */
export function openTab(url: string): void {
  if (chrome.tabs?.create) void chrome.tabs.create({ url });
  else window.open(url, '_blank', 'noopener');
}

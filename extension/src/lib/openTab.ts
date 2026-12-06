/**
 * Opens `url` in a new tab: through the tabs API in the extension, `window.open` anywhere else.
 * `background` keeps the current tab focused (Ctrl/⌘-click and middle-click behave this way in a browser);
 * the `window.open` fallback has no such option and is unchanged.
 */
export function openTab(url: string, opts: { background?: boolean } = {}): void {
  if (chrome.tabs?.create) void chrome.tabs.create(opts.background ? { url, active: false } : { url });
  else window.open(url, '_blank', 'noopener');
}

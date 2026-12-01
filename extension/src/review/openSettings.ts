/** Opens Settings at one of its sections, in a new tab so the review keeps its place. */
export function openSettingsAt(section: string): void {
  const url = chrome.runtime.getURL(`options.html#${section}`);
  if (chrome.tabs?.create) void chrome.tabs.create({ url });
  else window.open(url, '_blank');
}

import type { KeyboardEvent } from 'react';

/**
 * Keyboard handling for a `role="tablist"`: Left/Right move to the neighbouring tab (wrapping),
 * Home/End jump to the ends. The tab is focused and clicked, so selection follows focus.
 */
export function onTabListKeyDown(event: KeyboardEvent<HTMLElement>): void {
  const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]:not([disabled])')];
  const at = tabs.indexOf(document.activeElement as HTMLElement);
  if (at === -1 || tabs.length === 0) return;
  let next: number;
  switch (event.key) {
    case 'ArrowRight': next = (at + 1) % tabs.length; break;
    case 'ArrowLeft': next = (at - 1 + tabs.length) % tabs.length; break;
    case 'Home': next = 0; break;
    case 'End': next = tabs.length - 1; break;
    default: return;
  }
  event.preventDefault();
  tabs[next].focus();
  tabs[next].click();
}

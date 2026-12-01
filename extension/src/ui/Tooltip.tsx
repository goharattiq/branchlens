import type { ReactNode } from 'react';

/**
 * Tooltips, drawn from a `data-tooltip` attribute by CSS (see `.tooltipped` in styles.css) rather
 * than by the browser's slow `title` bubble. They appear on hover and on keyboard focus.
 *
 * The text lives in a pseudo-element, so assistive tech never sees it: every control that carries a
 * tooltip must still have its own accessible name, and the tooltip only ever repeats or expands on it.
 */

/** Where the bubble sits relative to the control. */
export type TipDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface TipOptions {
  /** Default 's' (below the control). */
  dir?: TipDir;
  /** The control's own classes; they are kept. */
  className?: string;
}

export interface TipProps {
  'data-tooltip': string;
  className: string;
}

/** Props for a tooltipped element: `<button {...tip('Settings', { className: 'button' })} …>`. */
export function tip(text: string, options: TipOptions = {}): TipProps {
  const { dir = 's', className } = options;
  return {
    'data-tooltip': text,
    className: [className, 'tooltipped', `tooltipped-${dir}`].filter(Boolean).join(' '),
  };
}

/** A tooltip around something whose own markup can't take the attributes (plain text, a group, an icon). */
export function Tooltip({ text, dir = 's', children }: { text: string; dir?: TipDir; children: ReactNode }) {
  return <span {...tip(text, { dir, className: 'tooltip-wrap' })}>{children}</span>;
}

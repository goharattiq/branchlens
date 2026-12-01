import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

/**
 * A floating panel anchored to a control. It is portalled to <body> and positioned with `fixed`, so
 * no scrolling or `overflow: hidden` ancestor (the file tree, a diff card) can clip it, and it flips
 * above the anchor when there is no room below.
 *
 * Closes on Escape (returning focus to the anchor), on a press outside it and its anchor, and when
 * the anchor scrolls out of view.
 */
export interface PopoverProps {
  anchor: RefObject<HTMLElement | null>;
  onClose(): void;
  /** Which edge of the anchor the panel lines up with. */
  align?: 'start' | 'end';
  className?: string;
  role?: 'menu' | 'dialog';
  label: string;
  children: ReactNode;
  onKeyDown?(e: KeyboardEvent<HTMLDivElement>): void;
}

const GAP = 4;
const MARGIN = 8;

export function Popover({ anchor, onClose, align = 'end', className, role = 'dialog', label, children, onKeyDown }: PopoverProps) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; placement: 'below' | 'above' } | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const place = useCallback(() => {
    const a = anchor.current?.getBoundingClientRect();
    const p = panel.current;
    if (!a || !p) return;
    if (a.bottom < 0 || a.top > window.innerHeight) { onCloseRef.current(); return; }
    const { offsetWidth: w, offsetHeight: h } = p;
    const below = a.bottom + GAP;
    const fitsBelow = below + h <= window.innerHeight - MARGIN;
    const top = fitsBelow ? below : Math.max(MARGIN, a.top - GAP - h);
    const rawLeft = align === 'end' ? a.right - w : a.left;
    const left = Math.min(Math.max(MARGIN, rawLeft), Math.max(MARGIN, window.innerWidth - w - MARGIN));
    setPos({ top, left, placement: fitsBelow ? 'below' : 'above' });
  }, [anchor, align]);

  useLayoutEffect(place, [place]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || anchor.current?.contains(t)) return;
      onCloseRef.current();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      onCloseRef.current();
      anchor.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [anchor, place]);

  return createPortal(
    <div
      ref={panel} role={role} aria-label={label}
      className={`popover${className ? ` ${className}` : ''}`}
      data-placement={pos?.placement ?? 'below'}
      // Measured invisibly first, then shown where it fits.
      style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: 'hidden' }}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>,
    document.body,
  );
}

/** Menu items of every flavour: plain, and the checkable ones used for a choice. */
const MENU_ITEMS = '[role="menuitem"]:not([disabled]), [role="menuitemradio"]:not([disabled]), [role="menuitemcheckbox"]:not([disabled])';

/** Arrow-key movement between the menu items of a role="menu" panel (with wrap, Home and End). */
export function onMenuKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(MENU_ITEMS));
  if (items.length === 0) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  let next = -1;
  if (e.key === 'ArrowDown') next = (at + 1) % items.length;
  else if (e.key === 'ArrowUp') next = (at - 1 + items.length) % items.length;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = items.length - 1;
  else if (e.key === 'Tab') { e.preventDefault(); return; }
  if (next === -1) return;
  e.preventDefault();
  items[next].focus();
}

/** Focuses the first menu item once the panel is on screen. */
export function useFocusFirstItem(open: boolean): void {
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(MENU_ITEMS.split(', ').map((sel) => `.popover ${sel}`).join(', '))?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [open]);
}

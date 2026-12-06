/**
 * One floating tooltip, positioned in a `position: fixed` layer on <body>.
 *
 * The CSS-only `::after` tooltips it replaces were clipped two ways: by any scrolling ancestor
 * (the files toolbar, the file tree) and by the window edge for a control near it. A single
 * body-level bubble escapes every `overflow` ancestor, and its placement is flipped and clamped to
 * stay on screen. The text still comes from `data-tooltip`, and the `tooltipped-<dir>` class is the
 * preferred side (see ui/Tooltip.tsx), so no call site changes.
 *
 * The bubble is decorative — every tooltipped control keeps its own accessible name — so it is
 * `aria-hidden` and never takes focus or the pointer.
 */

type Dir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const DIRS = new Set<Dir>(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']);
const SHOW_DELAY = 400; // match the old CSS: sweeping across a toolbar should not flash every bubble
const GAP = 6;
const MARGIN = 6;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function dirOf(el: Element): Dir {
  for (const c of el.classList) {
    const m = /^tooltipped-(n|s|e|w|ne|nw|se|sw)$/.exec(c);
    if (m && DIRS.has(m[1] as Dir)) return m[1] as Dir;
  }
  return 's';
}

/** Places `bubble` (already sized) next to `el`, flipping and clamping so it stays in the viewport. */
function place(el: Element, bubble: HTMLElement, dir: Dir): void {
  const r = el.getBoundingClientRect();
  const bw = bubble.offsetWidth;
  const bh = bubble.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let top: number;
  let left: number;

  if (dir === 'e' || dir === 'w') {
    const east = dir === 'e';
    left = east ? r.right + GAP : r.left - GAP - bw;
    if (east && left + bw > vw - MARGIN) left = r.left - GAP - bw;
    else if (!east && left < MARGIN) left = r.right + GAP;
    top = clamp(r.top + r.height / 2 - bh / 2, MARGIN, vh - bh - MARGIN);
  } else {
    const below = dir.startsWith('s');
    top = below ? r.bottom + GAP : r.top - GAP - bh;
    if (below && top + bh > vh - MARGIN) top = r.top - GAP - bh;
    else if (!below && top < MARGIN) top = r.bottom + GAP;
    if (dir === 's' || dir === 'n') left = r.left + r.width / 2 - bw / 2;
    else if (dir === 'se' || dir === 'ne') left = r.left;
    else left = r.right - bw; // sw, nw
    left = clamp(left, MARGIN, vw - bw - MARGIN);
  }
  bubble.style.top = `${Math.round(top)}px`;
  bubble.style.left = `${Math.round(left)}px`;
}

let started = false;

/** Wires the single shared tooltip. Safe to call more than once; later calls do nothing. */
export function initTooltips(): void {
  if (started || typeof document === 'undefined') return;
  started = true;

  const bubble = document.createElement('div');
  bubble.className = 'tip-bubble';
  bubble.setAttribute('aria-hidden', 'true');
  document.body.appendChild(bubble);

  let current: Element | null = null;
  /** The control whose bubble is waiting out SHOW_DELAY; leaving it must cancel the wait. */
  let pending: Element | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const hide = () => {
    clearTimeout(timer);
    current = null;
    pending = null;
    bubble.classList.remove('is-shown');
  };

  const show = (el: Element) => {
    const text = el.getAttribute('data-tooltip');
    pending = null;
    if (!text) return;
    current = el;
    bubble.textContent = text;
    bubble.classList.add('is-shown'); // make it measurable
    place(el, bubble, dirOf(el));
  };

  const schedule = (el: Element, now: boolean) => {
    if (el === current || el === pending) return;
    clearTimeout(timer);
    if (now) show(el);
    else {
      pending = el;
      timer = setTimeout(() => show(el), SHOW_DELAY);
    }
  };

  document.addEventListener('pointerover', (e) => {
    const el = (e.target as Element | null)?.closest?.('[data-tooltip]');
    if (el) schedule(el, false);
    else if (current || pending) hide();
  });
  document.addEventListener('pointerout', (e) => {
    const el = (e.target as Element | null)?.closest?.('[data-tooltip]');
    // Ignore moves that stay within the same tooltipped control.
    const to = (e as PointerEvent).relatedTarget as Element | null;
    if (el && (el === current || el === pending) && !(to && el.contains(to))) hide();
  });
  // A click on the control should dismiss its tooltip rather than leave it hanging.
  document.addEventListener('pointerdown', hide, true);
  // Keyboard focus shows it at once, but only for real keyboard focus (not a mouse click's focus).
  document.addEventListener('focusin', (e) => {
    const el = (e.target as Element | null)?.closest?.('[data-tooltip]');
    if (el && (el as HTMLElement).matches?.(':focus-visible')) schedule(el, true);
  });
  document.addEventListener('focusout', (e) => {
    const el = (e.target as Element | null)?.closest?.('[data-tooltip]');
    if (el && el === current) hide();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  // Typing can remove the hovered control (a picker's filter drops options) without any pointer event,
  // which would leave the bubble pointing at nothing. Check once the UI has re-rendered.
  document.addEventListener('input', () => {
    setTimeout(() => { if (current && !current.isConnected) hide(); }, 0);
  });
  // A scroll that moves the anchor would leave the bubble drifting, so drop it. Scrolls of a container
  // that doesn't hold the anchor (the diff list under the fixed toolbar, say) leave it where it is.
  window.addEventListener('scroll', (e) => {
    const t = e.target;
    if (current && t instanceof Element && !t.contains(current)) return;
    hide();
  }, true);
  window.addEventListener('resize', hide);
}

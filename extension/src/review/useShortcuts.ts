import { useEffect, useRef } from 'react';

export interface ShortcutHandlers {
  next(): void;
  prev(): void;
  toggleViewed(): void;
  toggleExpanded(): void;
  focusFilter(): void;
  showHelp(): void;
  /** `n` / `p`: the next / previous block of changed lines, across files. */
  nextChange?(): void;
  prevChange?(): void;
  /** `t`: show or hide the file tree. */
  toggleTree?(): void;
}

/** Input types that do not take typed text, so they do not swallow shortcut keys. */
const NON_TEXT_INPUTS = new Set([
  'button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit',
]);

/** True when typed characters would go into the focused element rather than act as shortcuts. */
function isTypingTarget(el: Element | null): boolean {
  if (!el) return false;
  const typing = el.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
  if (!typing) return false;
  return !(typing instanceof HTMLInputElement && NON_TEXT_INPUTS.has(typing.type));
}

/**
 * Binds j, k, n, p, v, e, t, / and ? on the document. Ignored while the user is typing (input, textarea, select,
 * contenteditable), when another handler already handled the event, and when ctrl, meta or alt is
 * held; shift is accepted only for `?`.
 */
export function useShortcuts(handlers: ShortcutHandlers): void {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.shiftKey && event.key !== '?') return;
      if (isTypingTarget(event.target instanceof Element ? event.target : null)) return;
      if (isTypingTarget(document.activeElement)) return;
      const h = ref.current;
      switch (event.key) {
        case 'j': h.next(); break;
        case 'k': h.prev(); break;
        case 'v': h.toggleViewed(); break;
        case 'e': h.toggleExpanded(); break;
        case 'n': if (!h.nextChange) return; h.nextChange(); break;
        case 'p': if (!h.prevChange) return; h.prevChange(); break;
        case 't': if (!h.toggleTree) return; h.toggleTree(); break;
        case '/': event.preventDefault(); h.focusFilter(); break;
        case '?': h.showHelp(); break;
        default: return;
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}

// The "common" bundle keeps the extension small; unknown languages fall back to plain text.
import hljs from 'highlight.js/lib/common';

/** The highlight.js language for a path (by extension, or by name for extensionless files), or null. */
export function languageFor(path: string): string | null {
  const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const dot = base.lastIndexOf('.');
  const key = dot > 0 ? base.slice(dot + 1) : dot === -1 ? base : '';
  return key && hljs.getLanguage(key) ? key : null;
}

/** highlight.js escapes its input, so the result is safe for innerHTML. */
export function highlightLine(text: string, language: string): string | null {
  try {
    return hljs.highlight(text, { language, ignoreIllegals: true }).value;
  } catch {
    return null;
  }
}

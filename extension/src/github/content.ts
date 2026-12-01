/**
 * Content script for github.com: notices when a comparison is on screen (a `/compare/` page or a pull
 * request) and offers to open the same comparison against the local checkout.
 *
 * It only reads the page's URL and branch-name labels, and draws one button inside a shadow root.
 * Nothing opens until the button is clicked, and nothing about the page leaves the browser.
 *
 * Built on its own as a classic script (extension/vite.content.config.mts), so it may import any
 * module without dragging an ES chunk into the page.
 */
import { comparisonLabel, detectComparison, type GhCompare } from '../lib/github';
import type { OpenCompareMessage } from '../lib/messages';
import { BRAND_MARK_SVG } from './brandMark';


const HOST_ID = 'branchlens-detect-root';
/** Floor between re-checks triggered by the page mutating under us. */
const MUTATION_THROTTLE_MS = 400;

const STYLE = `
:host { all: initial; }
.pill {
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 2147483000;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 340px;
  padding: 8px 12px;
  font: 600 12px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
  color: #1f2328;
  background: #ffffff;
  border: 1px solid #d1d9e0;
  border-radius: 999px;
  box-shadow: 0 4px 12px rgba(31, 35, 40, 0.15);
  cursor: pointer;
}
.pill:hover { background: #f6f8fa; }
.pill:focus-visible { outline: 2px solid #0969da; outline-offset: 2px; }
.refs {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 400;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: #59636e;
}
@media (prefers-color-scheme: dark) {
  .pill { color: #f0f6fc; background: #151b23; border-color: #3d444d; box-shadow: 0 4px 12px rgba(1, 4, 9, 0.6); }
  .pill:hover { background: #262c36; }
  .refs { color: #9198a1; }
}
@media (prefers-reduced-motion: no-preference) {
  .pill { transition: background-color 120ms ease-out; }
}
`;

async function openReview(detected: GhCompare): Promise<void> {
  const message: OpenCompareMessage = { type: 'branchlens:open-compare', detected };
  try {
    await chrome.runtime.sendMessage(message);
  } catch {
    // The extension was reloaded or updated under us; the next page load picks it up again.
  }
}

function render(d: GhCompare): void {
  let host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = HOST_ID;
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pill';
    button.innerHTML = `${BRAND_MARK_SVG}<span>Review locally</span><span class="refs"></span>`;
    button.addEventListener('click', () => {
      // Read the page again on click: Turbo may have moved on since the pill was drawn.
      const current = detectComparison(location.href, document);
      if (current) void openReview(current);
    });
    shadow.append(style, button);
    document.documentElement.append(host);
  }
  const label = comparisonLabel(d);
  const refs = host.shadowRoot?.querySelector('.refs');
  if (refs) refs.textContent = label;
  host.shadowRoot?.querySelector('button')?.setAttribute('aria-label', `Review ${label} locally in BranchLens`);
}

let shown: string | null = null;
/** Settings → GitHub can switch the button off; read straight from storage (no shared modules here). */
let enabled = true;

function sync(): void {
  const d = enabled ? detectComparison(location.href, document) : null;
  if (d === null) {
    shown = null;
    document.getElementById(HOST_ID)?.remove();
    return;
  }
  const key = JSON.stringify(d);
  if (key === shown && document.getElementById(HOST_ID)) return;
  shown = key;
  render(d);
}

/**
 * github.com navigates with Turbo, which neither reloads the page nor fires `popstate`, and a pull
 * request's branch names arrive with its header rather than with the URL. So: re-check on Turbo's
 * events, on history moves, and — throttled — while the DOM is still changing.
 */
function watch(): void {
  let frame = 0;
  const soon = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; sync(); });
  };
  for (const event of ['turbo:load', 'turbo:render', 'turbo:frame-render', 'pjax:end', 'popstate']) {
    window.addEventListener(event, soon);
  }
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  new MutationObserver(() => {
    const now = Date.now();
    const wait = Math.max(0, MUTATION_THROTTLE_MS - (now - last));
    if (timer !== undefined) return;
    timer = setTimeout(() => { timer = undefined; last = Date.now(); sync(); }, wait);
  }).observe(document.documentElement, { childList: true, subtree: true });
  soon();
}

function followSetting(): void {
  const apply = (prefs: unknown) => {
    enabled = (prefs as { githubButton?: unknown } | undefined)?.githubButton !== false;
    shown = null;
    sync();
  };
  chrome.storage?.local.get('prefs').then((r) => apply(r.prefs), () => {});
  chrome.storage?.onChanged.addListener((changes, area) => {
    if (area === 'local' && 'prefs' in changes) apply(changes.prefs.newValue);
  });
}

function start(): void {
  followSetting();
  watch();
}

// `document_idle` can still land before Turbo has swapped the body in.
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();

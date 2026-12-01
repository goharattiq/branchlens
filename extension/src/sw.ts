import type { OpenCompareMessage } from './lib/messages';

const REVIEW_URL = () => chrome.runtime.getURL('review.html');

/** Opens the review tab, or focuses the one already open (pointing it at `query` when there is one). */
async function openReview(query?: string): Promise<void> {
  const url = query ? `${REVIEW_URL()}?${query}` : REVIEW_URL();
  const [existing] = await chrome.tabs.query({ url: `${REVIEW_URL()}*` });
  if (existing?.id !== undefined) {
    await chrome.tabs.update(existing.id, { active: true, ...(query ? { url } : {}) });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
}

chrome.action.onClicked.addListener(() => void openReview());

/** The hand-off the review page resolves against the local repos (see lib/urlState). */
function handoffQuery(d: OpenCompareMessage['detected']): string {
  const q = new URLSearchParams();
  q.set('tab', 'files');
  q.set('gh', d.slug);
  if (d.base) q.set('ghBase', d.base);
  if (d.compare) q.set('ghCompare', d.compare);
  return q.toString();
}

function isOpenCompare(msg: unknown): msg is OpenCompareMessage {
  if (typeof msg !== 'object' || msg === null) return false;
  const m = msg as Partial<OpenCompareMessage>;
  return m.type === 'branchlens:open-compare' && typeof m.detected?.slug === 'string';
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Only the github.com content script may ask for this; anything else is ignored.
  if (!isOpenCompare(msg) || !sender.url?.startsWith('https://github.com/')) return undefined;
  openReview(handoffQuery(msg.detected)).then(
    () => sendResponse({ ok: true }),
    (e: unknown) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }),
  );
  return true; // the response comes later
});

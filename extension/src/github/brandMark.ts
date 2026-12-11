/**
 * The BranchLens mark as markup, for the github.com pill. A copy of extension/icon.svg (minus the
 * comment), kept here because the content script must not share a module with the review page;
 * test/brandMark.test.ts checks the two stay identical.
 */
export const BRAND_MARK_SVG = `<svg viewBox="0 0 128 128" width="18" height="18" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="bl-line" gradientUnits="userSpaceOnUse" x1="28" y1="20" x2="104" y2="108">
      <stop offset="0" stop-color="#3FB950"/>
      <stop offset="1" stop-color="#22D3EE"/>
    </linearGradient>
    <linearGradient id="bl-tile" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2D3440"/>
      <stop offset="1" stop-color="#171C24"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="30" fill="url(#bl-tile)"/>
  <rect x="1" y="1" width="126" height="126" rx="29" fill="none" stroke="#ffffff" stroke-opacity="0.18" stroke-width="2"/>
  <path d="M40 34 L40 94" fill="none" stroke="url(#bl-line)" stroke-width="11" stroke-linecap="round"/>
  <path d="M40 94 C40 76 50 72 63 66" fill="none" stroke="url(#bl-line)" stroke-width="11" stroke-linecap="round"/>
  <circle cx="40" cy="32" r="12" fill="url(#bl-line)"/>
  <circle cx="40" cy="96" r="12" fill="url(#bl-line)"/>
  <circle cx="80" cy="50" r="22" fill="none" stroke="url(#bl-line)" stroke-width="11"/>
</svg>`;

/**
 * The BranchLens mark as markup, for the github.com pill. A copy of extension/icon.svg (minus the
 * comment), kept here because the content script must not share a module with the review page;
 * test/brandMark.test.ts checks the two stay identical.
 */
export const BRAND_MARK_SVG = `<svg viewBox="0 0 128 128" width="18" height="18" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="bl-tile" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#24292F"/>
      <stop offset="1" stop-color="#0D1117"/>
    </linearGradient>
    <linearGradient id="bl-glass" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#3FB950" stop-opacity="0.22"/>
      <stop offset="1" stop-color="#3FB950" stop-opacity="0.04"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="28" fill="url(#bl-tile)"/>
  <rect x="1" y="1" width="126" height="126" rx="27" fill="none" stroke="#ffffff" stroke-opacity="0.10" stroke-width="2"/>
  <circle cx="56" cy="56" r="31" fill="url(#bl-glass)"/>
  <rect x="38" y="43" width="36" height="9" rx="4.5" fill="#F85149"/>
  <rect x="38" y="60" width="28" height="9" rx="4.5" fill="#3FB950"/>
  <circle cx="56" cy="56" r="31" fill="none" stroke="#F0F6FC" stroke-width="9"/>
  <path d="M79 79 L101 101" stroke="#F0F6FC" stroke-width="13" stroke-linecap="round"/>
</svg>`;

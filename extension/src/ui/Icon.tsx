import { useId, type ReactNode } from 'react';

/**
 * 16px line icons drawn in the style of GitHub's Octicons. All are decorative: they carry no text
 * and are hidden from assistive tech, so the control around them must have its own label.
 */
const ICONS = {
  chevronDown: <path d="M4 6l4 4 4-4" />,
  chevronRight: <path d="M6 4l4 4-4 4" />,
  repo: (
    <>
      <path d="M4.5 1.75h7.75v12.5H4.5a1.75 1.75 0 0 1-1.75-1.75v-9A1.75 1.75 0 0 1 4.5 1.75z" />
      <path d="M2.75 12.5a1.75 1.75 0 0 1 1.75-1.75h7.75" />
    </>
  ),
  branch: (
    <>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="5" r="1.5" />
      <path d="M4.5 5v6M11.5 6.5v.25A2.25 2.25 0 0 1 9.25 9h-2.5A2.25 2.25 0 0 0 4.5 11" />
    </>
  ),
  commit: (
    <>
      <circle cx="8" cy="8" r="2.5" />
      <path d="M1.5 8h4M10.5 8h4" />
    </>
  ),
  sync: (
    <>
      <path d="M13 8a5 5 0 0 1-8.9 3.1M3 8a5 5 0 0 1 8.9-3.1" />
      <path d="M12.2 2v3h-3M3.8 14v-3h3" />
    </>
  ),
  download: <path d="M8 2v8M4.5 7L8 10.5 11.5 7M3 13.5h10" />,
  gear: (
    <>
      <circle cx="8" cy="8" r="1.75" />
      <circle cx="8" cy="8" r="4.25" />
      <path d="M8 1.5v2.25M8 12.25v2.25M1.5 8h2.25M12.25 8h2.25M3.4 3.4L5 5M11 11l1.6 1.6M3.4 12.6L5 11M11 5l1.6-1.6" />
    </>
  ),
  sun: (
    <>
      <circle cx="8" cy="8" r="2.75" />
      <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" />
    </>
  ),
  moon: <path d="M13.25 9.5A5.75 5.75 0 1 1 6.5 2.75a4.5 4.5 0 0 0 6.75 6.75z" />,
  desktop: <path d="M2 3h12v8H2zM5.75 14h4.5M8 11v3" />,
  check: <path d="M3.5 8.5l3 3 6-7" />,
  dot: <circle cx="8" cy="8" r="3" fill="currentColor" stroke="none" />,
  skip: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M4.1 11.9l7.8-7.8" />
    </>
  ),
  copy: (
    <>
      <path d="M5.5 5.5h7.75v8H5.5z" />
      <path d="M10.5 5.5V2.5H2.75v8H5.5" />
    </>
  ),
  file: <path d="M4 1.75h5L12.25 5v9.25H4zM9 1.75V5h3.25" />,
  fileCode: (
    <>
      <path d="M4 1.75h5L12.25 5v9.25H4zM9 1.75V5h3.25" />
      <path d="M7 8L5.75 9.5 7 11M9.25 8l1.25 1.5L9.25 11" />
    </>
  ),
  fileText: (
    <>
      <path d="M4 1.75h5L12.25 5v9.25H4zM9 1.75V5h3.25" />
      <path d="M6 8h4.25M6 10.5h4.25" />
    </>
  ),
  fileMedia: (
    <>
      <path d="M2.25 2.75h11.5v10.5H2.25z" />
      <path d="M2.5 11l3-3 2.5 2.5L10 8.5l3.5 3.5" />
      <circle cx="10.25" cy="5.5" r="0.75" />
    </>
  ),
  fileConfig: (
    <>
      <path d="M4 1.75h5L12.25 5v9.25H4zM9 1.75V5h3.25" />
      <circle cx="8.1" cy="9.6" r="1.4" />
    </>
  ),
  folder: <path d="M1.75 3.25h4.25l1.5 1.75h6.75v8H1.75z" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.25 10.25L14 14" />
    </>
  ),
  kebab: (
    <g fill="currentColor" stroke="none">
      <circle cx="3" cy="8" r="1.25" />
      <circle cx="8" cy="8" r="1.25" />
      <circle cx="13" cy="8" r="1.25" />
    </g>
  ),
  x: <path d="M4 4l8 8M12 4l-8 8" />,
  alert: <path d="M8 2.25l6.25 11H1.75zM8 6.5v3.25M8 11.75v.01" />,
  unfold: <path d="M8 6V2M5.75 4L8 1.75 10.25 4M8 10v4M5.75 12L8 14.25 10.25 12M2.5 8h11" />,
  arrowUp: <path d="M8 13V3M4 7l4-4 4 4" />,
  arrowDown: <path d="M8 3v10M4 9l4 4 4-4" />,
  arrowLeft: <path d="M13 8H3M7 4L3 8l4 4" />,
  trash: <path d="M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.75 9h6.5l.75-9" />,
  pencil: <path d="M11 2.5l2.5 2.5-8 8H3v-2.5zM9.5 4l2.5 2.5" />,
  plus: <path d="M8 3v10M3 8h10" />,
  /** A browser window with a tab on top and a plus inside: "open in a new tab". */
  newTab: (
    <>
      <path d="M1.75 4.75h12.5v8.5H1.75z" />
      <path d="M1.75 4.75v-2h5.25l1 2" />
      <path d="M8 7v4M6 9h4" />
    </>
  ),
  keyboard: <path d="M1.75 4h12.5v8H1.75zM4.25 6.75h.01M6.75 6.75h.01M9.25 6.75h.01M11.75 6.75h.01M5 9.5h6" />,
  columns: <path d="M2 2.75h12v10.5H2zM8 2.75v10.5" />,
  rows: <path d="M2 2.75h12v10.5H2zM2 8h12" />,
  sidebar: (
    <>
      <path d="M2 2.75h12v10.5H2zM6.25 2.75v10.5" />
      <path d="M3.5 5.25h1.25M3.5 7.5h1.25" />
    </>
  ),
  // Pilcrow: the usual mark for invisible characters (whitespace).
  whitespace: <path d="M7.25 13.25V2.75h4.5M10 2.75v10.5M7.25 2.75a2.75 2.75 0 0 0 0 5.5" />,
  wrap: <path d="M2 3.75h12M2 8h9.25a2.25 2.25 0 0 1 0 4.5H8.5M10 11L8.5 12.5 10 14M2 12.25h3.5" />,
  collapseAll: <path d="M8 1.75v4M5.75 3.5L8 5.75l2.25-2.25M8 14.25v-4M5.75 12.5L8 10.25l2.25 2.25M2.5 8h11" />,
  expandAll: <path d="M8 5.75v-4M5.75 4L8 1.75 10.25 4M8 10.25v4M5.75 12L8 14.25 10.25 12M2.5 8h11" />,
  eye: (
    <>
      <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
      <path d="M2.5 2.5l11 11" />
    </>
  ),
  comment: <path d="M2.25 3h11.5v8H8.25L5 13.5V11H2.25z" />,
  linkExternal: <path d="M9.5 2.5h4v4M13.5 2.5l-6 6M12 9.5v4H2.5V4H6.5" />,
  markdown: (
    <>
      <path d="M1.75 3.5h12.5v9H1.75z" />
      <path d="M4 10.25v-4.5l1.75 2 1.75-2v4.5M10.5 5.75v4.5M9 8.75l1.5 1.5 1.5-1.5" />
    </>
  ),
  // Pre-flight: a shield with a tick.
  shieldCheck: (
    <>
      <path d="M8 1.75l5.25 2v4c0 3.25-2.25 5.5-5.25 6.5-3-1-5.25-3.25-5.25-6.5v-4z" />
      <path d="M5.75 8l1.5 1.5 3-3" />
    </>
  ),
  severityError: (
    <>
      <path d="M5.25 1.75h5.5l3.5 3.5v5.5l-3.5 3.5h-5.5l-3.5-3.5v-5.5z" />
      <path d="M8 4.75v3.5M8 10.75v.25" />
    </>
  ),
  info: (
    <>
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 7.25v4M8 4.75v.25" />
    </>
  ),
  upload: <path d="M8 10.5V2.5M4.5 6L8 2.5 11.5 6M3 13.5h10" />,
  bolt: <path d="M9 1.75L3.5 9h4L7 14.25 12.5 7h-4z" />,
  folderTree: <path d="M1.75 2.25h4l1.25 1.5h3V7h-8.25zM6 9.5v3.25h3M6 11.25h3M9.75 8.25h4.5v2.5h-4.5zM9.75 11.5h4.5V14h-4.5z" />,
  diffAdded: <path d="M2.5 2.5h11v11h-11zM8 5v6M5 8h6" />,
  diffModified: <path d="M2.5 2.5h11v11h-11zM8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z" />,
  diffRemoved: <path d="M2.5 2.5h11v11h-11zM5 8h6" />,
  diffRenamed: <path d="M2.5 2.5h11v11h-11zM5 8h6M8.5 5.5L11 8l-2.5 2.5" />,
  sortAsc: <path d="M2.5 4h7M2.5 8h5M2.5 12h3M12 3.5v9M10 10.5L12 12.75 14 10.5" />,
  sliders: <path d="M2 4.5h6.5M11.5 4.5h2.5M2 11.5h2.5M7.5 11.5h6.5M10 2.75v3.5M6 9.75v3.5" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={`icon${className ? ` ${className}` : ''}`} width={size} height={size} viewBox="0 0 16 16"
      fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false"
    >
      {ICONS[name]}
    </svg>
  );
}

const CODE = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cc', 'cpp',
  'cs', 'php', 'sh', 'bash', 'zsh', 'sql', 'html', 'css', 'scss', 'vue', 'svelte', 'dart', 'lua', 'ex', 'exs',
]);
const TEXT = new Set(['md', 'mdx', 'txt', 'rst', 'adoc']);
const MEDIA = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'avif', 'mp4', 'mov', 'pdf']);
const CONFIG = new Set(['json', 'yml', 'yaml', 'toml', 'ini', 'lock', 'env', 'xml', 'conf', 'cfg']);

/** Picks the file icon for a path from its extension. */
export function fileIcon(path: string): IconName {
  const base = path.slice(path.lastIndexOf('/') + 1);
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1).toLowerCase() : '';
  if (CODE.has(ext)) return 'fileCode';
  if (TEXT.has(ext)) return 'fileText';
  if (MEDIA.has(ext)) return 'fileMedia';
  if (CONFIG.has(ext) || base.startsWith('.')) return 'fileConfig';
  return 'file';
}

/**
 * The BranchLens mark: a git branch whose tip is a lens, a green-to-cyan line on a graphite tile
 * that holds its edge on light and dark pages alike.
 * Same artwork as extension/icon.svg (the toolbar and store icons) and github/brandMark.ts (the
 * github.com pill).
 */
export function Logo({ size = 24 }: { size?: number }) {
  // Gradient ids must be unique per instance, or a second logo on the page reuses the first one's.
  const id = useId().replace(/:/g, '');
  return (
    <svg
      className="logo" width={size} height={size} viewBox="0 0 128 128" aria-hidden="true" focusable="false"
    >
      <defs>
        <linearGradient id={`${id}-line`} gradientUnits="userSpaceOnUse" x1="28" y1="20" x2="104" y2="108">
          <stop offset="0" stopColor="#3FB950" />
          <stop offset="1" stopColor="#22D3EE" />
        </linearGradient>
        <linearGradient id={`${id}-tile`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2D3440" />
          <stop offset="1" stopColor="#171C24" />
        </linearGradient>
      </defs>
      <rect width="128" height="128" rx="30" fill={`url(#${id}-tile)`} />
      <rect x="1" y="1" width="126" height="126" rx="29" fill="none" stroke="#ffffff" strokeOpacity="0.18" strokeWidth="2" />
      <path d="M40 34 L40 94" fill="none" stroke={`url(#${id}-line)`} strokeWidth="11" strokeLinecap="round" />
      <path d="M40 94 C40 76 50 72 63 66" fill="none" stroke={`url(#${id}-line)`} strokeWidth="11" strokeLinecap="round" />
      <circle cx="40" cy="32" r="12" fill={`url(#${id}-line)`} />
      <circle cx="40" cy="96" r="12" fill={`url(#${id}-line)`} />
      <circle cx="80" cy="50" r="22" fill="none" stroke={`url(#${id}-line)`} strokeWidth="11" />
    </svg>
  );
}

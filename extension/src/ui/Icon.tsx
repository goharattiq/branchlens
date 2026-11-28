import type { ReactNode } from 'react';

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
  keyboard: <path d="M1.75 4h12.5v8H1.75zM4.25 6.75h.01M6.75 6.75h.01M9.25 6.75h.01M11.75 6.75h.01M5 9.5h6" />,
  columns: <path d="M2 2.75h12v10.5H2zM8 2.75v10.5" />,
  rows: <path d="M2 2.75h12v10.5H2zM2 8h12" />,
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

/** The BranchLens mark: a lens over a branch. */
export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg
      className="logo" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"
    >
      <circle cx="10.5" cy="10.5" r="7.25" />
      <path d="M16 16l5 5" />
      <circle cx="8" cy="7.5" r="1.25" />
      <circle cx="8" cy="13.5" r="1.25" />
      <circle cx="13" cy="9" r="1.25" />
      <path d="M8 8.75v3.5M13 10.25c0 1.5-2.5 1.25-5 2" />
    </svg>
  );
}

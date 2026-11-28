import type { ReactNode } from 'react';

export type Illustration = 'caughtUp' | 'branches' | 'search' | 'unplugged' | 'folder' | 'broken';

const stroke = {
  fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round',
} as const;

/** Small geometric scenes: a muted outline with one accent-coloured detail. */
const ART: Record<Illustration, ReactNode> = {
  // A stack of reviewed cards with a tick: nothing left to review.
  caughtUp: (
    <>
      <rect x="22" y="14" width="52" height="38" rx="6" {...stroke} opacity="0.35" />
      <rect x="16" y="24" width="64" height="44" rx="6" {...stroke} className="art-surface" />
      <circle cx="48" cy="46" r="13" className="art-accent-fill" />
      <path d="M41.5 46.5l4.5 4.5 8.5-10" {...stroke} className="art-on-accent" />
    </>
  ),
  // Two branches meeting: pick what to compare.
  branches: (
    <>
      <path d="M30 22v52" {...stroke} />
      <path d="M66 34v6a14 14 0 0 1-14 14h-8a14 14 0 0 0-14 14" {...stroke} className="art-accent" />
      <circle cx="30" cy="18" r="6" {...stroke} className="art-surface" />
      <circle cx="30" cy="78" r="6" {...stroke} className="art-surface" />
      <circle cx="66" cy="28" r="6" {...stroke} className="art-accent art-surface" />
    </>
  ),
  // A lens over empty rows: nothing matched.
  search: (
    <>
      <path d="M14 26h34M14 40h22M14 54h28" {...stroke} opacity="0.4" />
      <circle cx="56" cy="46" r="17" {...stroke} className="art-accent art-surface" />
      <path d="M68.5 58.5L82 72" {...stroke} className="art-accent" />
    </>
  ),
  // A plug pulled from its socket: the helper is missing or unreachable.
  unplugged: (
    <>
      <rect x="10" y="34" width="26" height="28" rx="6" {...stroke} />
      <path d="M36 42h8M36 54h8" {...stroke} />
      <path d="M58 40v16a8 8 0 0 0 8 8h4a8 8 0 0 0 8-8V40z" {...stroke} className="art-accent art-surface" />
      <path d="M52 44h6M52 52h6M78 48h8" {...stroke} className="art-accent" />
    </>
  ),
  // A folder with a plus: add a projects folder, or no repos found.
  folder: (
    <>
      <path d="M12 26h24l8 9h40v40H12z" {...stroke} className="art-surface" />
      <circle cx="68" cy="66" r="13" className="art-accent-fill" />
      <path d="M68 60v12M62 66h12" {...stroke} className="art-on-accent" />
    </>
  ),
  // A broken link between two nodes: something failed.
  broken: (
    <>
      <circle cx="22" cy="48" r="9" {...stroke} className="art-surface" />
      <circle cx="74" cy="48" r="9" {...stroke} className="art-surface" />
      <path d="M31 48h9M56 48h9" {...stroke} />
      <path d="M44 38l8 20M52 38l-8 20" {...stroke} className="art-danger" />
    </>
  ),
};

export interface BlankslateProps {
  illustration?: Illustration;
  /** Rendered as the given heading level; omit for a body-only state. */
  title?: string;
  headingLevel?: 1 | 2;
  children?: ReactNode;
  /** Buttons or a form under the text. */
  action?: ReactNode;
  /** `spacious` centres the state in a tall area (whole-page states). */
  spacious?: boolean;
}

/** Primer's blankslate: an illustration, a title, a line of help and the way out. */
export function Blankslate({ illustration, title, headingLevel = 2, children, action, spacious }: BlankslateProps) {
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  return (
    <div className={`screen blankslate${spacious ? ' blankslate-spacious' : ''}`}>
      {illustration && (
        <svg className="blankslate-art" width="96" height="96" viewBox="0 0 96 96" aria-hidden="true" focusable="false">
          {ART[illustration]}
        </svg>
      )}
      {title && <Heading className="blankslate-title">{title}</Heading>}
      {children && <div className="blankslate-body">{children}</div>}
      {action && <div className="blankslate-action">{action}</div>}
    </div>
  );
}

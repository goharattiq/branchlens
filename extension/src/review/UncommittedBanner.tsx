import { Icon } from '../ui/Icon';

/** Most changed files the helper will include (its MAX_WORKTREE_FILES); above it, "Include them" is not offered. */
export const MAX_UNCOMMITTED_FILES = 3000;

export interface UncommittedBannerProps {
  /** The compare's working copy and its count of changed files, when it has any. */
  changes: { path: string; count: number } | null;
  /** The stored choice for this comparison. */
  include: boolean;
  /** The summary on screen includes the working tree. */
  included: boolean;
  /** Why the stored choice could not be applied (the worktree moved on), or null. */
  notice: string | null;
  onChange(include: boolean): void;
}

/** Above the file list: offers a worktree's uncommitted changes, or says they are in and how to drop them. */
export function UncommittedBanner({ changes, include, included, notice, onChange }: UncommittedBannerProps) {
  const hide = <button type="button" className="link-button" onClick={() => onChange(false)}>Hide them</button>;
  let body: React.ReactNode = null;
  if (included) {
    body = <><span>Uncommitted changes included</span> · {hide}</>;
  } else if (include && notice) {
    body = <><span>{notice}</span> · {hide}</>;
  } else if (!include && changes && changes.count > MAX_UNCOMMITTED_FILES) {
    body = <span>{`${changes.count} files have uncommitted changes — too many to include`}</span>;
  } else if (!include && changes) {
    const n = changes.count;
    body = (
      <>
        <span>{`${n} ${n === 1 ? 'file' : 'files'} in ${changes.path} ${n === 1 ? 'has' : 'have'} uncommitted changes.`}</span>
        <button type="button" className="button" onClick={() => onChange(true)}>Include them</button>
      </>
    );
  }
  if (!body) return null;
  return (
    <div className="uncommitted-banner" role="status">
      <Icon name="diffModified" className="uncommitted-banner-icon" />
      {body}
    </div>
  );
}

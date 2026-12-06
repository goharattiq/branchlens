import { useRef, useState } from 'react';
import type { BranchList, CompareSummary, Repo, Worktree } from '../../../shared/types';
import type { RpcError } from '../lib/hostClient';
import { relativeTime } from '../lib/time';
import type { UrlState } from '../lib/urlState';
import { Icon, Logo, type IconName } from '../ui/Icon';
import { onTabListKeyDown } from '../ui/tabs';
import { CopyButton } from '../ui/CopyButton';
import { ThemeToggle } from '../ui/ThemeToggle';
import { tip } from '../ui/Tooltip';
import { GithubLink } from './GithubLink';
import { Popover } from '../ui/Popover';
import { Picker } from './Picker';
import { WorktreesPanel } from './WorktreesPanel';

export interface Progress { viewed: number; total: number }

export interface HeaderProps {
  repos: Repo[];
  repoId?: string;
  base?: string;
  compare?: string;
  branches: BranchList | null;
  /** The repo being reviewed, for the GitHub return-trip link. */
  currentRepo: Repo | null;
  /** Recently used branch names for this repo, most recent first. */
  recent: string[];
  summary: CompareSummary | null;
  tab: UrlState['tab'];
  progress: Progress | null;
  fetching: boolean;
  refreshing: boolean;
  fetchError: RpcError | null;
  onRepo(id: string): void;
  onBase(name: string): void;
  onCompare(name: string): void;
  onTab(tab: UrlState['tab']): void;
  onFetch(): void;
  /** Re-read branches and commits from the local repo (no fetch). */
  onRefresh(): void;
  /** The helper can list worktrees; without it the Worktrees button is not offered. */
  worktreesSupported?: boolean;
  /** Loaded with the branches; null until then. */
  worktrees?: Worktree[] | null;
  worktreesError?: string | null;
}

export function formatSummary(s: CompareSummary): string {
  const adds = s.files.reduce((n, f) => n + (f.additions ?? 0), 0);
  const dels = s.files.reduce((n, f) => n + (f.deletions ?? 0), 0);
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  const uncommitted = s.files.filter((f) => f.uncommitted).length;
  return `${n(s.commits.length, 'commit', 'commits')} · ${n(s.files.length, 'file changed', 'files changed')} · +${adds} −${dels}`
    + (uncommitted > 0 ? ` · ${uncommitted} uncommitted` : '');
}

const DETACHED = 'HEAD';
const branchKey = (b: { name: string }) => b.name;
const branchLabel = (b: { name: string }) => (b.name === DETACHED ? 'detached HEAD' : b.name);
const branchHint = (b: BranchList['branches'][number]) => {
  const age = b.lastCommitTime > 0 ? relativeTime(b.lastCommitTime, Date.now()) : '';
  return [age, b.worktreePath ? 'worktree' : ''].filter(Boolean).join(' · ');
};
const repoKey = (r: Repo) => r.id;
const repoLabel = (r: Repo) => r.displayName;

/** Five blocks split between additions and deletions, as on GitHub. */
export function DiffStat({ additions, deletions }: { additions: number; deletions: number }) {
  const total = additions + deletions;
  const BLOCKS = 5;
  let add = total === 0 ? 0 : Math.round((additions / total) * BLOCKS);
  // Any change on a side earns at least one block.
  if (additions > 0 && add === 0) add = 1;
  if (deletions > 0 && add === BLOCKS) add = BLOCKS - 1;
  const del = total === 0 ? 0 : BLOCKS - add;
  return (
    <span className="diffstat" aria-hidden="true">
      {Array.from({ length: BLOCKS }, (_, i) => (
        <span key={i} className={`diffstat-block${i < add ? ' add' : i < add + del ? ' del' : ''}`} />
      ))}
    </span>
  );
}

const TABS: ReadonlyArray<{ id: UrlState['tab']; label: string; icon: IconName; hint: string }> = [
  { id: 'commits', label: 'Commits', icon: 'commit', hint: 'Commits on compare that are not on base' },
  { id: 'files', label: 'Files changed', icon: 'fileCode', hint: 'File-by-file diff, with Viewed ticks' },
  { id: 'analytics', label: 'Analytics', icon: 'bolt', hint: 'What this branch adds up to: size, shape and commit health' },
];

/** The button beside the repo picker, and the list of working copies it opens. */
function WorktreesButton({ count, repoId, worktrees, error, base, onOpen }: {
  count: number;
  repoId: string;
  worktrees: Worktree[] | null;
  error: string | null;
  base?: string;
  onOpen(w: Worktree): void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={`Worktrees (${count})`}
        {...tip('Worktrees: every working copy of this repo, with its branch, changes and age', { dir: 's', className: `button worktrees-button${open ? ' is-active' : ''}` })}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="folderTree" />
        <span className="counter">{count}</span>
      </button>
      {open && (
        <Popover anchor={button} align="start" onClose={() => setOpen(false)} label="Worktrees" className="notes-panel worktrees-panel">
          <WorktreesPanel worktrees={worktrees} repoId={repoId} error={error} base={base} onOpen={onOpen} onClose={() => setOpen(false)} />
        </Popover>
      )}
    </>
  );
}

export function Header(p: HeaderProps) {
  // The loaded list is current (re-read on Refresh); the repo scan's list only until it arrives.
  const worktreeCount = p.worktrees
    ? p.worktrees.filter((w) => !w.isMain).length
    : p.currentRepo?.worktrees?.length ?? 0;
  const openWorktree = (w: Worktree) => {
    const ref = w.branch ?? w.head;
    if (!ref) return;
    p.onCompare(ref);
    p.onTab('files');
  };
  const branchItems = p.branches?.branches ?? [];
  // While HEAD is detached, "HEAD" is a valid thing to compare.
  const compareItems =
    p.branches && p.branches.current === null
      ? [{ name: DETACHED, kind: 'local' as const, lastCommitTime: 0, worktreePath: null }, ...branchItems]
      : branchItems;
  const counts = p.summary ? { commits: p.summary.commits.length, files: p.summary.files.length } : null;
  const adds = p.summary?.files.reduce((n, f) => n + (f.additions ?? 0), 0) ?? 0;
  const dels = p.summary?.files.reduce((n, f) => n + (f.deletions ?? 0), 0) ?? 0;
  const percent = p.progress && p.progress.total ? (100 * p.progress.viewed) / p.progress.total : 0;

  return (
    <header className="header">
      <div className="header-row header-context">
        <span className="header-brand"><Logo size={24} /><span className="header-wordmark">BranchLens</span></span>
        <Picker
          label="Repo" title="Switch repository" icon="repo" placeholder="Select repo" items={p.repos}
          value={p.repoId ?? null} getKey={repoKey} getLabel={repoLabel} onChange={p.onRepo}
        />
        {p.worktreesSupported && worktreeCount > 0 && (
          <WorktreesButton
            count={worktreeCount} repoId={p.repoId ?? ''} worktrees={p.worktrees ?? null} error={p.worktreesError ?? null}
            base={p.base} onOpen={openWorktree}
          />
        )}
        <span className="header-sep" aria-hidden="true">/</span>
        <span className="header-compare">
          <Picker
            label="Base" title="Choose a base branch" icon="branch" prefix="base:" mono
            placeholder="Select base" items={branchItems} value={p.base ?? null}
            getKey={branchKey} getLabel={branchLabel} getHint={branchHint}
            recentKeys={p.recent} onChange={p.onBase}
          />
          {p.base && <CopyButton text={p.base} label="Copy base branch name" className="copy-button header-copy" />}
          <span className="header-arrow" aria-hidden="true"><Icon name="arrowLeft" /></span>
          <Picker
            label="Compare" title="Choose a branch to review" icon="branch" prefix="compare:" mono
            placeholder="Select compare" items={compareItems} value={p.compare ?? null}
            getKey={branchKey} getLabel={branchLabel} getHint={branchHint}
            recentKeys={p.recent} onChange={p.onCompare}
          />
          {p.compare && p.compare !== DETACHED && (
            <CopyButton text={p.compare} label="Copy compare branch name" className="copy-button header-copy" />
          )}
        </span>
        <span className="header-spacer" />
        {p.summary && (
          <span className="header-stats">
            <span className="header-summary">{formatSummary(p.summary)}</span>
            <DiffStat additions={adds} deletions={dels} />
          </span>
        )}
        <span className="header-actions">
          <button
            type="button" disabled={!p.repoId || p.fetching} onClick={p.onFetch}
            aria-label={p.fetching ? 'Fetching…' : 'Fetch'} aria-busy={p.fetching}
            {...tip(p.fetching ? 'Fetching…' : 'Fetch from remotes (git fetch --prune)', {
              dir: 'sw', className: 'button icon-button',
            })}
          >
            <Icon name={p.fetching ? 'sync' : 'download'} className={p.fetching ? 'is-busy' : undefined} />
          </button>
          <button
            type="button" disabled={!p.repoId || p.refreshing} onClick={p.onRefresh}
            aria-label={p.refreshing ? 'Refreshing…' : 'Refresh'} aria-busy={p.refreshing}
            {...tip(p.refreshing ? 'Refreshing…' : 'Re-read branches and commits from the local repo', { dir: 'sw', className: 'button icon-button' })}
          ><Icon name="sync" className={p.refreshing ? 'is-busy' : undefined} /></button>
          <GithubLink repo={p.currentRepo} base={p.base} compare={p.compare} branches={p.branches} />
          <ThemeToggle compact />
          <button
            type="button" aria-label="Settings" onClick={() => void chrome.runtime.openOptionsPage()}
            {...tip('Project folders, repos and skip rules', { dir: 'sw', className: 'button icon-button' })}
          ><Icon name="gear" /></button>
        </span>
      </div>
      {p.fetchError && (
        <div role="alert" className="notice notice-error header-notice">
          <Icon name="alert" />
          <span>
            <span>Fetch failed: {p.fetchError.message}. </span>
            <span>Try running git fetch in a terminal.</span>
          </span>
        </div>
      )}
      <div className="header-row header-tabs">
        <div className="tabnav" role="tablist" aria-label="Review sections" onKeyDown={onTabListKeyDown}>
          {TABS.map((t) => {
            const count = counts && t.id !== 'analytics' ? (t.id === 'commits' ? counts.commits : counts.files) : null;
            const selected = p.tab === t.id;
            return (
              <button
                key={t.id} type="button" role="tab" aria-selected={selected} tabIndex={selected ? 0 : -1}
                aria-label={count === null ? t.label : `${t.label} (${count})`}
                {...tip(t.hint, { dir: 'se', className: `tab${selected ? ' active' : ''}` })}
                onClick={() => p.onTab(t.id)}
              >
                <Icon name={t.icon} />
                <span>{t.label}</span>
                {count !== null && <span className="counter">{count}</span>}
              </button>
            );
          })}
        </div>
        <span className="header-spacer" />
        {p.progress && (
          <span className="header-progress">
            <span>{`${p.progress.viewed}/${p.progress.total} viewed`}</span>
            <span
              className="progress-bar" role="progressbar" aria-label="Files viewed"
              aria-valuemin={0} aria-valuemax={p.progress.total} aria-valuenow={p.progress.viewed}
            >
              <span className="progress-fill" style={{ width: `${percent}%` }} />
            </span>
          </span>
        )}
      </div>
    </header>
  );
}

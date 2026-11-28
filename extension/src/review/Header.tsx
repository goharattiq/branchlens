import type { BranchList, CompareSummary, Repo } from '../../../shared/types';
import type { RpcError } from '../lib/hostClient';
import { relativeTime } from '../lib/time';
import type { UrlState } from '../lib/urlState';
import { Icon, Logo, type IconName } from '../ui/Icon';
import { onTabListKeyDown } from '../ui/tabs';
import { ThemeToggle } from '../ui/ThemeToggle';
import { Picker } from './Picker';

export interface Progress { viewed: number; total: number }

export interface HeaderProps {
  repos: Repo[];
  repoId?: string;
  base?: string;
  compare?: string;
  branches: BranchList | null;
  /** Recently used branch names for this repo, most recent first. */
  recent: string[];
  summary: CompareSummary | null;
  tab: UrlState['tab'];
  progress: Progress | null;
  fetching: boolean;
  fetchError: RpcError | null;
  onRepo(id: string): void;
  onBase(name: string): void;
  onCompare(name: string): void;
  onTab(tab: UrlState['tab']): void;
  onFetch(): void;
  /** Re-read branches and commits from the local repo (no fetch). */
  onRefresh(): void;
}

export function formatSummary(s: CompareSummary): string {
  const adds = s.files.reduce((n, f) => n + (f.additions ?? 0), 0);
  const dels = s.files.reduce((n, f) => n + (f.deletions ?? 0), 0);
  return `${s.commits.length} commits · ${s.files.length} files changed · +${adds} −${dels}`;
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

const TABS: ReadonlyArray<{ id: UrlState['tab']; label: string; icon: IconName }> = [
  { id: 'commits', label: 'Commits', icon: 'commit' },
  { id: 'files', label: 'Files changed', icon: 'fileCode' },
];

export function Header(p: HeaderProps) {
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
        <span className="header-brand" title="BranchLens"><Logo size={22} /></span>
        <Picker
          label="Repo" title="Switch repository" icon="repo" placeholder="Select repo" items={p.repos}
          value={p.repoId ?? null} getKey={repoKey} getLabel={repoLabel} onChange={p.onRepo}
        />
        <span className="header-sep" aria-hidden="true">/</span>
        <span className="header-compare">
          <Picker
            label="Base" title="Choose a base branch" icon="branch" prefix="base:" mono
            placeholder="Select base" items={branchItems} value={p.base ?? null}
            getKey={branchKey} getLabel={branchLabel} getHint={branchHint}
            recentKeys={p.recent} onChange={p.onBase}
          />
          <span className="header-arrow" aria-hidden="true"><Icon name="arrowLeft" /></span>
          <Picker
            label="Compare" title="Choose a branch to review" icon="branch" prefix="compare:" mono
            placeholder="Select compare" items={compareItems} value={p.compare ?? null}
            getKey={branchKey} getLabel={branchLabel} getHint={branchHint}
            recentKeys={p.recent} onChange={p.onCompare}
          />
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
            type="button" className="button" disabled={!p.repoId || p.fetching} onClick={p.onFetch}
            title="Run git fetch for this repo"
          >
            <Icon name="download" className={p.fetching ? 'is-busy' : undefined} />{p.fetching ? 'Fetching…' : 'Fetch'}
          </button>
          <button
            type="button" className="button icon-button" disabled={!p.repoId} onClick={p.onRefresh}
            aria-label="Refresh" title="Re-read branches and commits from the local repo"
          ><Icon name="sync" /></button>
          <ThemeToggle compact />
          <button
            type="button" className="button icon-button" aria-label="Settings" title="Settings"
            onClick={() => void chrome.runtime.openOptionsPage()}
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
            const count = counts ? (t.id === 'commits' ? counts.commits : counts.files) : null;
            const selected = p.tab === t.id;
            return (
              <button
                key={t.id} type="button" role="tab" aria-selected={selected} tabIndex={selected ? 0 : -1}
                className={`tab${selected ? ' active' : ''}`}
                aria-label={count === null ? t.label : `${t.label} (${count})`}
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

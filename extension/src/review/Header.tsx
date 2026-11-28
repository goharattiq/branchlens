import type { BranchList, CompareSummary, Repo } from '../../../shared/types';
import type { RpcError } from '../lib/hostClient';
import { relativeTime } from '../lib/time';
import type { UrlState } from '../lib/urlState';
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

export function Header(p: HeaderProps) {
  const branchItems = p.branches?.branches ?? [];
  // While HEAD is detached, "HEAD" is a valid thing to compare.
  const compareItems =
    p.branches && p.branches.current === null
      ? [{ name: DETACHED, kind: 'local' as const, lastCommitTime: 0, worktreePath: null }, ...branchItems]
      : branchItems;
  const filesCount = p.summary ? ` (${p.summary.files.length})` : '';
  const commitsCount = p.summary ? ` (${p.summary.commits.length})` : '';

  return (
    <header className="header">
      <div className="header-row">
        <span className="header-field">
          <span className="header-label">Repo</span>
          <Picker
            label="Repo" placeholder="Select repo" items={p.repos} value={p.repoId ?? null}
            getKey={repoKey} getLabel={repoLabel} onChange={p.onRepo}
          />
        </span>
        <span className="header-field">
          <span className="header-label">Base</span>
          <Picker
            label="Base" placeholder="Select base" items={branchItems} value={p.base ?? null}
            getKey={branchKey} getLabel={branchLabel} getHint={branchHint}
            recentKeys={p.recent} onChange={p.onBase}
          />
        </span>
        <span className="header-arrow" aria-hidden="true">←</span>
        <span className="header-field">
          <span className="header-label">Compare</span>
          <Picker
            label="Compare" placeholder="Select compare" items={compareItems} value={p.compare ?? null}
            getKey={branchKey} getLabel={branchLabel} getHint={branchHint}
            recentKeys={p.recent} onChange={p.onCompare}
          />
        </span>
        <button type="button" className="button" disabled={!p.repoId || p.fetching} onClick={p.onFetch}>
          <span aria-hidden="true">⟳ </span>{p.fetching ? 'Fetching…' : 'Fetch'}
        </button>
        <button
          type="button" className="button" disabled={!p.repoId} onClick={p.onRefresh}
          title="Re-read branches and commits from the local repo"
        >Refresh</button>
        {p.summary && <span className="header-summary">{formatSummary(p.summary)}</span>}
      </div>
      {p.fetchError && (
        <div role="alert" className="notice notice-error">
          <span>Fetch failed: {p.fetchError.message}. </span>
          <span>Try running git fetch in a terminal.</span>
        </div>
      )}
      <div className="header-row header-tabs">
        <button
          type="button" className={`tab${p.tab === 'commits' ? ' active' : ''}`} aria-pressed={p.tab === 'commits'}
          onClick={() => p.onTab('commits')}
        >{`Commits${commitsCount}`}</button>
        <button
          type="button" className={`tab${p.tab === 'files' ? ' active' : ''}`} aria-pressed={p.tab === 'files'}
          onClick={() => p.onTab('files')}
        >{`Files changed${filesCount}`}</button>
        <span className="header-spacer" />
        <button type="button" className="button" onClick={() => void chrome.runtime.openOptionsPage()}>
          Settings
        </button>
        {p.progress && (
          <span className="header-progress">
            <span>{`${p.progress.viewed}/${p.progress.total} viewed`}</span>
            <span className="progress-bar" aria-hidden="true">
              <span
                className="progress-fill"
                style={{ width: `${p.progress.total ? (100 * p.progress.viewed) / p.progress.total : 0}%` }}
              />
            </span>
          </span>
        )}
      </div>
    </header>
  );
}

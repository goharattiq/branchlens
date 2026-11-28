export interface UrlState {
  repo?: string;
  base?: string;
  compare?: string;
  tab: 'commits' | 'files';
  /** Selected commit SHAs (Commits tab selection). */
  commits?: string[];
}

export function encodeUrlState(s: UrlState): string {
  const q = new URLSearchParams();
  if (s.repo) q.set('repo', s.repo);
  if (s.base) q.set('base', s.base);
  if (s.compare) q.set('compare', s.compare);
  q.set('tab', s.tab);
  if (s.commits && s.commits.length > 0) q.set('commits', s.commits.join(','));
  return q.toString();
}

export function decodeUrlState(query: string): UrlState {
  const q = new URLSearchParams(query);
  const state: UrlState = { tab: q.get('tab') === 'commits' ? 'commits' : 'files' };
  const repo = q.get('repo');
  const base = q.get('base');
  const compare = q.get('compare');
  if (repo) state.repo = repo;
  if (base) state.base = base;
  if (compare) state.compare = compare;
  const commits = (q.get('commits') ?? '').split(',').filter(Boolean);
  if (commits.length > 0) state.commits = commits;
  return state;
}

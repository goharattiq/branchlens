export interface UrlState {
  repo?: string;
  base?: string;
  compare?: string;
  tab: 'commits' | 'files' | 'analytics';
  /** Selected commit SHAs (Commits tab selection). */
  commits?: string[];
  /**
   * A GitHub hand-off waiting to be resolved: `owner/repo` and the branch names read from the
   * github.com page. They are replaced by `repo`/`base`/`compare` as soon as a local repo and its
   * branches are known (see review/useGithubHandoff).
   */
  gh?: string;
  ghBase?: string;
  ghCompare?: string;
}

export function encodeUrlState(s: UrlState): string {
  const q = new URLSearchParams();
  if (s.repo) q.set('repo', s.repo);
  if (s.base) q.set('base', s.base);
  if (s.compare) q.set('compare', s.compare);
  q.set('tab', s.tab);
  if (s.commits && s.commits.length > 0) q.set('commits', s.commits.join(','));
  if (s.gh) q.set('gh', s.gh);
  if (s.ghBase) q.set('ghBase', s.ghBase);
  if (s.ghCompare) q.set('ghCompare', s.ghCompare);
  return q.toString();
}

export function decodeUrlState(query: string): UrlState {
  const q = new URLSearchParams(query);
  const tab = q.get('tab');
  const state: UrlState = { tab: tab === 'commits' || tab === 'analytics' ? tab : 'files' };
  const repo = q.get('repo');
  const base = q.get('base');
  const compare = q.get('compare');
  if (repo) state.repo = repo;
  if (base) state.base = base;
  if (compare) state.compare = compare;
  const commits = (q.get('commits') ?? '').split(',').filter(Boolean);
  if (commits.length > 0) state.commits = commits;
  const gh = q.get('gh');
  const ghBase = q.get('ghBase');
  const ghCompare = q.get('ghCompare');
  // A hand-off needs the repository; branch names alone have nothing to resolve against.
  if (gh && gh.includes('/')) {
    state.gh = gh;
    if (ghBase) state.ghBase = ghBase;
    if (ghCompare) state.ghCompare = ghCompare;
  }
  return state;
}

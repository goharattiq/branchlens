import type { BranchList, Repo } from '../../../shared/types';

/**
 * Turning a GitHub comparison into a local one: which repository on disk is that `owner/repo`, and
 * which local refs are its base and compare branches.
 */

/** `owner/repo` from a remote URL (`git@github.com:o/r.git`, `https://github.com/o/r`, …), else null. */
export function remoteSlug(remote: string): string | null {
  const trimmed = remote.trim();
  if (trimmed === '') return null;
  let host: string;
  let path: string;
  const scp = /^(?:[^@/]+@)?([^/:]+):(.+)$/.exec(trimmed); // scp-like syntax: [user@]host:path
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      host = url.hostname;
      path = url.pathname;
    } catch {
      return null;
    }
  } else if (scp) {
    host = scp[1];
    path = scp[2];
  } else {
    return null;
  }
  if (!/^(www\.)?github\.com$/i.test(host)) return null;
  const segs = path.replace(/^\/+/, '').split('/').filter((p) => p !== '');
  if (segs.length < 2) return null;
  const repo = segs[1].replace(/\.git$/, '');
  return repo === '' ? null : `${segs[0]}/${repo}`;
}

/** Case-insensitive slug comparison (GitHub owners and repo names are case-insensitive). */
export const sameSlug = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** How a repo was matched; `name` is a guess from the folder name and is reported to the user as such. */
export type RepoMatch = { repo: Repo; by: 'remote' | 'name' };

/** The repo whose remotes point at `slug`, else one whose folder name is the GitHub repo name. */
export function matchRepo(repos: Repo[], slug: string): RepoMatch | null {
  const byRemote = repos.filter((r) => (r.remotes ?? []).some((u) => {
    const s = remoteSlug(u);
    return s !== null && sameSlug(s, slug);
  }));
  if (byRemote.length > 0) return { repo: byRemote[0], by: 'remote' };

  const name = slug.slice(slug.indexOf('/') + 1);
  const leaf = (r: Repo) => r.displayName.slice(r.displayName.lastIndexOf('/') + 1);
  const byName = repos.filter((r) => leaf(r).toLowerCase() === name.toLowerCase());
  // An ambiguous folder-name guess is no better than none: the user picks the repo themselves.
  return byName.length === 1 ? { repo: byName[0], by: 'name' } : null;
}

const has = (list: BranchList, name: string) => list.branches.some((b) => b.name === name);

/**
 * The local ref standing for a GitHub branch.
 *
 * `prefer: 'local'` is for the branch under review — the point of BranchLens is the work in the local
 * checkout, so a local branch of that name wins over the remote-tracking copy. `prefer: 'remote'` is
 * for the base, where `origin/main` is what GitHub compared against.
 */
export function matchRef(list: BranchList, name: string, prefer: 'local' | 'remote'): string | null {
  const local = has(list, name) ? name : null;
  const tracking = has(list, `origin/${name}`) ? `origin/${name}` : null;
  // `upstream/feature` stands for `feature`; `origin/team/feature` does not.
  const other = list.branches.find((b) => b.kind === 'remote' && b.name.slice(b.name.indexOf('/') + 1) === name)?.name ?? null;
  const order = prefer === 'local' ? [local, tracking, other] : [tracking, local, other];
  return order.find((r): r is string => r !== null) ?? null;
}

import { useEffect, useState } from 'react';
import type { BranchList, Repo } from '../../../shared/types';
import { matchRef, matchRepo } from '../lib/ghMatch';
import type { Selection } from './useSelection';

/**
 * Resolves a hand-off from a github.com comparison (`?gh=owner/repo&ghBase=…&ghCompare=…`) into a
 * local repo and local refs, then drops the hand-off parameters from the URL.
 *
 * What could not be resolved is reported rather than guessed: the normal defaults take over and the
 * banner says what happened, so the picked comparison is never silently something else.
 */
export interface HandoffNotice {
  /** The `owner/repo` the hand-off named. */
  slug: string;
  /** Null when no local repo could be identified. */
  repoName: string | null;
  /** How the repo was found; a folder-name match is a guess worth mentioning. */
  matchedBy: 'remote' | 'name' | null;
  /** GitHub branch names with no local (or remote-tracking) ref. */
  missing: string[];
}

/** True when the notice is worth putting on screen (a clean remote match needs no explaining). */
export function noticeWorthShowing(n: HandoffNotice): boolean {
  return n.repoName === null || n.matchedBy === 'name' || n.missing.length > 0;
}

export interface GithubHandoff {
  /** Pending until the repo and the refs are settled; the ordinary defaults stay out of the way. */
  pending: boolean;
  notice: HandoffNotice | null;
  dismiss(): void;
}

export function useGithubHandoff(
  sel: Selection,
  repos: Repo[],
  branches: BranchList | null,
  discovering: boolean,
): GithubHandoff {
  const { state, setState } = sel;
  const { gh, ghBase, ghCompare, repo } = state;
  const [notice, setNotice] = useState<HandoffNotice | null>(null);

  // 1. owner/repo -> a repo on disk. Nothing to decide until the first scan has settled.
  useEffect(() => {
    if (!gh || discovering) return;
    const match = matchRepo(repos, gh);
    if (!match) {
      setNotice({ slug: gh, repoName: null, matchedBy: null, missing: [] });
      setState((s) => ({ ...s, gh: undefined, ghBase: undefined, ghCompare: undefined }));
      return;
    }
    setNotice({ slug: gh, repoName: match.repo.displayName, matchedBy: match.by, missing: [] });
    if (repo !== match.repo.id) setState((s) => ({ ...s, repo: match.repo.id }));
  }, [gh, discovering, repos, repo, setState]);

  // 2. Branch names -> refs in that repo, once its branches are listed.
  useEffect(() => {
    if (!gh || !repo || !branches) return;
    const base = ghBase ? matchRef(branches, ghBase, 'remote') : null;
    const compare = ghCompare ? matchRef(branches, ghCompare, 'local') : null;
    const missing = [
      ...(ghBase && !base ? [ghBase] : []),
      ...(ghCompare && !compare ? [ghCompare] : []),
    ];
    setNotice((n) => (n && n.slug === gh ? { ...n, missing } : n));
    setState((s) => ({
      ...s,
      ...(base ? { base } : {}),
      ...(compare ? { compare } : {}),
      gh: undefined,
      ghBase: undefined,
      ghCompare: undefined,
    }));
  }, [gh, repo, branches, ghBase, ghCompare, setState]);

  return { pending: !!gh, notice, dismiss: () => setNotice(null) };
}

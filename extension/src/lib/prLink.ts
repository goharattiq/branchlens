/**
 * The return trip to github.com: from a local review, open the same comparison as a pull request.
 *
 * Everything here is a plain URL builder — no token, no network. The link lands on github.com's
 * compare page with the PR form expanded; if a pull request for the branch already exists, GitHub's
 * own page says so, so there is nothing to detect here.
 */
import type { BranchList, Repo } from '../../../shared/types';
import { remoteSlug } from './ghMatch';

/** GitHub rejects a description over 65 536 bytes; keep well under it, and under a safe URL length. */
const BODY_MAX = 6000;

/** `owner/repo` for the repo's first GitHub remote, or null when it has none. */
export function githubSlug(repo: Repo | null | undefined): string | null {
  for (const url of repo?.remotes ?? []) {
    const slug = remoteSlug(url);
    if (slug) return slug;
  }
  return null;
}

/** A branch name without a leading `origin/`, as github.com names it. */
export function bareBranch(name: string): string {
  return name.replace(/^origin\//, '');
}

/** Is the compare branch on origin? Without it, github.com's compare page has nothing to show. */
export function comparePushed(branches: BranchList | null | undefined, compare: string): boolean {
  const bare = bareBranch(compare);
  return !!branches?.branches.some((b) => b.kind === 'remote' && b.name === `origin/${bare}`);
}

/** A branch name for a URL path: encoded, but with its slashes kept, as GitHub writes them. */
const seg = (name: string) => encodeURIComponent(bareBranch(name)).replace(/%2F/g, '/');
/** Cuts on code points, so an emoji is never split into a lone surrogate (encodeURIComponent throws on one). */
const truncate = (s: string) => {
  const chars = Array.from(s);
  return chars.length <= BODY_MAX ? s : `${chars.slice(0, BODY_MAX - 1).join('')}…`;
};

/**
 * The github.com compare page for `base...compare`, with the pull request form open. A `body` is the
 * draft description; it is truncated to stay inside GitHub's limit and a safe URL length.
 */
export function compareUrl(slug: string, base: string, compare: string, body?: string): string {
  let url = `https://github.com/${slug}/compare/${seg(base)}...${seg(compare)}?expand=1`;
  if (body && body.trim() !== '') url += `&body=${encodeURIComponent(truncate(body))}`;
  return url;
}

/**
 * Reading a GitHub comparison out of a page URL.
 *
 * Nothing here touches the network or the DOM: the content script passes it `location.href`, and the
 * review page uses the same parser for the hand-off parameters it is opened with.
 */

/** A comparison detected on github.com. `base`/`compare` are absent when the URL does not name them. */
export interface GhCompare {
  /** `owner/repo`, as written in the URL. */
  slug: string;
  /** The page the comparison was read from. */
  kind: 'compare' | 'pull';
  /** Branch names with any `owner:` fork prefix stripped; absent when the URL carries no refs. */
  base?: string;
  compare?: string;
  /** Pull request number, for the `pull` kind. */
  pull?: number;
}

/** Path segments that can never be a repository name. */
const RESERVED_OWNERS = new Set([
  'orgs', 'organizations', 'settings', 'notifications', 'explore', 'topics', 'collections', 'events',
  'marketplace', 'sponsors', 'codespaces', 'pulls', 'issues', 'search', 'new', 'login', 'join', 'about',
  'features', 'pricing', 'enterprise', 'apps', 'users', 'site', 'contact', 'security', 'account',
]);

const isHostGitHub = (host: string) => host === 'github.com' || host === 'www.github.com';

/**
 * `fork-owner:branch` or `fork-owner:repo:branch` -> `branch`; a plain name is returned unchanged.
 * Git branch names can't contain `:`, so everything up to the last one is the fork's qualifier.
 */
export function stripForkPrefix(ref: string): string {
  const at = ref.lastIndexOf(':');
  return at === -1 ? ref : ref.slice(at + 1);
}

/**
 * Splits a compare spec. GitHub writes three-dot (`base...head`) and two-dot (`base..head`) ranges, and
 * a single ref means "the default branch against this one". Branch names may themselves contain dots,
 * so the separator is taken to be the first `...` (then the first `..`) in the spec.
 */
export function splitCompareSpec(spec: string): { base?: string; compare?: string } {
  const three = spec.indexOf('...');
  if (three > 0) {
    return { base: stripForkPrefix(spec.slice(0, three)), compare: stripForkPrefix(spec.slice(three + 3)) };
  }
  const two = spec.indexOf('..');
  if (two > 0) {
    return { base: stripForkPrefix(spec.slice(0, two)), compare: stripForkPrefix(spec.slice(two + 2)) };
  }
  // `/compare/some-branch`: only the branch to review is named.
  return spec === '' ? {} : { compare: stripForkPrefix(spec) };
}

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part; // a stray `%` is not worth dropping the whole detection for
  }
}

/**
 * Reads a comparison out of a github.com URL, or returns null when the page is not one.
 *
 * Recognised: `/owner/repo/compare/<spec>` (with or without refs) and `/owner/repo/pull/<n>` and its
 * sub-pages. A pull request URL carries no refs, so `base`/`compare` come from the page itself.
 */
export function parseGitHubUrl(href: string): GhCompare | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !isHostGitHub(url.hostname)) return null;
  const parts = url.pathname.split('/').filter((p) => p !== '');
  if (parts.length < 3) return null;
  const [owner, repo, section, ...rest] = parts;
  if (RESERVED_OWNERS.has(owner.toLowerCase()) || owner.startsWith('.') || repo === '') return null;
  const slug = `${decode(owner)}/${decode(repo)}`;

  if (section === 'compare') {
    // The spec can contain encoded slashes; everything after /compare/ belongs to it.
    const spec = decode(rest.join('/'));
    return { slug, kind: 'compare', ...splitCompareSpec(spec) };
  }
  if (section === 'pull' || section === 'pulls') {
    const n = Number(rest[0]);
    if (!Number.isInteger(n) || n <= 0) return null;
    return { slug, kind: 'pull', pull: n };
  }
  return null;
}

/**
 * Branch names on a pull request page, which the URL does not carry. GitHub renders them as
 * `.base-ref` / `.head-ref`; if that markup ever changes, detection degrades to the repository alone
 * rather than guessing.
 */
function refsFromPullPage(doc: Document): { base?: string; compare?: string } {
  const text = (sel: string) => {
    const value = doc.querySelector(sel)?.textContent?.trim();
    return value ? stripForkPrefix(value) : undefined;
  };
  return { base: text('.base-ref'), compare: text('.head-ref') };
}

/** What the page at `href` describes, with a pull request's refs read from `doc`. */
export function detectComparison(href: string, doc: Document): GhCompare | null {
  const found = parseGitHubUrl(href);
  if (found === null || found.kind !== 'pull') return found;
  const refs = refsFromPullPage(doc);
  return {
    ...found,
    ...(refs.base ? { base: refs.base } : {}),
    ...(refs.compare ? { compare: refs.compare } : {}),
  };
}

/** Short label for the detected comparison: `base…compare`, else the branch, else the PR number. */
export function comparisonLabel(d: GhCompare): string {
  if (d.base && d.compare) return `${d.base}…${d.compare}`;
  if (d.compare) return d.compare;
  return d.pull ? `#${d.pull}` : d.slug;
}

import { useEffect, useState } from 'react';
import type { HostInfo } from '../../../shared/types';
import { hostClient } from './hostClient';

/**
 * What the installed git helper can do. The extension updates from the store, but the helper is
 * reinstalled by hand, so a newer page can be talking to an older helper. An older helper silently
 * ignores parameters it doesn't know, so a feature that depends on one is offered only when the
 * helper says it supports it.
 */

let info: Promise<HostInfo | null> | null = null;

/** The helper's `hostInfo`, asked once per page; null when it can't be reached. */
export function loadHostInfo(): Promise<HostInfo | null> {
  info ??= hostClient.call<HostInfo>('hostInfo').then((i) => i ?? null, () => null);
  return info;
}

export function __resetHostInfo(): void {
  info = null;
}

/**
 * False only for a helper that answered and predates `git diff -w` support. An unreachable helper
 * counts as capable: its errors already show where the diffs would be.
 */
export function supportsIgnoreWhitespace(i: Partial<HostInfo> | null | undefined): boolean {
  return !(i && typeof i.version === 'string' && i.supportsIgnoreWhitespace !== true);
}

export function useIgnoreWhitespaceSupported(): boolean {
  const [ok, setOk] = useState(true);
  useEffect(() => {
    let alive = true;
    void loadHostInfo().then((i) => { if (alive) setOk(supportsIgnoreWhitespace(i)); });
    return () => { alive = false; };
  }, []);
  return ok;
}

/**
 * True only for a helper that answered and says it has `listWorktrees`. Unlike the whitespace option,
 * an unreachable or older helper counts as NOT supporting it: the Worktrees view is hidden rather than
 * offered and failing.
 */
export function supportsWorktrees(i: Partial<HostInfo> | null | undefined): boolean {
  return i?.supportsWorktrees === true;
}

export function useWorktreesSupported(): boolean {
  return useWorktreesSupport() === true;
}

/** Like useWorktreesSupported, but null until the helper has answered (or failed to). */
export function useWorktreesSupport(): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void loadHostInfo().then((i) => { if (alive) setOk(supportsWorktrees(i)); });
    return () => { alive = false; };
  }, []);
  return ok;
}

/**
 * True only for a helper that answered and says it has `listDirs` (folder-path autocomplete). An
 * unreachable or older helper counts as NOT supporting it: the folder field stays a plain text box.
 */
export function supportsListDirs(i: Partial<HostInfo> | null | undefined): boolean {
  return i?.supportsListDirs === true;
}

/** False until the helper has answered, and for one that can't list folders. */
export function useListDirsSupported(): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    let alive = true;
    void loadHostInfo().then((i) => { if (alive) setOk(supportsListDirs(i)); });
    return () => { alive = false; };
  }, []);
  return ok;
}

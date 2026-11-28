import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FileChange } from '../../../shared/types';
import { effectiveRules, matchSkip } from '../lib/rules';
import { storage } from '../lib/storage';
import { markViewed, progress, unmarkViewed, viewedKey, viewedStateFor, type ViewedState } from '../lib/viewed';
import { DiffCard } from './DiffCard';
import { FileMenu } from './FileMenu';
import { buildTree, FileTree, filterFiles, type TreeFileState } from './FileTree';
import type { Progress } from './Header';
import { Blankslate } from '../ui/Blankslate';
import { Icon } from '../ui/Icon';
import { FilesSkeleton } from '../ui/Skeleton';
import { ShortcutHelp } from './ShortcutHelp';
import { useShortcuts } from './useShortcuts';

export interface FilesTabProps {
  files: FileChange[];
  /** Diff endpoints (merge-base and compare SHA for the branch view). */
  from: string;
  to: string;
  repoId: string;
  base: string;
  compare: string;
  /** Set when the cards show a merge commit's own changes; passed to every card. */
  source?: { kind: 'merge'; commit: string };
  /**
   * The blob the Viewed state of a file is tracked against; null when the file has no branch-level
   * state (its Viewed checkbox is hidden). Defaults to the file's own `newBlob`.
   */
  viewedBlobFor?(file: FileChange): string | null;
  onActiveFileChange?(path: string): void;
  /** Called whenever the viewed / skipped state or the file list changes. */
  onProgress?(p: Progress): void;
}

export function FilesTab(props: FilesTabProps) {
  const { files, from, to, repoId, base, compare, source, viewedBlobFor, onActiveFileChange, onProgress } = props;
  const [query, setQuery] = useState('');
  const [viewed, setViewed] = useState<Record<string, string>>({});
  const [rulesGlobal, setRulesGlobal] = useState<string[] | null>(null);
  const [rulesRepo, setRulesRepo] = useState<Record<string, string[]>>({});
  const [mode, setMode] = useState<'split' | 'unified'>('unified');
  const [ready, setReady] = useState(false);
  /**
   * Manual header toggles only. Each remembers the file's derived state (viewed state + skip rule)
   * at the time; it stops applying as soon as that state changes, so the default takes over again.
   */
  const [override, setOverride] = useState<Record<string, { expanded: boolean; sig: string }>>({});
  /** Files whose last Viewed write failed. */
  const [saveErrors, setSaveErrors] = useState<Record<string, true>>({});
  const [active, setActive] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const cards = useRef(new Map<string, HTMLElement>());
  const filterInput = useRef<HTMLInputElement>(null);
  const writes = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    let alive = true;
    void Promise.all([
      storage.get('viewed'), storage.get('rulesGlobal'), storage.get('rulesRepo'), storage.get('prefs'),
    ]).then(([v, g, r, prefs]) => {
      if (!alive) return;
      setViewed(v);
      setRulesGlobal(g);
      setRulesRepo(r);
      setMode(prefs.diffMode);
      setReady(true);
    });
    const offs = [
      storage.onChange('viewed', setViewed),
      storage.onChange('rulesGlobal', setRulesGlobal),
      storage.onChange('rulesRepo', setRulesRepo),
      storage.onChange('prefs', (p) => setMode(p.diffMode)),
    ];
    return () => { alive = false; offs.forEach((off) => off()); };
  }, []);

  const rules = useMemo(() => effectiveRules(rulesGlobal, rulesRepo[repoId]), [rulesGlobal, rulesRepo, repoId]);
  const skipRule = useCallback((f: FileChange) => matchSkip(f, rules), [rules]);
  const keyOf = useCallback((f: FileChange) => viewedKey(repoId, base, compare, f.path), [repoId, base, compare]);
  const blobOf = useCallback((f: FileChange) => (viewedBlobFor ? viewedBlobFor(f) : f.newBlob), [viewedBlobFor]);
  const viewedOf = useCallback(
    (f: FileChange): ViewedState => {
      const blob = blobOf(f);
      return blob === null ? 'unviewed' : viewedStateFor(viewed, keyOf(f), blob);
    },
    [viewed, keyOf, blobOf],
  );

  const prog = useMemo(
    () => progress(files, (f) => skipRule(f) !== null, viewedOf),
    [files, skipRule, viewedOf],
  );
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  useEffect(() => {
    if (ready) onProgressRef.current?.({ viewed: prog.viewed, total: prog.total });
  }, [ready, prog.viewed, prog.total]);

  const visible = useMemo(() => filterFiles(files, query), [files, query]);
  const tree = useMemo(() => buildTree(visible), [visible]);

  const treeState = (f: FileChange): TreeFileState =>
    skipRule(f) ? 'skipped' : viewedOf(f) === 'viewed' ? 'viewed' : 'unreviewed';

  const sigOf = (f: FileChange) => `${viewedOf(f)}|${skipRule(f) !== null}`;

  // Drop manual choices as soon as the file's derived state moves on, so A -> B -> A never revives one.
  useEffect(() => {
    setOverride((cur) => {
      const byPath = new Map(files.map((f) => [f.path, f]));
      const kept = Object.entries(cur).filter(([path, o]) => {
        const f = byPath.get(path);
        return f !== undefined && o.sig === sigOf(f);
      });
      return kept.length === Object.keys(cur).length ? cur : Object.fromEntries(kept);
    });
    // sigOf is derived from exactly these inputs.
  }, [files, viewedOf, skipRule]);

  const isExpanded = (f: FileChange) => {
    const o = override[f.path];
    if (o && o.sig === sigOf(f)) return o.expanded;
    return !(skipRule(f) !== null || viewedOf(f) === 'viewed');
  };

  const toggleViewed = (f: FileChange) => {
    const blob = blobOf(f);
    if (blob === null) return;
    const key = keyOf(f);
    const nowViewed = viewedOf(f) !== 'viewed';
    const had = Object.prototype.hasOwnProperty.call(viewed, key);
    const prev = viewed[key];
    setSaveErrors(({ [f.path]: _cleared, ...rest }) => rest);
    setOverride(({ [f.path]: _dropped, ...rest }) => rest);
    // Optimistic: the card collapses/expands through the default for its new viewed state.
    setViewed((v) => (nowViewed ? markViewed(v, key, blob) : unmarkViewed(v, key)));
    // Read-modify-write so a stale in-memory copy never clobbers marks written by other tabs.
    // Failures are handled inside, so one failed write can never break the chain for later ones.
    writes.current = writes.current.then(async () => {
      try {
        const store = await storage.get('viewed');
        await storage.set('viewed', nowViewed ? markViewed(store, key, blob) : unmarkViewed(store, key));
      } catch {
        setViewed((v) => (had ? markViewed(v, key, prev) : unmarkViewed(v, key)));
        setSaveErrors((e) => ({ ...e, [f.path]: true }));
      }
    });
  };

  const chooseMode = (next: 'split' | 'unified') => {
    setMode(next);
    // Read-modify-write so other preferences are never clobbered; a failed write only loses persistence.
    writes.current = writes.current.then(async () => {
      try {
        await storage.set('prefs', { ...(await storage.get('prefs')), diffMode: next });
      } catch {
        // The choice still applies for this page.
      }
    });
  };

  const toggleExpanded = (f: FileChange) =>
    setOverride((o) => ({ ...o, [f.path]: { expanded: !isExpanded(f), sig: sigOf(f) } }));

  const select = (path: string) => {
    setActive(path);
    cards.current.get(path)?.scrollIntoView?.({ block: 'start' });
    onActiveFileChange?.(path);
  };

  const register = (path: string) => (el: HTMLElement | null) => {
    if (el) cards.current.set(path, el);
    else cards.current.delete(path);
  };

  /** The last file navigated to, else the topmost card at or below the viewport top, else the first. */
  const currentFile = (): FileChange | undefined => {
    const navigated = visible.find((f) => f.path === active);
    if (navigated) return navigated;
    return visible.find((f) => (cards.current.get(f.path)?.getBoundingClientRect().top ?? -1) >= 0) ?? visible[0];
  };
  const step = (delta: 1 | -1) => {
    // From no (visible) active file, both directions start at the first file.
    const at = visible.findIndex((f) => f.path === active);
    const target = at === -1 ? visible[0] : visible[at + delta];
    if (target) select(target.path);
  };
  useShortcuts({
    next: () => { if (ready && !helpOpen) step(1); },
    prev: () => { if (ready && !helpOpen) step(-1); },
    toggleViewed: () => {
      if (!ready || helpOpen) return;
      const f = currentFile();
      if (f) toggleViewed(f);
    },
    toggleExpanded: () => {
      if (!ready || helpOpen) return;
      const f = currentFile();
      if (f) toggleExpanded(f);
    },
    focusFilter: () => { if (ready && !helpOpen) filterInput.current?.focus(); },
    showHelp: () => { if (ready) setHelpOpen(true); },
  });

  if (!ready) return <FilesSkeleton />;

  return (
    <div className="files-tab">
      <aside className="files-sidebar">
        <div className="files-filter-wrap">
          <Icon name="search" className="files-filter-icon" />
          <input
            type="text" className="text-input files-filter" placeholder="Filter files"
            aria-label="Filter files" ref={filterInput} value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              // First Esc clears the filter, the next one leaves the field.
              if (query) setQuery('');
              else e.currentTarget.blur();
            }}
          />
          <kbd className="files-filter-kbd" aria-hidden="true">/</kbd>
        </div>
        <nav className="file-tree" aria-label="File tree">
          <FileTree
            nodes={tree} stateFor={treeState} activePath={active} onSelect={select}
            renderActions={(f) => <FileMenu repoId={repoId} path={f.path} />}
          />
        </nav>
      </aside>
      <div className="files-cards">
        <div className="files-toolbar">
          <div className="diff-toolbar" role="group" aria-label="Diff layout">
            {(['unified', 'split'] as const).map((m) => (
              <button
                key={m} type="button" className={`diff-toolbar-button${mode === m ? ' active' : ''}`}
                aria-pressed={mode === m} onClick={() => chooseMode(m)}
              >
                <Icon name={m === 'unified' ? 'rows' : 'columns'} />{m === 'unified' ? 'Unified' : 'Split'}
              </button>
            ))}
          </div>
          <button type="button" className="shortcut-hint" onClick={() => setHelpOpen(true)}>Press ? for shortcuts</button>
        </div>
        {visible.length === 0 && (
          <Blankslate illustration={query.trim() ? 'search' : 'caughtUp'}>
            {query.trim() ? `No files match "${query.trim()}".` : 'No files changed.'}
          </Blankslate>
        )}
        {visible.map((f) => (
          <DiffCard
            key={f.path}
            file={f} from={from} to={to} repoId={repoId} mode={mode} source={source}
            skippedBy={skipRule(f)?.pattern ?? null}
            viewedState={viewedOf(f)}
            hideViewed={blobOf(f) === null}
            onToggleViewed={() => toggleViewed(f)}
            expanded={isExpanded(f)}
            onToggleExpanded={() => toggleExpanded(f)}
            saveError={saveErrors[f.path] ? "Couldn't save viewed state" : null}
            registerRef={register(f.path)}
            active={active === f.path}
          />
        ))}
      </div>
      {helpOpen && <ShortcutHelp onClose={() => setHelpOpen(false)} />}
    </div>
  );
}

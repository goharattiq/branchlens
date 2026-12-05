import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FileChange } from '../../../shared/types';
import { DIFF_MODES, type DiffMode } from '../lib/diffMode';
import { editorLabel, editorUrl } from '../lib/editor';
import { notesKey, useNotes, type Note } from '../lib/notes';
import { usePrefs } from '../lib/prefs';
import { matchSkip } from '../lib/rules';
import { useSkipRules } from '../lib/useSkipRules';
import { storage } from '../lib/storage';
import { markViewed, progress, unmarkViewed, viewedKey, viewedStateFor, type ViewedState } from '../lib/viewed';
import { DiffCard } from './DiffCard';
import { FileMenu } from './FileMenu';
import { buildNodes, dirPaths, FileTree, filesUnder, filterFiles, type TreeFileState } from './FileTree';
import { TreeOptions } from './TreeOptions';
import type { Progress } from './Header';
import { Blankslate } from '../ui/Blankslate';
import { Icon } from '../ui/Icon';
import { tip } from '../ui/Tooltip';
import { FilesSkeleton } from '../ui/Skeleton';
import type { NotesHandlers } from './DiffRows';
import { NotesPanel } from './NotesPanel';
import { PreflightSummary } from './PreflightSummary';
import { usePreflight } from './usePreflight';
import { SEVERITY_ORDER, type Finding } from '../lib/preflight';
import { useReviewEnv } from './ReviewEnv';
import { useIgnoreWhitespaceSupported } from '../lib/helperInfo';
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
  /** The worktree whose uncommitted changes are in `files` (branch view only). */
  worktree?: { path: string; compare: string };
  onActiveFileChange?(path: string): void;
  /** Called whenever the viewed / skipped state or the file list changes. */
  onProgress?(p: Progress): void;
}

export function FilesTab(props: FilesTabProps) {
  const { files, from, to, repoId, base, compare, source, viewedBlobFor, worktree, onActiveFileChange, onProgress } = props;
  const [query, setQuery] = useState('');
  const [viewed, setViewed] = useState<Record<string, string>>({});
  const { rules, ready: rulesReady } = useSkipRules(repoId);
  const { prefs, ready: prefsReady, update: updatePrefs } = usePrefs();
  const mode = prefs.diffMode;
  const [viewedReady, setViewedReady] = useState(false);
  const ready = viewedReady && rulesReady && prefsReady;
  const { checkout } = useReviewEnv();
  // Line numbers in a commit view belong to that commit, not the branch tip, so notes stay on the branch view.
  const notesOn = !source && !viewedBlobFor;
  const notesApi = useNotes(notesOn ? notesKey(repoId, base, compare) : null);
  /**
   * Manual header toggles only. Each remembers the file's derived state (viewed state + skip rule)
   * at the time; it stops applying as soon as that state changes, so the default takes over again.
   */
  const [override, setOverride] = useState<Record<string, { expanded: boolean; sig: string }>>({});
  /** Files whose last Viewed write failed. */
  const [saveErrors, setSaveErrors] = useState<Record<string, true>>({});
  const [active, setActive] = useState<string | null>(null);
  /** Collapsed directories / group headings in the sidebar, by node path. */
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [helpOpen, setHelpOpen] = useState(false);
  const cards = useRef(new Map<string, HTMLElement>());
  const filterInput = useRef<HTMLInputElement>(null);
  const writes = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    let alive = true;
    void storage.get('viewed').then((v) => {
      if (!alive) return;
      setViewed(v);
      setViewedReady(true);
    });
    const off = storage.onChange('viewed', setViewed);
    return () => { alive = false; off(); };
  }, []);

  const skipRule = useCallback((f: FileChange) => matchSkip(f, rules), [rules]);
  const keyOf = useCallback((f: FileChange) => viewedKey(repoId, base, compare, f.path), [repoId, base, compare]);
  const blobOf = useCallback((f: FileChange) => {
    const blob = viewedBlobFor ? viewedBlobFor(f) : f.newBlob;
    // All-zero on a file that isn't deleted: it vanished from disk while being listed; nothing to tick against.
    return blob !== null && f.status !== 'D' && /^0+$/.test(blob) ? null : blob;
  }, [viewedBlobFor]);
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

  const matching = useMemo(() => filterFiles(files, query), [files, query]);
  // In the sidebar's order (grouping and sort included), so the cards read top to bottom like the tree.
  const listed = useMemo(() => {
    const shown = prefs.hideViewed ? matching.filter((f) => viewedOf(f) !== 'viewed') : matching;
    return buildNodes(shown, prefs.treeGroup, prefs.treeSort).flatMap(filesUnder);
  }, [matching, prefs.hideViewed, prefs.treeGroup, prefs.treeSort, viewedOf]);
  const hiddenViewed = matching.length - listed.length;

  // An older helper ignores `ignoreWhitespace`; the toggle is then off rather than claiming to work.
  const wsSupported = useIgnoreWhitespaceSupported();
  const ignoreWhitespace = prefs.ignoreWhitespace && wsSupported;

  // Pre-flight: scan the whole comparison, then list only the files with something to fix.
  const preflightOn = mode === 'preflight';
  const pf = usePreflight({
    enabled: preflightOn, files, repoId, from, to, source, worktree,
    ignoreWhitespace, isSkipped: (f) => skipRule(f) !== null,
  });
  const [checkFilter, setCheckFilter] = useState<string | null>(null);
  const [showClean, setShowClean] = useState(false);
  /** Undefined while the file is waiting to be scanned, so its card says "Checking…" rather than clean. */
  const findingsOf = useCallback((f: FileChange): Finding[] | undefined => {
    const r = pf.results.get(f.path);
    if (!r || r.kind === 'pending') return undefined;
    if (r.kind !== 'done') return [];
    return checkFilter ? r.findings.filter((x) => x.checkId === checkFilter) : r.findings;
  }, [pf.results, checkFilter]);
  /** Why a file was left out of the scan, so its card doesn't read as clean. */
  const notCheckedOf = (f: FileChange): string | null => {
    const r = pf.results.get(f.path);
    if (r?.kind === 'skipped') return r.reason;
    if (r?.kind === 'error') return `the scan failed (${r.message})`;
    return null;
  };
  const flagged = useMemo(() => {
    if (!preflightOn) return [];
    const worst = (f: FileChange) => Math.min(3, ...(findingsOf(f) ?? []).map((x) => SEVERITY_ORDER[x.severity]));
    // Most severe first; Array.sort is stable, so ties keep the tree's order.
    return listed.filter((f) => (findingsOf(f)?.length ?? 0) > 0).sort((a, b) => worst(a) - worst(b));
  }, [preflightOn, listed, findingsOf]);
  const visible = !preflightOn ? listed
    : showClean ? [...flagged, ...listed.filter((f) => !flagged.includes(f))] : flagged;
  const hiddenClean = preflightOn && !showClean && !checkFilter ? listed.length - flagged.length : 0;
  const tree = useMemo(
    () => buildNodes(visible, prefs.treeGroup, prefs.treeSort),
    [visible, prefs.treeGroup, prefs.treeSort],
  );
  const allDirs = useMemo(() => dirPaths(tree), [tree]);
  const anyOpen = allDirs.some((d) => !collapsed.has(d));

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
    // Pre-flight lists files because there is something to look at in them.
    if (preflightOn) return true;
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

  const chooseMode = (next: DiffMode) => updatePrefs({ diffMode: next });

  /** Collapse or expand every listed file; like a header click, each choice lasts until the file's state moves on. */
  const setAllExpanded = (expanded: boolean) =>
    setOverride((o) => {
      const next = { ...o };
      for (const f of visible) next[f.path] = { expanded, sig: sigOf(f) };
      return next;
    });
  const anyExpanded = visible.some((f) => isExpanded(f));

  /**
   * `n` / `p`: scroll to the next / previous block of changed lines. Rows mark the start of each
   * block (data-change-start); "next" is the first one below the reading line at the top of the list.
   */
  /** The diff list, which scrolls on its own under the toolbar. */
  const scroller = useRef<HTMLDivElement>(null);
  const listTop = () => scroller.current?.getBoundingClientRect().top ?? 0;
  /** The block `n`/`p` last landed on; the next press steps from it while it is still on screen. */
  const lastJump = useRef<HTMLElement | null>(null);
  const jumpChange = (dir: 1 | -1) => {
    const starts = Array.from(document.querySelectorAll<HTMLElement>('.files-cards [data-change-start]'));
    const last = lastJump.current;
    const lastTop = last?.isConnected ? last.getBoundingClientRect().top : NaN;
    let at: number;
    if (last && lastTop >= listTop() && lastTop <= window.innerHeight && starts.includes(last)) {
      at = starts.indexOf(last) + dir;
    } else {
      // Scrolled away since: start from the reading line just under the top of the list.
      const line = listTop() + 8;
      const tops = starts.map((el) => el.getBoundingClientRect().top);
      at = dir === 1 ? tops.findIndex((t) => t > line + 2) : tops.reduce((acc, t, i) => (t < line - 2 ? i : acc), -1);
    }
    const target = starts[at];
    if (target) {
      lastJump.current?.classList.remove('is-flash');
      lastJump.current = target;
    }
    if (!target) return;
    const card = target.closest<HTMLElement>('.diff-card');
    const path = card?.dataset.path;
    if (path) { setActive(path); onActiveFileChange?.(path); }
    target.scrollIntoView?.({ block: 'center' });
    target.classList.remove('is-flash');
    void target.offsetWidth; // restart the highlight animation
    target.classList.add('is-flash');
  };

  const editorName = editorLabel(prefs.editor);
  const hrefFor = (f: FileChange, line = 1) =>
    (checkout ? editorUrl(prefs.editor, checkout, f.path, line, prefs.editorTemplate) : null);

  // Diff text size from Settings → Appearance.
  useEffect(() => {
    document.documentElement.style.setProperty('--code-size', `${prefs.codeSize}px`);
  }, [prefs.codeSize]);

  const notesFor = (f: FileChange): NotesHandlers | undefined => (notesOn ? {
    list: notesApi.notes.filter((n) => n.path === f.path),
    add: (side, line, quote, text) => notesApi.add({ path: f.path, side, line, quote, text }),
    edit: notesApi.edit,
    remove: notesApi.remove,
  } : undefined);

  const revealNote = (n: Note) => {
    const f = files.find((x) => x.path === n.path);
    if (!f) return;
    if (!isExpanded(f)) toggleExpanded(f);
    // The file may be out of the list: filtered, hidden as viewed, or not flagged by Pre-flight.
    // Bring it back; its card only registers once it renders, so select on the next frame then.
    const listedNow = visible.some((x) => x.path === f.path);
    if (query) setQuery('');
    if (!listedNow) {
      if (prefs.hideViewed && viewedOf(f) === 'viewed') updatePrefs({ hideViewed: false });
      if (preflightOn) { setCheckFilter(null); setShowClean(true); }
    }
    if (listedNow) select(n.path);
    else requestAnimationFrame(() => select(n.path));
    // The diff may still be loading; give it a moment, then centre the note itself.
    setTimeout(() => {
      document.querySelector(`[data-note-id="${CSS.escape(n.id)}"]`)?.scrollIntoView?.({ block: 'center' });
    }, 300);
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

  /** The last file navigated to, else the topmost card at or below the top of the list, else the first. */
  const currentFile = (): FileChange | undefined => {
    const navigated = visible.find((f) => f.path === active);
    if (navigated) return navigated;
    const top = listTop();
    return visible.find((f) => (cards.current.get(f.path)?.getBoundingClientRect().top ?? -Infinity) >= top) ?? visible[0];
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
    focusFilter: () => {
      if (!ready || helpOpen) return;
      if (prefs.showTree) { filterInput.current?.focus(); return; }
      // The filter lives in the tree: bring the tree back, then focus once it has rendered.
      updatePrefs({ showTree: true });
      requestAnimationFrame(() => filterInput.current?.focus());
    },
    showHelp: () => { if (ready) setHelpOpen(true); },
    nextChange: () => { if (ready && !helpOpen) jumpChange(1); },
    prevChange: () => { if (ready && !helpOpen) jumpChange(-1); },
    toggleTree: () => { if (ready && !helpOpen) updatePrefs({ showTree: !prefs.showTree }); },
  });

  if (!ready) return <FilesSkeleton />;

  const toggle = (on: boolean, label: string, hint: string, icon: Parameters<typeof Icon>[0]['name'], onClick: () => void, disabled = false) => (
    <button
      type="button" aria-pressed={on} aria-label={label} onClick={onClick} disabled={disabled}
      {...tip(hint, { dir: 's', className: `toolbar-icon${on ? ' is-active' : ''}` })}
    ><Icon name={icon} /></button>
  );

  return (
    <div className={`files-tab${prefs.showTree ? '' : ' is-tree-hidden'}`}>
      {prefs.showTree && (
        <aside className="files-sidebar">
          <div className="files-filter-row">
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
            {toggle(
              prefs.hideViewed, 'Hide viewed files',
              prefs.hideViewed ? `Showing unviewed files only${hiddenViewed ? ` (${hiddenViewed} hidden)` : ''}` : 'Hide viewed files',
              prefs.hideViewed ? 'eyeOff' : 'eye', () => updatePrefs({ hideViewed: !prefs.hideViewed }),
            )}
          </div>
          <div className="files-tree-bar">
            <span className="files-count">
              {query.trim() || prefs.hideViewed
                ? `${visible.length} of ${files.length} files`
                : `${files.length} ${files.length === 1 ? 'file' : 'files'}`}
            </span>
            <span className="files-tree-bar-actions">
              {allDirs.length > 0 && toggle(
                false, anyOpen ? 'Collapse all folders' : 'Expand all folders',
                anyOpen ? 'Collapse all folders' : 'Expand all folders',
                anyOpen ? 'collapseAll' : 'expandAll',
                () => setCollapsed(anyOpen ? new Set(allDirs) : new Set()),
              )}
              <TreeOptions
                group={prefs.treeGroup} sort={prefs.treeSort}
                onGroup={(treeGroup) => updatePrefs({ treeGroup })}
                onSort={(treeSort) => updatePrefs({ treeSort })}
              />
            </span>
          </div>
          <nav className="file-tree" aria-label="File tree">
            <FileTree
              nodes={tree} stateFor={treeState} activePath={active} onSelect={select}
              collapsed={collapsed} onCollapsedChange={setCollapsed}
              fullPaths={prefs.treeGroup === 'flat' || prefs.treeGroup === 'status'}
              renderActions={(f) => (
                <FileMenu
                  repoId={repoId} path={f.path}
                  viewed={blobOf(f) === null ? null : viewedOf(f) === 'viewed'}
                  onToggleViewed={() => toggleViewed(f)}
                  editorHref={hrefFor(f)} editorName={editorName}
                  onReveal={() => {
                    if (!isExpanded(f)) toggleExpanded(f);
                    select(f.path);
                  }}
                />
              )}
            />
          </nav>
        </aside>
      )}
      <div className="files-cards">
        <div className="files-toolbar">
          <div className="toolbar-group">
            {toggle(prefs.showTree, 'File tree', prefs.showTree ? 'Hide file tree (t)' : 'Show file tree (t)', 'sidebar',
              () => updatePrefs({ showTree: !prefs.showTree }))}
            <span className="toolbar-sep" aria-hidden="true" />
            <div className="diff-toolbar" role="group" aria-label="Diff view">
              {DIFF_MODES.map((m) => (
                <button
                  key={m.id} type="button" aria-pressed={mode === m.id} aria-label={m.label} onClick={() => chooseMode(m.id)}
                  {...tip(`${m.label}: ${m.hint}`, { dir: 's', className: `diff-toolbar-button${mode === m.id ? ' active' : ''}` })}
                >
                  <Icon name={m.icon} />
                </button>
              ))}
            </div>
            {toggle(ignoreWhitespace, 'Hide whitespace changes',
              !wsSupported ? 'Update the BranchLens helper to hide whitespace changes'
                : ignoreWhitespace ? 'Whitespace changes hidden (git diff -w)' : 'Hide whitespace changes',
              'whitespace', () => updatePrefs({ ignoreWhitespace: !prefs.ignoreWhitespace }), !wsSupported)}
            {toggle(prefs.wrap, 'Wrap lines', prefs.wrap ? 'Long lines wrap' : 'Long lines scroll sideways', 'wrap',
              () => updatePrefs({ wrap: !prefs.wrap }))}
            <span className="toolbar-sep" aria-hidden="true" />
            <button
              type="button" aria-label={anyExpanded ? 'Collapse all files' : 'Expand all files'}
              {...tip(anyExpanded ? 'Collapse all files' : 'Expand all files', { dir: 's', className: 'toolbar-icon' })}
              disabled={visible.length === 0} onClick={() => setAllExpanded(!anyExpanded)}
            ><Icon name={anyExpanded ? 'collapseAll' : 'expandAll'} /></button>
          </div>
          <div className="toolbar-group">
            {notesOn && (
              <NotesPanel
                notes={notesApi.notes} title={`Review notes: ${compare} → ${base}`}
                onReveal={revealNote} onRemove={notesApi.remove}
              />
            )}
            <button
              type="button" aria-label="Keyboard shortcuts" onClick={() => setHelpOpen(true)}
              {...tip('Keyboard shortcuts (?)', { dir: 'sw', className: 'toolbar-icon' })}
            ><Icon name="keyboard" /></button>
          </div>
        </div>
        <div className="files-scroll" ref={scroller}>
          {preflightOn && (
            <PreflightSummary
              pf={pf} filter={checkFilter} onFilter={setCheckFilter}
              hiddenClean={hiddenClean} showClean={showClean} onShowClean={setShowClean}
            />
          )}
          {visible.length === 0 && !preflightOn && (
            prefs.hideViewed && hiddenViewed > 0 ? (
              <Blankslate
                illustration="caughtUp" title="Every file is viewed"
                action={<button type="button" className="button" onClick={() => updatePrefs({ hideViewed: false })}><Icon name="eye" />Show viewed files</button>}
              >
                <p>{hiddenViewed} viewed {hiddenViewed === 1 ? 'file is' : 'files are'} hidden.</p>
              </Blankslate>
            ) : (
              <Blankslate illustration={query.trim() ? 'search' : 'caughtUp'}>
                {query.trim() ? `No files match "${query.trim()}".` : 'No files changed.'}
              </Blankslate>
            )
          )}
          {visible.map((f) => (
            <DiffCard
              key={f.path}
              file={f} from={from} to={to} repoId={repoId} mode={mode} source={source} worktree={worktree}
              skippedBy={skipRule(f)?.pattern ?? null}
              viewedState={viewedOf(f)}
              hideViewed={blobOf(f) === null}
              onToggleViewed={() => toggleViewed(f)}
              expanded={isExpanded(f)}
              onToggleExpanded={() => toggleExpanded(f)}
              saveError={saveErrors[f.path] ? "Couldn't save viewed state" : null}
              registerRef={register(f.path)}
              active={active === f.path}
              ignoreWhitespace={ignoreWhitespace}
              wrap={prefs.wrap}
              notes={notesFor(f)}
              findings={preflightOn ? findingsOf(f) : undefined}
              notChecked={preflightOn ? notCheckedOf(f) : null}
              editorHref={f.status === 'D' ? null : hrefFor(f)} editorName={editorName}
            />
          ))}
        </div>
      </div>
      {helpOpen && <ShortcutHelp onClose={() => setHelpOpen(false)} />}
    </div>
  );
}

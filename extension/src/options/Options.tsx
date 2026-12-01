import { useCallback, useEffect, useMemo, useState } from 'react';
import type { HostInfo } from '../../../shared/types';
import { hostClient } from '../lib/hostClient';
import { Icon, Logo, type IconName } from '../ui/Icon';
import { SectionsContext, type SectionsState } from './controls';
import { DataSection } from './DataSection';
import { PreflightSection } from './PreflightSection';
import { AppearanceSection, EditorSection, GitHubSection, openTab, ReviewDefaultsSection, ShortcutsSection } from './PreferenceSections';
import { ReposSection } from './ReposSection';
import { RootsSection } from './RootsSection';
import { RulesSection } from './RulesSection';
import { useRepos } from './useRepos';

const NAV: ReadonlyArray<{ id: string; label: string; icon: IconName; group: string }> = [
  { id: 'projects', label: 'Project folders', icon: 'folder', group: 'Sources' },
  { id: 'repos', label: 'Repos', icon: 'repo', group: 'Sources' },
  { id: 'skip', label: 'Skip rules', icon: 'skip', group: 'Review' },
  { id: 'preflight', label: 'Pre-flight checks', icon: 'shieldCheck', group: 'Review' },
  { id: 'review', label: 'Review defaults', icon: 'fileCode', group: 'Review' },
  { id: 'editor', label: 'Open in editor', icon: 'linkExternal', group: 'Integrations' },
  { id: 'github', label: 'GitHub', icon: 'branch', group: 'Integrations' },
  { id: 'appearance', label: 'Appearance', icon: 'sun', group: 'General' },
  { id: 'shortcuts', label: 'Keyboard shortcuts', icon: 'keyboard', group: 'General' },
  { id: 'data', label: 'Data', icon: 'download', group: 'General' },
];

/** The cards you set up first; every other card starts closed. */
const OPEN_BY_DEFAULT: readonly string[] = ['projects', 'skip'];

type HelperState = { kind: 'checking' } | { kind: 'ok'; info: HostInfo } | { kind: 'down'; message: string };

/** Whether the git helper answers, with its version and git's. */
function HelperStatus() {
  const [state, setState] = useState<HelperState>({ kind: 'checking' });
  useEffect(() => {
    let alive = true;
    hostClient.call<HostInfo>('hostInfo').then(
      (info) => { if (alive) setState({ kind: 'ok', info }); },
      (e) => { if (alive) setState({ kind: 'down', message: e instanceof Error ? e.message : String(e) }); },
    );
    return () => { alive = false; };
  }, []);
  if (state.kind === 'checking') return <span className="helper-status muted"><span className="status-dot" />Checking helper…</span>;
  if (state.kind === 'down') {
    return (
      <span className="helper-status is-down" title={state.message}>
        <span className="status-dot" />Git helper not reachable
      </span>
    );
  }
  return (
    <span className="helper-status is-ok">
      <span className="status-dot" />Helper {state.info.version} · git {state.info.gitVersion}
    </span>
  );
}

/** The nav entry for the section nearest the top of the window. */
function useActiveSection(): string {
  const [active, setActive] = useState(() => location.hash.slice(1) || NAV[0].id);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const visible = new Map<string, number>();
    /** After a nav click the clicked section stays highlighted until the reader scrolls on their own. */
    let pinnedUntil = 0;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) visible.set(e.target.id, e.boundingClientRect.top);
        else visible.delete(e.target.id);
      }
      if (Date.now() < pinnedUntil) return;
      const first = NAV.find((n) => visible.has(n.id));
      if (first) setActive(first.id);
    }, { rootMargin: '-72px 0px -55% 0px' });
    for (const n of NAV) {
      const el = document.getElementById(n.id);
      if (el) io.observe(el);
    }
    // A link click names its section outright, and at the bottom of the page the last sections can
    // never reach the band above, so the lowest one that is on screen wins there.
    const onHash = () => {
      const id = location.hash.slice(1);
      if (!NAV.some((n) => n.id === id)) return;
      pinnedUntil = Date.now() + 600;
      setActive(id);
    };
    const onScroll = () => {
      if (Date.now() < pinnedUntil) return;
      if (window.innerHeight + window.scrollY < document.documentElement.scrollHeight - 2) return;
      const last = [...NAV].reverse().find((n) => {
        const r = document.getElementById(n.id)?.getBoundingClientRect();
        return r && r.top < window.innerHeight * 0.6;
      });
      if (last) setActive(last.id);
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      io.disconnect();
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);
  return active;
}

export function Options() {
  const { repos, scanning, scanError, rescan } = useRepos();
  const active = useActiveSection();
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set(OPEN_BY_DEFAULT));
  const setOpen = useCallback((id: string, open: boolean) => setOpenIds((cur) => {
    if (cur.has(id) === open) return cur;
    const next = new Set(cur);
    if (open) next.add(id); else next.delete(id);
    return next;
  }), []);
  const sections = useMemo<SectionsState>(() => ({ isOpen: (id) => openIds.has(id), setOpen }), [openIds, setOpen]);

  /** A link such as options.html#preflight opens that card and lands on it. */
  const goTo = (id: string) => {
    setOpen(id, true);
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView?.({ block: 'start' }));
  };

  useEffect(() => {
    const open = () => {
      const id = location.hash.slice(1);
      if (NAV.some((n) => n.id === id)) goTo(id);
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);

  // One control that says what it will do: open the rest while any card is closed, else close them all.
  const anyClosed = NAV.some((n) => !openIds.has(n.id));
  const setAll = (open: boolean) => setOpenIds(open ? new Set(NAV.map((n) => n.id)) : new Set());

  let group = '';
  return (
    <SectionsContext.Provider value={sections}>
    <div className="settings">
      <header className="settings-topbar">
        <span className="settings-brand"><Logo size={26} /><span className="settings-wordmark">BranchLens</span></span>
        <span className="settings-crumb" aria-hidden="true">/</span>
        <h1>Settings</h1>
        <span className="header-spacer" />
        <HelperStatus />
        <button type="button" className="button" onClick={() => setAll(anyClosed)}>
          <Icon name={anyClosed ? 'expandAll' : 'collapseAll'} />{anyClosed ? 'Expand all' : 'Collapse all'}
        </button>
        <button type="button" className="button" onClick={() => openTab('review.html')}>
          <Icon name="fileCode" />Open review
        </button>
      </header>
      <div className="settings-body">
        <nav className="settings-nav" aria-label="Settings sections">
          <ul>
            {NAV.map((n) => {
              const heading = n.group !== group ? n.group : null;
              group = n.group;
              return (
                <li key={n.id}>
                  {heading && <span className="settings-nav-group">{heading}</span>}
                  <a
                    href={`#${n.id}`} aria-current={active === n.id ? 'true' : undefined}
                    className="settings-nav-link"
                    // Re-clicking the current link changes no hash, so open the card from here too.
                    onClick={() => goTo(n.id)}
                  >
                    <Icon name={n.icon} />{n.label}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>
        <main className="settings-main">
          <RootsSection scanning={scanning} scanError={scanError} onRescan={rescan} />
          <ReposSection repos={repos} scanning={scanning} />
          <RulesSection repos={repos} />
          <PreflightSection />
          <ReviewDefaultsSection />
          <EditorSection />
          <GitHubSection repos={repos} />
          <AppearanceSection />
          <ShortcutsSection />
          <DataSection />
          <footer className="settings-footer muted">
            BranchLens reads your repositories through a local helper and never sends code or settings anywhere.
          </footer>
        </main>
      </div>
    </div>
    </SectionsContext.Provider>
  );
}

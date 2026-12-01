import type { Finding, Severity } from '../lib/preflight';
import { countBySeverity, SEVERITY_ORDER } from '../lib/preflight';
import { Icon } from '../ui/Icon';
import { tip } from '../ui/Tooltip';
import type { Preflight } from './usePreflight';

const NOUN: Record<Severity, [string, string]> = { error: ['error', 'errors'], warning: ['warning', 'warnings'], info: ['note', 'notes'] };
const plural = (n: number, [one, many]: [string, string]) => `${n} ${n === 1 ? one : many}`;

/** Opens Settings at the pre-flight section (a new tab; the review keeps its place). */
export function openPreflightSettings(): void {
  const url = chrome.runtime.getURL('options.html#preflight');
  if (chrome.tabs?.create) void chrome.tabs.create({ url });
  else window.open(url, '_blank');
}

export interface PreflightSummaryProps {
  pf: Preflight;
  /** Check id the list is narrowed to, or null. */
  filter: string | null;
  onFilter(checkId: string | null): void;
  /** Files with nothing to flag (scanned or not) currently hidden from the list. */
  hiddenClean: number;
  showClean: boolean;
  onShowClean(show: boolean): void;
}

/**
 * The pre-flight checklist bar: totals by severity, one chip per check that fired (click to narrow
 * the list to it), scan progress, and what was left out.
 */
export function PreflightSummary({ pf, filter, onFilter, hiddenClean, showClean, onShowClean }: PreflightSummaryProps) {
  const all: Finding[] = [];
  let flaggedFiles = 0;
  let notScanned = 0;
  for (const r of pf.results.values()) {
    if (r.kind === 'done' && r.findings.length > 0) { all.push(...r.findings); flaggedFiles++; }
    if (r.kind === 'skipped' || r.kind === 'error') notScanned++;
  }
  const counts = countBySeverity(all);
  const byCheck = new Map<string, { label: string; severity: Severity; n: number }>();
  for (const f of all) {
    const e = byCheck.get(f.checkId);
    if (e) e.n++;
    else byCheck.set(f.checkId, { label: f.label, severity: f.severity, n: 1 });
  }
  const chips = [...byCheck.entries()].sort((a, b) => SEVERITY_ORDER[a[1].severity] - SEVERITY_ORDER[b[1].severity] || b[1].n - a[1].n);
  const clear = pf.done && all.length === 0;

  return (
    <section className={`preflight-summary${clear ? ' is-clear' : ''}`} aria-label="Pre-flight summary" aria-busy={!pf.done}>
      <div className="preflight-head">
        <span className="preflight-badge"><Icon name="shieldCheck" />Pre-flight</span>
        {clear ? (
          <span className="preflight-clear">
            <strong>Clear for review.</strong> No leftovers in {plural(pf.total, ['file', 'files'])}.
          </span>
        ) : (
          <span className="preflight-totals" role="status">
            {(['error', 'warning', 'info'] as const).filter((s) => counts[s] > 0).map((s) => (
              <span key={s} className={`preflight-total sev-${s}`}>{plural(counts[s], NOUN[s])}</span>
            ))}
            {all.length > 0 && <span className="muted">in {plural(flaggedFiles, ['file', 'files'])}</span>}
            {all.length === 0 && !pf.done && <span className="muted">Nothing flagged yet</span>}
          </span>
        )}
        <span className="header-spacer" />
        {!pf.done && (
          <span className="preflight-progress muted">
            <span className="spinner spinner-small" aria-hidden="true" />Checking {pf.scanned} of {pf.total} files…
          </span>
        )}
        <button
          type="button" aria-label="Configure checks" onClick={openPreflightSettings}
          {...tip(`${pf.checks.length} checks on · configure in Settings`, { dir: 'sw', className: 'icon-only' })}
        ><Icon name="gear" /></button>
      </div>
      {(chips.length > 0 || hiddenClean > 0 || notScanned > 0) && (
        <div className="preflight-chips">
          {chips.map(([id, c]) => (
            <button
              key={id} type="button" aria-pressed={filter === id}
              className={`preflight-chip sev-${c.severity}${filter === id ? ' is-active' : ''}`}
              onClick={() => onFilter(filter === id ? null : id)}
            >
              {c.label}<span className="preflight-chip-n">{c.n}</span>
            </button>
          ))}
          <span className="header-spacer" />
          {notScanned > 0 && (
            <span {...tip('Binary, deleted, skipped by a rule, or too large', { dir: 'sw', className: 'muted preflight-note' })}>
              {plural(notScanned, ['file', 'files'])} not checked
            </span>
          )}
          {(hiddenClean > 0 || showClean) && (
            <button type="button" className="link-button" onClick={() => onShowClean(!showClean)}>
              {showClean ? 'Hide clean files' : `Show ${plural(hiddenClean, ['clean file', 'clean files'])}`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

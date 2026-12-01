import { useMemo } from 'react';
import type { CompareSummary, FileStatus } from '../../../shared/types';
import {
  analyze, CATEGORY_LABEL, skippedByRules, type BranchAnalytics, type FileCategory, type SkippedStats, type Slice,
} from '../lib/analytics';
import { useSkipRules } from '../lib/useSkipRules';
import { dayKey, relativeTime } from '../lib/time';
import { Blankslate } from '../ui/Blankslate';
import { CopyButton } from '../ui/CopyButton';
import { Icon, type IconName } from '../ui/Icon';
import { tip } from '../ui/Tooltip';
import { openSettingsAt } from './openSettings';

export interface AnalyticsTabProps {
  summary: CompareSummary;
  /** Whose skip rules apply, for the "Skipped by rules" card. */
  repoId: string;
  base: string;
  compare: string;
  /** Opens the Files tab, for the "review these" links. */
  onOpenFiles(): void;
}

const STATUS_LABEL: Record<FileStatus, string> = {
  A: 'Added', M: 'Modified', D: 'Deleted', R: 'Renamed', C: 'Copied', T: 'Type changed',
};

const SIGNAL_ICON = { warn: 'alert', info: 'info', good: 'check' } as const;

/** A big number with its label, the row across the top. */
function Stat({ icon, label, value, hint, sub }: {
  icon: IconName; label: string; value: React.ReactNode; hint: string; sub?: React.ReactNode;
}) {
  return (
    <div {...tip(hint, { dir: 's', className: 'an-stat' })}>
      <span className="an-stat-label"><Icon name={icon} />{label}</span>
      <span className="an-stat-value">{value}</span>
      {sub && <span className="an-stat-sub">{sub}</span>}
    </div>
  );
}

function Card({ title, icon, aside, children }: {
  title: string; icon: IconName; aside?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <section className="an-card">
      <h2 className="an-card-title"><Icon name={icon} />{title}{aside && <span className="an-card-aside">{aside}</span>}</h2>
      {children}
    </section>
  );
}

/** One row of the churn lists: a label, an added/deleted bar scaled against the biggest row, totals. */
function ChurnRow({ label, slice, max, title }: {
  label: React.ReactNode; slice: Slice<string>; max: number; title?: string;
}) {
  const total = slice.additions + slice.deletions;
  const width = max === 0 ? 0 : (total / max) * 100;
  const addShare = total === 0 ? 0 : (slice.additions / total) * 100;
  return (
    <li className="an-row" title={title}>
      <span className="an-row-label">{label}</span>
      <span className="an-bar" aria-hidden="true">
        <span className="an-bar-fill" style={{ width: `${width}%` }}>
          <span className="an-bar-add" style={{ width: `${addShare}%` }} />
          <span className="an-bar-del" style={{ width: `${100 - addShare}%` }} />
        </span>
      </span>
      <span className="an-row-counts">
        <span className="count-add">+{slice.additions}</span>
        <span className="count-del">−{slice.deletions}</span>
      </span>
    </li>
  );
}

/** Commits per day as a column chart; a day with no commits keeps its gap. */
function Activity({ perDay }: { perDay: Array<{ day: string; count: number }> }) {
  if (perDay.length === 0) return <p className="muted">No commits yet.</p>;
  const max = Math.max(...perDay.map((d) => d.count));
  const days = fillGaps(perDay);
  return (
    <div className="an-activity" role="img" aria-label={`Commits per day: ${perDay.map((d) => `${d.day}, ${d.count}`).join('; ')}`}>
      {days.map((d) => (
        <span
          key={d.day}
          {...tip(`${d.day}\n${d.count} ${d.count === 1 ? 'commit' : 'commits'}`, {
            dir: 'n', className: `an-day${d.count === 0 ? ' is-empty' : ''}`,
          })}
        >
          <span className="an-day-bar" style={{ height: `${d.count === 0 ? 2 : Math.max(8, (d.count / max) * 100)}%` }} />
        </span>
      ))}
    </div>
  );
}

/** At most this many day columns; a longer branch shows its most recent days. */
const MAX_DAYS = 60;

/**
 * Days between the first and last commit, so a quiet day is visible as a gap. Capped at MAX_DAYS
 * columns, counted back from the last commit. Keys are local calendar days, like the `perDay` keys
 * (lib/time dayKey); `toISOString` would give the UTC date, a day early east of UTC.
 */
export function fillGaps(perDay: Array<{ day: string; count: number }>): Array<{ day: string; count: number }> {
  const counts = new Map(perDay.map((d) => [d.day, d.count]));
  const out: Array<{ day: string; count: number }> = [];
  const first = new Date(`${perDay[0].day}T00:00:00`);
  const end = new Date(`${perDay[perDay.length - 1].day}T00:00:00`);
  const at = new Date(end);
  at.setDate(at.getDate() - (MAX_DAYS - 1));
  if (at < first) at.setTime(first.getTime());
  while (at <= end) {
    const key = dayKey(at.getTime() / 1000);
    out.push({ day: key, count: counts.get(key) ?? 0 });
    at.setDate(at.getDate() + 1);
  }
  return out.length > 0 ? out : perDay;
}

/** The whole thing as a Markdown block, for a pull request description. */
export function analyticsMarkdown(a: BranchAnalytics, base: string, compare: string): string {
  const lines = [
    `## ${compare} → ${base}`,
    '',
    `- **${a.files}** ${a.files === 1 ? 'file' : 'files'} changed, **+${a.additions} −${a.deletions}** (${a.size.label.toLowerCase()} change, ~${a.minutes} min to review)`,
    `- **${a.commits.total}** ${a.commits.total === 1 ? 'commit' : 'commits'}${a.commits.merges > 0 ? ` (${a.commits.merges} merge)` : ''}`,
    `- ${a.byCategory.map((c) => `${CATEGORY_LABEL[c.key]} ${c.files}`).join(' · ')}`,
  ];
  if (a.byFile.length > 0) {
    lines.push('', '### Biggest files', '');
    for (const f of a.byFile.slice(0, 5)) lines.push(`- \`${f.key}\` +${f.additions} −${f.deletions}`);
  }
  const todo = a.signals.filter((s) => s.tone === 'warn');
  if (todo.length > 0) {
    lines.push('', '### Before review', '');
    for (const s of todo) lines.push(`- [ ] ${s.text}`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * What the comparison adds up to: its size, what kind of files it touches, where the weight sits and
 * how the commits read. Everything is worked out from the summary already in memory, so the tab
 * opens instantly and never calls the helper.
 */
export function AnalyticsTab({ summary, repoId, base, compare, onOpenFiles }: AnalyticsTabProps) {
  const a = useMemo(() => analyze(summary), [summary]);
  const { rules, ready: rulesReady } = useSkipRules(repoId);
  const skipped = useMemo(() => skippedByRules(summary.files, rules), [summary.files, rules]);

  if (a.files === 0) {
    return <Blankslate illustration="caughtUp" title="Nothing to measure"><p>This comparison changes no files.</p></Blankslate>;
  }

  const span = a.commits.span;
  const maxFolder = Math.max(...a.byFolder.map((f) => f.additions + f.deletions), 1);
  const topFiles = a.byFile.slice(0, 8);
  const maxFile = Math.max(...topFiles.map((f) => f.additions + f.deletions), 1);
  const categoryTotal = a.byCategory.reduce((n, c) => n + c.files, 0);

  return (
    <div className="analytics">
      <div className="an-headline">
        <Stat
          icon="fileCode" label="Files" value={a.files}
          hint="Files this branch adds, changes, renames or deletes"
          sub={a.binary > 0 ? `${a.binary} binary` : undefined}
        />
        <Stat
          icon="diffAdded" label="Lines"
          value={<><span className="count-add">+{a.additions}</span> <span className="count-del">−{a.deletions}</span></>}
          hint="Added and deleted lines, binary files aside"
          sub={`${a.net >= 0 ? '+' : ''}${a.net} net`}
        />
        <Stat
          icon="commit" label="Commits" value={a.commits.total}
          hint="Commits on compare that are not on base"
          sub={a.commits.merges > 0 ? `${a.commits.merges} merge` : `${a.commits.authors.length} ${a.commits.authors.length === 1 ? 'author' : 'authors'}`}
        />
        <Stat
          icon="keyboard" label="Review time" value={`~${a.minutes} min`}
          hint={`A rough reading time at 400 changed lines an hour — an order of magnitude, not a promise`}
          sub={a.size.label}
        />
        {span && (
          <Stat
            icon="sync" label="Branch age" value={relativeTime(span.first, Date.now())}
            hint="From the first commit on this branch to the last"
            sub={`last ${relativeTime(span.last, Date.now())}`}
          />
        )}
      </div>

      <section className={`an-size an-size-${a.size.band}`}>
        <div className="an-size-head">
          <span className="an-size-badge">{a.size.label}</span>
          <p>{a.size.advice}</p>
          <CopyButton
            text={analyticsMarkdown(a, base, compare)} label="Copy summary as Markdown"
            className="button an-copy"
          >
            <Icon name="markdown" />Copy summary
          </CopyButton>
        </div>
        <ol className="an-scale" aria-hidden="true">
          {(['xs', 's', 'm', 'l', 'xl'] as const).map((b) => (
            <li key={b} className={`an-scale-step${b === a.size.band ? ' is-here' : ''}`} data-band={b} />
          ))}
        </ol>
      </section>

      {a.signals.length > 0 && (
        <ul className="an-signals">
          {a.signals.map((s) => (
            <li key={s.id} className={`an-signal is-${s.tone}`}>
              <Icon name={SIGNAL_ICON[s.tone]} />
              <span>{s.text}</span>
              {s.id === 'tests' && (
                <button type="button" className="link-button" onClick={onOpenFiles}>Open the files</button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="an-grid">
        <Card title="What changed" icon="folderTree" aside={`${categoryTotal} files`}>
          <ul className="an-list">
            {a.byCategory.map((c) => (
              <ChurnRow
                key={c.key} slice={{ ...c, key: c.key }} max={Math.max(...a.byCategory.map((x) => x.additions + x.deletions), 1)}
                label={<><span className={`an-dot cat-${c.key}`} />{CATEGORY_LABEL[c.key as FileCategory]}<span className="an-row-n">{c.files}</span></>}
              />
            ))}
          </ul>
        </Card>

        <Card title="Status" icon="diffModified">
          <ul className="an-list">
            {a.byStatus.map((s) => (
              <ChurnRow
                key={s.key} slice={{ ...s, key: s.key }} max={Math.max(...a.byStatus.map((x) => x.additions + x.deletions), 1)}
                label={<><span className={`an-dot kind-${s.key}`} />{STATUS_LABEL[s.key]}<span className="an-row-n">{s.files}</span></>}
              />
            ))}
          </ul>
        </Card>

        <Card title="Where the weight is" icon="folder" aside={`${a.byFolder.length} top-level ${a.byFolder.length === 1 ? 'folder' : 'folders'}`}>
          <ul className="an-list">
            {a.byFolder.slice(0, 8).map((f) => (
              <ChurnRow
                key={f.key} slice={f} max={maxFolder}
                label={<><Icon name="folder" className="an-row-icon" />{f.key}<span className="an-row-n">{f.files}</span></>}
              />
            ))}
          </ul>
        </Card>

        <Card title="Commits" icon="commit" aside={`${a.commits.own} of work`}>
          <Activity perDay={a.commits.perDay} />
          <ul className="an-facts">
            <Fact label="Conventional subjects" value={`${a.commits.conventional} of ${a.commits.own}`} ok={a.commits.own > 0 && a.commits.conventional === a.commits.own} />
            <Fact label="WIP or fixup" value={a.commits.fixups} ok={a.commits.fixups === 0} />
            <Fact label="Merge commits" value={a.commits.merges} ok={a.commits.merges === 0} />
            <Fact label="Subjects over 72 chars" value={a.commits.longSubjects} ok={a.commits.longSubjects === 0} />
          </ul>
          {a.commits.authors.length > 1 && (
            <p className="an-authors">
              {a.commits.authors.map((x) => `${x.key} (${x.files})`).join(' · ')}
            </p>
          )}
        </Card>
      </div>

      {rulesReady && <SkippedCard skipped={skipped} files={a.files} />}

      <Card title="Biggest files" icon="fileCode" aside={a.byFile.length > topFiles.length ? `top ${topFiles.length} of ${a.byFile.length}` : undefined}>
        <ul className="an-list an-files">
          {topFiles.map((f) => (
            <ChurnRow
              key={f.key} slice={f} max={maxFile} title={f.key}
              label={<PathLabel path={f.key} />}
            />
          ))}
        </ul>
      </Card>
    </div>
  );
}

const percent = (share: number) => (share > 0 && share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`);

/**
 * What the Skip rules take out of the review: how many files and lines they collapse and leave out
 * of Viewed progress, what is left to read, and which rule accounts for what.
 */
function SkippedCard({ skipped: s, files }: { skipped: SkippedStats; files: number }) {
  const edit = (
    <button type="button" className="link-button" onClick={() => openSettingsAt('skip')}>Edit skip rules</button>
  );
  if (s.files === 0) {
    return (
      <Card title="Skipped by rules" icon="skip" aside={edit}>
        <p className="muted an-skip-none">No file in this comparison matches a skip rule — every change is up for review.</p>
      </Card>
    );
  }
  const max = Math.max(...s.byRule.map((r) => r.additions + r.deletions), 1);
  return (
    <Card title="Skipped by rules" icon="skip" aside={edit}>
      <div className="an-skip-stats">
        <span className="an-skip-stat">
          <strong>{s.files}</strong> of {files} {files === 1 ? 'file' : 'files'}
          <span className="an-row-n">skipped</span>
        </span>
        <span className="an-skip-stat">
          <strong>{s.churn.toLocaleString()}</strong> {s.churn === 1 ? 'line' : 'lines'}
          <span className="an-row-n">{percent(s.share)} of changed lines</span>
        </span>
        <span className="an-skip-stat">
          <strong>{s.left.churn.toLocaleString()}</strong> {s.left.churn === 1 ? 'line' : 'lines'} in {s.left.files} {s.left.files === 1 ? 'file' : 'files'}
          <span className="an-row-n">left to review</span>
        </span>
      </div>
      <div className="an-share" role="img" aria-label={`${percent(s.share)} of changed lines are in skipped files`}>
        <span className="an-share-skipped" style={{ width: `${s.share * 100}%` }} />
      </div>
      <ul className="an-list an-skip-rules">
        {s.byRule.map((r) => (
          <ChurnRow
            key={`${r.level}:${r.key}`} slice={r} max={max} title={`${r.key} (${r.level} rule)`}
            label={(
              <>
                <code className="an-rule">{r.key}</code>
                <span className="an-rule-level">{r.level === 'repo' ? 'Repo' : 'Global'}</span>
                <span className="an-row-n">{r.files}</span>
              </>
            )}
          />
        ))}
      </ul>
    </Card>
  );
}

/** A path with its folder dimmed and given away first, so the file name stays readable. */
function PathLabel({ path }: { path: string }) {
  const cut = path.lastIndexOf('/');
  if (cut === -1) return <span className="an-path">{path}</span>;
  return (
    <span className="an-path">
      <span className="an-path-dir">{path.slice(0, cut + 1)}</span>
      <span className="an-path-base">{path.slice(cut + 1)}</span>
    </span>
  );
}

function Fact({ label, value, ok }: { label: string; value: React.ReactNode; ok: boolean }) {
  return (
    <li className={`an-fact${ok ? ' is-ok' : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </li>
  );
}

import { Fragment, memo, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { diffLayout, type DiffMode } from '../lib/diffMode';
import type { DiffLine } from '../lib/diffParse';
import { highlightLine } from '../lib/highlight';
import type { Note } from '../lib/notes';
import { SEVERITY_ORDER, type Finding, type Severity } from '../lib/preflight';
import { escapeHtml, markRanges, type Range } from '../lib/wordDiff';
import { Icon } from '../ui/Icon';
import { tip } from '../ui/Tooltip';
import type { ExpandDir, Item } from './diffItems';
import { ExpandControl } from './ExpandControl';

const UNIFIED_COLS = ['diff-col-num', 'diff-col-num', 'diff-col-code'];
const SPLIT_COLS = ['diff-col-num', 'diff-col-code', 'diff-col-num', 'diff-col-code'];
const MARK = { ctx: ' ', add: '+', del: '-' } as const;
const TAB_SIZE = 8; // the browser's default tab-size, which the diff table keeps

/** Columns a line takes in a monospace font, with tabs expanded to the next tab stop. */
export function displayWidth(text: string): number {
  let col = 0;
  for (const ch of text) col = ch === '\t' ? col + TAB_SIZE - (col % TAB_SIZE) : col + 1;
  return col;
}

/**
 * One line of code. Highlighted HTML comes only from highlight.js (which escapes its input) or from
 * escapeHtml; markRanges only inserts `<mark>` tags into it.
 */
const Code = memo(function Code({ text, lang, ranges, flag }: {
  text: string; lang: string | null; ranges?: Range[]; flag?: Range[];
}) {
  const html = useMemo(() => {
    const base = lang ? highlightLine(text, lang) : null;
    if ((!ranges || ranges.length === 0) && (!flag || flag.length === 0)) return base;
    // A flagged line marks what the check matched; word marks would compete with it.
    if (flag && flag.length > 0) return markRanges(base ?? escapeHtml(text), flag, 'diff-flag');
    return markRanges(base ?? escapeHtml(text), ranges!);
  }, [text, lang, ranges, flag]);
  return html === null ? <>{text}</> : <span dangerouslySetInnerHTML={{ __html: html }} />;
});

const Num = ({ n }: { n: number | null }) => <td className="diff-num">{n ?? ''}</td>;

/** Where a note on this line attaches: removed lines by their base number, others by their compare number. */
export function anchorOf(line: DiffLine): { side: 'old' | 'new'; line: number } | null {
  if (line.type === 'del') return line.oldNo === null ? null : { side: 'old', line: line.oldNo };
  return line.newNo === null ? null : { side: 'new', line: line.newNo };
}
const anchorKey = (a: { side: string; line: number }) => `${a.side}:${a.line}`;

export interface NotesHandlers {
  list: Note[];
  add(side: 'old' | 'new', line: number, quote: string, text: string): void;
  edit(id: string, text: string): void;
  remove(id: string): void;
}

function AddNoteButton({ line, onAdd }: { line: DiffLine; onAdd(line: DiffLine): void }) {
  const a = anchorOf(line);
  if (!a) return null;
  return (
    <button
      type="button" aria-label={`Add a note on line ${a.line}`}
      {...tip('Add a private note', { dir: 'e', className: 'diff-add-note' })}
      onClick={() => onAdd(line)}
    ><Icon name="plus" size={12} /></button>
  );
}

function Cell({ line, side, lang, ranges, onAdd }: {
  line: DiffLine | null; side: 'left' | 'right'; lang: string | null; ranges?: Range[]; onAdd?(line: DiffLine): void;
}) {
  const cls = line ? line.type : 'empty';
  return (
    <td className={`diff-code ${cls}`} data-side={side}>
      {line && (
        <>
          {onAdd && <AddNoteButton line={line} onAdd={onAdd} />}
          <span className="diff-mark">{MARK[line.type]}</span>
          <Code text={line.text} lang={lang} ranges={ranges} />
        </>
      )}
    </td>
  );
}

function NoteEditor({ initial, onSave, onCancel }: { initial: string; onSave(text: string): void; onCancel(): void }) {
  const [text, setText] = useState(initial);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { area.current?.focus(); }, []);
  const save = () => { if (text.trim()) onSave(text.trim()); };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
  };
  return (
    <div className="note-editor">
      <textarea
        ref={area} className="text-input note-input" aria-label="Note" rows={3} value={text}
        placeholder="What should change here? Only you can see this." onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown}
      />
      <div className="note-editor-actions">
        <span className="muted note-hint"><kbd>⌘</kbd><kbd>Enter</kbd> to save</span>
        <button type="button" className="button" onClick={onCancel}>Cancel</button>
        <button type="button" className="button primary" disabled={!text.trim()} onClick={save}>Save note</button>
      </div>
    </div>
  );
}

function NoteView({ note, onEdit, onRemove }: { note: Note; onEdit(): void; onRemove(): void }) {
  return (
    <div className="note" data-note-id={note.id}>
      <Icon name="comment" className="note-icon" />
      <p className="note-text">{note.text}</p>
      <span className="note-actions">
        <button type="button" aria-label="Edit note" {...tip('Edit', { dir: 'n', className: 'icon-only' })} onClick={onEdit}>
          <Icon name="pencil" size={14} />
        </button>
        <button type="button" aria-label="Delete note" {...tip('Delete', { dir: 'nw', className: 'icon-only icon-danger' })} onClick={onRemove}>
          <Icon name="trash" size={14} />
        </button>
      </span>
    </div>
  );
}

export interface DiffRowsProps {
  items: Item[];
  mode: DiffMode;
  lang: string | null;
  onExpand(gap: number, dir: ExpandDir): void;
  /** Retry button on a `note` that allows it. */
  onRetry?(): void;
  /** Word-level marks for changed lines that have a partner. */
  marks?: WeakMap<DiffLine, Range[]>;
  /** Private line notes for this file; absent where notes don't apply (commit views). */
  notes?: NotesHandlers;
  /** Pre-flight: the matched text on flagged lines. */
  flags?: WeakMap<DiffLine, Range[]>;
}

const SEVERITY_ICON = { error: 'severityError', warning: 'alert', info: 'info' } as const;
const SEVERITY_LABEL: Record<Severity, string> = { error: 'Error', warning: 'Warning', info: 'Note' };

/** The header above a pre-flight block: each distinct check found in it, most severe first. */
function FindingHeader({ findings }: { findings: Finding[] }) {
  const byCheck = new Map<string, { f: Finding; lines: number[] }>();
  for (const f of findings) {
    const e = byCheck.get(f.checkId);
    if (e) e.lines.push(f.line);
    else byCheck.set(f.checkId, { f, lines: [f.line] });
  }
  const list = [...byCheck.values()].sort((a, b) => SEVERITY_ORDER[a.f.severity] - SEVERITY_ORDER[b.f.severity]);
  return (
    <div className="finding-header">
      {list.map(({ f, lines }) => (
        <span key={f.checkId} className={`finding finding-${f.severity}`} data-check={f.checkId}>
          <Icon name={SEVERITY_ICON[f.severity]} size={14} />
          <span className="sr-only">{SEVERITY_LABEL[f.severity]}:</span>
          <strong>{f.label}</strong>
          <span className="finding-desc">{f.description}</span>
          <span className="finding-lines">{lines.length === 1 ? `line ${lines[0]}` : `lines ${lines.join(', ')}`}</span>
        </span>
      ))}
    </div>
  );
}

type Composer = { side: 'old' | 'new'; line: number; quote: string };

export function DiffRows({ items, mode, lang, onExpand, onRetry, marks, notes, flags }: DiffRowsProps) {
  const layout = diffLayout(mode);
  const span = layout === 'split' ? 4 : 3;
  const [composing, setComposing] = useState<Composer | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  const byAnchor = useMemo(() => {
    const m = new Map<string, Note[]>();
    for (const n of notes?.list ?? []) {
      const k = anchorKey(n);
      m.set(k, [...(m.get(k) ?? []), n]);
    }
    return m;
  }, [notes?.list]);

  const startNote = notes ? (line: DiffLine) => {
    const a = anchorOf(line);
    if (a) { setEditing(null); setComposing({ ...a, quote: line.text }); }
  } : undefined;

  /** Note rows (and the composer) under the row that holds these anchors. */
  const noteRows = (key: string, anchors: Array<{ side: 'old' | 'new'; line: number } | null>) => {
    if (!notes) return null;
    const seen = new Set<string>();
    const out: React.ReactNode[] = [];
    for (const a of anchors) {
      if (!a || seen.has(anchorKey(a))) continue;
      seen.add(anchorKey(a));
      for (const n of byAnchor.get(anchorKey(a)) ?? []) {
        out.push(
          <tr key={`${key}-n-${n.id}`} className="diff-note-row">
            <td colSpan={span}>
              {editing === n.id
                ? <NoteEditor initial={n.text} onCancel={() => setEditing(null)} onSave={(t) => { notes.edit(n.id, t); setEditing(null); }} />
                : <NoteView note={n} onEdit={() => { setComposing(null); setEditing(n.id); }} onRemove={() => notes.remove(n.id)} />}
            </td>
          </tr>,
        );
      }
      if (composing && composing.side === a.side && composing.line === a.line) {
        out.push(
          <tr key={`${key}-compose`} className="diff-note-row">
            <td colSpan={span}>
              <NoteEditor
                initial="" onCancel={() => setComposing(null)}
                onSave={(t) => { notes.add(composing.side, composing.line, composing.quote, t); setComposing(null); }}
              />
            </td>
          </tr>,
        );
      }
    }
    return out;
  };

  // Split, unwrapped: both code columns are as wide as the longest line on either side, so the two
  // halves stay equal and the card scrolls sideways as one instead of the left side crowding out the right.
  const splitCh = useMemo(() => {
    if (layout !== 'split') return 0;
    let max = 0;
    for (const it of items) {
      if (it.kind !== 'pair') continue;
      for (const l of [it.left, it.right]) if (l) max = Math.max(max, displayWidth(l.text));
    }
    return max;
  }, [items, layout]);

  let prevChanged = false;
  return (
    <table
      className={`diff-table ${layout === 'split' ? 'diff-split' : 'diff-unified'}${mode === 'preflight' ? ' diff-preflight' : ''}`}
      data-mode={mode}
      style={layout === 'split' ? ({ '--split-ch': splitCh } as React.CSSProperties) : undefined}
    >
      {/* table-layout: fixed sizes columns from <col> or the first row only, and the first row is a colSpan header. */}
      <colgroup>
        {(layout === 'split' ? SPLIT_COLS : UNIFIED_COLS).map((c, i) => <col key={i} className={c} />)}
      </colgroup>
      <tbody>
        {items.map((it) => {
          switch (it.kind) {
            case 'finding':
              prevChanged = false;
              return (
                <tr key={it.key} className="diff-finding" data-change-start="true">
                  <td colSpan={span}><FindingHeader findings={it.findings} /></td>
                </tr>
              );
            case 'hunk':
              prevChanged = false;
              return <tr key={it.key} className="diff-hunk"><td colSpan={span}>{it.header}</td></tr>;
            case 'note':
              prevChanged = false;
              return (
                <tr key={it.key} className="diff-expand">
                  <td colSpan={span}>
                    {it.text}
                    {it.retry && onRetry && <> <button type="button" className="button" onClick={onRetry}>{it.retryLabel ?? 'Retry'}</button></>}
                  </td>
                </tr>
              );
            case 'expand':
              prevChanged = false;
              return (
                <tr key={it.key} className="diff-expand">
                  <td colSpan={span}>
                    <ExpandControl hidden={it.hidden} dirs={it.dirs} onExpand={(d) => onExpand(it.gap, d)} />
                  </td>
                </tr>
              );
            case 'line': {
              const changed = it.line.type !== 'ctx';
              const start = changed && !prevChanged;
              prevChanged = changed;
              // Keyed fragment: a bare array here is matched by position, so inserting rows above
              // (an expand) would remount every row below it and drop a half-typed note.
              return (
                <Fragment key={it.key}>
                <tr
                  key={it.key} className={`diff-row ${it.line.type}${flags?.has(it.line) ? ' is-flagged' : ''}`}
                  data-change-start={start && mode !== 'preflight' ? 'true' : undefined}
                >
                  <Num n={it.line.oldNo} />
                  <Num n={it.line.newNo} />
                  <td className={`diff-code ${it.line.type}`}>
                    {startNote && <AddNoteButton line={it.line} onAdd={startNote} />}
                    <span className="diff-mark">{MARK[it.line.type]}</span>
                    <Code text={it.line.text} lang={lang} ranges={marks?.get(it.line)} flag={flags?.get(it.line)} />
                  </td>
                </tr>
                {noteRows(it.key, [anchorOf(it.line)])}
                </Fragment>
              );
            }
            case 'pair': {
              const kind = it.left && it.right && it.left === it.right ? 'ctx' : 'change';
              const start = kind === 'change' && !prevChanged;
              prevChanged = kind === 'change';
              const same = it.left === it.right;
              return (
                <Fragment key={it.key}>
                <tr key={it.key} className={`diff-row ${kind}`} data-change-start={start ? 'true' : undefined}>
                  <Num n={it.left?.oldNo ?? null} />
                  <Cell line={it.left} side="left" lang={lang} ranges={it.left ? marks?.get(it.left) : undefined} onAdd={same ? undefined : startNote} />
                  <Num n={it.right?.newNo ?? null} />
                  <Cell line={it.right} side="right" lang={lang} ranges={it.right ? marks?.get(it.right) : undefined} onAdd={startNote} />
                </tr>
                {noteRows(it.key, [it.left && !same ? anchorOf(it.left) : null, it.right ? anchorOf(it.right) : null])}
                </Fragment>
              );
            }
          }
        })}
      </tbody>
    </table>
  );
}

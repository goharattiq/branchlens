import { memo, useMemo } from 'react';
import type { DiffLine } from '../lib/diffParse';
import { highlightLine } from '../lib/highlight';
import type { ExpandDir, Item } from './diffItems';
import { ExpandControl } from './ExpandControl';

const UNIFIED_COLS = ['diff-col-num', 'diff-col-num', 'diff-col-code'];
const SPLIT_COLS = ['diff-col-num', 'diff-col-code', 'diff-col-num', 'diff-col-code'];
const MARK = { ctx: ' ', add: '+', del: '-' } as const;

/** One line of code; highlighted HTML comes only from highlight.js, which escapes its input. */
const Code = memo(function Code({ text, lang }: { text: string; lang: string | null }) {
  const html = useMemo(() => (lang ? highlightLine(text, lang) : null), [text, lang]);
  return html === null ? <>{text}</> : <span dangerouslySetInnerHTML={{ __html: html }} />;
});

const Num = ({ n }: { n: number | null }) => <td className="diff-num">{n ?? ''}</td>;

function Cell({ line, side, lang }: { line: DiffLine | null; side: 'left' | 'right'; lang: string | null }) {
  const cls = line ? line.type : 'empty';
  return (
    <td className={`diff-code ${cls}`} data-side={side}>
      {line && <><span className="diff-mark">{MARK[line.type]}</span><Code text={line.text} lang={lang} /></>}
    </td>
  );
}

export interface DiffRowsProps {
  items: Item[];
  mode: 'split' | 'unified';
  lang: string | null;
  onExpand(gap: number, dir: ExpandDir): void;
  /** Retry button on a `note` that allows it. */
  onRetry?(): void;
}

export function DiffRows({ items, mode, lang, onExpand, onRetry }: DiffRowsProps) {
  const span = mode === 'split' ? 4 : 3;
  return (
    <table className={`diff-table ${mode === 'split' ? 'diff-split' : 'diff-unified'}`}>
      {/* table-layout: fixed sizes columns from <col> or the first row only, and the first row is a colSpan header. */}
      <colgroup>
        {(mode === 'split' ? SPLIT_COLS : UNIFIED_COLS).map((c, i) => <col key={i} className={c} />)}
      </colgroup>
      <tbody>
        {items.map((it) => {
          switch (it.kind) {
            case 'hunk':
              return <tr key={it.key} className="diff-hunk"><td colSpan={span}>{it.header}</td></tr>;
            case 'note':
              return (
                <tr key={it.key} className="diff-expand">
                  <td colSpan={span}>
                    {it.text}
                    {it.retry && onRetry && <> <button type="button" className="button" onClick={onRetry}>Retry</button></>}
                  </td>
                </tr>
              );
            case 'expand':
              return (
                <tr key={it.key} className="diff-expand">
                  <td colSpan={span}>
                    <ExpandControl hidden={it.hidden} dirs={it.dirs} onExpand={(d) => onExpand(it.gap, d)} />
                  </td>
                </tr>
              );
            case 'line':
              return (
                <tr key={it.key} className={`diff-row ${it.line.type}`}>
                  <Num n={it.line.oldNo} />
                  <Num n={it.line.newNo} />
                  <td className={`diff-code ${it.line.type}`}>
                    <span className="diff-mark">{MARK[it.line.type]}</span>
                    <Code text={it.line.text} lang={lang} />
                  </td>
                </tr>
              );
            case 'pair': {
              const kind = it.left && it.right && it.left === it.right ? 'ctx' : 'change';
              return (
                <tr key={it.key} className={`diff-row ${kind}`}>
                  <Num n={it.left?.oldNo ?? null} />
                  <Cell line={it.left} side="left" lang={lang} />
                  <Num n={it.right?.newNo ?? null} />
                  <Cell line={it.right} side="right" lang={lang} />
                </tr>
              );
            }
          }
        })}
      </tbody>
    </table>
  );
}

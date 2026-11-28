export interface DiffLine {
  type: 'ctx' | 'add' | 'del';
  oldNo: number | null;
  newNo: number | null;
  text: string;
}

export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** The full `@@ ... @@ section` line. */
  header: string;
  lines: DiffLine[];
}

export interface SplitRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

export interface Gap {
  /** First and last hidden line on the new side (inclusive); toNew can be Infinity when the file length is unknown. */
  fromNew: number;
  toNew: number;
  /** Old-side number of `fromNew`; old = new + (fromOld - fromNew) for every line in the gap. */
  fromOld: number;
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * Parses one file's unified diff. Inside a hunk, lines are consumed by the header counts rather than by prefix,
 * so content such as `-- x` (a deleted line `- x`) is never mistaken for a file header.
 * Combined (`@@@`) diffs are not recognised and yield no hunks.
 */
export function parseUnifiedDiff(text: string): { hunks: Hunk[]; binary: boolean } {
  const src = text.split('\n');
  const hunks: Hunk[] = [];
  let binary = false;
  let i = 0;
  while (i < src.length) {
    const m = HUNK_RE.exec(src[i]);
    if (!m) {
      if (hunks.length === 0 && (src[i].startsWith('Binary files ') || src[i].startsWith('GIT binary patch'))) binary = true;
      i++;
      continue;
    }
    const hunk: Hunk = {
      oldStart: Number(m[1]), oldLines: m[2] === undefined ? 1 : Number(m[2]),
      newStart: Number(m[3]), newLines: m[4] === undefined ? 1 : Number(m[4]),
      header: src[i], lines: [],
    };
    i++;
    let oldLeft = hunk.oldLines;
    let newLeft = hunk.newLines;
    let oldNo = hunk.oldStart;
    let newNo = hunk.newStart;
    while (i < src.length && (oldLeft > 0 || newLeft > 0)) {
      const line = src[i];
      const c = line[0];
      if (c === '\\') { i++; continue; }
      if (c === '+') {
        if (newLeft === 0) break;
        hunk.lines.push({ type: 'add', oldNo: null, newNo: newNo++, text: line.slice(1) });
        newLeft--;
      } else if (c === '-') {
        if (oldLeft === 0) break;
        hunk.lines.push({ type: 'del', oldNo: oldNo++, newNo: null, text: line.slice(1) });
        oldLeft--;
      } else {
        // ' ' (or an empty line from an editor that stripped the single trailing space).
        hunk.lines.push({ type: 'ctx', oldNo: oldNo++, newNo: newNo++, text: line.slice(1) });
        oldLeft--;
        newLeft--;
      }
      i++;
    }
    while (i < src.length && src[i][0] === '\\') i++;
    hunks.push(hunk);
  }
  return { hunks, binary };
}

/** Side-by-side rows: context on both sides, runs of del/add paired index by index. */
export function toSplitRows(hunk: Hunk): SplitRow[] {
  const rows: SplitRow[] = [];
  const { lines } = hunk;
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (l.type === 'ctx') {
      rows.push({ left: l, right: l });
      i++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].type === 'del') dels.push(lines[i++]);
    while (i < lines.length && lines[i].type === 'add') adds.push(lines[i++]);
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
      rows.push({ left: dels[k] ?? null, right: adds[k] ?? null });
    }
  }
  return rows;
}

// A hunk with zero lines on one side reports the line *before* the change as its start.
const newBegin = (h: Hunk) => (h.newLines === 0 ? h.newStart + 1 : h.newStart);
const newEnd = (h: Hunk) => (h.newLines === 0 ? h.newStart : h.newStart + h.newLines - 1);
const oldEnd = (h: Hunk) => (h.oldLines === 0 ? h.oldStart : h.oldStart + h.oldLines - 1);

/**
 * The unchanged lines hidden between two neighbouring hunks (either may be null for the file's start / end).
 * Returns null when nothing is hidden. Pass Infinity as `totalNewLines` while the file length is unknown.
 */
export function gapBetween(prev: Hunk | null, next: Hunk | null, totalNewLines: number): Gap | null {
  const fromNew = prev ? newEnd(prev) + 1 : 1;
  const toNew = next ? newBegin(next) - 1 : totalNewLines;
  if (toNew < fromNew) return null;
  const fromOld = prev ? fromNew + (oldEnd(prev) - newEnd(prev)) : 1;
  return { fromNew, toNew, fromOld };
}

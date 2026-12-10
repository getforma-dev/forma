// A unified diff of line insertions, in the form `git apply` and `patch -p1`
// take: `--- a/<path>` / `+++ b/<path>` (`/dev/null` for a new file), hunks
// with three lines of context. The generator only inserts lines, so the diff
// is built from the insertions themselves; the same input gives the same bytes.

export interface Insertion {
  /** Insert before this 0-based line of the old file (its line count appends). */
  at: number;
  lines: readonly string[];
}

export interface FileChange {
  /** Root-relative, `/`-separated. */
  path: string;
  /** The old text, or null for a new file. */
  before: string | null;
  after: string;
}

const CONTEXT = 3;

function splitLines(text: string): string[] {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** Applies insertions (any order; equal `at` keep their given order) to `text`. */
export function applyInsertions(text: string, insertions: readonly Insertion[]): string {
  const lines = splitLines(text);
  const sorted = insertions.map((ins, i) => ({ ins, i })).sort((a, b) => a.ins.at - b.ins.at || a.i - b.i);
  const out: string[] = [];
  let k = 0;
  for (let i = 0; i <= lines.length; i++) {
    while (k < sorted.length && sorted[k]!.ins.at === i) out.push(...sorted[k++]!.ins.lines);
    if (i < lines.length) out.push(lines[i]!);
  }
  return `${out.join('\n')}\n`;
}

type Op = { kind: ' ' | '+'; text: string; old: number; new: number };

/**
 * The ops of `after` against `before`, where `after` only adds lines: old lines
 * are matched greedily, which finds them whenever `before` is a subsequence.
 */
function ops(before: string[], after: string[]): Op[] {
  const out: Op[] = [];
  let o = 0;
  for (let n = 0; n < after.length; n++) {
    const kind = o < before.length && after[n] === before[o] ? ' ' : '+';
    out.push({ kind, text: after[n]!, old: o, new: n });
    if (kind === ' ') o++;
  }
  if (o !== before.length) throw new Error('the change is not insertions only');
  return out;
}

function range(start: number, count: number): string {
  if (count === 0) return `${start},0`;
  return count === 1 ? `${start + 1}` : `${start + 1},${count}`;
}

/** The unified diff of one file change; empty when nothing changed. */
export function unifiedDiff(change: FileChange): string {
  const before = change.before === null ? [] : splitLines(change.before);
  const after = splitLines(change.after);
  const all = change.before === null ? after.map((text, n) => ({ kind: '+' as const, text, old: 0, new: n })) : ops(before, after);
  const changed = all.map((op, i) => (op.kind === '+' ? i : -1)).filter((i) => i !== -1);
  if (!changed.length) return '';
  // Group changed ops whose context windows touch.
  const groups: [number, number][] = [];
  for (const i of changed) {
    const last = groups.at(-1);
    if (last && i - last[1] <= 2 * CONTEXT + 1) last[1] = i;
    else groups.push([i, i]);
  }
  const head = [`--- ${change.before === null ? '/dev/null' : `a/${change.path}`}`, `+++ b/${change.path}`];
  const hunks = groups.map(([first, lastIdx]) => {
    const start = Math.max(0, first - CONTEXT);
    const end = Math.min(all.length - 1, lastIdx + CONTEXT);
    const slice = all.slice(start, end + 1);
    const oldCount = slice.filter((op) => op.kind === ' ').length;
    const newCount = slice.length;
    const oldStart = slice[0]!.old;
    const newStart = slice[0]!.new;
    const oldRange = change.before === null ? '0,0' : oldCount === 0 ? `${oldStart},0` : range(oldStart, oldCount);
    return [`@@ -${oldRange} +${range(newStart, newCount)} @@`, ...slice.map((op) => `${op.kind}${op.text}`)].join('\n');
  });
  return `${[...head, ...hunks].join('\n')}\n`;
}

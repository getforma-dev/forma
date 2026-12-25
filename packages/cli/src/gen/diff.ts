// The edits of one file and their unified diff, in the form `git apply` and
// `patch -p1` take: `--- a/<path>` / `+++ b/<path>` (`/dev/null` for a new
// file), hunks with three lines of context. An edit replaces a range of the
// old text; the diff is built from the edits themselves, so the same input
// gives the same bytes and a hunk stands where the edit is.

/** Replaces `before.slice(start, end)` with `text`; an insertion has start === end. */
export interface Edit {
  start: number;
  end: number;
  text: string;
}

export interface FileChange {
  /** Root-relative, `/`-separated. */
  path: string;
  /** The old text, or null for a new file. */
  before: string | null;
  after: string;
  /** What turns `before` into `after`; empty for a new file. */
  edits: readonly Edit[];
}

const CONTEXT = 3;

/** A file that forma add creates. */
export function newFile(path: string, text: string): FileChange {
  return { path, before: null, after: text, edits: [] };
}

/** A file that forma add edits. Edits that start at one place keep their given order; none may overlap. They are places in `text`, which stands after the file's `mark`. */
export function editedFile(path: string, { mark, text }: { mark: string; text: string }, edits: readonly Edit[]): FileChange {
  const before = mark + text;
  const sorted = inOrder(edits).map((edit) => ({ ...edit, start: edit.start + mark.length, end: edit.end + mark.length }));
  return { path, before, after: applyEdits(before, sorted), edits: sorted };
}

function inOrder(edits: readonly Edit[]): Edit[] {
  return edits
    .map((edit, i) => ({ edit, i }))
    .sort((a, b) => a.edit.start - b.edit.start || a.i - b.i)
    .map(({ edit }) => edit);
}

function applyEdits(text: string, sorted: readonly Edit[], from = 0, to = text.length): string {
  let out = '';
  let at = from;
  for (const edit of sorted) {
    if (edit.start < at || edit.end < edit.start || edit.end > to) throw new Error('two edits of one file overlap');
    out += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return out + text.slice(at, to);
}

/** The offset at which each line of `text` starts. */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

/** The 0-based line that holds the offset. */
export function lineAt(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid]! <= offset) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** The lines of a text, each without its line feed; a final line feed ends the last line. */
function splitLines(text: string): string[] {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

interface Op {
  kind: ' ' | '-' | '+';
  text: string;
  /** The line's place in the old and in the new file, 0-based. */
  old: number;
  new: number;
}

/** A run of old lines, `from` up to but not `to`, and the lines that stand there after. */
interface Span {
  from: number;
  to: number;
  lines: string[];
}

/** The edits as spans of whole lines, the lines that do not change left out. */
function spans(before: string, edits: readonly Edit[]): Span[] {
  const starts = lineStarts(before);
  const groups: { from: number; to: number; edits: Edit[] }[] = [];
  for (const edit of edits) {
    const from = lineAt(starts, edit.start);
    // Whole lines put in before a line touch no old line.
    const whole = edit.start === edit.end && starts[from] === edit.start && edit.text.endsWith('\n');
    const to = whole ? from : lineAt(starts, edit.end) + 1;
    const last = groups.at(-1);
    if (last && from < last.to) {
      last.to = Math.max(last.to, to);
      last.edits.push(edit);
    } else groups.push({ from, to, edits: [edit] });
  }
  return groups.map(({ from, to, edits: mine }) => {
    const end = to < starts.length ? starts[to]! : before.length;
    const old = splitLines(before.slice(starts[from]!, Math.max(starts[from]!, end)));
    const lines = splitLines(applyEdits(before, mine, starts[from]!, Math.max(starts[from]!, end)));
    let head = 0;
    while (head < old.length && head < lines.length && old[head] === lines[head]) head++;
    let tail = 0;
    while (tail < old.length - head && tail < lines.length - head && old[old.length - 1 - tail] === lines[lines.length - 1 - tail]) tail++;
    return { from: from + head, to: from + old.length - tail, lines: lines.slice(head, lines.length - tail) };
  });
}

function opsOf(before: string, edits: readonly Edit[]): Op[] {
  const old = splitLines(before);
  const out: Op[] = [];
  let o = 0;
  let n = 0;
  for (const span of spans(before, edits)) {
    while (o < span.from) out.push({ kind: ' ', text: old[o]!, old: o++, new: n++ });
    while (o < span.to) out.push({ kind: '-', text: old[o]!, old: o++, new: n });
    for (const text of span.lines) out.push({ kind: '+', text, old: o, new: n++ });
  }
  while (o < old.length) out.push({ kind: ' ', text: old[o]!, old: o++, new: n++ });
  return out;
}

function range(start: number, count: number): string {
  if (count === 0) return `${start},0`;
  return count === 1 ? `${start + 1}` : `${start + 1},${count}`;
}

const NO_NEWLINE = '\\ No newline at end of file';

/** The unified diff of one file change; empty when nothing changed. */
export function unifiedDiff(change: FileChange): string {
  const { before, after } = change;
  const all: Op[] = before === null ? splitLines(after).map((text, n) => ({ kind: '+', text, old: 0, new: n })) : opsOf(before, change.edits);
  const changed = all.flatMap((op, i) => (op.kind === ' ' ? [] : [i]));
  if (!changed.length) return '';
  // Group changed ops whose context windows touch.
  const groups: [number, number][] = [];
  for (const i of changed) {
    const last = groups.at(-1);
    if (last && i - last[1] <= 2 * CONTEXT + 1) last[1] = i;
    else groups.push([i, i]);
  }
  // A file that does not end its last line says so where a hunk shows that line.
  const oldOpen = before !== null && before !== '' && !before.endsWith('\n') ? splitLines(before).length - 1 : -1;
  const newOpen = after !== '' && !after.endsWith('\n') ? splitLines(after).length - 1 : -1;
  const shown = (op: Op): string[] => {
    const open = op.kind === '+' ? op.new === newOpen : op.old === oldOpen;
    return [`${op.kind}${op.text}`, ...(open ? [NO_NEWLINE] : [])];
  };
  const hunks = groups.map(([first, lastIdx]) => {
    const start = Math.max(0, first - CONTEXT);
    const slice = all.slice(start, Math.min(all.length - 1, lastIdx + CONTEXT) + 1);
    const oldCount = slice.filter((op) => op.kind !== '+').length;
    const newCount = slice.filter((op) => op.kind !== '-').length;
    return [`@@ -${range(slice[0]!.old, oldCount)} +${range(slice[0]!.new, newCount)} @@`, ...slice.flatMap(shown)].join('\n');
  });
  return `${[`--- ${before === null ? '/dev/null' : `a/${change.path}`}`, `+++ b/${change.path}`, ...hunks].join('\n')}\n`;
}

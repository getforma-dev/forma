// A read-only text scan of the app's Rust (plan §4, rust-scan.ts): src/main.rs,
// src/lib.rs and the files they declare with `mod name;`, of the app's crate
// and of each crate inside the app (crates.ts, BB-144). It finds `#[derive(PageProps)]`
// structs and their fields, `bind::<T>("page")` calls and `.route("/path", h)`
// registrations (`minimal/src/main.rs:19-24,62-94,109-110`). It never runs
// cargo or rustc and never guesses: what it cannot read (a non-literal page
// name, a module file it cannot find, an `include!`) is listed in `unknown`,
// and the matching answer for a page is then 'unknown', not a guess.
//
// The scan works on a blanked copy of each file, the same length as the
// source, with comments and the insides of string and char literals turned to
// spaces, so a `bind::<T>("x")` inside a comment or a string is never read.
// Literal values and type text are then sliced from the original source.

import { isUtf8 } from 'node:buffer';
import { lstatSync, realpathSync, statSync } from 'node:fs';
import { appCrates, type AppCrate } from './crates.js';
import { readRegularBytes } from './project.js';
import path from 'node:path';
import { isInsideRel, projectPath } from './render.js';

export interface RustField {
  name: string;
  /** The field's type as written, whitespace folded. */
  type: string;
  /** `#[props(rename = "...")]`, when present. */
  rename?: string;
}

export interface RustStruct {
  name: string;
  /** Absolute path of the file that declares it. */
  file: string;
  line: number;
  /** 'unknown' for a tuple struct, a body the scan cannot split, or a field type longer than FIELD_TYPE_CAP. */
  fields: RustField[] | 'unknown';
}

export interface RustBind {
  /** The page name, or the page's route: a string literal argument, or null when it is not one. */
  page: string | null;
  /** The struct name (last path segment), or null when the type is not a plain path or is not written. */
  type: string | null;
  /** The first segment of the type's path, when it is written with one (`crate::AboutProps`). */
  from?: string;
  file: string;
  line: number;
}

export interface RustRoute {
  /** The route path: a string literal, or null when it is not one. */
  path: string | null;
  file: string;
  line: number;
}

export interface RustScan {
  /** False when no src/main.rs or src/lib.rs could be read: every answer is then 'unknown'. */
  read: boolean;
  /** Absolute paths of the files read. */
  files: string[];
  /** For each of them that is of a crate other than the root's: that crate's folder (BB-144). */
  crateOf: Map<string, string>;
  /** The names of the modules and the crates whose file was read whole, as a Rust path starts with them (BB-141). */
  modules: Set<string>;
  structs: RustStruct[];
  binds: RustBind[];
  routes: RustRoute[];
  /** False when some bind may hide from the scan (a non-literal page, an unread module, a macro include). */
  bindsComplete: boolean;
  /** False when some route registration may hide from the scan (also `.nest`, `.merge`, `.fallback`, `.typed_get`). */
  routesComplete: boolean;
  /** False when some of the app's source may not be in `files` (a module not found, an `include!`, no main.rs, a crate that could not be read): what no file holds is then unknown (BB-103). */
  whole: boolean;
  /** What could not be read, one short line each, with each path as it is shown (projectPath). */
  unknown: string[];
  /** Absolute paths of the files read only in part: the scan of each stopped at its work budget (D69(a)). */
  partial: string[];
}

/** Largest Rust file read; larger files are reported unknown. */
export const RUST_FILE_CAP = 1_048_576;
/** Most files read through `mod` declarations. */
export const RUST_FILES_CAP = 64;
/** Longest field type read, in characters of source; a struct with a longer one has fields 'unknown'. */
export const FIELD_TYPE_CAP = 4096;
/** Longest derive list read, in characters between its parentheses; a longer one is listed in `unknown`. */
export const DERIVE_LIST_CAP = 4096;

/**
 * The work budget of one file's scan (ruling D69(a), BB-071 and BB-088). The
 * scan counts what it does: one for each character it looks at and one for
 * each item it keeps (a struct, a field, a bind, a route, a note, a piece of
 * an argument list). A file may cost SCAN_WORK_PER_BYTE for each character of
 * its source plus SCAN_WORK_FLOOR; the budget is worked out once, from the
 * source's length (scanBudget). A scan that would pass it stops, keeps what it
 * found, and is marked `partial`: the caller says the file was read only in
 * part, and no answer is "none" where the scan did not look.
 *
 * The budget stands in for a list of cases. Three review rounds each found one
 * more file the scan read in time that grows with the square of its size (a
 * body read once for each struct head before it was the last); none can cost
 * more than this now, whatever its shape. The work is counted, not timed, so
 * the same file gives the same answer on every machine. A plain scan costs
 * 10 to 12 for each character (eleven passes over the text and little else):
 * the 3.2 templates' main.rs files (6 to 8 KB) cost 63,000 to 84,000 of a
 * budget near 2.5 million, about 3 % (tests/bugbash/bb-088.test.ts).
 */
export const SCAN_WORK_PER_BYTE = 64;
export const SCAN_WORK_FLOOR = 2_000_000;

/**
 * What one run may keep and spend, across all the files it reads (D69(a),
 * BB-071 and BB-088). The work budget above is one file's, and a run reads up
 * to RUST_FILES_CAP files: a file at its budget can keep millions of items (43
 * structs of 130,000 fields each, 284 MB), and 14 files like it filled the
 * heap; a file that spends its budget and keeps nothing takes a second, and 63
 * of them a minute. So a run has one count of each, for all its files:
 *
 * - what it keeps: one for each item (a struct, a field, a bind, a route, a
 *   module, a note, an embedded folder) and one for each character of the
 *   source text kept with it (a name, a type, a rename, a page, a path).
 * - what it spends: the work of its files, no more than two files of the
 *   largest size may spend.
 *
 * The file whose scan would pass either is read only in part, as at its own
 * budget; the files after it are not read, and the answer says so. The 3.2
 * templates' main.rs files keep 208 to 309 and spend 63,000 to 84,000
 * (tests/bugbash/bb-088.test.ts).
 */
export const SCAN_RUN_KEEP = 1_000_000;
export const SCAN_RUN_WORK = 2 * scanBudget(RUST_FILE_CAP);

/** The work budget of a source `length` characters long (D69(a)). */
export function scanBudget(length: number): number {
  return SCAN_WORK_FLOOR + SCAN_WORK_PER_BYTE * length;
}

/** The line info and verify print for a file whose scan stopped at its budget; `file` as it is shown (projectPath). */
export function readInPart(file: string): string {
  return `${file} was read only in part: it takes more work to scan than forma allows, so some routes or props may be missing`;
}

/** Thrown when a scan's budget runs out, and caught by the scan that owns the budget: it never leaves this file. */
const SPENT = Object.freeze({ scan: 'out of budget' });

/** What one run has kept and spent, of what it may (SCAN_RUN_KEEP, SCAN_RUN_WORK): one count of each for all its files. */
class Run {
  kept = 0;
  spent = 0;
  /** True once something did not fit: the run keeps nothing more, and reads no further file. */
  full = false;
  /** With no caps it bounds nothing: one text is read, and the text's own budget bounds it. */
  constructor(
    private readonly mayKeep = Infinity,
    private readonly maySpend = Infinity,
  ) {}
  /** What the run may still spend. */
  get left(): number {
    return this.maySpend - this.spent;
  }
  /** Counts `n` kept, when they fit; false, and the run is full, when they do not. */
  keep(n: number): boolean {
    if (this.full || this.kept + n > this.mayKeep) this.full = true;
    else this.kept += n;
    return !this.full;
  }
  /** Counts what one file's scan spent. */
  spend(n: number): void {
    this.spent += n;
    if (this.left <= 0) this.full = true;
  }
}

/** One scan's work: what it may take, and what is left of it; and the run it is part of. */
class Work {
  readonly budget: number;
  private left: number;
  private readonly run: Run;
  constructor(budget: number, run = new Run()) {
    this.budget = Math.min(budget, run.left);
    this.left = this.budget;
    this.run = run;
  }
  /** Counts one item about to be kept, and `chars` characters of text kept with it: one of the file's work, and all of them of what the run keeps. Throws SPENT when either is passed. */
  keep(chars = 0): void {
    this.spend(1);
    if (!this.run.keep(1 + chars)) throw SPENT;
  }
  /** Counts `n` character visits or kept items; throws SPENT when the budget is passed. */
  spend(n: number): void {
    this.left -= n;
    if (this.left < 0) throw SPENT;
  }
  /** What was counted so far (the whole budget, and no more, once it has run out). */
  get used(): number {
    return this.budget - Math.max(this.left, 0);
  }
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** The run of characters a path of identifiers is written in, from lastIndex on. */
const PATH_CHARS = /[A-Za-z0-9_:\s]*/y;

function isIdentChar(c: string | undefined): boolean {
  return c !== undefined && /[A-Za-z0-9_]/.test(c);
}

/**
 * The source with comments and the insides of string, raw string and char
 * literals turned to spaces (newlines kept), so offsets and lines still match.
 */
export function blankRust(src: string): string {
  const out = src.split('');
  const n = src.length;
  const blank = (a: number, b: number) => {
    for (let k = a; k < Math.min(b, n); k++) if (out[k] !== '\n') out[k] = ' ';
  };
  let i = 0;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      let j = src.indexOf('\n', i);
      if (j < 0) j = n;
      blank(i, j);
      i = j;
      continue;
    }
    if (c === '/' && d === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth > 0) {
        if (src[j] === '/' && src[j + 1] === '*') {
          depth++;
          j += 2;
        } else if (src[j] === '*' && src[j + 1] === '/') {
          depth--;
          j += 2;
        } else j++;
      }
      blank(i, j);
      i = j;
      continue;
    }
    if ((c === 'r' || c === 'b') && !isIdentChar(src[i - 1])) {
      const raw = /^(?:br|r)(#*)"/.exec(src.slice(i, i + 300));
      if (raw) {
        const start = i + raw[0].length;
        const close = `"${raw[1]}`;
        const end = src.indexOf(close, start);
        blank(start, end < 0 ? n : end);
        i = end < 0 ? n : end + close.length;
        continue;
      }
    }
    if (c === '"') {
      let j = i + 1;
      while (j < n && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
      blank(i + 1, j);
      i = j + 1;
      continue;
    }
    if (c === "'") {
      // A lifetime ('a) has no closing quote, so it is no match.
      const ch = /^'(?:\\(?:x[0-9a-fA-F]{2}|u\{[0-9a-fA-F]{1,6}\}|[^\n])|[^\\'\n])'/u.exec(src.slice(i, i + 16));
      if (ch) {
        blank(i + 1, i + ch[0].length - 1);
        i += ch[0].length;
        continue;
      }
    }
    i++;
  }
  return out.join('');
}

// Angle brackets are tolerant: a `>` with no `<` open (`=>`, `a > b`) is
// ignored, and a `<` left open (`a < b`) is dropped when an outer bracket closes.
const OPEN: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>' };

/** Feeds one character to a bracket stack; returns false on a mismatch. */
function step(stack: string[], blank: string, i: number): boolean {
  const c = blank[i];
  if (c === '>' && (blank[i - 1] === '-' || blank[i - 1] === '=')) return true;
  if (OPEN[c]) {
    stack.push(OPEN[c]);
    return true;
  }
  if (c === '>') {
    if (stack[stack.length - 1] === '>') stack.pop();
    return true;
  }
  if (c === ')' || c === ']' || c === '}') {
    while (stack.length && stack[stack.length - 1] === '>') stack.pop();
    return stack.pop() === c;
  }
  return true;
}

/**
 * What one pass over the blanked text knows about its brackets (BB-071). A
 * "walk" from an opener is what matchClose once did for every match: feed the
 * characters from the opener on to a fresh stack until the stack is empty (the
 * closer) or a closer does not fit (unbalanced). N openers left open cost N
 * walks to the end of the file; the pass below gives every walk's answer at
 * once, because a walk sees only the top of its stack, and while its own stack
 * is not empty that top is the top of one stack fed from the start of the file.
 */
interface Brackets {
  blank: string;
  /** For an opener: the index its walk ends on with an empty stack (its closer); -1 when the walk is unbalanced or meets the end of the file. */
  closeOf: Int32Array;
  /** For an opener with closeOf -1: the index its walk stopped at, or the text's length when it met the end. */
  deadAt: Int32Array;
  /** 1 when that walk stopped with nothing of its own left open: the opener itself was the one refused. */
  spent: Uint8Array;
  /** Brace depth before each offset (0..length): `{` minus `}` in blank[0, offset). */
  depth: Int32Array;
  /** For each offset (0..length): the first `{`, `;` or `(` at or after it, or the text's length. */
  bodyAt: Int32Array;
  /** For each offset skipAttrsAndVis has passed through (0..length): where the skip from there ends; -1 when not yet asked. */
  skipTo: Int32Array;
}

function indexBrackets(blank: string): Brackets {
  const n = blank.length;
  const closeOf = new Int32Array(n).fill(-1);
  const deadAt = new Int32Array(n).fill(n);
  const spent = new Uint8Array(n);
  const depth = new Int32Array(n + 1);
  // The open brackets, innermost last: the closer each waits for, and where it opened.
  const want: string[] = [];
  const at: number[] = [];
  let braces = 0;
  for (let i = 0; i < n; i++) {
    depth[i] = braces;
    const c = blank[i];
    if (c === '{') braces++;
    else if (c === '}') braces--;
    if (c === '>' && (blank[i - 1] === '-' || blank[i - 1] === '=')) continue;
    if (OPEN[c]) {
      want.push(OPEN[c]);
      at.push(i);
      continue;
    }
    if (c === '>') {
      if (want[want.length - 1] === '>') {
        want.pop();
        closeOf[at.pop() as number] = i;
      }
      continue;
    }
    if (c !== ')' && c !== ']' && c !== '}') continue;
    // An open `<` is dropped when an outer bracket closes: its own walk ends here, refused.
    while (want.length && want[want.length - 1] === '>') {
      want.pop();
      const dropped = at.pop() as number;
      deadAt[dropped] = i;
      spent[dropped] = 1;
    }
    if (want.length === 0) continue;
    const open = at.pop() as number;
    if (want.pop() === c) {
      closeOf[open] = i;
      continue;
    }
    // A closer that does not fit: the walk from every bracket still open stops here.
    deadAt[open] = i;
    spent[open] = 1;
    for (const outer of at) deadAt[outer] = i;
    want.length = 0;
    at.length = 0;
  }
  depth[n] = braces;
  const bodyAt = new Int32Array(n + 1);
  bodyAt[n] = n;
  for (let i = n - 1; i >= 0; i--) bodyAt[i] = blank[i] === '{' || blank[i] === ';' || blank[i] === '(' ? i : bodyAt[i + 1];
  return { blank, closeOf, deadAt, spent, depth, bodyAt, skipTo: new Int32Array(n + 1).fill(-1) };
}

/** Index of the bracket that closes the one at `open`, in blanked text; -1 when unbalanced. */
function matchClose(ix: Brackets, open: number): number {
  const c = ix.blank[open];
  if (c === undefined) return -1;
  if (OPEN[c]) return ix.closeOf[open];
  // Not an opener: a closer is refused at once, and anything else leaves nothing open.
  if (c === ')' || c === ']' || c === '}') return -1;
  return open;
}

/** Top-level comma-separated ranges of blank[start, end). */
function splitTop(ix: Brackets, start: number, end: number, work: Work): Array<[number, number]> {
  const { blank, closeOf, deadAt, spent } = ix;
  const parts: Array<[number, number]> = [];
  let from = start;
  // Nothing is open at `i`: a comma splits, an opener is stepped over to where
  // its walk ends, and any other character (a closer or a `>` too) changes nothing.
  let i = start;
  while (i < end) {
    work.spend(1);
    const c = blank[i];
    if (c === ',') {
      parts.push([from, i]);
      from = i + 1;
      i++;
      continue;
    }
    if (!OPEN[c]) {
      i++;
      continue;
    }
    const stop = closeOf[i] >= 0 ? closeOf[i] : deadAt[i];
    // Still open at the end of the range: no comma after it is at the top level.
    if (stop >= end) break;
    if (closeOf[i] >= 0 || spent[i]) {
      i = stop + 1;
      continue;
    }
    // The walk stopped on a closer that fits none of the brackets inside it,
    // with some still open: only the walk itself knows which, so it is walked.
    const stack: string[] = [];
    for (; i < end; i++) {
      work.spend(1);
      if (blank[i] === ',' && stack.length === 0) {
        parts.push([from, i]);
        from = i + 1;
        continue;
      }
      step(stack, blank, i);
    }
  }
  parts.push([from, end]);
  // A piece of whitespace only is no argument: what `blank.slice(a, b).trim() !== ''` said, counted.
  const kept: Array<[number, number]> = [];
  for (const part of parts) {
    let k = part[0];
    while (k < part[1] && isSpaceCode(blank.charCodeAt(k))) k++;
    work.spend(k - part[0] + 2);
    if (k < part[1]) kept.push(part);
  }
  return kept;
}

/** The value of a string literal that is the whole of `text`, or null. */
export function stringLiteral(text: string): string | null {
  return literal(text, new Work(Infinity));
}

/** stringLiteral, with its work counted. */
function literal(text: string, work: Work): string | null {
  const t = text.trim();
  work.spend(text.length - t.length + 1);
  // The two ends are looked at, not searched for: a pattern with `[\s\S]*`
  // walks back over the whole text when the end does not fit, once per
  // argument the scan asks about (BB-071).
  // What the pattern below walks, and the tail it is held against: the hashes after an `r`.
  if (t.charCodeAt(0) === 0x72) {
    let hashes = 1;
    while (t.charCodeAt(hashes) === 0x23) hashes++;
    work.spend(2 * hashes);
  }
  const raw = /^r(#*)"/.exec(t);
  if (raw) {
    const tail = `"${raw[1]}`;
    if (t.length >= raw[0].length + tail.length && t.endsWith(tail)) return t.slice(raw[0].length, t.length - tail.length);
  }
  if (t.length < 2 || !t.startsWith('"') || !t.endsWith('"')) return null;
  const body = t.slice(1, -1);
  let out = '';
  for (let i = 0; i < body.length; i++) {
    work.spend(1);
    const c = body[i];
    if (c === '"') return null;
    if (c !== '\\') {
      out += c;
      continue;
    }
    const e = body[++i];
    if (e === 'n') out += '\n';
    else if (e === 't') out += '\t';
    else if (e === 'r') out += '\r';
    else if (e === '0') out += '\0';
    else if (e === '\\' || e === '"' || e === "'") out += e;
    else if (e === '\n') {
      while (/\s/.test(body[i + 1] ?? '')) {
        work.spend(1);
        i++;
      }
    } else if (e === 'x') {
      out += String.fromCharCode(parseInt(body.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (e === 'u') {
      const m = /^\{([0-9a-fA-F]{1,6})\}/.exec(body.slice(i + 1));
      if (!m) return null;
      const cp = parseInt(m[1], 16);
      if (cp > 0x10ffff) return null;
      out += String.fromCodePoint(cp);
      i += m[0].length;
    } else return null;
  }
  return out;
}

function lineAt(starts: number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function fold(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** What `trim()` and `\s` take for whitespace, by character code: the test runs once per character of a derive list. */
function isSpaceCode(c: number): boolean {
  if (c < 0x80) return c === 0x20 || (c >= 0x09 && c <= 0x0d);
  return c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
}

/**
 * Whether a derive list (the blanked text between its parentheses) names
 * PageProps: cut at each comma, some entry's last `::` segment, trimmed, is
 * that word. The entries are not built: the list is searched for the word,
 * and each find is looked at where it stands (BB-071).
 */
function derivesPageProps(list: string): boolean {
  const word = 'PageProps';
  for (let p = list.indexOf(word); p >= 0; p = list.indexOf(word, p + 1)) {
    // Only whitespace up to the entry's end.
    let r = p + word.length;
    while (r < list.length && isSpaceCode(list.charCodeAt(r))) r++;
    if (r < list.length && list[r] !== ',') continue;
    // Only whitespace back to the entry's start, or to a path's `::`.
    let l = p - 1;
    while (l >= 0 && isSpaceCode(list.charCodeAt(l))) l--;
    if (l < 0 || list[l] === ',') return true;
    // A run of colons is cut into `::` from its left: an odd one leaves a `:` on the word's side.
    let colons = 0;
    while (l >= 0 && list[l] === ':') {
      colons++;
      l--;
    }
    if (colons > 0 && colons % 2 === 0) return true;
  }
  return false;
}

/**
 * The literal of a `props(rename = <literal>)` that is the whole of an
 * attribute's text, src[from, to), or null when the text is not one. It is the
 * text the pattern
 *   ^\s*props\s*\(\s*rename\s*=\s*("(?:[^"\\]|\\.)*"|r#*"[\s\S]*?"#*)\s*\)\s*$
 * captured. The attribute's two ends are looked at, not searched for: that
 * pattern walked a raw string quote by quote to the attribute's end, once per
 * attribute, and an attribute may hold every struct inside it (BB-071). It is
 * read by hand, so that each character looked at is counted (D69(a)).
 */
function propsRename(src: string, from: number, to: number, work: Work): string | null {
  // \s*props\s*\(\s*rename\s*=\s*
  let start = from;
  const space = () => {
    while (start < to && isSpaceCode(src.charCodeAt(start))) start++;
  };
  let head = true;
  for (const word of ['props', '(', 'rename', '=']) {
    space();
    if (start + word.length > to || !src.startsWith(word, start)) {
      head = false;
      break;
    }
    start += word.length;
  }
  if (head) space();
  work.spend(start - from + 1);
  if (!head) return null;
  // From the end: whitespace, the `)` of props(, whitespace; the literal ends there.
  let end = to;
  while (end > start && isSpaceCode(src.charCodeAt(end - 1))) end--;
  if (end > start && src[end - 1] === ')') {
    end--;
    while (end > start && isSpaceCode(src.charCodeAt(end - 1))) end--;
  } else end = -1;
  work.spend(to - Math.max(end, start) + 1);
  if (end < 0) return null;
  if (src[start] === '"') {
    // A plain string literal ends at the first quote no backslash stands before; a backslash takes any character but a line break.
    let q = start + 1;
    let whole = true;
    while (q < end && src[q] !== '"') {
      if (src[q] !== '\\') {
        q++;
        continue;
      }
      const e = src[q + 1];
      if (e === undefined || e === '\n' || e === '\r' || e === ' ' || e === ' ') {
        whole = false;
        break;
      }
      q += 2;
    }
    work.spend(q - start + 1);
    return whole && q === end - 1 ? src.slice(start, end) : null;
  }
  // A raw string opens with r, any hashes and a quote.
  if (src[start] !== 'r') return null;
  let opened = start + 1;
  while (opened < to && src[opened] === '#') opened++;
  work.spend(opened - start);
  if (src[opened] !== '"') return null;
  opened++;
  // It closes with a quote and any hashes; the quote is not the one it opened with.
  let quote = end - 1;
  while (quote >= opened && src[quote] === '#') quote--;
  work.spend(end - quote);
  return quote >= opened && src[quote] === '"' ? src.slice(start, end) : null;
}

/** Brace depth before `offset`; needed only for `mod` declarations. */
function braceDepth(ix: Brackets, offset: number): number {
  return ix.depth[offset];
}

/** Skips whitespace, outer attributes and a visibility from `i`; returns the next offset. */
function skipAttrsAndVis(ix: Brackets, i: number, work: Work): number {
  const { blank, skipTo } = ix;
  // Where the skip ends depends only on where it stands, so every place it
  // passes through ends where this call ends. They are remembered: a run of
  // attributes is stepped over once, not once more from each attribute in it
  // (BB-071).
  const passed: number[] = [];
  let end: number;
  for (;;) {
    work.spend(1);
    if (skipTo[i] >= 0) {
      end = skipTo[i];
      break;
    }
    passed.push(i);
    const from = i;
    while (i < blank.length && /\s/.test(blank[i])) i++;
    work.spend(i - from);
    end = i;
    if (blank[i] === '#') {
      let j = i + 1;
      while (/\s/.test(blank[j] ?? '')) j++;
      work.spend(j - i);
      if (blank[j] !== '[') break;
      const close = matchClose(ix, j);
      if (close < 0) break;
      i = close + 1;
      continue;
    }
    if (!blank.startsWith('pub', i)) break;
    // The pattern looks at no more than the 200 characters it is given.
    work.spend(Math.min(200, blank.length - i));
    const vis = /^pub\b\s*(\((?:crate|self|super|in [^)]*)\))?/.exec(blank.slice(i, i + 200));
    if (!vis) break;
    i += vis[0].length;
  }
  for (const p of passed) skipTo[p] = end;
  return end;
}

export interface FileScan {
  structs: RustStruct[];
  binds: RustBind[];
  routes: RustRoute[];
  /** `mod name;` declarations at the top level of the file. */
  mods: string[];
  bindsComplete: boolean;
  routesComplete: boolean;
  unknown: string[];
  /** Present, and true, when the scan stopped at its work budget, or at what its run may keep (D69(a)): the lists hold what it had found by then. */
  partial?: true;
}

/** What tells which struct a path in the file names (BB-141). */
interface PathFacts {
  /** The modules whose body is in the file, `mod name { .. }`. */
  inlineMods: string[];
  /** The first segment of a bind's type, when it is written with a path. */
  from: Map<RustBind, string>;
}

/** What `^pub\b\s*(\([^)]*\))?\s*` took from blank[k, b): the offset after it, or k when no visibility stands there. Read by hand, counted. */
function skipFieldVis(blank: string, k: number, b: number, work: Work): number {
  if (k + 3 > b || !blank.startsWith('pub', k)) return k;
  if (k + 3 < b && isIdentChar(blank[k + 3])) return k;
  let v = k + 3;
  while (v < b && isSpaceCode(blank.charCodeAt(v))) v++;
  if (v < b && blank[v] === '(') {
    let close = v + 1;
    while (close < b && blank[close] !== ')') close++;
    work.spend(close - v);
    if (close < b) {
      v = close + 1;
      while (v < b && isSpaceCode(blank.charCodeAt(v))) v++;
    }
  }
  work.spend(v - k);
  return v;
}

/** What `^(?:r#)?([A-Za-z_][A-Za-z0-9_]*)\s*:` found in blank[k, b): the field's name and the offset after its colon, or null. Read by hand, counted. */
function fieldDecl(blank: string, k: number, b: number, work: Work): { name: string; after: number } | null {
  let d = k;
  if (d + 2 <= b && blank.startsWith('r#', d)) d += 2;
  const nameAt = d;
  if (d < b && /[A-Za-z_]/.test(blank[d])) d++;
  while (d > nameAt && d < b && isIdentChar(blank[d])) d++;
  const nameEnd = d;
  while (d < b && isSpaceCode(blank.charCodeAt(d))) d++;
  work.spend(d - k + 1);
  if (nameEnd === nameAt || d >= b || blank[d] !== ':') return null;
  return { name: blank.slice(nameAt, nameEnd), after: d + 1 };
}

/** How far back from a `mod` its attributes are looked for. */
const MOD_WINDOW = 400;
/** attrsBefore's tables, one entry for each offset of the window and its end. */
const MOD_TABLES = {
  spaceEnd: new Int32Array(MOD_WINDOW + 2),
  square: new Int32Array(MOD_WINDOW + 2),
  paren: new Int32Array(MOD_WINDOW + 2),
  attrEnd: new Int32Array(MOD_WINDOW + 2),
  good: new Uint8Array(MOD_WINDOW + 2),
};

/**
 * The run of attributes right before a `mod`, past any visibility: group 1 of
 *   ((?:#\s*\[[^\]]*\]\s*)*)(?:pub\b\s*(?:\([^)]*\))?\s*)?$
 * on blank[lo, hi), where the `mod` stands at `hi`. The scan asked that
 * pattern; it is tried from every place in the window, and each try may walk
 * to the window's end (60 microseconds a `mod`, 8.6 s for a file of them). The
 * same answer is read here from the window's end backwards, in work that is
 * counted (D69(a)): the pattern fits from a place when a visibility runs from
 * there to the end, or an attribute stands there (closed by the first `]`)
 * and the pattern fits from the first character after it that is not
 * whitespace. The match is the leftmost place it fits from.
 */
function attrsBefore(blank: string, lo: number, hi: number, work: Work): string {
  const n = hi - lo;
  work.spend(4 * n + 4);
  const { spaceEnd, square, paren, attrEnd, good } = MOD_TABLES;
  // For each offset: where the whitespace from it ends, and the first `]` and `)` at or after it (n when none).
  spaceEnd[n] = square[n] = paren[n] = n;
  spaceEnd[n + 1] = square[n + 1] = paren[n + 1] = n;
  for (let i = n - 1; i >= 0; i--) {
    const c = blank.charCodeAt(lo + i);
    spaceEnd[i] = isSpaceCode(c) ? spaceEnd[i + 1] : i;
    square[i] = c === 0x5d ? i : square[i + 1];
    paren[i] = c === 0x29 ? i : paren[i + 1];
  }
  // pub\b\s*(?:\([^)]*\))?\s*$ from q
  const visibility = (q: number): boolean => {
    if (q + 3 > n || !blank.startsWith('pub', lo + q)) return false;
    if (q + 3 < n && isIdentChar(blank[lo + q + 3])) return false;
    const p = spaceEnd[q + 3];
    if (p === n) return true;
    if (blank[lo + p] !== '(') return false;
    const close = paren[p + 1];
    return close < n && spaceEnd[close + 1] === n;
  };
  good[n] = 1;
  attrEnd[n] = n;
  let first = n;
  for (let q = n - 1; q >= 0; q--) {
    good[q] = 0;
    const c = blank.charCodeAt(lo + q);
    if (c === 0x70 && visibility(q)) {
      good[q] = 1;
      attrEnd[q] = q;
    } else if (c === 0x23) {
      const open = spaceEnd[q + 1];
      const close = open < n && blank.charCodeAt(lo + open) === 0x5b ? square[open + 1] : n;
      const next = close < n ? spaceEnd[close + 1] : -1;
      if (next >= 0 && good[next]) {
        good[q] = 1;
        attrEnd[q] = attrEnd[next];
      }
    }
    if (good[q]) first = q;
  }
  return blank.slice(lo + first, lo + attrEnd[first]);
}

/** Scans one Rust source. `file` (absolute) is used only to say where things are. */
export function scanRustSource(src: string, file: string): FileScan {
  return scanRustSourceCounted(src, file).scan;
}

/** scanRustSource, with what it counted (D69(a)): `work` of the file's `budget`, and what it `kept`. One source alone: what a run of files may keep and spend is scanRust's. */
export function scanRustSourceCounted(src: string, file: string): { scan: FileScan; work: number; budget: number; kept: number } {
  const run = new Run();
  const { scan, budget } = scanSource(src, file, run);
  return { scan, work: run.spent, budget, kept: run.kept };
}

/** One file of a run: what its scan keeps and spends is counted in `run`. `whole` is RustScan's, of this file; `shown` is how a line of `unknown` names it. */
function scanSource(src: string, file: string, run: Run, shown = file): { scan: FileScan; paths: PathFacts; budget: number; whole: boolean } {
  const work = new Work(scanBudget(src.length), run);
  const scan: FileScan = { structs: [], binds: [], routes: [], mods: [], bindsComplete: true, routesComplete: true, unknown: [] };
  const paths: PathFacts = { inlineMods: [], from: new Map() };
  let whole = false;
  try {
    whole = scanInto(scan, paths, src, file, shown, work);
  } catch (e) {
    if (e !== SPENT) throw e;
    // The lists hold what was found by then; the text the scan did not reach may hold more of each.
    scan.partial = true;
    scan.bindsComplete = false;
    scan.routesComplete = false;
  } finally {
    run.spend(work.used);
  }
  return { scan, paths, budget: work.budget, whole };
}

/** Fills `out`; false when the file pulls in source the scan does not follow. */
function scanInto(out: FileScan, paths: PathFacts, src: string, file: string, shown: string, work: Work): boolean {
  let whole = true;
  // Four passes over the whole text: the blanking, the brackets (there and back) and the line starts.
  work.spend(4 * src.length);
  const blank = blankRust(src);
  const ix = indexBrackets(blank);
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
  const line = (offset: number) => lineAt(starts, offset);
  const where = (offset: number) => `${shown}:${line(offset)}`;
  /** Every match of a pattern in the blanked text: one more pass over it. */
  const all = (pattern: RegExp) => {
    work.spend(blank.length);
    return blank.matchAll(pattern);
  };
  /** One more line in `unknown`: an item kept. Its text is the scan's own. */
  const note = (text: string) => {
    work.keep();
    out.unknown.push(text);
  };

  // The struct whose head (`struct Name`) stands at `at`, or null when none
  // does. It is read once: every derive of a run of attributes arrives at the
  // same head, and each reading the whole body again, with a field list of its
  // own, grew with derives times fields, in time and in memory (BB-071). What
  // is read depends only on where the head stands, so the derives share it.
  const readAt = new Map<number, Pick<RustStruct, 'name' | 'line' | 'fields'> | null>();
  const structAt = (at: number): Pick<RustStruct, 'name' | 'line' | 'fields'> | null => {
    const known = readAt.get(at);
    if (known !== undefined) return known;
    // The pattern looks at no more than the 200 characters it is given.
    work.spend(Math.min(200, blank.length - at) + 1);
    const head = /^struct\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(blank.slice(at, at + 200));
    const struct = head ? { name: head[1], line: line(at), fields: readFields(at + head[0].length) } : null;
    readAt.set(at, struct);
    return struct;
  };
  // The fields of the struct whose name ends at `i`.
  const readFields = (i: number): RustField[] | 'unknown' => {
    const from = i;
    while (/\s/.test(blank[i] ?? '')) i++;
    work.spend(i - from + 1);
    if (blank[i] === '<') {
      const close = matchClose(ix, i);
      if (close < 0) return 'unknown';
      i = close + 1;
    }
    // A where clause runs to the body's brace.
    const body = ix.bodyAt[Math.min(i, blank.length)];
    if (blank[body] === ';') return [];
    if (blank[body] !== '{') return 'unknown';
    const close = matchClose(ix, body);
    if (close < 0) return 'unknown';
    const fields: RustField[] = [];
    for (const [a, b] of splitTop(ix, body + 1, close, work)) {
      let k = a;
      let rename: string | undefined;
      for (;;) {
        const space = k;
        while (k < b && /\s/.test(blank[k])) k++;
        work.spend(k - space + 1);
        if (blank[k] !== '#') break;
        // The attribute's bracket, looked for no further than the field goes.
        let open = k;
        while (open < b && blank[open] !== '[') open++;
        work.spend(open - k);
        const end = open >= b ? -1 : matchClose(ix, open);
        if (end < 0 || end >= b) return 'unknown';
        const named = propsRename(src, open + 1, end, work);
        if (named !== null) rename = literal(named, work) ?? undefined;
        k = end + 1;
      }
      k = skipFieldVis(blank, k, b, work);
      const decl = fieldDecl(blank, k, b, work);
      if (!decl) return 'unknown';
      // A field whose type runs on past the cap is not read: it holds other
      // items (a struct inside a struct inside a struct), and folding each
      // one's text again for every struct around it grows with the square of
      // the file, in time and in the answer (BB-071).
      if (b - decl.after > FIELD_TYPE_CAP) return 'unknown';
      work.spend(b - decl.after + 1);
      const type = fold(src.slice(decl.after, b));
      if (!type) return 'unknown';
      const field: RustField = { name: decl.name, type };
      if (rename !== undefined) field.rename = rename;
      // A body under several heads is read once for each: what the lists keep grows with heads times fields, and is counted.
      work.keep(decl.name.length + type.length + (rename?.length ?? 0));
      fields.push(field);
    }
    return fields;
  };

  // #[derive(..., PageProps, ...)] struct Name { field: Type, ... }
  for (const m of all(/#\s*\[\s*derive\s*\(/g)) {
    work.spend(2 * m[0].length);
    const attrOpen = blank.indexOf('[', m.index);
    const attrClose = matchClose(ix, attrOpen);
    if (attrClose < 0) continue;
    const listOpen = blank.indexOf('(', attrOpen);
    const listClose = matchClose(ix, listOpen);
    if (listClose < 0 || listClose > attrClose) continue;
    // A derive list past the cap is not read, and said so: derive lists closed
    // one inside the other would each be read once per list around them (BB-071).
    if (listClose - listOpen - 1 > DERIVE_LIST_CAP) {
      note(`a #[derive(..)] at ${where(m.index)} is too long for the scan to read`);
      continue;
    }
    work.spend(listClose - listOpen);
    if (!derivesPageProps(blank.slice(listOpen + 1, listClose))) continue;
    const struct = structAt(skipAttrsAndVis(ix, attrClose + 1, work));
    if (!struct) {
      note(`a #[derive(PageProps)] at ${where(m.index)} is not on a struct the scan can read`);
      continue;
    }
    // One entry for each derive, as before; the field list is the one list read at the head.
    work.keep(struct.name.length);
    out.structs.push({ name: struct.name, file, line: struct.line, fields: struct.fields });
  }

  // .bind::<T>("page") and .bind("page"); .bind_with takes its limits as well (forma-server's Pages)
  for (const m of all(/\.\s*bind(_with)?\s*(::\s*<|\()/g)) {
    work.spend(m[0].length);
    let i = m.index + m[0].length - 1;
    let type: string | null = null;
    let from: string | undefined;
    let turbofish = false;
    if (blank[i] === '<') {
      turbofish = true;
      const close = matchClose(ix, i);
      if (close < 0) continue;
      // Only a path of identifiers names a type: the text is folded and read
      // when nothing else stands between the brackets, and not looked at again
      // for each bracket around it otherwise.
      PATH_CHARS.lastIndex = i + 1;
      PATH_CHARS.exec(src);
      work.spend(PATH_CHARS.lastIndex - i);
      if (PATH_CHARS.lastIndex >= close) work.spend(2 * (close - i));
      const plain = PATH_CHARS.lastIndex >= close ? /^(?:([A-Za-z_][A-Za-z0-9_]*)\s*::\s*)?(?:[A-Za-z_][A-Za-z0-9_]*\s*::\s*)*([A-Za-z_][A-Za-z0-9_]*)$/.exec(fold(src.slice(i + 1, close))) : null;
      type = plain ? plain[2] : null;
      from = plain?.[1];
      i = close + 1;
      const space = i;
      while (/\s/.test(blank[i] ?? '')) i++;
      work.spend(i - space);
      if (blank[i] !== '(') continue;
    }
    const close = matchClose(ix, i);
    if (close < 0) continue;
    const args = splitTop(ix, i + 1, close, work);
    const page = args.length === (m[1] ? 2 : 1) ? literal(src.slice(args[0][0], args[0][1]), work) : null;
    // A bind without a turbofish is a page bind only with a literal page name
    // (a socket's `.bind(addr)` is not one).
    if (!turbofish && page === null) continue;
    if (page === null) {
      out.bindsComplete = false;
      note(`a page bind at ${where(m.index)} does not name its page with a string literal`);
    }
    work.keep((page?.length ?? 0) + (type?.length ?? 0) + (from?.length ?? 0));
    const bind: RustBind = { page, type, file, line: line(m.index) };
    out.binds.push(bind);
    if (from !== undefined) paths.from.set(bind, from);
  }

  // Both router.route(path, handler) and Router::route(router, path, handler).
  // A call without the handler is a lookup, not a registration.
  for (const m of all(/(?:\.|(\bRouter\s*::))\s*route\s*\(/g)) {
    work.spend(m[0].length);
    const open = m.index + m[0].length - 1;
    const close = matchClose(ix, open);
    if (close < 0) continue;
    const args = splitTop(ix, open + 1, close, work);
    const pathIndex = m[1] ? 1 : 0;
    if (args.length !== pathIndex + 2) continue;
    const [start, end] = args[pathIndex]!;
    const p = literal(src.slice(start, end), work);
    if (p === null) {
      out.routesComplete = false;
      note(`a route at ${where(m.index)} does not name its path with a string literal`);
    }
    work.keep(p?.length ?? 0);
    out.routes.push({ path: p, file, line: line(m.index) });
  }
  // The others' ways in, given something to add (BB-163): axum-extra's typed routes (a header is read with a bare `.typed_get()`) and route_with_tsr, utoipa's .routes, aide's .api_route.
  for (const m of all(/\.\s*(nest|merge|fallback|nest_service|route_service|fallback_service|(?:typed_(?:get|post|put|patch|delete|head|options|trace|connect)|route_with_tsr|routes|api_route)(?=\s*\(\s*[^\s)]))\s*\(/g)) {
    work.spend(m[0].length);
    out.routesComplete = false;
    note(`.${m[1]}( at ${where(m.index)} may serve routes the scan does not list`);
  }

  for (const m of all(/(?<![A-Za-z0-9_])include\s*!\s*[([{]/g)) {
    work.spend(m[0].length);
    out.bindsComplete = false;
    out.routesComplete = false;
    whole = false;
    note(`include! at ${where(m.index)} pulls in code the scan does not read`);
  }

  // mod name;  (inline `mod name { .. }` bodies are already in this file)
  for (const m of all(/(?<![A-Za-z0-9_])mod\s+(?:r#)?([A-Za-z_][A-Za-z0-9_]*)\s*([;{])/g)) {
    work.spend(m[0].length);
    if (m[2] === '{') {
      work.keep(m[1].length);
      paths.inlineMods.push(m[1]);
      continue;
    }
    // Its attributes: the run of #[...] right before it, past any visibility.
    const a = m.index;
    const lo = Math.max(0, a - MOD_WINDOW);
    const attrText = attrsBefore(blank, lo, a, work);
    // The two patterns below go over the attributes once more each.
    work.spend(2 * attrText.length);
    if (/#\s*\[\s*cfg\s*\(\s*test\s*\)\s*\]/.test(attrText)) continue;
    if (/#\s*\[\s*path\b/.test(attrText) || braceDepth(ix, a) !== 0) {
      out.bindsComplete = false;
      out.routesComplete = false;
      whole = false;
      note(`module ${m[1]} at ${where(a)} is declared in a way the scan does not follow`);
      continue;
    }
    work.keep(m[1].length);
    out.mods.push(m[1]);
  }
  return whole;
}

/** The bytes are not UTF-8 text, which is all that rustc takes (BB-162). */
class NotUtf8 extends Error {}

/** A Rust source through one descriptor (BB-032): no stat first and a read by path after, so a file swapped in between is not read past the cap, and a FIFO never blocks. */
function readSmall(file: string): string {
  const read = readRegularBytes(file, RUST_FILE_CAP);
  if (!read.ok) throw new Error(read.why);
  if (!isUtf8(read.bytes)) throw new NotUtf8();
  return read.bytes.toString('utf8');
}

/** Whether something stands at `file`; also when that cannot be told, and the read of it then says why. */
function isThere(file: string): boolean {
  try {
    return lstatSync(file, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return true;
  }
}

/** The file a `mod name;` in `from` (`top`: a crate's own file) names, inside the root, or null. */
function modFile(root: string, from: string, name: string, top: boolean): string | null {
  const base = path.basename(from);
  const dir = top || ['main.rs', 'lib.rs', 'mod.rs'].includes(base) ? path.dirname(from) : path.join(path.dirname(from), base.replace(/\.rs$/, ''));
  for (const candidate of [path.join(dir, `${name}.rs`), path.join(dir, name, 'mod.rs')]) {
    try {
      const real = realpathSync.native(candidate);
      if (!isInsideRel(path.relative(root, real))) continue;
      if (statSync(real).isFile()) return real;
    } catch {
      // Not this candidate.
    }
  }
  return null;
}

/**
 * Scans the `src/main.rs` and `src/lib.rs` (or its `[lib] path`) of each crate
 * of the app (crates.ts, BB-144), each when it is there (a crate may be split
 * into both, BB-103), and the modules they declare, as one run. `root` must be
 * a real path.
 */
export function scanRust(root: string): RustScan {
  const run = new Run(SCAN_RUN_KEEP, SCAN_RUN_WORK);
  const scan: RustScan = { read: false, files: [], crateOf: new Map(), modules: new Set(), structs: [], binds: [], routes: [], bindsComplete: true, routesComplete: true, whole: true, unknown: [], partial: [] };
  /** Some source was not read: no list is complete any more, and `line` says why. */
  const missed = (line: string) => {
    scan.bindsComplete = false;
    scan.routesComplete = false;
    scan.whole = false;
    scan.unknown.push(line);
  };
  const shown = (file: string) => projectPath(file, { root });
  const unreadable = (file: string, err: unknown) => missed(`${shown(file)} could not be read${err instanceof NotUtf8 ? ': it is not valid UTF-8' : ''}`);
  const seen = new Set<string>();
  /** The names a Rust path to a file starts with: the crate's, the module's. They are known names (`modules`) only once the whole file was read (BB-141). */
  const names = new Map<string, string[]>();
  const readWhole: string[] = [];
  /** Adds a file to the crate's queue, once; false when the run may read no more. */
  const enqueue = (queue: string[], file: string, called: readonly string[]): boolean => {
    names.set(file, [...(names.get(file) ?? []), ...called]);
    if (seen.has(file)) return true;
    if (seen.size >= RUST_FILES_CAP) {
      missed(`more than ${RUST_FILES_CAP} Rust files; ${shown(file)} and later ones were not read`);
      return false;
    }
    seen.add(file);
    queue.push(file);
    return true;
  };
  const { crates, unread } = appCrates(root);
  for (const crate of crates) {
    const queue: string[] = [];
    const main = path.join(crate.dir, 'src', 'main.rs');
    const lib = crate.lib ?? path.join(crate.dir, 'src', 'lib.rs');
    const there = [main, lib].filter((file) => file === crate.lib || isThere(file));
    let room = true;
    // A crate of either one alone is whole; but the app's own has a main.rs.
    for (const file of crate.dir === root || !there.length ? new Set([main, ...there]) : there) {
      try {
        const real = realpathSync.native(file);
        if (!isInsideRel(path.relative(root, real)) || !isInsideRel(path.relative(crate.dir, file))) throw new Error('outside');
        readSmall(real);
        room &&= enqueue(queue, real, file === lib ? crate.names : []);
      } catch (err) {
        unreadable(file, err);
      }
    }
    scanCrate(crate, queue, new Set(queue));
    if (run.full || !room) break;
  }
  scan.read = seen.size > 0;
  for (const file of readWhole) for (const name of names.get(file) ?? []) scan.modules.add(name);
  for (const line of unread) missed(line);
  return scan;

  function scanCrate(crate: AppCrate, queue: string[], tops: ReadonlySet<string>): void {
    while (queue.length) {
      const file = queue.shift() as string;
      let src: string;
      try {
        src = readSmall(file);
      } catch (err) {
        unreadable(file, err);
        continue;
      }
      scan.files.push(file);
      if (crate.dir !== root) scan.crateOf.set(file, crate.dir);
      let result: FileScan;
      let paths: PathFacts;
      try {
        const read = scanSource(src, file, run, shown(file));
        result = read.scan;
        paths = read.paths;
        scan.whole &&= read.whole;
      } catch {
        missed(`${shown(file)} could not be scanned`);
        continue;
      }
      // One by one: a call takes only so many arguments, and a file may hold more finds than that (BB-088).
      for (const struct of result.structs) scan.structs.push(struct);
      for (const bind of result.binds) scan.binds.push(paths.from.has(bind) ? { ...bind, from: paths.from.get(bind) } : bind);
      if (!result.partial) {
        readWhole.push(file);
        for (const name of paths.inlineMods) scan.modules.add(name);
      }
      for (const route of result.routes) scan.routes.push(route);
      for (const line of result.unknown) scan.unknown.push(line);
      if (result.partial) scan.partial.push(file);
      scan.bindsComplete &&= result.bindsComplete;
      scan.routesComplete &&= result.routesComplete;
      // The run has kept or spent all it may (SCAN_RUN_KEEP, SCAN_RUN_WORK): the file's own line says it was read only in part, and the files after it are not read.
      if (run.full) {
        scan.bindsComplete = false;
        scan.routesComplete = false;
        scan.whole = false;
        const next = queue[0] ?? crates[crates.indexOf(crate) + 1]?.dir;
        if (next !== undefined) scan.unknown.push(`the app takes more work to scan than forma allows; ${shown(next)} and later ones were not read`);
        return;
      }
      // A name declared again in the same file names the same module: it is looked for once.
      for (const name of new Set(result.mods)) {
        const next = modFile(root, file, name, tops.has(file));
        // Not counted again: the name was, when the file's scan kept it.
        if (!next) missed(`module ${name} declared in ${shown(file)} was not found inside the app root`);
        else if (!enqueue(queue, next, [name])) break;
      }
    }
  }
}

export interface RustEmbedFolder {
  /** The attribute's value when it is a string literal, else null. */
  folder: string | null;
  file: string;
  line: number;
  /** The folder of the crate it is in, when that is not the root's. */
  crate?: string;
}

/** Every `#[folder = ...]` attribute in one Rust source (rust-embed's: the folder a struct embeds). */
export function embedFoldersIn(src: string, file: string): RustEmbedFolder[] {
  return readEmbedFolders(src, file, new Run()).folders;
}

/** embedFoldersIn within the file's work budget and what `run` may keep and spend (D69(a)): `partial` when the read stopped at either. */
function readEmbedFolders(src: string, file: string, run: Run): { folders: RustEmbedFolder[]; partial: boolean } {
  const work = new Work(scanBudget(src.length), run);
  const folders: RustEmbedFolder[] = [];
  try {
    // Five passes over the whole text: the blanking, the brackets (there and back), the line starts and the pattern.
    work.spend(5 * src.length);
    const blank = blankRust(src);
    const ix = indexBrackets(blank);
    const starts = [0];
    for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
    for (const m of blank.matchAll(/#\s*\[\s*folder\s*=/g)) {
      work.spend(2 * m[0].length);
      const open = blank.indexOf('[', m.index);
      const close = matchClose(ix, open);
      if (close < 0) continue;
      // The value is read from the source itself: blankRust emptied the literal.
      const folder = literal(src.slice(m.index + m[0].length, close), work);
      work.keep(folder?.length ?? 0);
      folders.push({ folder, file, line: lineAt(starts, m.index) });
    }
  } catch (e) {
    if (e !== SPENT) throw e;
    return { folders, partial: true };
  } finally {
    run.spend(work.used);
  }
  return { folders, partial: false };
}

/**
 * The `#[folder = ...]` attributes of every file the scan read (BB-033): the
 * folders the binary embeds, as written (relative to their Cargo.toml's folder).
 * Files are read again through the bounded read; one that changed is skipped.
 * `partial` lists the files read only in part, by this read or by the scan.
 * The read is a run of its own (SCAN_RUN_KEEP, SCAN_RUN_WORK): a file it did
 * not reach for that is listed in `partial` too. `whole` is true when every
 * folder the crate embeds is among them, read: every file was read whole, and
 * each value is a literal with no `$`, which rust-embed expands (BB-103).
 */
export function embedReport(scan: RustScan): { folders: RustEmbedFolder[]; partial: string[]; whole: boolean } {
  let whole = scan.whole;
  const folders: RustEmbedFolder[] = [];
  const partial = [...scan.partial];
  const run = new Run(SCAN_RUN_KEEP, SCAN_RUN_WORK);
  for (const file of scan.files) {
    if (run.full) {
      if (!partial.includes(file)) partial.push(file);
      continue;
    }
    try {
      const read = readEmbedFolders(readSmall(file), file, run);
      const crate = scan.crateOf.get(file);
      for (const folder of read.folders) folders.push(crate === undefined ? folder : { ...folder, crate });
      if (read.partial && !partial.includes(file)) partial.push(file);
    } catch {
      // Unreadable now: the caller treats what is missing as unknown.
      whole = false;
    }
  }
  whole &&= partial.length === 0 && folders.every((e) => e.folder !== null && !e.folder.includes('$'));
  return { folders, partial, whole };
}

/**
 * The embedded folders whose path is read, with that path: rust-embed resolves
 * a relative folder against its crate's folder (BB-144), and expands a `$VAR` in it at
 * build time.
 */
export function embedDirs(root: string, folders: readonly RustEmbedFolder[]): Array<RustEmbedFolder & { dir: string }> {
  return folders.flatMap((e) => (e.folder !== null && e.folder !== '' && !e.folder.includes('$') ? [{ ...e, dir: path.resolve(e.crate ?? root, e.folder) }] : []));
}

/** The folders of embedReport. */
export function embedFolders(scan: RustScan): RustEmbedFolder[] {
  return embedReport(scan).folders;
}

/**
 * A route as axum's router compares two: its parameters' names left out
 * (`/people/{id}`, `/people/{person_id}` and `/people/:id` are one, BB-142;
 * `/{*rest}` and `/*rest` are one),
 * and percent-decoded (`/%C3%A9cole` is `/école`, BB-164). What does not decode
 * stays as written, and so does an escape that is no other spelling of its
 * character (`%2F` is no slash).
 */
export function routeShape(route: string): string {
  const shape = route.replace(/\{(\*?)[^{}/]*\}/g, '{$1}').replace(/(?<=\/):[^/]+/g, '{}').replace(/(?<=\/)\*[^/]*/g, '{*}');
  return shape.replace(/(?:%[0-9a-f]{2})+/gi, (escapes) => {
    try {
      return decodeURI(escapes);
    } catch {
      return escapes;
    }
  });
}

/** A page's struct as the scan sees it: found, null (no bind), or 'unknown'. */
export type PageStruct = { name: string; file: string | null; line: number | null; fields: RustField[] | 'unknown' } | null | 'unknown';

/** How a Rust path starts that stays in its own crate. */
const OWN_PATH = /^(?:crate|self|super)$/;

/** The struct a page binds: matched by the page name in `bind::<T>("page")`, or by one of its `routes` (BB-104). */
export function pageStruct(scan: RustScan, page: string, routes: readonly string[] = []): PageStruct {
  if (!scan.read) return 'unknown';
  const shapes = routes.map(routeShape);
  const binds = scan.binds.filter((b) => b.page !== null && (b.page === page || shapes.includes(routeShape(b.page))));
  if (binds.length === 0) return scan.bindsComplete ? null : 'unknown';
  const types = new Set(binds.map((b) => b.type));
  if (types.size !== 1) return 'unknown';
  const type = binds[0].type;
  if (type === null || !IDENT.test(type)) return 'unknown';
  // A path that starts anywhere else (another crate's, a name of a `use`) may be another struct of the same name (BB-141).
  const ours = binds.every((b) => b.from === undefined || OWN_PATH.test(b.from) || scan.modules.has(b.from));
  const found = ours ? scan.structs.filter((s) => s.name === type) : [];
  if (found.length === 1) return { name: found[0].name, file: found[0].file, line: found[0].line, fields: found[0].fields };
  return { name: type, file: null, line: null, fields: 'unknown' };
}

/** The addresses a route's shape matches: a parameter stands for any text inside one segment, a catch-all for any text. */
function shapePattern(shape: string): RegExp {
  const parts = shape.split(/(\{\*?\})/).map((p) => (p === '{}' ? '[^/]+' : p === '{*}' ? '.+' : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  return new RegExp(`^${parts.join('')}$`);
}

/** Whether two parameterized paths can describe the same address. A catch-all
 * consumes the nonempty remainder. In a segment with parameters on both
 * sides, incompatible literal prefixes or suffixes rule out a match. */
function patternsOverlap(a: string, b: string): boolean {
  const left = a.split('/');
  const right = b.split('/');
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const x = left[i];
    const y = right[i];
    if (x === '{*}') return right.slice(i).join('/').length > 0;
    if (y === '{*}') return left.slice(i).join('/').length > 0;
    if (x === y) continue;
    if (!x.includes('{}') && !y.includes('{}')) return false;
    if (!x.includes('{}') || !y.includes('{}')) {
      if (!shapePattern(x).test(y) && !shapePattern(y).test(x)) return false;
      continue;
    }
    const px = x.split('{}');
    const py = y.split('{}');
    if (!px[0].startsWith(py[0]) && !py[0].startsWith(px[0])) return false;
    const sx = px[px.length - 1];
    const sy = py[py.length - 1];
    if (!sx.endsWith(sy) && !sy.endsWith(sx)) return false;
  }
  return left.length === right.length;
}

/**
 * Whether the Rust sources register `route`: true, false, or 'unknown'. An
 * equal shape is true. When a registered pattern and the page route can
 * match the same address, the handler decides whether it answers (BB-183).
 */
export function routeRegistered(scan: RustScan, route: string): boolean | 'unknown' {
  if (!scan.read) return 'unknown';
  const shape = routeShape(route);
  const shapes = scan.routes.flatMap((r) => (r.path === null ? [] : [routeShape(r.path)]));
  if (shapes.includes(shape)) return true;
  if (shapes.some((s) => /\{\*?\}/.test(s) && patternsOverlap(s, shape))) return 'unknown';
  return scan.routesComplete ? false : 'unknown';
}

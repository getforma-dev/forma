// A read-only text scan of the app's Rust (plan §4, rust-scan.ts): src/main.rs
// and the files it declares with `mod name;`. It finds `#[derive(PageProps)]`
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

import { realpathSync, statSync } from 'node:fs';
import { readRegular } from './project.js';
import path from 'node:path';
import { isInsideRel } from './render.js';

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
  /** The page name: a string literal argument, or null when it is not one. */
  page: string | null;
  /** The struct name (last path segment), or null when the type is not a plain path or is not written. */
  type: string | null;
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
  /** False when src/main.rs could not be read: every answer is then 'unknown'. */
  read: boolean;
  /** Absolute paths of the files read. */
  files: string[];
  structs: RustStruct[];
  binds: RustBind[];
  routes: RustRoute[];
  /** False when some bind may hide from the scan (a non-literal page, an unread module, a macro include). */
  bindsComplete: boolean;
  /** False when some route registration may hide from the scan (also `.nest`, `.merge`, `.fallback`). */
  routesComplete: boolean;
  /** What could not be read, one short line each; paths are absolute (the renderer relativizes). */
  unknown: string[];
}

/** Largest Rust file read; larger files are reported unknown. */
export const RUST_FILE_CAP = 1_048_576;
/** Most files read through `mod` declarations. */
export const RUST_FILES_CAP = 64;
/** Longest field type read, in characters of source; a struct with a longer one has fields 'unknown'. */
export const FIELD_TYPE_CAP = 4096;
/** Longest derive list read, in characters between its parentheses; a longer one is listed in `unknown`. */
export const DERIVE_LIST_CAP = 4096;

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
function splitTop(ix: Brackets, start: number, end: number): Array<[number, number]> {
  const { blank, closeOf, deadAt, spent } = ix;
  const parts: Array<[number, number]> = [];
  let from = start;
  // Nothing is open at `i`: a comma splits, an opener is stepped over to where
  // its walk ends, and any other character (a closer or a `>` too) changes nothing.
  let i = start;
  while (i < end) {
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
      if (blank[i] === ',' && stack.length === 0) {
        parts.push([from, i]);
        from = i + 1;
        continue;
      }
      step(stack, blank, i);
    }
  }
  parts.push([from, end]);
  return parts.filter(([a, b]) => blank.slice(a, b).trim() !== '');
}

/** The value of a string literal that is the whole of `text`, or null. */
export function stringLiteral(text: string): string | null {
  const t = text.trim();
  // The two ends are looked at, not searched for: a pattern with `[\s\S]*`
  // walks back over the whole text when the end does not fit, once per
  // argument the scan asks about (BB-071).
  const raw = /^r(#*)"/.exec(t);
  if (raw) {
    const tail = `"${raw[1]}`;
    if (t.length >= raw[0].length + tail.length && t.endsWith(tail)) return t.slice(raw[0].length, t.length - tail.length);
  }
  if (t.length < 2 || !t.startsWith('"') || !t.endsWith('"')) return null;
  const body = t.slice(1, -1);
  let out = '';
  for (let i = 0; i < body.length; i++) {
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
      while (/\s/.test(body[i + 1] ?? '')) i++;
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

/** What `props(rename = "..")` opens with, from lastIndex on, up to the literal. */
const RENAME_HEAD = /\s*props\s*\(\s*rename\s*=\s*/y;
/** A plain string literal, from lastIndex on: it ends at the first quote no backslash stands before. */
const PLAIN_STRING = /"(?:[^"\\]|\\.)*"/y;
/** How a raw string literal opens, from lastIndex on. */
const RAW_OPEN = /r#*"/y;

/**
 * The literal of a `props(rename = <literal>)` that is the whole of an
 * attribute's text, src[from, to), or null when the text is not one. It is the
 * text the pattern
 *   ^\s*props\s*\(\s*rename\s*=\s*("(?:[^"\\]|\\.)*"|r#*"[\s\S]*?"#*)\s*\)\s*$
 * captured. The attribute's two ends are looked at, not searched for: that
 * pattern walked a raw string quote by quote to the attribute's end, once per
 * attribute, and an attribute may hold every struct inside it (BB-071).
 */
function propsRename(src: string, from: number, to: number): string | null {
  RENAME_HEAD.lastIndex = from;
  if (!RENAME_HEAD.test(src)) return null;
  const start = RENAME_HEAD.lastIndex;
  // From the end: whitespace, the `)` of props(, whitespace; the literal ends there.
  let end = to;
  while (end > start && isSpaceCode(src.charCodeAt(end - 1))) end--;
  if (end <= start || src[end - 1] !== ')') return null;
  end--;
  while (end > start && isSpaceCode(src.charCodeAt(end - 1))) end--;
  if (src[start] === '"') {
    PLAIN_STRING.lastIndex = start;
    return PLAIN_STRING.test(src) && PLAIN_STRING.lastIndex === end ? src.slice(start, end) : null;
  }
  RAW_OPEN.lastIndex = start;
  if (!RAW_OPEN.test(src)) return null;
  // A raw string closes with a quote and any hashes; the quote is not the one it opened with.
  let quote = end - 1;
  while (quote >= RAW_OPEN.lastIndex && src[quote] === '#') quote--;
  return quote >= RAW_OPEN.lastIndex && src[quote] === '"' ? src.slice(start, end) : null;
}

/** Brace depth before `offset`; needed only for `mod` declarations. */
function braceDepth(ix: Brackets, offset: number): number {
  return ix.depth[offset];
}

/** Skips whitespace, outer attributes and a visibility from `i`; returns the next offset. */
function skipAttrsAndVis(ix: Brackets, i: number): number {
  const { blank, skipTo } = ix;
  // Where the skip ends depends only on where it stands, so every place it
  // passes through ends where this call ends. They are remembered: a run of
  // attributes is stepped over once, not once more from each attribute in it
  // (BB-071).
  const passed: number[] = [];
  let end: number;
  for (;;) {
    if (skipTo[i] >= 0) {
      end = skipTo[i];
      break;
    }
    passed.push(i);
    while (i < blank.length && /\s/.test(blank[i])) i++;
    end = i;
    if (blank[i] === '#') {
      let j = i + 1;
      while (/\s/.test(blank[j] ?? '')) j++;
      if (blank[j] !== '[') break;
      const close = matchClose(ix, j);
      if (close < 0) break;
      i = close + 1;
      continue;
    }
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
}

/** Scans one Rust source. `file` (absolute) is used only to say where things are. */
export function scanRustSource(src: string, file: string): FileScan {
  const blank = blankRust(src);
  const ix = indexBrackets(blank);
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
  const line = (offset: number) => lineAt(starts, offset);
  const out: FileScan = { structs: [], binds: [], routes: [], mods: [], bindsComplete: true, routesComplete: true, unknown: [] };
  const where = (offset: number) => `${file}:${line(offset)}`;

  // The struct whose head (`struct Name`) stands at `at`, or null when none
  // does. It is read once: every derive of a run of attributes arrives at the
  // same head, and each reading the whole body again, with a field list of its
  // own, grew with derives times fields, in time and in memory (BB-071). What
  // is read depends only on where the head stands, so the derives share it.
  const readAt = new Map<number, Pick<RustStruct, 'name' | 'line' | 'fields'> | null>();
  const structAt = (at: number): Pick<RustStruct, 'name' | 'line' | 'fields'> | null => {
    const known = readAt.get(at);
    if (known !== undefined) return known;
    const head = /^struct\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(blank.slice(at, at + 200));
    const struct = head ? { name: head[1], line: line(at), fields: readFields(at + head[0].length) } : null;
    readAt.set(at, struct);
    return struct;
  };
  // The fields of the struct whose name ends at `i`.
  const readFields = (i: number): RustField[] | 'unknown' => {
    while (/\s/.test(blank[i] ?? '')) i++;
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
    for (const [a, b] of splitTop(ix, body + 1, close)) {
      let k = a;
      let rename: string | undefined;
      for (;;) {
        while (k < b && /\s/.test(blank[k])) k++;
        if (blank[k] !== '#') break;
        const open = blank.indexOf('[', k);
        const end = open < 0 || open >= b ? -1 : matchClose(ix, open);
        if (end < 0 || end >= b) return 'unknown';
        const named = propsRename(src, open + 1, end);
        if (named !== null) rename = stringLiteral(named) ?? undefined;
        k = end + 1;
      }
      const vis = /^pub\b\s*(\([^)]*\))?\s*/.exec(blank.slice(k, b));
      if (vis) k += vis[0].length;
      const decl = /^(?:r#)?([A-Za-z_][A-Za-z0-9_]*)\s*:/.exec(blank.slice(k, b));
      if (!decl) return 'unknown';
      // A field whose type runs on past the cap is not read: it holds other
      // items (a struct inside a struct inside a struct), and folding each
      // one's text again for every struct around it grows with the square of
      // the file, in time and in the answer (BB-071).
      if (b - (k + decl[0].length) > FIELD_TYPE_CAP) return 'unknown';
      const type = fold(src.slice(k + decl[0].length, b));
      if (!type) return 'unknown';
      const field: RustField = { name: decl[1], type };
      if (rename !== undefined) field.rename = rename;
      fields.push(field);
    }
    return fields;
  };

  // #[derive(..., PageProps, ...)] struct Name { field: Type, ... }
  for (const m of blank.matchAll(/#\s*\[\s*derive\s*\(/g)) {
    const attrOpen = blank.indexOf('[', m.index);
    const attrClose = matchClose(ix, attrOpen);
    if (attrClose < 0) continue;
    const listOpen = blank.indexOf('(', attrOpen);
    const listClose = matchClose(ix, listOpen);
    if (listClose < 0 || listClose > attrClose) continue;
    // A derive list past the cap is not read, and said so: derive lists closed
    // one inside the other would each be read once per list around them (BB-071).
    if (listClose - listOpen - 1 > DERIVE_LIST_CAP) {
      out.unknown.push(`a #[derive(..)] at ${where(m.index)} is too long for the scan to read`);
      continue;
    }
    if (!derivesPageProps(blank.slice(listOpen + 1, listClose))) continue;
    const struct = structAt(skipAttrsAndVis(ix, attrClose + 1));
    if (!struct) {
      out.unknown.push(`a #[derive(PageProps)] at ${where(m.index)} is not on a struct the scan can read`);
      continue;
    }
    // One entry for each derive, as before; the field list is the one list read at the head.
    out.structs.push({ name: struct.name, file, line: struct.line, fields: struct.fields });
  }

  // .bind::<T>("page") and .bind("page")
  for (const m of blank.matchAll(/\.\s*bind\s*(::\s*<|\()/g)) {
    let i = m.index + m[0].length - 1;
    let type: string | null = null;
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
      const plain = PATH_CHARS.lastIndex >= close ? /^(?:[A-Za-z_][A-Za-z0-9_]*\s*::\s*)*([A-Za-z_][A-Za-z0-9_]*)$/.exec(fold(src.slice(i + 1, close))) : null;
      type = plain ? plain[1] : null;
      i = close + 1;
      while (/\s/.test(blank[i] ?? '')) i++;
      if (blank[i] !== '(') continue;
    }
    const close = matchClose(ix, i);
    if (close < 0) continue;
    const args = splitTop(ix, i + 1, close);
    const page = args.length === 1 ? stringLiteral(src.slice(args[0][0], args[0][1])) : null;
    // A bind without a turbofish is a page bind only with a literal page name
    // (a socket's `.bind(addr)` is not one).
    if (!turbofish && page === null) continue;
    if (page === null) {
      out.bindsComplete = false;
      out.unknown.push(`a page bind at ${where(m.index)} does not name its page with a string literal`);
    }
    out.binds.push({ page, type, file, line: line(m.index) });
  }

  // .route("/path", handler): two arguments (a one-argument `.route(..)` is a lookup).
  for (const m of blank.matchAll(/\.\s*route\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const close = matchClose(ix, open);
    if (close < 0) continue;
    const args = splitTop(ix, open + 1, close);
    if (args.length !== 2) continue;
    const p = stringLiteral(src.slice(args[0][0], args[0][1]));
    if (p === null) {
      out.routesComplete = false;
      out.unknown.push(`a route at ${where(m.index)} does not name its path with a string literal`);
    }
    out.routes.push({ path: p, file, line: line(m.index) });
  }
  for (const m of blank.matchAll(/\.\s*(nest|merge|fallback|nest_service|route_service|fallback_service)\s*\(/g)) {
    out.routesComplete = false;
    out.unknown.push(`.${m[1]}( at ${where(m.index)} may serve routes the scan does not list`);
  }

  for (const m of blank.matchAll(/(?<![A-Za-z0-9_])include\s*!\s*[([{]/g)) {
    out.bindsComplete = false;
    out.routesComplete = false;
    out.unknown.push(`include! at ${where(m.index)} pulls in code the scan does not read`);
  }

  // mod name;  (inline `mod name { .. }` bodies are already in this file)
  for (const m of blank.matchAll(/(?<![A-Za-z0-9_])mod\s+(?:r#)?([A-Za-z_][A-Za-z0-9_]*)\s*;/g)) {
    // Its attributes: the run of #[...] right before it, past any visibility.
    const a = m.index;
    const before = blank.slice(Math.max(0, a - 400), a);
    const attrs = /((?:#\s*\[[^\]]*\]\s*)*)(?:pub\b\s*(?:\([^)]*\))?\s*)?$/.exec(before);
    const attrText = attrs ? attrs[1] : '';
    if (/#\s*\[\s*cfg\s*\(\s*test\s*\)\s*\]/.test(attrText)) continue;
    if (/#\s*\[\s*path\b/.test(attrText) || braceDepth(ix, a) !== 0) {
      out.bindsComplete = false;
      out.routesComplete = false;
      out.unknown.push(`module ${m[1]} at ${where(a)} is declared in a way the scan does not follow`);
      continue;
    }
    out.mods.push(m[1]);
  }

  return out;
}

/** A Rust source through one descriptor (BB-032): no stat first and a read by path after, so a file swapped in between is not read past the cap, and a FIFO never blocks. */
function readSmall(file: string): string {
  const read = readRegular(file, RUST_FILE_CAP);
  if (!read.ok) throw new Error(read.why);
  return read.text;
}

/** The file a `mod name;` in `from` names, inside the root, or null. */
function modFile(root: string, from: string, name: string): string | null {
  const base = path.basename(from);
  const dir = ['main.rs', 'lib.rs', 'mod.rs'].includes(base) ? path.dirname(from) : path.join(path.dirname(from), base.replace(/\.rs$/, ''));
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

/** Scans `<root>/src/main.rs` and the modules it declares. `root` must be a real path. */
export function scanRust(root: string): RustScan {
  const scan: RustScan = { read: false, files: [], structs: [], binds: [], routes: [], bindsComplete: true, routesComplete: true, unknown: [] };
  const main = path.join(root, 'src', 'main.rs');
  let first: string;
  try {
    first = realpathSync.native(main);
    if (!isInsideRel(path.relative(root, first))) throw new Error('outside');
    readSmall(first);
  } catch {
    scan.bindsComplete = false;
    scan.routesComplete = false;
    scan.unknown.push(`${main} could not be read`);
    return scan;
  }
  scan.read = true;
  const queue = [first];
  const seen = new Set<string>(queue);
  while (queue.length) {
    const file = queue.shift() as string;
    let src: string;
    try {
      src = readSmall(file);
    } catch {
      scan.bindsComplete = false;
      scan.routesComplete = false;
      scan.unknown.push(`${file} could not be read`);
      continue;
    }
    scan.files.push(file);
    let result: FileScan;
    try {
      result = scanRustSource(src, file);
    } catch {
      scan.bindsComplete = false;
      scan.routesComplete = false;
      scan.unknown.push(`${file} could not be scanned`);
      continue;
    }
    scan.structs.push(...result.structs);
    scan.binds.push(...result.binds);
    scan.routes.push(...result.routes);
    scan.unknown.push(...result.unknown);
    scan.bindsComplete &&= result.bindsComplete;
    scan.routesComplete &&= result.routesComplete;
    for (const name of result.mods) {
      const next = modFile(root, file, name);
      if (!next) {
        scan.bindsComplete = false;
        scan.routesComplete = false;
        scan.unknown.push(`module ${name} declared in ${file} was not found inside the app root`);
        continue;
      }
      if (seen.has(next)) continue;
      if (seen.size >= RUST_FILES_CAP) {
        scan.bindsComplete = false;
        scan.routesComplete = false;
        scan.unknown.push(`more than ${RUST_FILES_CAP} Rust files; ${next} and later ones were not read`);
        break;
      }
      seen.add(next);
      queue.push(next);
    }
  }
  return scan;
}

export interface RustEmbedFolder {
  /** The attribute's value when it is a string literal, else null. */
  folder: string | null;
  file: string;
  line: number;
}

/** Every `#[folder = ...]` attribute in one Rust source (rust-embed's: the folder a struct embeds). */
export function embedFoldersIn(src: string, file: string): RustEmbedFolder[] {
  const blank = blankRust(src);
  const ix = indexBrackets(blank);
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
  const out: RustEmbedFolder[] = [];
  for (const m of blank.matchAll(/#\s*\[\s*folder\s*=/g)) {
    const open = blank.indexOf('[', m.index);
    const close = matchClose(ix, open);
    if (close < 0) continue;
    // The value is read from the source itself: blankRust emptied the literal.
    const value = src.slice(m.index + m[0].length, close);
    out.push({ folder: stringLiteral(value), file, line: lineAt(starts, m.index) });
  }
  return out;
}

/**
 * The `#[folder = ...]` attributes of every file the scan read (BB-033): the
 * folders the binary embeds, as written (relative to Cargo.toml's folder).
 * Files are read again through the bounded read; one that changed is skipped.
 */
export function embedFolders(scan: RustScan): RustEmbedFolder[] {
  const out: RustEmbedFolder[] = [];
  for (const file of scan.files) {
    try {
      out.push(...embedFoldersIn(readSmall(file), file));
    } catch {
      // Unreadable now: the caller treats what is missing as unknown.
    }
  }
  return out;
}

/** A page's struct as the scan sees it: found, null (no bind), or 'unknown'. */
export type PageStruct = { name: string; file: string | null; line: number | null; fields: RustField[] | 'unknown' } | null | 'unknown';

/** The struct a page binds: matched by the page name in `bind::<T>("page")`. */
export function pageStruct(scan: RustScan, page: string): PageStruct {
  if (!scan.read) return 'unknown';
  const binds = scan.binds.filter((b) => b.page === page);
  if (binds.length === 0) return scan.bindsComplete ? null : 'unknown';
  const types = new Set(binds.map((b) => b.type));
  if (types.size !== 1) return 'unknown';
  const type = binds[0].type;
  if (type === null || !IDENT.test(type)) return 'unknown';
  const found = scan.structs.filter((s) => s.name === type);
  if (found.length === 1) return { name: found[0].name, file: found[0].file, line: found[0].line, fields: found[0].fields };
  return { name: type, file: null, line: null, fields: 'unknown' };
}

/** Whether main.rs registers `route`: true, false, or 'unknown'. */
export function routeRegistered(scan: RustScan, route: string): boolean | 'unknown' {
  if (!scan.read) return 'unknown';
  if (scan.routes.some((r) => r.path === route)) return true;
  return scan.routesComplete ? false : 'unknown';
}

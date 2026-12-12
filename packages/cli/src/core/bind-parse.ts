// The startup bind as the app binary reports it (plan §5 step 4, step 2.2).
//
// A refusal is printed on stderr in the Display form of forma-ir's PropsError
// (`mono:crates/forma-ir/src/props/mod.rs:70-94`), before FORMA_LISTENING, and
// the binary exits 1 (spike 0.2):
//   BIND-101 route / props label: TypeScript declares "label", but Rust has no such field (Rust fields: ["count"]); TypeScript app.tsx:4:39; Rust src/main.rs:20:8
// The TypeScript file is relative to the folder of the page's entry, so an
// entry is a basename only; resolveTsFile finds it through the route, the manifest and build.ts. Rust paths are relative to the
// cargo workspace root (rustFile).
// The Debug form of the same errors (`PropsError { code: "BIND-101", .. }`,
// `IrLoadError { .. }`), as unwrap, expect and `{e:?}` print it, bare or
// quoted, is read as the Display form is (BB-099, debugFindings), and so is the
// pretty Debug form over several lines (`{e:#?}`, dbg!; BB-145, joinDebug).
// BIND-201 (an extra Rust field) is a tracing WARN line on stdout, with ANSI
// codes even when piped, and the server still starts: a warning. A RENDER code
// at request time is a tracing ERROR line on stdout: forma-server's Display for
// RenderError (crates/forma-server/src/render.rs), which writes `CODE route: `
// before the PropsError's own text, or `RENDER-405 route; <PropsError>; ..`
// for the bind errors of a reload (BB-101).
// Module load failures (`route R: IR file F: LOAD-10x reason`) are stderr too.
// Any other coded line of the server's families (a MANIFEST code in the
// template's `Error: admin/dist/manifest.json: MANIFEST-101 ...` line, a FRAME
// or HEAD refusal in its Display form `CODE detail`, a RENDER or LOAD code not
// in the forms above) is a finding with its code and the text after it, and no
// location (step 2.4, D59). `forma check --log` reads a captured log through
// parseServerLog, so it and `verify full` give the same findings.
// A captured log may put a prefix before each line (docker compose's
// `app-1  | `, journald's `Dec 10 04:00:00 host app[123]: `, a wrapper's
// `Error: `). cutCapturePrefix removes it before any pattern runs, so every
// family's line gives the finding its bare line gives (BB-042). A line whose
// text before a fixed form names a server code is not cut.
// A tracing line is known by one recognizer, tracingHead, whatever settings
// tracing-subscriber wrote its head with (BB-075): its level decides the
// severity and the quiet rule, and its message is read without tracing's
// fields. Every place that knows a tracing line asks tracingHead. A line that
// is one JSON object (tracing's .json()) is the same event, read by its level
// (BB-100, jsonEvent), and an ERROR event that holds a server code is always
// a finding. A level
// word counts only where a head can stand (the line's start, after a timer,
// after a capture prefix): any other line that holds one is no tracing line
// and is read as it was before there was a recognizer.
// In a log, a line that is one JSON object and no tracing event is a log
// collector's record (Docker's, journald's, Cloud Logging's): each of its
// top-level strings that holds a server code is read as the server's lines
// (BB-181, collectorLines).

import path from 'node:path';
import type { Manifest } from './build-report.js';
import { routePages } from './build-report.js';
import type { BuildConfig } from './entries.js';
import { parseJson } from './json.js';
import { fileInside, rustFile } from './project.js';
import type { RawVerifyDiagnostic, SourceLocation } from './render.js';

/** Spike 0.2's parser for one stderr line, verbatim. */
export const BIND_LINE =
  /^(BIND-\d{3}) route (\S+) props (\S+): (.*?)(?:; TypeScript ([^;]+):(\d+):(\d+))?(?:; Rust ([^;]+):(\d+):(\d+))?$/;
/**
 * A props path in the server's own syntax (field_path, BB-208): a quoted
 * segment `["first name"]` is a JSON string and may hold spaces. Linear (D60):
 * each character starts one choice only, a `[` before a quote a segment.
 */
const PROPS_PATH = String.raw`(?:[^\s[]|\[(?!")|\["(?:[^"\\]|\\.)*"\])+`;
/** The same Display form with any props code (BIND, RENDER). */
const PROPS_LINE = new RegExp(
  String.raw`^((?:BIND|RENDER)-\d{3}) route (\S+) props (${PROPS_PATH}): (.*?)(?:; TypeScript ([^;]+):(\d+):(\d+))?(?:; Rust ([^;]+):(\d+):(\d+))?$`,
);
/** What RenderError's Display writes before a PropsError's own text (BB-101): `\S+` reads the one word after the code. */
const RENDER_PREFIX = String.raw`RENDER-\d{3} \S+[:;] `;
/** A RenderError that holds PropsErrors: its code, the `:` or `;` after its route, their text. */
const RENDER_LINE = /^(RENDER-\d{3}) \S+([:;]) (?=(?:BIND|RENDER)-\d{3} route )/;
/** Between the errors of a RENDER-405, or of a list a server joined with `; ` or `, `. */
const BIND_ERRORS = /[;,] (?=(?:BIND|RENDER)-\d{3} route )/;
const LOAD_LINE = /^route (\S+): IR file (\S+): (LOAD-\d{3}) (.*)$/;
// The Debug form of PropsError and IrLoadError (BB-099), as #[derive(Debug)]
// prints crates/forma-ir/src/props/mod.rs and crates/forma-server/src/ir.rs.
// Linear: a string is read to its closing quote, which a second head's own
// quotes are, so no text is read by two tries. The commas and spaces that may
// stand before a closing bracket are the pretty form's, on one line (joinDebug).
const DEBUG_STRING = String.raw`"([^"\\]*(?:\\.[^"\\]*)*)"`;
const DEBUG_SOURCE = String.raw`(?:None|Some\( ?PropsSource \{ file: ${DEBUG_STRING}, line: (\d+), column: (\d+),? \},? ?\))`;
const DEBUG_ERROR = new RegExp(
  String.raw`PropsError \{ code: "((?:BIND|RENDER)-\d{3})", route: ${DEBUG_STRING}, path: ${DEBUG_STRING}, message: ${DEBUG_STRING}, typescript: ${DEBUG_SOURCE}, rust: ${DEBUG_SOURCE},? \}` +
    String.raw`|IrLoadError \{ route: ${DEBUG_STRING}, ir_file: ${DEBUG_STRING}, reason: ${DEBUG_STRING},? \}`,
  'g',
);
/** How a line ends where the pretty Debug form of an error opens. */
const DEBUG_OPEN = /\b(?:PropsError|IrLoadError) \{$/;
/** How a line inside that form ends, after a capture prefix: a field, or brackets. */
const DEBUG_PART = new RegExp(
  String.raw`(?:^|\s)(?:(?:code|route|path|message|file|ir_file|reason): ${DEBUG_STRING},|(?:line|column): \d+,|(?:typescript|rust): (?:None,|Some\()|PropsSource \{|[}\)],?)$`,
);
/** The most lines of that form after its first: a PropsError with both places. */
const DEBUG_LINES = 19;
/** A line inside any value's pretty Debug form, after a capture prefix: four spaces or more, then a name or key or none, then what opens a value, or a value and its comma. */
const DEBUG_INSIDE = new RegExp(String.raw`\s{4}(?:\S+: )?(?:${DEBUG_STRING},|(?:\w+ )?\S*[,[({])$`);
/** The most times a Debug form is quoted again (a String's own Debug form is one; an error that wraps it, two). */
const DEBUG_QUOTES = 3;
/** A String that main returned as its error, or that unwrap met, as Rust prints it: its Debug form. */
const QUOTED_ERROR = /(?:^|\s)(?:Error|`Err` value): "([^"\\]*(?:\\.[^"\\]*)*)"$/;
/** The same at the end of a panic's message, whatever `.expect()` wrote before it. */
const QUOTED_MESSAGE = /: "([^"\\]*(?:\\.[^"\\]*)*)"$/;
/** How the line above a panic's message ends: `thread 'main' panicked at src/main.rs:69:70:`. */
const PANIC_PLACE = /:\d+:\d+:$/;
const RUST_ESCAPE = /\\(?:u\{([0-9a-fA-F]{1,6})\}|(.))/g;
/**
 * A server family's code as a word, then the rest of the line: the fallback for
 * coded lines in no fixed form. The rest is `[^]*` (any character, a line
 * break included), so it always reaches the end and nothing backtracks; the
 * separator after the code is trimmed in code.
 */
const CODED_LINE = /(?:^|[\s:])((?:BIND|LOAD|RENDER|MANIFEST|HEAD|FRAME)-\d{3})(?![\w-])([^]*)$/;
/** A code of any family the server prints, anywhere in a text: what makes a log worth reading (log-input.ts, BB-040). */
export const SERVER_CODE = /(?<![\w-])(?:BIND|LOAD|RENDER|MANIFEST|HEAD|FRAME)-\d{3}(?![\w-])/;
/** A server code's letters, whatever stands beside them: what the bytes of a log spell, before any line is read. */
const CODE_LETTERS = /(?:BIND|LOAD|RENDER|MANIFEST|HEAD|FRAME)-\d{3}/g;
/** A code where the coded fallback (CODED_LINE) reads one: at a line's start, or after a space or a colon. */
const CODED_PLACES = new RegExp(`(?<=^|[\\s:])${SERVER_CODE.source}`, 'g');
const CODED_SEPARATOR = /^[\s:]+/;
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
/**
 * A tracing level as a whole word. The first one in a line is the line's
 * level. Each position reads a fixed number of characters (linear, D60).
 */
const LEVEL = /(?<!\S)(TRACE|DEBUG|INFO|WARN|ERROR)(?!\S)/;
// tracing's structured fields after the message: ` code="BIND-201" route=/ path=extra`.
// Every log-parsing pattern runs in linear time (D60, A3: a log is untrusted).
// One regex for the whole tail, `\s+code=..(?:\s+\w+=(?:"[^"]*"|\S+))*\s*$`, was
// exponential (both value choices match `"x"`) and, even with exclusive
// choices, quadratic (tried again from every space and every later code field).
// So the code field is found at the start of a whitespace run, and the tail is
// read one field at a time. A value is a closed quoted string followed by a
// space or the end, or else any non-space run (as the old `\S+` branch took
// `a="x"y` and `a="unclosed`), a props path's quoted segment read whole (BB-208). The sticky exec takes the first alternative that
// matches, so a position has one next position and the memo below holds.
const FIELDS_HEAD = /(?<!\s)\s+code="?[A-Z]{2,8}-\d{3}"?/g;
// Where a fixed form starts inside a line that has a capture prefix (BB-042).
// Each is tried from every position of the line and stays linear (D60):
// - PROPS_HEAD reads a fixed number of characters, after the one word of a
//   RenderError's route (RENDER_PREFIX);
// - LOAD_HEAD's `\S+` reads the one word after `route `, and a later try
//   starts after a space, so no word is read by two tries.
// A tracing line is not found by a pattern of its time: tracingHead finds its
// level (BB-075).
const PROPS_START = String.raw`(?:${RENDER_PREFIX})?(?:BIND|RENDER)-\d{3} route `;
const PROPS_HEAD = new RegExp(String.raw`(?<![\w-])${PROPS_START}`);
/** A props form that a handler's own text leads to: `render failed: {error}` (BB-101), or a field in either spelling, `render failed error={error}` (BB-100) and .pretty()'s `error: {error}` (BB-133). A String's value is quoted; at the start its `error: ` was read as a label of the head. */
const PROPS_AFTER_TEXT = new RegExp(String.raw`(?:^|: |\w=)(?="?${PROPS_START})`);
/**
 * An error's last place, with a tracing field after it in either spelling:
 * ` name=value`, or the `, name: value` of .pretty() (BB-133). Linear: a try
 * starts at a `; ` and reads no other.
 */
const PLACE_THEN_FIELD = /(; (?:TypeScript|Rust) [^;]+?:\d{1,9}:\d{1,9})(?:\s+[\w.]+=|, [\w.]+: )/;
/** .pretty()'s code field. */
const PRETTY_CODE = /, code: "?[A-Z]{2,8}-\d{3}"?(?=,|$)/;
/** Each of the fields of a tracing line. */
const BEFORE_FIELD = /(?<!\s)(?=\s+\w+=)/g;
/** A field's value that is a String. */
const QUOTED_VALUE = new RegExp(`^${DEBUG_STRING}`);
const LOAD_HEAD = /(?<![\w-])route \S+: IR file /;
const HEADS: readonly RegExp[] = [PROPS_HEAD, LOAD_HEAD];
// The parts of a tracing head after the level, each read once from where the
// last one ended (sticky, no backtracking over a part already read).
const THREAD_ID = /ThreadId\(\d+\)(?!\S)/y;
const PROPS_AT = new RegExp(PROPS_START, 'y');
/** The load form's start at a position: `\S+` reads the one word after `route `, once for each `route` word (linear, as LOAD_HEAD is). */
const LOAD_AT = /route \S+: IR file /y;
const PLAIN_WORD = /\S+/y;
/** The target as tracing's default settings write it, with the space after it. */
const TARGET_AT = /[\w:]+:\s/y;
/** How a capture prefix ends (docker compose's `|`, journald's `:`, kubectl's `]`). */
const PREFIX_END = /[|:\]]$/;
/** The characters of a label up to a space or the `{` that opens a span's fields. */
const LABEL_RUN = /[^\s{]*/y;
/**
 * A word a timer prints: digits and a time's punctuation, or one of the names
 * a time holds (the twelve months, the seven days, AM, PM, UTC, GMT). The
 * names are listed: any other capitalized word (`Got`, `App`, `The`) is a
 * word of some line's text, and the level word after it is no head's level.
 */
const TIMER_CHARS = /^[\d:.,+\-/TZs]+$/;
const TIMER_NAME = /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Mon|Tue|Wed|Thu|Fri|Sat|Sun|[AP]M|UTC|GMT)$/;
const RFC_DATE = /^\d{4}-\d{2}-\d{2}T/;
/** The most words of a timer before the level (`Fri Dec 11 00:43:52.835 2026 +01:00`). */
const TIMER_WORDS = 6;
const FIELD = new RegExp(String.raw`\s+\w+=(?:"[^"]*"(?=\s|$)|${PROPS_PATH})`, 'y');
const SPACE = /\s*/y;

export interface BindFinding {
  code: string;
  route: string;
  prop_path: string;
  message: string;
  ts: SourceLocation | null;
  rust: SourceLocation | null;
}

/** A tracing line's head, as tracingHead reads it. */
export interface TracingHead {
  /** Where the tracing line starts: its timer, or its level when it has none. Text before it is a capture prefix. */
  start: number;
  level: 'TRACE' | 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';
  /** Where the message starts: after the level and every part of the head that follows it. */
  message: number;
  /**
   * The head starts as tracing's default settings write it: a timer of one
   * word (the line's first word, or an RFC 3339 time behind a prefix), the
   * level, the target. verify full leaves this line on stderr to the stdout
   * pass, as it always did (bb-042.test.ts); in any other shape a WARN or
   * ERROR line on stderr is read there, by its level.
   */
  plain: boolean;
}

const WHITESPACE = /\s/;

/** `at`, or the first position after the whitespace that starts there. */
function afterSpace(line: string, at: number): number {
  SPACE.lastIndex = at;
  SPACE.exec(line);
  return SPACE.lastIndex;
}

/** The end of the `ThreadId(N)` word at `at`, or -1. */
function threadIdEnd(line: string, at: number): number {
  THREAD_ID.lastIndex = at;
  return THREAD_ID.exec(line) ? THREAD_ID.lastIndex : -1;
}

/**
 * The end of the label at `at`, or -1: a part of the head that ends in a
 * colon and is followed by a space. Spans (`request{method=GET uri=/}:`,
 * `serve:request{..}:`, joined with no space), the target
 * (`forma_server::pages:`) and the file and line (`src/pages.rs:99:`,
 * `src/pages.rs:`, `99:`) are all labels. A span's fields run from `{` to the
 * next `}:` and may hold spaces. A word that names a server code is never a
 * label: it is the message (`BIND-102: count is not a number`).
 * Linear: a label is read once, left to right, and a `{` with no `}:` after
 * it ends the read of the whole line's head.
 */
function labelEnd(line: string, at: number): number {
  let i = at;
  for (;;) {
    LABEL_RUN.lastIndex = i;
    LABEL_RUN.exec(line);
    i = LABEL_RUN.lastIndex;
    if (line[i] !== '{') break;
    const close = line.indexOf('}:', i);
    if (close < 0) return -1;
    i = close + 1;
  }
  if (i === at || i >= line.length || line[i - 1] !== ':') return -1;
  return SERVER_CODE.test(line.slice(at, i)) ? -1 : i;
}

/** Whether `word` is one a timer prints. */
function timerWord(word: string): boolean {
  return (TIMER_CHARS.test(word) && /\d/.test(word)) || TIMER_NAME.test(word);
}

/** Where the word that ends at `end` begins; `end` when a space stands there. */
function wordBegin(line: string, end: number): number {
  let begin = end;
  while (begin > 0 && !WHITESPACE.test(line[begin - 1])) begin--;
  return begin;
}

/** `end`, or the last position before the whitespace that ends there. */
function beforeSpace(line: string, end: number): number {
  while (end > 0 && WHITESPACE.test(line[end - 1])) end--;
  return end;
}

/**
 * Where the tracing line whose level is at `level` starts: at its timer. The
 * timer's words are read back from the level, at most TIMER_WORDS of them,
 * each one made of a time's characters or a month, day or zone name; a word
 * that opens with an RFC 3339 date (tracing's default timer) is the whole
 * timer, so a capture's own time before it (docker compose logs -t) stays in
 * the prefix. Linear: each word is read once.
 */
function timerStart(line: string, level: number): number {
  let start = level;
  for (let words = 0; words < TIMER_WORDS; words++) {
    const end = beforeSpace(line, start);
    const begin = wordBegin(line, end);
    if (begin === end) break;
    const word = line.slice(begin, end);
    if (!timerWord(word)) break;
    start = begin;
    if (RFC_DATE.test(word)) break;
  }
  return start;
}

/**
 * Whether the level word at `level` stands where a tracing head's level can,
 * and whether the head is the plain one (TracingHead.plain); `after` is where
 * the text after the level starts. A level word anywhere else is a word of
 * some other line's text (`Error: failed with INFO while reading: ..`,
 * env_logger's `[<time> ERROR app] ..`), and that line is no tracing line.
 * The level is a head's when:
 * - only timer words stand between it and the line's start (none: it is the
 *   line's first word), or between it and the end of a capture prefix, a word
 *   that ends in `|`, `:` or `]`. A capture's own time before tracing's
 *   (docker compose logs -t) is timer words too;
 * - or the target follows it as the default settings write it (`[\w:]+:`),
 *   and the word before it opens with an RFC 3339 date, tracing's default
 *   timer (behind any prefix: containerd's `<time> stderr F `), or is the
 *   line's first word (a timer of one's own may print any one word). Both
 *   were tracing lines before there was a recognizer.
 * Linear: the words before the level are read once, back to front.
 */
function headLevel(line: string, level: number, after: number): { plain: boolean } | null {
  TARGET_AT.lastIndex = after;
  const target = TARGET_AT.test(line);
  const lastEnd = beforeSpace(line, level);
  const lastBegin = wordBegin(line, lastEnd);
  const plain = target && lastEnd > 0 && (lastBegin === 0 || RFC_DATE.test(line.slice(lastBegin, lastEnd)));
  for (let end = lastEnd; ; ) {
    if (end === 0) return { plain };
    const begin = wordBegin(line, end);
    const word = line.slice(begin, end);
    if (!timerWord(word)) {
      if (PREFIX_END.test(word)) return { plain };
      break;
    }
    end = beforeSpace(line, begin);
  }
  return plain ? { plain } : null;
}

/**
 * Whether a part of the head that follows the thread's name, or a fixed form
 * of the message (props, load), starts at `at`. The load form's `route` and
 * `/about:` are the message's words, never a thread's name and a label.
 */
function headPartAt(line: string, at: number): boolean {
  if (threadIdEnd(line, at) >= 0 || labelEnd(line, at) >= 0) return true;
  PROPS_AT.lastIndex = at;
  if (PROPS_AT.test(line)) return true;
  LOAD_AT.lastIndex = at;
  return LOAD_AT.test(line);
}

/**
 * `at`, or where the thread's name that starts there ends (with_thread_names).
 * A name has no shape of its own and may hold spaces (`my worker`), so its
 * words are read as a name only when a part of the head, or the props form,
 * follows them; otherwise they are the message's first words. A word that
 * names a server code, or opens a span's fields, is no word of a name.
 * Linear: each word is read once; a word with a `{` is read to its `}:` once
 * (labelEnd), and the read of names ends there whatever it finds.
 */
function threadNameEnd(line: string, at: number): number {
  if (headPartAt(line, at)) return at;
  for (let i = at; ; ) {
    PLAIN_WORD.lastIndex = i;
    const word = PLAIN_WORD.exec(line);
    if (!word || word[0].includes('{') || SERVER_CODE.test(word[0])) return at;
    const next = afterSpace(line, PLAIN_WORD.lastIndex);
    if (next === PLAIN_WORD.lastIndex) return at;
    if (headPartAt(line, next)) return next;
    i = next;
  }
}

/**
 * The head of a tracing line (ANSI stripped, trimmed), as tracing-subscriber's
 * Full format writes it under any of its settings (BB-075); null when `line`
 * is not a tracing line. In order: the timer's words (none with
 * without_time(), several for a time that holds a space), the level as a
 * whole word, the thread's name and `ThreadId(N)` (with_thread_names,
 * with_thread_ids), the spans the event is in (`request{method=GET uri=/}:`),
 * the target (absent with_target(false)), the file and line (with_file,
 * with_line_number), then the message.
 * - The level is the first level word of the line, and only where a head's
 *   level can stand (headLevel): after nothing, a timer, or a capture prefix
 *   (docker compose's `app-1  | `, journald's `Dec 10 04:00:00 host
 *   app[123]: `). When the text before it names a server code or starts a
 *   load line, the line is that refusal and its level word is part of its
 *   message, so it is no tracing line.
 * - The thread's name is words with no shape of their own (threadNameEnd).
 * - Every label after that (labelEnd) is the head's; the message starts at
 *   the first word that is none.
 * One pass, left to right, over patterns that each read a position once: no
 * pattern per timer, and linear in the line's length (D60).
 */
export function tracingHead(line: string): TracingHead | null {
  const m = LEVEL.exec(line);
  if (!m) return null;
  const before = line.slice(0, m.index);
  if (SERVER_CODE.test(before) || LOAD_HEAD.test(before)) return null;
  const after = afterSpace(line, m.index + m[1].length);
  const known = headLevel(line, m.index, after);
  if (!known) return null;
  let at = threadNameEnd(line, after);
  const id = threadIdEnd(line, at);
  if (id >= 0) at = afterSpace(line, id);
  for (let end = labelEnd(line, at); end >= 0; end = labelEnd(line, at)) at = afterSpace(line, end);
  return { start: timerStart(line, m.index), level: m[1] as TracingHead['level'], message: at, plain: known.plain };
}

/**
 * `line` (ANSI stripped, trimmed) without a capture prefix: from where its
 * first fixed form starts (a tracing line's timer, a props line's code, a
 * load line's `route`), or as it is when it holds none or starts with one.
 * A tracing line (tracingHead) starts at its timer, whatever the timer
 * prints, and is never cut inside: a props or load form in its message never
 * takes its head away, so it is read by its level. A props line whose message
 * quotes anything is still a props line (the leftmost start wins). A line in
 * no fixed form keeps its prefix: the coded fallback finds a code anywhere in
 * it.
 * Text that names a server code is no capture prefix either: a coded line
 * in no fixed form that quotes a fixed form later (`MANIFEST-101 bad manifest
 * (while handling BIND-101 route / props x: y)`) keeps its own code. A cut
 * never starts inside a word, so a code before it ends before it; SERVER_CODE
 * reads a fixed number of characters at each position (linear).
 */
export function cutCapturePrefix(line: string): string {
  const head = tracingHead(line);
  if (head) return line.slice(head.start);
  return cutFixedForm(line);
}

/** cutCapturePrefix for a line that is no tracing line. */
function cutFixedForm(line: string): string {
  let at = -1;
  for (const head of HEADS) {
    const i = line.search(head);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at <= 0 || SERVER_CODE.test(line.slice(0, at))) return line;
  return line.slice(at);
}

/** A tracing event as either format writes it. */
interface TracingEvent {
  level: TracingHead['level'];
  /** The message without tracing's fields. */
  message: string;
  /** The message with its fields, as the default format writes them after it. */
  whole: string;
  /** The lines after the first of a JSON event's message and fields: `message` and `whole` hold their first lines. */
  later: string[];
  /** The default format's plain head (TracingHead.plain). */
  plain: boolean;
  /** The event of a JSON line. */
  json: boolean;
}

/** A string that is one server code and nothing else. */
const CODE_ALONE = new RegExp(`^${SERVER_CODE.source}$`);

/** A JSON event's level, as tracing writes it. */
const TRACING_LEVEL = /^(?:TRACE|DEBUG|INFO|WARN|ERROR)$/;

/** The keys of a JSON event that are its head, not its fields, when the fields stand beside them (flatten_event). */
const JSON_HEAD = new Set(['timestamp', 'level', 'message', 'target', 'filename', 'line_number', 'threadName', 'threadId', 'span', 'spans']);

/** The lines of a field's value. */
const fieldLines = (v: unknown): string[] => joinDebug((typeof v === 'string' ? v : (JSON.stringify(v) ?? '')).replace(ANSI, '').trim().split(/\r?\n/));

/**
 * The event of a line (ANSI stripped, trimmed) that is one JSON object with a
 * tracing level, as tracing-subscriber's .json() writes it, behind a capture
 * prefix or not; null for any other line (BB-100). The fields are the object's
 * `fields`, or the object's own with flatten_event. A value of several lines
 * is the lines the default format breaks it into: the first is the event's,
 * the others follow it (`later`). A code that only another part of the object
 * holds (a span) makes `whole` the line itself.
 */
function jsonEvent(line: string): TracingEvent | null {
  const at = line.indexOf('{');
  if (at < 0 || !line.endsWith('}')) return null;
  const prefix = line.slice(0, at);
  // Text that names a level or a code is no capture prefix: the line is that tracing line, or that refusal.
  if (LEVEL.test(prefix) || SERVER_CODE.test(prefix)) return null;
  try {
    const event = parseJson(line.slice(at)) as Record<string, unknown>;
    const level = event.level;
    if (typeof level !== 'string' || !TRACING_LEVEL.test(level)) return null;
    const nested = event.fields !== null && typeof event.fields === 'object';
    const fields = nested ? (event.fields as Record<string, unknown>) : event;
    const [message, ...later] = fieldLines(fields.message ?? '');
    let whole = message;
    for (const [key, value] of Object.entries(fields)) {
      if (nested ? key === 'message' : JSON_HEAD.has(key)) continue;
      const [first, ...more] = fieldLines(value);
      whole = `${whole} ${key}=${first}`.trim();
      later.push(...more);
    }
    if (![whole, ...later].some((l) => SERVER_CODE.test(l))) whole = line;
    return { level: level as TracingHead['level'], message, whole, later, plain: false, json: true };
  } catch {
    // No JSON, or a value nested too deep to print: a plain line.
    return null;
  }
}

/** The event of a line (ANSI stripped, trimmed) in either format; null when it is no tracing line. */
function tracingEvent(line: string): TracingEvent | null {
  const json = jsonEvent(line);
  if (json) return json;
  const head = tracingHead(line);
  if (!head) return null;
  const whole = line.slice(head.message);
  return { level: head.level, message: cutAt(stripFields(whole), PRETTY_CODE), whole, later: [], plain: head.plain, json: false };
}

/** The level of a line that is a tracing event in either format (BB-093); null when it is no tracing line. */
export function logLevel(line: string): TracingHead['level'] | null {
  return tracingEvent(logLine(line))?.level ?? null;
}

/** A line of the server's output as the patterns read it: ANSI stripped, trimmed. */
const logLine = (raw: string): string => raw.replace(ANSI, '').trim();

/** Parses one line in the PropsError Display form; null when it is not one. */
export function parseBindLine(line: string, pattern: RegExp = PROPS_LINE): BindFinding | null {
  const m = pattern.exec(line.replace(ANSI, '').trim());
  if (!m) return null;
  const [, code, route, prop, message, tsFile, tsLine, tsCol, rsFile, rsLine, rsCol] = m;
  return {
    code,
    route,
    prop_path: prop,
    message,
    ts: tsFile ? { file: tsFile, line: +tsLine, col: +tsCol } : null,
    rust: rsFile ? { file: rsFile, line: +rsLine, col: +rsCol } : null,
  };
}

/** `text` up to where `pattern` is found in it, or all of it. */
function cutAt(text: string, pattern: RegExp): string {
  const at = text.search(pattern);
  return at < 0 ? text : text.slice(0, at);
}

/**
 * A message from its props form on, where text that ends in a colon or a
 * field's name, and names no server code, stands before it. Tracing's fields
 * just before that field are not the message's text: one of them may hold the
 * code (`code = error.code(), error = %error`).
 */
function afterText(message: string): string {
  const m = PROPS_AFTER_TEXT.exec(message);
  if (!m) return message;
  const end = m.index + m[0].length;
  // The spaces and the `x` make the first field and the error's own whole ones; after `: ` there is no field to take off.
  const words = cutAt(stripFields(` ${message.slice(0, end)}x`, BEFORE_FIELD).slice(0, m.index + 1), PRETTY_CODE);
  if (SERVER_CODE.test(words)) return message;
  const text = message.slice(end);
  const quoted = QUOTED_VALUE.exec(text);
  return quoted ? unescapeRust(quoted[1]) : text;
}

/** An error's text up to its last place: tracing's fields after it, in either spelling, are not the error's (BB-133). */
function toLastPlace(text: string): string {
  const m = PLACE_THEN_FIELD.exec(text);
  return m ? text.slice(0, m.index + m[1].length) : text;
}

/**
 * The PropsErrors of a message: its own (parseBindLine) or each of several
 * joined with `; ` or `, `, the one of a RenderError::Props (its code is that
 * error's), or each of a RENDER-405's bind errors, as a RENDER-405 whose
 * message starts with the error's own code.
 */
function propsErrors(line: string): BindFinding[] {
  const message = toLastPlace(afterText(line));
  const render = RENDER_LINE.exec(message);
  const text = render ? message.slice(render[0].length) : message;
  const one = () => [parseBindLine(text)].filter((f) => f !== null);
  if (render?.[2] === ':') return one();
  const errors = text.split(BIND_ERRORS).map((e) => parseBindLine(e));
  // One that is in no props form is a part of its neighbour's message; in a RENDER-405 the coded fallback reads the line.
  if (errors.includes(null)) return render ? [] : one();
  const several = errors.filter((f) => f !== null);
  return render ? several.map((f) => ({ ...f, code: render[1], message: `${f.code}: ${f.message}` })) : several;
}

/** The text of a Rust string's Debug form. */
function unescapeRust(text: string): string {
  return text.replace(RUST_ESCAPE, (_m, hex: string | undefined, c: string) => {
    if (hex !== undefined) return Number.parseInt(hex, 16) <= 0x10ffff ? String.fromCodePoint(Number.parseInt(hex, 16)) : '\ufffd';
    return c === 'n' ? '\n' : c === 'r' ? '\r' : c === 't' ? '\t' : c;
  });
}

/** Strips ANSI and a tracing head and fields; null when the line is not a WARN or ERROR event. */
export function tracingMessage(line: string): { level: 'WARN' | 'ERROR'; message: string } | null {
  const t = tracingEvent(logLine(line));
  return t && (t.level === 'WARN' || t.level === 'ERROR') ? { level: t.level, message: t.message } : null;
}

/**
 * `message` without tracing's trailing fields: cut at the first code field
 * (or at the first place `heads` gives) whose tail is only fields and spaces, as the one-regex form's leftmost match
 * was. Linear: reading the tail from a position always takes the same steps,
 * so a position a failed read passed through is never read again.
 */
export function stripFields(message: string, heads: RegExp = FIELDS_HEAD): string {
  const failed = new Set<number>();
  for (const head of message.matchAll(heads)) {
    const passed: number[] = [];
    let at = head.index + head[0].length;
    for (;;) {
      if (failed.has(at)) break;
      passed.push(at);
      SPACE.lastIndex = at;
      SPACE.exec(message);
      if (SPACE.lastIndex === message.length) return message.slice(0, head.index);
      FIELD.lastIndex = at;
      if (!FIELD.exec(message)) break;
      at = FIELD.lastIndex;
    }
    for (const p of passed) failed.add(p);
  }
  return message;
}

/**
 * The severity of a finding with `code` read at `severity` (its stream's, or
 * its tracing level's). A BIND-2xx is a warning whatever stream, level or
 * form it came in (D45: an extra Rust field never stops the server); the one
 * rule for the props form (toFinding) and the coded fallback (parseCodedLine).
 */
function severityOf(code: string, severity: 'error' | 'warning'): 'error' | 'warning' {
  return /^BIND-2\d\d$/.test(code) ? 'warning' : severity;
}

/**
 * A coded line in no fixed form; null when the line names no server code.
 * BIND, MANIFEST and FRAME-1xx stop the server at start (layer bind); HEAD,
 * FRAME-2xx, RENDER and LOAD outside their forms are the serve layer's. A
 * BIND-2xx is a warning whatever stream it came on (severityOf).
 */
export function parseCodedLine(line: string, severity: 'error' | 'warning', codes?: ReadonlySet<string> | null): RawVerifyDiagnostic | null {
  const m = CODED_LINE.exec(line.replace(ANSI, '').trim());
  return m && codedFinding(m[1], severity, m[2].replace(CODED_SEPARATOR, '').trim() || m[1], codes);
}

/**
 * The finding of a code in no fixed form: no route, no place. A code that
 * `codes`, the catalogue's, lacks is a warning at most (BB-190): Forma did
 * not print it, so it is the app's own word that only looks like a code.
 */
function codedFinding(code: string, severity: 'error' | 'warning', message: string, codes?: ReadonlySet<string> | null): RawVerifyDiagnostic {
  const startup = code.startsWith('BIND-') || code.startsWith('MANIFEST-') || code.startsWith('LOAD-') || /^FRAME-1\d\d$/.test(code);
  const read = codes && !codes.has(code) ? 'warning' : severity;
  return { layer: startup ? 'bind' : 'serve', code, severity: severityOf(code, read), file: '', line: 0, column: 0, message };
}

/** How the finding's TypeScript file becomes a path: the route's pages, then their entries. */
export interface ResolveContext {
  manifest: Manifest | null;
  config: BuildConfig | null;
  /** The app root, for Rust paths (rustFile). */
  root: string;
  /**
   * The server codes this Forma version's catalogue defines (BB-190): a code
   * read in no fixed form that it lacks is a warning at most. Absent or null
   * where there is no catalogue: each code as it was read.
   */
  codes?: ReadonlySet<string> | null;
  /**
   * What the run showed (BB-212), for a code read in no fixed form on a line
   * that no tracing wrote: it fails bind only where the server did not
   * listen, and pages only at ERROR level or where a page got no 200; else
   * it is a warning. `pagesFailed` absent: no page was requested, and a line
   * that shows no level is read as before (bb-042.test.ts). Absent: each such
   * code as it was read.
   */
  run?: { listened: boolean; pagesFailed?: boolean };
}

/**
 * The file the compiler's name for it (`app.tsx`, `../shared/types.ts`) is
 * for a route: the manifest's route gives its pages (navigation owner, IR
 * module), build.ts's route the rest. A page's ssrEntryPoints entry (else its
 * entry) whose basename matches wins; else the file that name leads to from
 * the folder of such an entry, when it is there inside the root (BB-102).
 * Absolute; null when there is neither.
 */
export function resolveTsFile(file: string, route: string, ctx: ResolveContext): string | null {
  const config = ctx.config;
  if (!config) return null;
  const pages = [...(ctx.manifest ? routePages(ctx.manifest, route) : []), ...(config.routes[route] ?? [])];
  const base = path.dirname(config.file);
  const want = file.replace(/\\/g, '/');
  const entries = pages
    .flatMap((page) => [config.ssrEntryPoints[page], config.entryPoints.find((e) => e.page === page)?.entry])
    .filter((e) => typeof e === 'string');
  for (const e of entries) {
    const rel = e.replace(/\\/g, '/');
    if (rel === want || rel.endsWith(`/${want}`)) return path.resolve(base, e);
  }
  return fileInside(ctx.root, entries.map((e) => path.dirname(path.resolve(base, e))), want);
}

function located(f: BindFinding, ctx: ResolveContext): { ts: SourceLocation | null; rust: SourceLocation | null } {
  const ts = f.ts ? { ...f.ts, file: resolveTsFile(f.ts.file, f.route, ctx) ?? f.ts.file } : null;
  const rust = f.rust ? { ...f.rust, file: rustFile(ctx.root, f.rust.file) } : null;
  return { ts, rust };
}

function toFinding(f: BindFinding, severity: 'error' | 'warning', ctx: ResolveContext): RawVerifyDiagnostic {
  const { ts, rust } = located(f, ctx);
  const at = ts ?? rust;
  return {
    layer: f.code.startsWith('RENDER-') ? 'serve' : 'bind',
    code: f.code,
    severity: severityOf(f.code, severity),
    file: at?.file ?? '',
    line: at?.line ?? 0,
    column: at?.col ?? 0,
    message: f.message,
    route: f.route,
    prop_path: f.prop_path,
    ts,
    rust,
  };
}

/** The lines of an error's pretty Debug form after the one at `at`, where it opens; null when they are not all there. */
function debugBlock(lines: readonly string[], at: number): string[] | null {
  const parts: string[] = [];
  for (let open = 1; open > 0; ) {
    const part = parts.length < DEBUG_LINES ? DEBUG_PART.exec(logLine(lines[at + parts.length + 1] ?? ''))?.[0].trim() : undefined;
    if (part === undefined) return null;
    parts.push(part);
    if (/[{(]$/.test(part)) open++;
    else if (/^[})]/.test(part)) open--;
  }
  return parts;
}

/**
 * `lines`, each error that Rust printed in its pretty Debug form (`{:#?}`,
 * dbg!) joined into one line, as its one-line form is (BB-145), and to the
 * line the print starts on (`bind failed: [`, `cannot start: StartError(`),
 * whose level it then has. The lines between the two are the print's own:
 * the wrappers the error is in, their other fields, the errors before it
 * (DEBUG_INSIDE, at most DEBUG_LINES of them in a row). Linear: an error's
 * form is at most DEBUG_LINES lines, and no line opens two.
 */
function joinDebug(lines: readonly string[]): string[] {
  const out: string[] = [];
  /** Where the print that the line may be a part of starts in `out`, or -1. */
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = logLine(lines[i]);
    const block = DEBUG_OPEN.test(line) ? debugBlock(lines, i) : null;
    if (block) {
      const text = [line, ...block].join(' ');
      // A tracing event is no part of the line before it.
      if (start < 0 || tracingEvent(line)) start = out.push(text) - 1;
      else out[start] += ` ${[...out.splice(start + 1), text].join(' ')}`;
      if (!text.endsWith(',')) start = -1;
      i += block.length;
      continue;
    }
    out.push(lines[i]);
    const inside = start >= 0 && out.length - 1 - start <= DEBUG_LINES && DEBUG_INSIDE.test(lines[i].replace(ANSI, '').trimEnd()) && !SERVER_CODE.test(line);
    if (!inside) start = /[[({]$/.test(line) ? out.length - 1 : -1;
  }
  return out;
}

/**
 * The findings of the errors `text` holds in their Debug form (BB-099), each
 * the one its Display form gives; none when it holds no such error. A Debug
 * form inside a String's Debug form has its quotes escaped, once for each
 * String it is in: they are taken off until an error is read.
 */
function debugFindings(text: string, read: (display: string) => RawVerifyDiagnostic[], props: (f: BindFinding) => RawVerifyDiagnostic): RawVerifyDiagnostic[] {
  for (let quotes = 0; quotes <= DEBUG_QUOTES; quotes++) {
    const found: RawVerifyDiagnostic[] = [];
    for (const m of text.matchAll(DEBUG_ERROR)) {
      const [code, route, prop, message, tsFile, tsLine, tsCol, rsFile, rsLine, rsCol, loadRoute, irFile, reason] = m.slice(1).map((v, i) => (v === undefined ? '' : i === 0 ? v : unescapeRust(v)));
      if (!code) found.push(...read(`route ${loadRoute}: IR file ${irFile}: ${reason}`));
      else {
        found.push(
          props({
            code,
            route,
            prop_path: prop || '<root>',
            message,
            ts: tsFile ? { file: tsFile, line: +tsLine, col: +tsCol } : null,
            rust: rsFile ? { file: rsFile, line: +rsLine, col: +rsCol } : null,
          }),
        );
      }
    }
    if (found.length || !text.includes('\\"')) return found;
    text = unescapeRust(text);
  }
  return [];
}

/**
 * The findings of one message: a bare line of the server's stderr, or a
 * tracing line's message. In order: errors in their Debug form, the props
 * form, the load form, a code in no fixed form. The load form's route is the
 * line's own; its message names the IR file on a bare line (`bare`), and is
 * the text after the code in a tracing line, as the coded fallback always
 * gave it there (bb-042.test.ts).
 */
function messageFindings(message: string, severity: 'error' | 'warning', ctx: ResolveContext, bare: boolean, free = (d: RawVerifyDiagnostic): RawVerifyDiagnostic => d): RawVerifyDiagnostic[] {
  const read = (text: string, coded = (d: RawVerifyDiagnostic) => d): RawVerifyDiagnostic[] => {
    const props = propsErrors(text);
    if (props.length) return props.map((f) => toFinding(f, severity, ctx));
    const load = LOAD_LINE.exec(text);
    if (load) return [{ layer: 'bind', code: load[3], severity, file: '', line: 0, column: 0, message: bare ? `IR file ${load[2]}: ${load[4]}` : load[4].trim() || load[3], route: load[1] }];
    const found = parseCodedLine(text, severity, ctx.codes);
    return found ? [coded(found)] : [];
  };
  const debug = debugFindings(message, (text) => read(text), (f) => toFinding(f, severity, ctx));
  return debug.length ? debug : read(message, free);
}

/**
 * BB-212: a code read in no fixed form on a line that no tracing wrote, as
 * the run shows it (ResolveContext.run): an error only where its step failed.
 */
function freeFinding(d: RawVerifyDiagnostic, line: string, ctx: ResolveContext): RawVerifyDiagnostic {
  if (d.severity !== 'error' || ctx.run === undefined) return d;
  const level = /\b(ERROR|WARN(?:ING)?|INFO|DEBUG|TRACE)\b/.exec(line.slice(0, line.indexOf(d.code)))?.[1];
  const failed = d.layer === 'bind' ? !ctx.run.listened : ctx.run.pagesFailed === true || level === 'ERROR' || (level === undefined && ctx.run.pagesFailed === undefined);
  return failed ? d : { ...d, severity: 'warning' };
}

/**
 * The findings of a line that is no tracing line. An error that Rust printed
 * as a quoted String (`panicked`: the line is a panic's message) is read as
 * the String's text, line by line.
 */
function bareFindings(line: string, severity: 'error' | 'warning', ctx: ResolveContext, panicked = false, free = false): RawVerifyDiagnostic[] {
  const quoted = (panicked ? QUOTED_MESSAGE : QUOTED_ERROR).exec(line);
  const lines = quoted ? joinDebug(unescapeRust(quoted[1]).split('\n')) : [line];
  return lines.flatMap((l) => messageFindings(cutCapturePrefix(l), severity, ctx, true, free ? (d) => freeFinding(d, l, ctx) : undefined));
}

/**
 * The findings of a tracing line, by its level: a WARN line's are warnings, an
 * ERROR line's errors, any other level's none. Its message is read in the
 * forms a bare line has, so a line keeps its route whatever head it has; a
 * JSON line's fields, too, where the default format would have written them,
 * and its later lines as the default format's are: bare lines, of the event's
 * level. An ERROR line that holds a server code and gave nothing is a finding
 * with that code and the line's text, so no answer is "no findings" (BB-100).
 */
function tracingFindings(t: TracingEvent, ctx: ResolveContext): RawVerifyDiagnostic[] {
  if (t.level !== 'WARN' && t.level !== 'ERROR') return [];
  const severity = t.level === 'WARN' ? 'warning' : 'error';
  const found = messageFindings(t.message, severity, ctx, false);
  // In the default format the error may stand among the fields that the message is read without.
  if (!found.length) found.push(...(t.json ? messageFindings(t.whole, severity, ctx, false) : propsErrors(t.whole).map((f) => toFinding(f, severity, ctx))));
  const later = t.later.flatMap((l) => bareFindings(logLine(l), severity, ctx));
  if (!found.length && t.level === 'ERROR') {
    // The first line's own code, unless a later line gives it; with no later finding, a code of any line.
    const text = later.length ? t.whole : [t.whole, ...t.later].join(' ').trim();
    const code = SERVER_CODE.exec(text)?.[0];
    if (code && !later.some((d) => d.code === code)) found.push(codedFinding(code, severity, text, ctx.codes));
  }
  return [...found, ...later];
}

/**
 * Findings in the server's output: stderr refusals (BIND, LOAD) as errors,
 * stdout tracing WARN lines with a code as warnings (BIND-201), tracing ERROR
 * lines with a code as errors (RENDER at request time). A BIND-2xx is a
 * warning in both passes (severityOf).
 * A tracing line on stderr whose head starts as the default one is the
 * stdout pass's, as it always was. One with any other head (a level and no
 * timer, a thread's name or a file after the level) was read on stderr
 * before there was a recognizer, and a line that only looks like one may be
 * a refusal: it is never dropped there, and
 * is read by its level (the same finding the stdout pass gives, so a log
 * that holds both streams counts it once).
 */
export function parseServerOutput(stdout: string, stderr: string, ctx: ResolveContext): RawVerifyDiagnostic[] {
  const out: RawVerifyDiagnostic[] = [];
  const seen = new Set<string>();
  const add = (d: RawVerifyDiagnostic) => {
    const k = `${d.code}|${d.route}|${d.prop_path}|${d.message}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(d);
    }
  };
  let panicked = false;
  for (const raw of joinDebug(stderr.split(/\r?\n/))) {
    const line = logLine(raw);
    const tracing = tracingEvent(line);
    // A tracing line is read by its level; INFO and below are never findings.
    if (!tracing) bareFindings(line, 'error', ctx, panicked, true).forEach(add);
    else if (!tracing.plain) tracingFindings(tracing, ctx).forEach(add);
    panicked = line.includes('panicked at ') && PANIC_PLACE.test(line);
  }
  for (const raw of joinDebug(stdout.split(/\r?\n/))) {
    const t = tracingEvent(logLine(raw));
    if (t) tracingFindings(t, ctx).forEach(add);
  }
  return out;
}

/** The ready line of a server that listened, as it stands in a captured log. */
const LISTENING_LINE = /(?:^|[\s|:])FORMA_LISTENING https?:\/\/\S+\s*$/m;

/**
 * Findings in one captured server log (`forma check --log`, step 2.4): the
 * binary's stderr, or stdout and stderr together as `2>&1` writes them. Both
 * passes of parseServerOutput read the whole text; a bare line matches only
 * the stderr forms, and a tracing line gives one finding whichever pass
 * reads it, so the findings are those verify full gives for the same lines.
 */
export function parseServerLog(text: string, ctx: ResolveContext): RawVerifyDiagnostic[] {
  const lines = logLines(text);
  // No page was requested: only the log's own lines show a step failed.
  return parseServerOutput(lines, lines, { ...ctx, run: { listened: LISTENING_LINE.test(lines) } });
}

/** Whether a captured log holds the ready line, which the server prints to stdout (BB-212). */
export function logListened(text: string): boolean {
  return LISTENING_LINE.test(logLines(text));
}

function logLines(text: string): string {
  return text.split(/\r?\n/).flatMap(collectorLines).join('\n');
}

/**
 * The lines of a log line that is a collector's record (BB-181): one JSON
 * object with no level as tracing writes it. Each top-level string value that
 * holds a server code, as JSON decodes it, split at line ends, stands in its
 * place, whatever its key; a value that is a code alone is a field, as in an
 * access log's record (bb-100.test.ts), not a line. One level only: a line read here is never opened
 * again, so a tracing JSON line inside is read as that. Any other line,
 * and a record that holds no code in such a value, is itself.
 */
function collectorLines(raw: string): string[] {
  const line = logLine(raw);
  if (!line.startsWith('{') || !line.endsWith('}')) return [raw];
  let record: unknown;
  try {
    record = parseJson(line);
  } catch {
    return [raw];
  }
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return [raw];
  const { level } = record as Record<string, unknown>;
  if (typeof level === 'string' && TRACING_LEVEL.test(level)) return [raw];
  const held = Object.values(record).filter((v): v is string => typeof v === 'string' && SERVER_CODE.test(v) && !CODE_ALONE.test(v.trim()));
  return held.length ? held.flatMap((v) => v.split(/\r?\n/)) : [raw];
}

/** `text` with each ANSI sequence as spaces of its length: every other character stays where it was. */
const blankAnsi = (text: string) => text.replace(ANSI, (sequence) => ' '.repeat(sequence.length));

/**
 * Where `text` spells a server code: the index of each code's first letter
 * (BB-076). What stands beside the letters is not asked: in a log that mixes
 * encodings it may be another encoding's bytes (`k` before `MANIFEST-101`,
 * the last byte of UTF-16 BE text with no line break after it). An ANSI
 * sequence is read as spaces. Linear: one pass, a fixed number of characters
 * at each position.
 */
export function codePlaces(text: string): number[] {
  return Array.from(blankAnsi(text).matchAll(CODE_LETTERS), (m) => m.index);
}

/**
 * How many of the codes `text` spells (codePlaces) stand in a place the
 * parser reads (BB-076, D69(b)): anywhere in a tracing line, whatever its
 * level (tracingEvent: its message is read, and a quiet level gives no
 * finding by choice), and in any other line at its start, or after a space
 * or a colon (the coded fallback's places, which hold every fixed form's
 * code too). A code anywhere else (after a character that another
 * encoding's bytes decoded to, or a NUL) is one the parser cannot give.
 * Linear: each line is read once by tracingEvent and once by one pattern.
 */
export function codesShown(text: string): number {
  let shown = 0;
  for (const raw of text.split(/\r?\n/)) {
    const places = tracingEvent(logLine(raw)) ? CODE_LETTERS : CODED_PLACES;
    shown += blankAnsi(raw).match(places)?.length ?? 0;
  }
  return shown;
}

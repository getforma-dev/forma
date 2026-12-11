// The startup bind as the app binary reports it (plan §5 step 4, step 2.2).
//
// A refusal is printed on stderr in the Display form of forma-ir's PropsError
// (`mono:crates/forma-ir/src/props/mod.rs:70-94`), before FORMA_LISTENING, and
// the binary exits 1 (spike 0.2):
//   BIND-101 route / props label: TypeScript declares "label", but Rust has no such field (Rust fields: ["count"]); TypeScript app.tsx:4:39; Rust src/main.rs:20:8
// The TypeScript file is a basename only; resolveTsFile finds the page's entry
// through the route, the manifest and build.ts. Rust paths are crate-relative.
// BIND-201 (an extra Rust field) is a tracing WARN line on stdout, with ANSI
// codes even when piped, and the server still starts: a warning. A RENDER code
// at request time is a tracing ERROR line on stdout in the same Display form.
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
// family's line gives the finding its bare line gives (BB-042). A line that
// already is a tracing line, and a line whose text before a fixed form names
// a server code, are not cut: both parse as they did before there was a cut.

import path from 'node:path';
import type { Manifest } from './build-report.js';
import { routePages } from './build-report.js';
import type { BuildConfig } from './entries.js';
import type { RawVerifyDiagnostic, SourceLocation } from './render.js';

/** Spike 0.2's parser for one stderr line, verbatim. */
export const BIND_LINE =
  /^(BIND-\d{3}) route (\S+) props (\S+): (.*?)(?:; TypeScript ([^;]+):(\d+):(\d+))?(?:; Rust ([^;]+):(\d+):(\d+))?$/;
/** The same Display form with any props code (BIND, RENDER). */
const PROPS_LINE =
  /^((?:BIND|RENDER)-\d{3}) route (\S+) props (\S+): (.*?)(?:; TypeScript ([^;]+):(\d+):(\d+))?(?:; Rust ([^;]+):(\d+):(\d+))?$/;
const LOAD_LINE = /^route (\S+): IR file (\S+): (LOAD-\d{3}) (.*)$/;
/**
 * A server family's code as a word, then the rest of the line: the fallback for
 * coded lines in no fixed form. The rest is `[^]*` (any character, a line
 * break included), so it always reaches the end and nothing backtracks; the
 * separator after the code is trimmed in code.
 */
const CODED_LINE = /(?:^|[\s:])((?:BIND|LOAD|RENDER|MANIFEST|HEAD|FRAME)-\d{3})(?![\w-])([^]*)$/;
/** A code of any family the server prints, anywhere in a text: what makes a log worth reading (log-input.ts, BB-040). */
export const SERVER_CODE = /(?<![\w-])(?:BIND|LOAD|RENDER|MANIFEST|HEAD|FRAME)-\d{3}(?![\w-])/;
const CODED_SEPARATOR = /^[\s:]+/;
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
/**
 * A tracing line: timestamp, level, target, then the message and its fields.
 * The message is `[^]*`: with `.`, a U+2028 in it made `\s+(.*)$` retry every
 * split of the spaces before it (quadratic).
 */
const TRACING = /^\S+\s+(WARN|ERROR)\s+[\w:]+:\s+([^]*)$/;
/** Any tracing line, whatever its level. */
const TRACING_ANY = /^\S+\s+(?:TRACE|DEBUG|INFO|WARN|ERROR)\s+[\w:]+:\s/;
// tracing's structured fields after the message: ` code="BIND-201" route=/ path=extra`.
// Every log-parsing pattern runs in linear time (D60, A3: a log is untrusted).
// One regex for the whole tail, `\s+code=..(?:\s+\w+=(?:"[^"]*"|\S+))*\s*$`, was
// exponential (both value choices match `"x"`) and, even with exclusive
// choices, quadratic (tried again from every space and every later code field).
// So the code field is found at the start of a whitespace run, and the tail is
// read one field at a time. A value is a closed quoted string followed by a
// space or the end, or else any non-space run (as the old `\S+` branch took
// `a="x"y` and `a="unclosed`). The sticky exec takes the first alternative that
// matches, so a position has one next position and the memo below holds.
const FIELDS_HEAD = /(?<!\s)\s+code="?[A-Z]{2,8}-\d{3}"?/g;
// Where a fixed form starts inside a line that has a capture prefix (BB-042).
// Each is tried from every position of the line and stays linear (D60):
// - PROPS_HEAD reads a fixed number of characters;
// - LOAD_HEAD's `\S+` reads the one word after `route `, and a later try
//   starts after a space, so no word is read by two tries;
// - TRACING_HEAD starts only at the start of a word that opens with a date,
//   and reads that word, the level and the target: at most three words a try.
// tracing's default timer prints an RFC 3339 time; a line with another timer
// (uptime()'s `0.123456s`, a time of day) is known as a tracing line only
// without a prefix, by TRACING_ANY, and cutCapturePrefix leaves it whole.
const PROPS_HEAD = /(?<![\w-])(?:BIND|RENDER)-\d{3} route /;
const LOAD_HEAD = /(?<![\w-])route \S+: IR file /;
const TRACING_HEAD = /(?<!\S)\d{4}-\d{2}-\d{2}T\S*\s+(?:TRACE|DEBUG|INFO|WARN|ERROR)\s+[\w:]+:\s/;
const HEADS: readonly RegExp[] = [TRACING_HEAD, PROPS_HEAD, LOAD_HEAD];
const FIELD = /\s+\w+=(?:"[^"]*"(?=\s|$)|\S+)/y;
const SPACE = /\s*/y;

export interface BindFinding {
  code: string;
  route: string;
  prop_path: string;
  message: string;
  ts: SourceLocation | null;
  rust: SourceLocation | null;
}

/**
 * `line` (ANSI stripped, trimmed) without a capture prefix: from where its
 * first fixed form starts (a tracing line's time, a props line's code, a
 * load line's `route`), or as it is when it holds none or starts with one.
 * The leftmost start wins, so a tracing line that quotes a props line is
 * still a tracing line, and a props line whose message quotes anything is
 * still a props line. A line in no fixed form keeps its prefix: the coded
 * fallback finds a code anywhere in it.
 * A line that already is a tracing line (TRACING_ANY: one word, a level, a
 * target) has no prefix, whatever its timer prints: it is read by its level,
 * as it was before there was a cut, so a props or load form inside its
 * message never takes its head away. TRACING_ANY is anchored and linear.
 * Text that names a server code is no capture prefix either: a coded line
 * in no fixed form that quotes a fixed form later (`MANIFEST-101 bad manifest
 * (while handling BIND-101 route / props x: y)`) keeps its own code. A cut
 * never starts inside a word, so a code before it ends before it; SERVER_CODE
 * reads a fixed number of characters at each position (linear).
 */
export function cutCapturePrefix(line: string): string {
  if (TRACING_ANY.test(line)) return line;
  let at = -1;
  for (const head of HEADS) {
    const i = line.search(head);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at <= 0 || SERVER_CODE.test(line.slice(0, at))) return line;
  return line.slice(at);
}

/** A line of the server's output as the patterns read it: ANSI stripped, trimmed, a capture prefix cut. */
function logLine(raw: string): string {
  return cutCapturePrefix(raw.replace(ANSI, '').trim());
}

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

/** Strips ANSI and a tracing prefix and fields; null when the line is not a WARN or ERROR event. */
export function tracingMessage(line: string): { level: 'WARN' | 'ERROR'; message: string } | null {
  const m = TRACING.exec(line.replace(ANSI, '').trim());
  if (!m) return null;
  return { level: m[1] as 'WARN' | 'ERROR', message: stripFields(m[2]) };
}

/**
 * `message` without tracing's trailing fields: cut at the first code field
 * whose tail is only fields and spaces, as the one-regex form's leftmost match
 * was. Linear: reading the tail from a position always takes the same steps,
 * so a position a failed read passed through is never read again.
 */
export function stripFields(message: string): string {
  const failed = new Set<number>();
  for (const head of message.matchAll(FIELDS_HEAD)) {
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
export function parseCodedLine(line: string, severity: 'error' | 'warning'): RawVerifyDiagnostic | null {
  const m = CODED_LINE.exec(line.replace(ANSI, '').trim());
  if (!m) return null;
  const code = m[1];
  const rest = m[2].replace(CODED_SEPARATOR, '').trim();
  const startup = code.startsWith('BIND-') || code.startsWith('MANIFEST-') || code.startsWith('LOAD-') || /^FRAME-1\d\d$/.test(code);
  return { layer: startup ? 'bind' : 'serve', code, severity: severityOf(code, severity), file: '', line: 0, column: 0, message: rest || code };
}

/** How the finding's TypeScript basename becomes a path: the route's pages, then their entries. */
export interface ResolveContext {
  manifest: Manifest | null;
  config: BuildConfig | null;
  /** The app root, for crate-relative Rust paths. */
  root: string;
}

/**
 * The page entry a basename (`app.tsx`) names for a route: the manifest's
 * route gives its pages (navigation owner, IR module), build.ts's route the
 * rest, and each page's ssrEntryPoints entry (else its entry) whose basename
 * matches wins. Absolute; null when no entry matches.
 */
export function resolveTsFile(basename: string, route: string, ctx: ResolveContext): string | null {
  const config = ctx.config;
  if (!config) return null;
  const pages = [...(ctx.manifest ? routePages(ctx.manifest, route) : []), ...(config.routes[route] ?? [])];
  const base = path.dirname(config.file);
  const want = basename.replace(/\\/g, '/');
  for (const page of pages) {
    const entry = config.entryPoints.find((e) => e.page === page);
    const candidates = [config.ssrEntryPoints[page], entry?.entry].filter((c): c is string => typeof c === 'string');
    for (const c of candidates) {
      const rel = c.replace(/\\/g, '/');
      if (rel === want || rel.endsWith(`/${want}`)) return path.resolve(base, c);
    }
  }
  return null;
}

function located(f: BindFinding, ctx: ResolveContext): { ts: SourceLocation | null; rust: SourceLocation | null } {
  const ts = f.ts ? { ...f.ts, file: resolveTsFile(f.ts.file, f.route, ctx) ?? f.ts.file } : null;
  const rust = f.rust ? { ...f.rust, file: path.isAbsolute(f.rust.file) ? f.rust.file : path.resolve(ctx.root, f.rust.file) } : null;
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

/**
 * Findings in the server's output: stderr refusals (BIND, LOAD) as errors,
 * stdout tracing WARN lines with a code as warnings (BIND-201), tracing ERROR
 * lines with a code as errors (RENDER at request time). A BIND-2xx is a
 * warning in both passes (severityOf).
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
  for (const raw of stderr.split(/\r?\n/)) {
    const line = logLine(raw);
    const bind = parseBindLine(line);
    if (bind) {
      add(toFinding(bind, 'error', ctx));
      continue;
    }
    const m = LOAD_LINE.exec(line);
    if (m) {
      add({ layer: 'bind', code: m[3], severity: 'error', file: '', line: 0, column: 0, message: `IR file ${m[2]}: ${m[4]}`, route: m[1] });
      continue;
    }
    // A tracing line is the stdout pass's, read by its level; INFO and below are never findings.
    if (TRACING_ANY.test(line)) continue;
    const coded = parseCodedLine(line, 'error');
    if (coded) add(coded);
  }
  for (const raw of stdout.split(/\r?\n/)) {
    const t = tracingMessage(logLine(raw));
    if (!t) continue;
    const severity = t.level === 'WARN' ? 'warning' : 'error';
    const bind = parseBindLine(t.message);
    if (bind) {
      add(toFinding(bind, severity, ctx));
      continue;
    }
    const coded = parseCodedLine(t.message, severity);
    if (coded) add(coded);
  }
  return out;
}

/**
 * Findings in one captured server log (`forma check --log`, step 2.4): the
 * binary's stderr, or stdout and stderr together as `2>&1` writes them. Both
 * passes of parseServerOutput read the whole text; a bare line matches only
 * the stderr forms and a tracing line only the stdout pass, so the findings
 * are those verify full gives for the same lines.
 */
export function parseServerLog(text: string, ctx: ResolveContext): RawVerifyDiagnostic[] {
  return parseServerOutput(text, text, ctx);
}

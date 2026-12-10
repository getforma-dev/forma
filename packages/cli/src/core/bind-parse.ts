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
/** A server family's code as a word, then the rest of the line: the fallback for coded lines in no fixed form. */
const CODED_LINE = /(?:^|[\s:])((?:LOAD|RENDER|MANIFEST|HEAD|FRAME)-\d{3})(?![\w-])[\s:]*(.*)$/;
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
/** A tracing line: timestamp, level, target, then the message and its fields. */
const TRACING = /^\S+\s+(WARN|ERROR)\s+[\w:]+:\s+(.*)$/;
/** Any tracing line, whatever its level. */
const TRACING_ANY = /^\S+\s+(?:TRACE|DEBUG|INFO|WARN|ERROR)\s+[\w:]+:\s/;
/** tracing's structured fields after the message: ` code="BIND-201" route=/ path=extra`. */
const FIELDS = /\s+code="?[A-Z]{2,8}-\d{3}"?(?:\s+\w+=(?:"[^"]*"|\S+))*\s*$/;

export interface BindFinding {
  code: string;
  route: string;
  prop_path: string;
  message: string;
  ts: SourceLocation | null;
  rust: SourceLocation | null;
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
  return { level: m[1] as 'WARN' | 'ERROR', message: m[2].replace(FIELDS, '') };
}

/**
 * A coded line in no fixed form; null when the line names no server code.
 * MANIFEST and FRAME-1xx stop the server at start (layer bind); HEAD, FRAME-2xx,
 * RENDER and LOAD outside their forms are the serve layer's.
 */
export function parseCodedLine(line: string, severity: 'error' | 'warning'): RawVerifyDiagnostic | null {
  const m = CODED_LINE.exec(line.replace(ANSI, '').trim());
  if (!m) return null;
  const code = m[1];
  const startup = code.startsWith('MANIFEST-') || code.startsWith('LOAD-') || /^FRAME-1\d\d$/.test(code);
  return { layer: startup ? 'bind' : 'serve', code, severity, file: '', line: 0, column: 0, message: m[2].trim() || code };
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
    severity,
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
 * lines with a code as errors (RENDER at request time).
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
  for (const line of stderr.split(/\r?\n/)) {
    const bind = parseBindLine(line);
    if (bind) {
      add(toFinding(bind, 'error', ctx));
      continue;
    }
    const m = LOAD_LINE.exec(line.replace(ANSI, '').trim());
    if (m) {
      add({ layer: 'bind', code: m[3], severity: 'error', file: '', line: 0, column: 0, message: `IR file ${m[2]}: ${m[4]}`, route: m[1] });
      continue;
    }
    // A tracing line is the stdout pass's, read by its level; INFO and below are never findings.
    if (TRACING_ANY.test(line.replace(ANSI, '').trim())) continue;
    const coded = parseCodedLine(line, 'error');
    if (coded) add(coded);
  }
  for (const line of stdout.split(/\r?\n/)) {
    const t = tracingMessage(line);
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

// BB-145 (bug bash round 5, E.3): Rust's pretty Debug form ({:#?}, dbg!) of
// forma-ir's PropsError and forma-server's IrLoadError spreads one error over
// many lines. Only the one-line form (BB-099) was read, so `forma check --log`
// said "no findings" for a server that refused to start, and verify full gave
// `]` as what stopped it.

import { describe, expect, it } from 'vitest';
import { serveOutcome, VERIFY_NEXT, type RunState } from '../../src/commands/verify.js';
import { parseServerLog, parseServerOutput, type ResolveContext } from '../../src/core/bind-parse.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { exitCause } from '../../src/core/serve-probe.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

function context(): ResolveContext {
  const root = makeCheckApp(tempDir());
  return { manifest: null, config: readBuildConfig(findProject(root)), root };
}

const MESSAGE = String.raw`"TypeScript declares \"count\", but Rust has no such field (Rust fields: [\"total\"])"`;
// Each error as {:?} and as {:#?} print it.
const PROPS = `PropsError { code: "BIND-101", route: "/", path: "count", message: ${MESSAGE}, typescript: Some(PropsSource { file: "app.tsx", line: 3, column: 20 }), rust: Some(PropsSource { file: "src/main.rs", line: 20, column: 8 }) }`;
const PROPS_LINES = `PropsError {
    code: "BIND-101",
    route: "/",
    path: "count",
    message: ${MESSAGE},
    typescript: Some(
        PropsSource {
            file: "app.tsx",
            line: 3,
            column: 20,
        },
    ),
    rust: Some(
        PropsSource {
            file: "src/main.rs",
            line: 20,
            column: 8,
        },
    ),
}`;
const ROOT = 'PropsError { code: "BIND-110", route: "/about", path: "", message: "SSR module about.ir has no verified handler", typescript: None, rust: None }';
const ROOT_LINES = `PropsError {
    code: "BIND-110",
    route: "/about",
    path: "",
    message: "SSR module about.ir has no verified handler",
    typescript: None,
    rust: None,
}`;
const LOAD = 'IrLoadError { route: "/about", ir_file: "about.87b21233.ir", reason: "LOAD-102 bad signature" }';
const LOAD_LINES = `IrLoadError {
    route: "/about",
    ir_file: "about.87b21233.ir",
    reason: "LOAD-102 bad signature",
}`;

/** `text` with each of its lines after the first moved right. */
const indent = (text: string) => text.replace(/\n/g, '\n    ');
/** What {:#?} prints of a Vec of them. */
const list = (...errors: string[]) => `[\n${errors.map((e) => `    ${indent(e)},\n`).join('')}]`;

const ONE: Array<[string, string, string]> = [
  ['PropsError', PROPS, PROPS_LINES],
  ['PropsError with no locations', ROOT, ROOT_LINES],
  ['IrLoadError', LOAD, LOAD_LINES],
];

describe("Rust's pretty Debug form of a server error is read as its one-line form (BB-145)", () => {
  it.each(ONE)('%s: alone, in a list, after a text, from dbg! and from a panic', (_name, oneLine, lines) => {
    const ctx = context();
    const want = parseServerLog(`${oneLine}\n`, ctx);
    expect(want).toHaveLength(1);
    const texts = [
      lines,
      list(lines),
      `bind failed: ${lines}`,
      `bind failed: ${list(lines)}`,
      `[src/main.rs:69:9] &errors = ${list(lines)}`,
      `thread 'main' panicked at src/main.rs:69:70:\nbind: ${list(lines)}\nnote: run with \`RUST_BACKTRACE=1\``,
      // Before the panic, another thread's line.
      `listening soon\n${list(lines)}\nbye`,
    ];
    for (const text of texts) {
      for (const log of [text, text.replace(/\n/g, '\r\n'), `app-1  | ${text.replace(/\n/g, '\napp-1  | ')}`, text.replace(/^/gm, 'Dec 10 04:00:00 host app[123]: ')]) {
        expect(parseServerOutput('', `${log}\n`, ctx), log).toEqual(want);
        expect(parseServerLog(`${log}\n`, ctx), log).toEqual(want);
      }
    }
  });

  it('several errors are several findings', () => {
    const ctx = context();
    const want = parseServerLog(`[${PROPS}, ${ROOT}, ${LOAD}]\n`, ctx);
    expect(want).toHaveLength(3);
    expect(parseServerLog(`${list(PROPS_LINES, ROOT_LINES, LOAD_LINES)}\n`, ctx)).toEqual(want);
    expect(parseServerLog(`${PROPS_LINES}\n${ROOT_LINES}\n${LOAD_LINES}\n`, ctx)).toEqual(want);
  });

  it("a tracing line holds it by the line's level, on stdout too, as text and as JSON", () => {
    const ctx = context();
    for (const [level, severity] of [['ERROR', 'error'], [' WARN', 'warning'], [' INFO', null]] as const) {
      for (const error of [PROPS_LINES, list(PROPS_LINES)]) {
        const text = `2026-12-10T04:00:00.000000Z ${level} app: bind failed: ${error}\n`;
        const json = `${JSON.stringify({ timestamp: 'x', level: level.trim(), fields: { message: `bind failed: ${error}` }, target: 'app' })}\n`;
        for (const log of [text, json]) {
          const found = severity ? [{ code: 'BIND-101', severity, prop_path: 'count', line: 3 }] : [];
          expect(parseServerOutput(log, '', ctx), log).toMatchObject(found);
          expect(parseServerLog(log, ctx), log).toMatchObject(found);
          expect(parseServerLog(log, ctx)).toHaveLength(found.length);
        }
      }
    }
  });

  /** What {:#?} prints of a tuple struct or variant, and of a struct, that holds `inner`. */
  const tuple = (name: string, inner: string) => `${name}(\n    ${indent(inner)},\n)`;
  const struct = (name: string, inner: string) => `${name} {\n    port: 8080,\n    why: "it's down, \\"now\\"",\n    errors: ${indent(inner)},\n}`;
  const WRAPPED: Array<[string, string, string[]]> = [
    ['a tuple struct of a list', tuple('StartError', list(PROPS_LINES)), [PROPS]],
    ['a list in Err', tuple('Err', list(PROPS_LINES, ROOT_LINES)), [PROPS, ROOT]],
    ['a struct with other fields', struct('StartError', list(LOAD_LINES)), [LOAD]],
    ['a struct in a variant', tuple('Start', struct('StartError', tuple('Some', list(PROPS_LINES)))), [PROPS]],
    ['a list of variants', list(tuple('Props', PROPS_LINES), tuple('Load', LOAD_LINES), tuple('Props', list(ROOT_LINES))), [PROPS, LOAD, ROOT]],
    ['a map', `{\n    "/about": ${indent(list(ROOT_LINES))},\n}`, [ROOT]],
  ];
  it.each(WRAPPED)("in a wrapper, %s: each error is found, by a tracing line's level, on stdout too", (_name, text, oneLine) => {
    const ctx = context();
    const bare = parseServerLog(`cannot start: ${oneLine.join(', ')}\n`, ctx);
    expect(bare).toHaveLength(oneLine.length);
    expect(parseServerLog(`cannot start: ${text}\n`, ctx)).toEqual(bare);
    const event = (level: string, error: string) => `2026-12-10T04:00:00.000000Z ${level} app: cannot start: ${error}\n`;
    for (const prefix of ['', 'app-1  | ', 'Dec 10 04:00:00 host app[123]: ']) {
      for (const [level, severity] of [['ERROR', 'error'], [' WARN', 'warning'], [' INFO', null]] as const) {
        const log = `${event(level, text)}${event(' INFO', 'bye')}`.replace(/^(?=.)/gm, prefix);
        const want = parseServerLog(event(level, oneLine.join(', ')), ctx);
        expect(want.map((d) => d.severity)).toEqual(severity ? oneLine.map(() => severity) : []);
        expect(parseServerOutput(log, '', ctx), log).toEqual(want);
        expect(parseServerLog(log, ctx), log).toEqual(want);
      }
    }
  });

  it("a refusal among the lines of another value's Debug form is still found", () => {
    const ctx = context();
    const refusal = 'BIND-101 route / props label: gone; Rust src/main.rs:20:8,';
    const log = `2026-12-10T04:00:00.000000Z  INFO app: state: State {\n    ${refusal}\n    ${indent(PROPS_LINES)},\n}\n`;
    expect(parseServerLog(log, ctx).map((d) => d.prop_path)).toContain('label');
  });

  it('a tracing event that holds an error is no part of the line before it, whatever that ends with', () => {
    const ctx = context();
    const event = (level: string, text: string) => `2026-12-10T04:00:00.000000Z ${level} app: ${text}\n`;
    for (const error of [PROPS_LINES, list(PROPS_LINES)]) {
      const refused = event('ERROR', `bind failed: ${error}`);
      const want = parseServerLog(refused, ctx);
      expect(want).toHaveLength(1);
      for (const before of [event(' INFO', 'the routes: ['), event(' WARN', 'the state: State {'), 'the routes: [\n']) {
        expect(parseServerLog(`${before}${refused}`, ctx), before).toEqual(want);
      }
    }
  });

  it("a String that main returned as its error holds it", () => {
    const ctx = context();
    expect(parseServerLog(`Error: ${JSON.stringify(list(PROPS_LINES))}\n`, ctx)).toEqual(parseServerLog(`${PROPS}\n`, ctx));
  });

  it('verify full: the finding replaces the bare VERIFY-003', () => {
    const st: RunState = { diagnostics: [], info: [], steps: {}, next: [] };
    serveOutcome({ url: null, loopback: false, exitedEarly: true, exitCode: 1, stdout: '', stderr: `${list(PROPS_LINES)}\n`, findings: [], pages: 0 }, context(), () => null, st);
    expect(st.diagnostics.map((d) => d.code)).toEqual(['BIND-101']);
    expect(st.next).toEqual([VERIFY_NEXT.onePage]);
  });

  it('a block that is cut short, or has other lines in it, takes none of the lines after it', () => {
    const ctx = context();
    const after = 'BIND-101 route / props label: gone; Rust src/main.rs:20:8';
    const want = parseServerLog(`${after}\n`, ctx);
    for (const block of ['PropsError {', PROPS_LINES.slice(0, 60), PROPS_LINES.replace('    route: "/",', 'another thread'), 'MyPropsError {\n    inner: 1,\n}']) {
      expect(parseServerLog(`${block}\n${after}\n`, ctx), block).toEqual(want);
    }
  });

  const LONG: Array<[string, string]> = [
    ['heads', 'PropsError {\n'],
    ['heads and fields', 'PropsError {\ncode: "BIND-101",\n'],
    ['fields', 'code: "BIND-101",\n'],
    ['one long line', 'message: "'],
    ['blocks', `${ROOT_LINES},\n`],
    ['openers', '    Wrapper(\n'],
    ['blocks in wrappers', `    Wrapper(\n${ROOT_LINES},\n    ),\n`],
    ['quotes after spaces', '    a: "'],
    ['words after spaces', '    a:'],
  ];
  it.each(LONG)('linear time (D60): %s', (_name, unit) => {
    const ctx = context();
    const log = `[\nPropsError {\n${unit.repeat(Math.floor(500_000 / unit.length))}\n`;
    let best = Infinity;
    for (let k = 0; k < 3 && best >= 2000; k++) {
      const t0 = performance.now();
      parseServerLog(log, ctx);
      best = Math.min(best, performance.now() - t0);
    }
    expect(best).toBeLessThan(2000);
  });
});

describe('what stopped the server is never a line of brackets and commas (BB-145)', () => {
  it('the last line that says something is given', () => {
    expect(exitCause('cannot start: [\n    Oops {\n        why: "no luck",\n    },\n]\n', '')).toBe('        why: "no luck",'.trim());
    expect(exitCause('refused\n)\n},\n', '')).toBe('refused');
  });

  it('none of them says anything: no cause', () => {
    expect(exitCause('[\n]\n', '(),\n')).toBeNull();
  });

  it('brackets on stderr leave stdout its word', () => {
    expect(exitCause('[\n]\n', 'the port is taken\n')).toBe('the port is taken');
  });
});

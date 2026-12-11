// BB-075 (bug bash round 3, T2.5): a tracing line is known whatever shape
// tracing-subscriber's settings give its head. The parser knew a tracing line
// only as `<one word> LEVEL <target>:`, so a line written without_time(), with
// a time that holds a space, with_thread_ids(true), with_thread_names(true),
// with_target(false), with_file(true) and with_line_number(true), or inside a
// span lost both locations and kept tracing's fields in its message, and an
// INFO line in those shapes became an error finding (`forma check --log`,
// exit 2).

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { cutCapturePrefix, parseServerLog, parseServerOutput, type ResolveContext } from '../../src/core/bind-parse.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

function context(): ResolveContext {
  const root = makeCheckApp(tempDir());
  return { manifest: null, config: readBuildConfig(findProject(root)), root };
}

const RFC = '2026-12-11T00:43:52.835947Z';
const TARGET = 'forma_server::pages';
/** A line as tracing-subscriber's Full format writes it under one setting: the level (five wide, as tracing pads it), the target, the message and its fields. */
type Head = (level: string, message: string) => string;
/** The line tracing's default settings write: what every other head must equal. */
const DEFAULT: Head = (level, message) => `${RFC} ${level} ${TARGET}: ${message}`;

const HEADS: Array<[string, Head]> = [
  ['without_time()', (l, m) => `${l} ${TARGET}: ${m}`],
  ['a time with a space', (l, m) => `2026-12-11 00:43:52 ${l} ${TARGET}: ${m}`],
  ['a time of three words', (l, m) => `Dec 11 00:43:52.835 ${l} ${TARGET}: ${m}`],
  ['with_thread_ids(true)', (l, m) => `${RFC} ${l} ThreadId(01) ${TARGET}: ${m}`],
  ['with_thread_names(true)', (l, m) => `${RFC} ${l} tokio-runtime-worker ${TARGET}: ${m}`],
  ['thread names and ids', (l, m) => `${RFC} ${l} main ThreadId(01) ${TARGET}: ${m}`],
  ['with_target(false)', (l, m) => `${RFC} ${l} ${m}`],
  ['with_target(false), without_time()', (l, m) => `${l} ${m}`],
  ['with_target(false), a thread name', (l, m) => `${RFC} ${l} main ${m}`],
  ['inside a span', (l, m) => `${RFC} ${l} request{method=GET uri=/}: ${TARGET}: ${m}`],
  ['inside a span with no fields', (l, m) => `${RFC} ${l} request: ${TARGET}: ${m}`],
  ['inside two spans, a value with a space', (l, m) => `${RFC} ${l} serve{port=3000}:request{method=GET uri="/a b"}: ${TARGET}: ${m}`],
  ['inside a span, with_target(false)', (l, m) => `${RFC} ${l} request{method=GET uri=/}: ${m}`],
  ['with_file(true) and with_line_number(true)', (l, m) => `${RFC} ${l} ${TARGET}: src/pages.rs:99: ${m}`],
  ['with_file(true)', (l, m) => `${RFC} ${l} ${TARGET}: src/pages.rs: ${m}`],
  ['with_line_number(true)', (l, m) => `${RFC} ${l} ${TARGET}: 99: ${m}`],
  ['every setting at once', (l, m) => `Dec 11 00:43:52.835 ${l} main ThreadId(01) serve:request{method=GET uri=/}: ${TARGET}: src/pages.rs:99: ${m}`],
];

/** What wraps a line in a captured log (bb-042.test.ts). */
const PREFIXES: Array<[string, string]> = [
  ['docker compose', 'app-1  | '],
  ['journald', 'Dec 10 04:00:00 host app[123]: '],
];

const RENDER = 'RENDER-404 route /x props a.b: missing; TypeScript app.tsx:4:39; Rust src/main.rs:20:8 code="RENDER-404" route=/x';
const BIND_201 = 'BIND-201 route / props extra: extra Rust field is ignored and never encoded; Rust src/main.rs:22:5 code="BIND-201" route=/ path=extra';
const LOAD = 'route /about: IR file about.87b21233.ir: LOAD-102 bad signature';
const CODED = 'HEAD-102 title is not text';
/** A level, a message, and what its finding holds under tracing's default head. */
const FINDINGS: Array<[string, string, string, Record<string, unknown>]> = [
  ['a RENDER line', 'ERROR', RENDER, { layer: 'serve', code: 'RENDER-404', severity: 'error', route: '/x', prop_path: 'a.b', message: 'missing', line: 4, column: 39 }],
  ['a BIND-201 line', ' WARN', BIND_201, { layer: 'bind', code: 'BIND-201', severity: 'warning', route: '/', prop_path: 'extra', message: 'extra Rust field is ignored and never encoded' }],
  ['a load line', 'ERROR', LOAD, { code: 'LOAD-102', severity: 'error', message: 'bad signature' }],
  ['a coded line in no fixed form', 'ERROR', CODED, { code: 'HEAD-102', severity: 'error', message: 'title is not text' }],
  ['a WARN line with a code in no fixed form', ' WARN', CODED, { code: 'HEAD-102', severity: 'warning', message: 'title is not text' }],
];
/** INFO and below are never findings, whatever they quote. */
const QUIET: Array<[string, string]> = [
  [' INFO', 'startup replay: BIND-101 route / props label: msg; TypeScript app.tsx:4:39; Rust src/main.rs:20:8'],
  [' INFO', 'BIND-101 route / props label: msg; TypeScript app.tsx:4:39; Rust src/main.rs:20:8'],
  ['DEBUG', 'RENDER-404 route / props count: retried'],
  ['TRACE', 'route /about: IR file about.87b21233.ir: LOAD-102 seen before'],
  [' INFO', 'HEAD-102 was seen on an earlier run'],
];

describe('check --log: a tracing line in every shape of tracing-subscriber\'s head (BB-075)', () => {
  it('the default head gives each finding, with both locations where the line has them', () => {
    const ctx = context();
    for (const [name, level, message, want] of FINDINGS) {
      const found = parseServerLog(`${DEFAULT(level, message)}\n`, ctx);
      expect(found, name).toHaveLength(1);
      expect(found[0], name).toMatchObject(want);
    }
    const render = parseServerLog(`${DEFAULT('ERROR', RENDER)}\n`, ctx)[0];
    expect(render.ts).toMatchObject({ line: 4, col: 39 });
    expect(render.rust).toMatchObject({ line: 20, col: 8 });
    expect(parseServerLog(`${DEFAULT(' WARN', BIND_201)}\n`, ctx)[0].rust).toMatchObject({ line: 22, col: 5 });
  });

  it.each(HEADS)('%s: every finding is the one the default head gives, at check --log and at verify full', (_name, head) => {
    const ctx = context();
    for (const [name, level, message] of FINDINGS) {
      const want = parseServerLog(`${DEFAULT(level, message)}\n`, ctx);
      expect(want, name).toHaveLength(1);
      const line = head(level, message);
      expect(parseServerLog(`${line}\n`, ctx), name).toEqual(want);
      // verify full reads stdout; a tracing line on stderr is never a stderr refusal.
      expect(parseServerOutput(`${line}\n`, '', ctx), name).toEqual(want);
      expect(parseServerOutput('', `${line}\n`, ctx), name).toEqual([]);
      // As tracing writes the line when there is no timer: the level's pad first.
      expect(parseServerLog(` ${line}\n`, ctx), name).toEqual(want);
    }
  });

  it.each(HEADS)('%s: behind a capture prefix the findings are the same', (_name, head) => {
    const ctx = context();
    for (const [name, level, message] of FINDINGS) {
      const want = parseServerLog(`${DEFAULT(level, message)}\n`, ctx);
      for (const [prefixName, prefix] of PREFIXES) {
        expect(parseServerLog(`${prefix}${head(level, message)}\n`, ctx), `${name}, ${prefixName}`).toEqual(want);
      }
    }
  });

  it.each(HEADS)('%s: an INFO, DEBUG or TRACE line is no finding, whatever it quotes, bare or behind a prefix', (_name, head) => {
    const ctx = context();
    for (const [level, message] of QUIET) {
      const line = head(level, message);
      expect(parseServerLog(`${line}\n`, ctx), line).toEqual([]);
      expect(parseServerOutput(`${line}\n`, `${line}\n`, ctx), line).toEqual([]);
      for (const [, prefix] of PREFIXES) expect(parseServerLog(`${prefix}${line}\n`, ctx), prefix + line).toEqual([]);
      expect(cutCapturePrefix(line.trim()), line).toBe(line.trim());
    }
  });

  it('the level is the first level word, and only as a whole word before any code', () => {
    const ctx = context();
    // A bare refusal whose message holds a level word is still the refusal.
    expect(parseServerLog('BIND-101 route / props level: expected INFO or WARN; TypeScript app.tsx:4:39\n', ctx)).toMatchObject([{ code: 'BIND-101', severity: 'error', prop_path: 'level', message: 'expected INFO or WARN', line: 4 }]);
    expect(parseServerLog('route /about: IR file about.ir: LOAD-102 wanted INFO level\n', ctx)).toMatchObject([{ code: 'LOAD-102', severity: 'error', route: '/about' }]);
    expect(parseServerLog('Error: admin/dist/manifest.json: MANIFEST-101 no INFO here\n', ctx)).toMatchObject([{ code: 'MANIFEST-101', severity: 'error' }]);
    // A level glued to other text is no level.
    expect(parseServerLog('INFO: BIND-102 count is not a number\n', ctx)).toMatchObject([{ code: 'BIND-102', severity: 'error' }]);
    expect(parseServerLog('[INFO] BIND-102 count is not a number\n', ctx)).toMatchObject([{ code: 'BIND-102', severity: 'error' }]);
    // The first level decides: a WARN line that quotes an INFO line is a warning.
    expect(parseServerLog(` WARN ${TARGET}: saw INFO earlier: HEAD-102 title\n`, ctx)).toMatchObject([{ code: 'HEAD-102', severity: 'warning' }]);
  });

  it('a tracing line that quotes a props form is still a tracing line: its own level, the quoted code, no route', () => {
    const ctx = context();
    for (const [, head] of HEADS) {
      const line = head('ERROR', 'saw this at startup, twice: nothing else. Then BIND-101 route / props label: msg');
      const found = parseServerLog(`${line}\n`, ctx);
      expect(found, line).toHaveLength(1);
      expect(found[0], line).toMatchObject({ code: 'BIND-101', severity: 'error', message: 'route / props label: msg' });
      expect(found[0].route, line).toBeUndefined();
    }
  });

  it('a head part that names a server code is the message, not the head', () => {
    const ctx = context();
    expect(parseServerLog(`${RFC} ERROR app: BIND-102: count is not a number\n`, ctx)).toMatchObject([{ code: 'BIND-102', severity: 'error', message: 'count is not a number' }]);
    expect(parseServerLog(' WARN HEAD-102: title is not text\n', ctx)).toMatchObject([{ code: 'HEAD-102', severity: 'warning', message: 'title is not text' }]);
  });

  it('forma check --log: the finding has its file and both locations in every shape; an INFO line is nothing, exit 0', async () => {
    const run = async (log: string) => {
      const root = makeCheckApp(tempDir());
      writeFileSync(path.join(root, 'server.log'), log);
      const result = await checkCommand.run({ log: 'server.log', noTypes: true }, { cwd: root, cliVersion: ownVersion() });
      return { exit: result.exit, ok: result.data.ok, diagnostics: result.data.diagnostics };
    };
    const BIND_101 = 'BIND-101 route / props label: TypeScript declares "label", but Rust has no such field (Rust fields: ["count"]); TypeScript app.tsx:4:39; Rust src/main.rs:20:8 code="BIND-101" route=/';
    for (const [name, head] of HEADS) {
      const error = await run(`${head('ERROR', BIND_101)}\n`);
      expect([error.exit, error.ok, error.diagnostics.length], name).toEqual([2, false, 1]);
      expect(error.diagnostics[0], name).toMatchObject({
        code: 'BIND-101',
        severity: 'error',
        file: 'admin/src/home/app.tsx',
        line: 4,
        column: 39,
        message: 'TypeScript declares "label", but Rust has no such field (Rust fields: ["count"])',
        ts: { file: 'admin/src/home/app.tsx', line: 4, col: 39 },
        rust: { file: 'src/main.rs', line: 20, col: 8 },
      });
      const warn = await run(`${head(' WARN', BIND_201)}\n`);
      expect([warn.exit, warn.ok, warn.diagnostics.map((d) => `${d.severity} ${d.code} ${d.file}:${d.line}`)], name).toEqual([0, true, ['note BIND-201 src/main.rs:22']]);
      const quiet = await run(`${head(' INFO', QUIET[0][1])}\n`);
      expect([quiet.exit, quiet.ok, quiet.diagnostics], name).toEqual([0, true, []]);
    }
  });

  // D60: the recognizer is linear. Each line is 10,000 characters shaped
  // against one part of the head; fifty of them are a 500,000-character log.
  const line10k = (head: string, unit: string, tail: string) => {
    const n = Math.floor((10_000 - head.length - tail.length) / unit.length);
    const text = head + unit.repeat(n) + tail;
    return text + 'z'.repeat(10_000 - text.length);
  };
  const ADVERSARIAL: Array<[string, string]> = [
    ['levels, repeated', line10k('', 'INFO ', 'x')],
    ['near levels, glued', line10k('', 'INFOx ', 'WARN y')],
    ['timer words with no level', line10k('', '00:43:52 ', 'x')],
    ['timer words, then a level', line10k('', '00:43:52 ', ' WARN a: BIND-201 route / props a: m')],
    ['one timer word of digits, then a level', line10k('', '0', 'x WARN a: m')],
    ['spaces after the level', line10k('WARN', ' ', 'x')],
    ['labels, repeated', line10k('WARN ', 'a: ', 'BIND-201 route / props a: m')],
    ['one label of colons that never ends in one', line10k('WARN ', 'a:', 'x y')],
    ['spans that open and never close', line10k('WARN ', 'a{', ' x')],
    ['spans that open, one close at the end', line10k('WARN ', 'a{ ', '}: x')],
    ['spans, repeated', line10k('WARN ', 'a{b=c}:', ' t: BIND-201 route / props a: m')],
    ['spans whose close is no label end, repeated', line10k('WARN ', 'a{b}:c ', 'x')],
    ['thread ids, repeated', line10k('WARN ', 'ThreadId(1) ', 'x')],
    ['plain words before a props form, repeated', line10k('WARN ', 'w BIND-201 route ', 'x')],
    ['load heads before a level, repeated', line10k('', 'route a: ', 'INFO x')],
    ['codes before a level, repeated', line10k('', 'xBIND-101 ', 'INFO x')],
    ['fields after a tracing message, repeated', line10k('WARN t: BIND-201 route / props a: m', ' code="BIND-201" a="b', '')],
  ];
  it.each(ADVERSARIAL)('%s: a 10,000-character line parses in linear time', (_name, line) => {
    expect(line).toHaveLength(10_000);
    const ctx = context();
    const log = `${line}\n`.repeat(50);
    const t0 = performance.now();
    parseServerLog(log, ctx);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

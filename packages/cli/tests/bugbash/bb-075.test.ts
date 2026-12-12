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
  ['a load line', 'ERROR', LOAD, { layer: 'bind', code: 'LOAD-102', severity: 'error', route: '/about', message: 'bad signature' }],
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
      // verify full reads stdout. On stderr, a WARN or ERROR line in one of these
      // shapes was read before there was a recognizer, and is never dropped: it
      // is read by its level. Only a line that starts as tracing's default
      // settings write it (one word, the level, the target; so too a span with
      // no fields, or a file after the target) is left to the stdout pass, as
      // it always was (bb-042.test.ts).
      expect(parseServerOutput(`${line}\n`, '', ctx), name).toEqual(want);
      expect(parseServerOutput('', `${line}\n`, ctx), name).toEqual(/^\S+\s+[A-Z]+\s+[\w:]+:\s/.test(line) ? [] : want);
      expect(parseServerOutput('', `${DEFAULT(level, message)}\n`, ctx), name).toEqual([]);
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

  // The review of the first fix: a level word is the head's only where a head
  // can stand. Any other line is no tracing line, and is read as it was.
  const PROPS = 'BIND-101 route / props label: msg; TypeScript app.tsx:4:39; Rust src/main.rs:20:8';
  it('a level word inside a line is not a head: the line is the refusal it was, an error', () => {
    const ctx = context();
    const manifest = [{ layer: 'bind', code: 'MANIFEST-101', severity: 'error', message: 'bad manifest' }];
    const lines = [
      'Error: failed with INFO while reading: MANIFEST-101 bad manifest',
      'Error: LOG_LEVEL is DEBUG ; admin/dist/manifest.json: MANIFEST-101 bad manifest',
      // A capitalized word of three letters is no month or day name: no timer stands before these level words.
      'Got INFO from server: MANIFEST-101 bad manifest',
      'App INFO started; MANIFEST-101 bad manifest',
      'The DEBUG build failed to start; MANIFEST-101 bad manifest',
      'Run 12 INFO from server: MANIFEST-101 bad manifest',
    ];
    for (const line of lines) {
      expect(parseServerLog(`${line}\n`, ctx), line).toMatchObject(manifest);
      expect(parseServerOutput('', `${line}\n`, ctx), line).toMatchObject(manifest);
    }
    const props = [{ code: 'BIND-101', severity: 'error', route: '/', prop_path: 'label', message: 'msg', line: 4, column: 39 }];
    // A level word after other words; env_logger's default line, where the level is inside brackets with the time.
    for (const line of [`server at WARN level: ${PROPS}`, `[2026-12-10T04:00:00Z ERROR app] ${PROPS}`, `[2026-12-10T04:00:00Z WARN app] ${PROPS}`]) {
      expect(parseServerLog(`${line}\n`, ctx), line).toMatchObject(props);
      expect(parseServerOutput('', `${line}\n`, ctx), line).toMatchObject(props);
      expect(parseServerLog(`${line}\n`, ctx), line).toEqual(parseServerLog(`${PROPS}\n`, ctx));
    }
  });

  it('a timer\'s month, day and zone names are still a timer\'s words', () => {
    const ctx = context();
    const want = parseServerLog(`${DEFAULT('ERROR', CODED)}\n`, ctx);
    for (const timer of ['Fri Dec 11 00:43:52.835 2026', 'Mon 07 Sep 2026 00:43:52 GMT', 'Dec 11 12:43:52 AM', 'Sat May 02 00:43:52 UTC']) {
      expect(parseServerLog(`${timer} ERROR ${TARGET}: ${CODED}\n`, ctx), timer).toEqual(want);
      expect(parseServerLog(`${timer} ERROR ${CODED}\n`, ctx), timer).toEqual(want);
      expect(parseServerLog(`${timer}  INFO ${CODED}\n`, ctx), timer).toEqual([]);
    }
  });

  it('a load line inside a tracing head keeps its route, whatever the head', () => {
    const ctx = context();
    const load = 'route /about: IR file about.ir: LOAD-102 bad signature';
    const want = [{ layer: 'bind', code: 'LOAD-102', severity: 'error', route: '/about', message: 'bad signature' }];
    const lines = [
      `ERROR forma_server::ir: ${load}`,
      `2026-12-11T00:43:52Z ERROR ${load}`,
      `2026-12-11 00:43:52 ERROR forma_server::ir: ${load}`,
      `${RFC} ERROR ThreadId(01) forma_server::ir: ${load}`,
      `${RFC} ERROR tokio-runtime-worker ${load}`,
      `${RFC} ERROR my worker ${load}`,
      `${RFC} ERROR request{method=GET uri=/about}: ${load}`,
      `app-1  | ${RFC} ERROR ${load}`,
      `app-1  | ERROR forma_server::ir: ${load}`,
      DEFAULT('ERROR', load),
      DEFAULT('ERROR', `${load} code="LOAD-102" route=/about`),
    ];
    for (const line of lines) {
      expect(parseServerLog(`${line}\n`, ctx), line).toMatchObject(want);
      expect(parseServerLog(`${line}\n`, ctx), line).toHaveLength(1);
      expect(parseServerOutput(`${line}\n`, '', ctx), line).toMatchObject(want);
    }
    // On stderr a line that is not the default head's is read there, with the route the bare line has.
    expect(parseServerOutput('', `ERROR forma_server::ir: ${load}\n`, ctx)).toMatchObject(want);
    expect(parseServerOutput('', `2026-12-11T00:43:52Z ERROR ${load}\n`, ctx)).toMatchObject(want);
    // By its level, as every tracing line: a WARN line is a warning, an INFO line nothing.
    expect(parseServerLog(` WARN forma_server::ir: ${load}\n`, ctx)).toMatchObject([{ code: 'LOAD-102', severity: 'warning', route: '/about' }]);
    expect(parseServerLog(` INFO forma_server::ir: ${load}\n`, ctx)).toEqual([]);
    // A load form the message only quotes is not the line's own: the code, and no route.
    const quoted = parseServerLog(`${DEFAULT('ERROR', `while starting: ${load}`)}\n`, ctx);
    expect(quoted).toMatchObject([{ code: 'LOAD-102', severity: 'error', message: 'bad signature' }]);
    expect(quoted[0].route).toBeUndefined();
  });

  it('verify full never drops a WARN or ERROR line on stderr that is not the default head\'s', () => {
    const ctx = context();
    const manifest = [{ layer: 'bind', code: 'MANIFEST-101', severity: 'error' }];
    for (const line of ['ERROR admin/dist/manifest.json: MANIFEST-101 bad manifest', 'ERROR MANIFEST-101 bad manifest', "thread 'main' panicked at src/main.rs:5:5: ERROR MANIFEST-101 bad manifest"]) {
      expect(parseServerOutput('', `${line}\n`, ctx), line).toMatchObject(manifest);
      expect(parseServerLog(`${line}\n`, ctx), line).toEqual(parseServerOutput('', `${line}\n`, ctx));
    }
    expect(parseServerOutput('', `ERROR ${PROPS}\n`, ctx)).toEqual(parseServerOutput('', `${PROPS}\n`, ctx));
    // By its level: a WARN line is a warning, an INFO line nothing.
    expect(parseServerOutput('', ' WARN src/head.rs:9: HEAD-102 title is not text\n', ctx)).toMatchObject([{ code: 'HEAD-102', severity: 'warning' }]);
    expect(parseServerOutput('', ` INFO src/pages.rs:9: ${PROPS}\n`, ctx)).toEqual([]);
  });

  it('a thread name of more than one word is read when a head part or the props form follows it', () => {
    const ctx = context();
    const want = parseServerLog(`${DEFAULT('ERROR', PROPS)}\n`, ctx);
    expect(want).toMatchObject([{ code: 'BIND-101', severity: 'error', route: '/', prop_path: 'label', message: 'msg', file: path.join(ctx.root, 'admin', 'src', 'home', 'app.tsx'), line: 4 }]);
    const lines = [
      `2026-12-11T00:43:52Z ERROR my worker ${TARGET}: ${PROPS}`,
      `2026-12-11T00:43:52Z ERROR my own worker ThreadId(07) ${TARGET}: ${PROPS}`,
      `ERROR my worker request{method=GET uri=/}: ${PROPS}`,
      `2026-12-11T00:43:52Z ERROR my worker ${PROPS}`,
    ];
    for (const line of lines) {
      expect(parseServerLog(`${line}\n`, ctx), line).toEqual(want);
      expect(parseServerLog(`app-1  | ${line}\n`, ctx), line).toEqual(want);
    }
    // Words that no head part follows are the message.
    expect(parseServerLog(`${RFC} ERROR my worker saw HEAD-102 title is not text\n`, ctx)).toMatchObject([{ code: 'HEAD-102', severity: 'error', message: 'title is not text' }]);
  });

  it('the head is known as before behind any prefix when its timer is the default one, and with any one word for a timer', () => {
    const ctx = context();
    const quiet = QUIET[0][1];
    // containerd's line prefix ends in no `|`, `:` or `]`; a timer of one's own may print any one word.
    for (const start of ['2026-12-10T04:00:00.000000000Z stderr F 2026-12-10T04:00:00.123Z', '[04:00:00]', 'up-3s']) {
      expect(parseServerLog(`${start}  INFO ${TARGET}: ${quiet}\n`, ctx), start).toEqual([]);
      expect(parseServerLog(`${start}  WARN ${TARGET}: ${BIND_201}\n`, ctx), start).toEqual(parseServerLog(`${DEFAULT(' WARN', BIND_201)}\n`, ctx));
      expect(parseServerOutput('', `${start} ERROR ${TARGET}: ${RENDER}\n`, ctx), start).toEqual([]);
    }
    // docker compose logs -t: the capture's own time stands before tracing's.
    expect(parseServerLog(`app-1  | 2026-12-10T04:00:00.000000000Z ${RFC}  INFO ${quiet}\n`, ctx)).toEqual([]);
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
    ['plain words after the level, repeated', line10k('WARN ', 'w ', 'a: BIND-201 route / props a: m')],
    ['plain words after the level, no head part', line10k('WARN ', 'w ', 'x')],
    ['timer words before a level that is no head', line10k('x ', '00:43:52 ', ' WARN a b')],
    ['load heads before a level, repeated', line10k('', 'route a: ', 'INFO x')],
    ['codes before a level, repeated', line10k('', 'xBIND-101 ', 'INFO x')],
    ['fields after a tracing message, repeated', line10k('WARN t: BIND-201 route / props a: m', ' code="BIND-201" a="b', '')],
  ];
  it.each(ADVERSARIAL)('%s: a 10,000-character line parses in linear time', (_name, line) => {
    expect(line).toHaveLength(10_000);
    const ctx = context();
    const log = `${line}\n`.repeat(50);
    // The fastest of up to three runs: a busy CI runner's pause in one of them is not the recognizer's.
    let best = Infinity;
    for (let k = 0; k < 3 && best >= 500; k++) {
      const t0 = performance.now();
      parseServerLog(log, ctx);
      best = Math.min(best, performance.now() - t0);
    }
    expect(best).toBeLessThan(500);
  });
});

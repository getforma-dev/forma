// BB-042 (bug bash round 2, RS.3): a BIND line behind a capture prefix
// (docker compose's `app-1  | `, journald's `Dec 10 04:00:00 host app[123]: `,
// a wrapper's `Error: `) is found as the bare line is. The Display form was
// matched only at the start of a line, and the fallback for coded lines in no
// fixed form listed LOAD, RENDER, MANIFEST, HEAD and FRAME but not BIND, so
// the line gave nothing: `forma check --log` said "no findings", exit 0.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { cutCapturePrefix, parseCodedLine, parseServerLog, parseServerOutput, type ResolveContext } from '../../src/core/bind-parse.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';
import * as C from '../verify-corpus.js';

function context(): ResolveContext {
  const root = makeCheckApp(tempDir());
  return { manifest: null, config: readBuildConfig(findProject(root)), root };
}

/** What wraps a line of the server's output in a captured log. */
const PREFIXES: Array<[string, string]> = [
  ['docker compose', 'app-1  | '],
  ['journald', 'Dec 10 04:00:00 host app[123]: '],
  ['an Error: wrapper', 'Error: '],
];

describe('check --log: a BIND line behind a capture prefix (BB-042)', () => {
  it.each(PREFIXES)('%s: the prefixed BIND-101 line gives the bare line\'s finding, with both locations', (_name, prefix) => {
    const ctx = context();
    const bare = parseServerLog(`${C.BIND_101_LABEL}\n`, ctx);
    expect(bare).toHaveLength(1);
    expect(bare[0]).toMatchObject({ code: 'BIND-101', severity: 'error', route: '/', prop_path: 'label', line: 4, column: 39 });
    expect(bare[0].ts).not.toBeNull();
    expect(bare[0].rust).not.toBeNull();
    expect(parseServerLog(`${prefix}${C.BIND_101_LABEL}\n`, ctx)).toEqual(bare);
  });

  it('a BIND line outside the Display form (a space in the props path) is a finding with its code', () => {
    const found = parseServerLog('BIND-101 route / props a b: x\n', context());
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ layer: 'bind', code: 'BIND-101', severity: 'error', message: 'route / props a b: x' });
  });

  it.each(PREFIXES)('%s: a prefixed tracing WARN line with BIND-201 is a warning, as the bare line is', (_name, prefix) => {
    const ctx = context();
    const bare = parseServerLog(`${C.BIND_201_STDOUT}\n`, ctx);
    expect(bare).toHaveLength(1);
    expect(bare[0]).toMatchObject({ code: 'BIND-201', severity: 'warning', prop_path: 'extra' });
    expect(parseServerLog(`${prefix}${C.BIND_201_STDOUT}\n`, ctx)).toEqual(bare);
  });
});

// The class (the triage's audit): every anchored pattern of the parser. One
// cut (cutCapturePrefix) runs before all of them, and the coded fallback
// knows every family.
describe('capture prefixes, every family: the rest of the class (BB-042)', () => {
  const TS = '2026-12-10T04:00:00.000000Z';
  const MANIFEST = '  Error: admin/dist/manifest.json: MANIFEST-101 unsupported manifest schema 1; reader requires schema 2';
  /** A line of each family and form, with what its bare finding must hold. */
  const LINES: Array<[string, string, Record<string, unknown>]> = [
    ['a RENDER props line', 'RENDER-404 route / props label: missing', { code: 'RENDER-404', layer: 'serve', route: '/', prop_path: 'label', message: 'missing' }],
    ['a LOAD line', C.LOAD_102_STDERR, { code: 'LOAD-102', layer: 'bind', route: '/about', message: 'IR file about.87b21233.ir: bad signature: expected FMIR v3 signature' }],
    ['a tracing ERROR line with a RENDER code', C.RENDER_404_STDOUT, { code: 'RENDER-404', severity: 'error', route: '/', prop_path: 'count' }],
    ['a tracing ERROR line with a code in no fixed form', `${TS} ERROR app: HEAD-102 title is not text`, { code: 'HEAD-102', severity: 'error', message: 'title is not text' }],
    ['a MANIFEST line', MANIFEST, { code: 'MANIFEST-101', layer: 'bind' }],
    ['a FRAME line', 'FRAME-104 frame length 9 is past the body', { code: 'FRAME-104', layer: 'bind' }],
    ['a HEAD line', 'HEAD-101 duplicate title', { code: 'HEAD-101', layer: 'serve' }],
    ['a BIND-102 line', C.BIND_102_TYPE, { code: 'BIND-102', route: '/', prop_path: 'count' }],
  ];

  for (const [name, line, want] of LINES) {
    it(`${name} gives the same finding bare and behind every prefix`, () => {
      const ctx = context();
      const bare = parseServerLog(`${line}\n`, ctx);
      expect(bare).toHaveLength(1);
      expect(bare[0]).toMatchObject(want);
      for (const [prefixName, prefix] of PREFIXES) expect(parseServerLog(`${prefix}${line}\n`, ctx), prefixName).toEqual(bare);
      // The same line twice, bare and prefixed, is one finding.
      expect(parseServerLog(`${line}\n${PREFIXES[0][1]}${line}\n${PREFIXES[1][1]}${line}\n`, ctx)).toEqual(bare);
    });
  }

  it('a prefixed tracing INFO line that names a code is never a finding, as the bare line is not', () => {
    const ctx = context();
    const info = [
      `${TS}  INFO forma_server::ir: LOAD-101 was seen on an earlier run route=/`,
      `${TS} DEBUG app: RENDER-404 route / props count: retried`,
      `${TS} TRACE app: BIND-101 route / props label: checked`,
      ...C.SERVER_INFO_STDOUT.split('\n'),
    ];
    for (const line of info) {
      expect(parseServerLog(`${line}\n`, ctx), line).toEqual([]);
      for (const [, prefix] of PREFIXES) expect(parseServerLog(`${prefix}${line}\n`, ctx), prefix + line).toEqual([]);
    }
  });

  it('a BIND code in no fixed form is a finding of layer bind: an error, or a warning for BIND-2xx on either stream (D45)', () => {
    expect(parseCodedLine('startup refused: BIND-102 count is not a number', 'error')).toMatchObject({ layer: 'bind', code: 'BIND-102', severity: 'error', message: 'count is not a number' });
    expect(parseCodedLine('note: BIND-201 extra field ignored', 'error')).toMatchObject({ layer: 'bind', code: 'BIND-201', severity: 'warning' });
    const ctx = context();
    expect(parseServerLog(`app-1  | ${TS}  WARN app: an extra field (BIND-201 says so): BIND-201 extra\n`, ctx)).toMatchObject([{ code: 'BIND-201', severity: 'warning' }]);
    // A code glued to a word is no code.
    expect(parseServerLog('XBIND-101 route / props a: m\nBIND-1011 x\n', ctx)).toEqual([]);
  });

  it('verify full\'s two streams read a prefixed line the same way', () => {
    const ctx = context();
    const bare = parseServerOutput('', `${C.BIND_101_LABEL}\n`, ctx);
    expect(parseServerOutput('', `Error: ${C.BIND_101_LABEL}\n`, ctx)).toEqual(bare);
    expect(parseServerOutput(`app-1  | ${C.BIND_201_STDOUT}\n`, '', ctx)).toEqual(parseServerOutput(`${C.BIND_201_STDOUT}\n`, '', ctx));
  });

  it('cuts at the leftmost fixed form, and leaves a line that starts with one, or holds none, as it is', () => {
    const props = 'BIND-101 route / props a: m';
    const tracing = `${TS}  WARN app::pages: ${props}`;
    const load = 'route /: IR file home.ir: LOAD-101 bad magic';
    for (const line of [props, tracing, load, 'FORMA_LISTENING http://127.0.0.1:3000', '', 'Error: admin/dist/manifest.json: MANIFEST-101 x']) {
      expect(cutCapturePrefix(line), line).toBe(line);
    }
    expect(cutCapturePrefix(`app-1  | ${props}`)).toBe(props);
    expect(cutCapturePrefix(`host app[123]:${props}`)).toBe(props);
    expect(cutCapturePrefix(`app-1  | ${tracing}`)).toBe(tracing);
    expect(cutCapturePrefix(`app-1  | ${load}`)).toBe(load);
    // docker compose logs -t puts its own time first: no level follows it, so the props form is the first.
    expect(cutCapturePrefix(`app-1  | 2026-12-10T04:00:00.000000000Z ${props}`)).toBe(props);
    expect(cutCapturePrefix(`app-1  | 2026-12-10T04:00:00.000000000Z ${tracing}`)).toBe(tracing);
    // A tracing line that quotes a props line stays a tracing line; a props line that quotes a time stays a props line.
    expect(cutCapturePrefix(`app-1  | ${TS} ERROR app: saw ${props}`)).toBe(`${TS} ERROR app: saw ${props}`);
    expect(cutCapturePrefix(`${props} at ${TS} ERROR app: x`)).toBe(`${props} at ${TS} ERROR app: x`);
    // Not at a word start: no cut.
    expect(cutCapturePrefix(`xBIND-101 route / props a: m`)).toBe('xBIND-101 route / props a: m');
    expect(cutCapturePrefix(`x-route /: IR file a: LOAD-101 m`)).toBe('x-route /: IR file a: LOAD-101 m');
  });

  it('forma check --log gives the prefixed line\'s finding with its file and both locations, exit 2', async () => {
    const root = makeCheckApp(tempDir());
    writeFileSync(path.join(root, 'server.log'), `${C.SERVER_INFO_STDOUT.split('\n').map((l) => `app-1  | ${l}`).join('\n')}\napp-1  | ${C.BIND_101_LABEL}\n`);
    const result = await checkCommand.run({ log: 'server.log', noTypes: true }, { cwd: root, cliVersion: ownVersion() });
    expect([result.exit, result.data.total]).toEqual([2, 1]);
    expect(result.data.diagnostics[0]).toMatchObject({
      layer: 'log',
      code: 'BIND-101',
      severity: 'error',
      file: 'admin/src/home/app.tsx',
      line: 4,
      column: 39,
      ts: { file: 'admin/src/home/app.tsx', line: 4, col: 39 },
      rust: { file: 'src/main.rs', line: 20, col: 8 },
    });
  });

  // D60: every log pattern stays linear. Each line is 10,000 characters shaped
  // against one of the new patterns; fifty of them are a 500,000-character log.
  const line10k = (head: string, unit: string, tail: string) => {
    const n = Math.floor((10_000 - head.length - tail.length) / unit.length);
    const text = head + unit.repeat(n) + tail;
    return text + 'z'.repeat(10_000 - text.length);
  };
  const ADVERSARIAL: Array<[string, string]> = [
    ['props head: near misses, glued', line10k('', 'BIND-101 route', ' x')],
    ['props head: near misses, spaced', line10k('x', ' BIND-101 rout', '')],
    ['load head: a route word with no IR file, repeated', line10k('', 'route a: ', 'x')],
    ['load head: route after route', line10k('x ', 'route ', '')],
    ['load head: one route of colons', line10k('p | route ', 'a:', ' IR file')],
    ['tracing head: dates with no level', line10k('', '2026-12-10T ', 'x')],
    ['tracing head: one word of dates', line10k('p | ', '2026-12-10T', ' x')],
    ['tracing head: a long run of spaces before no level', line10k('p | 2026-12-10T0Z', ' ', 'INFOx')],
    ['tracing head: a target of colons that never ends in one', line10k('p | 2026-12-10T0Z INFO ', 'a:', 'x y')],
    ['tracing head: a date and a level, repeated', line10k('', '2026-12-10T0Z INFO ', 'x')],
    ['tracing head: whole heads, repeated', line10k('p | ', '2026-12-10T0Z WARN a: ', 'x')],
    ['coded: many BIND codes, then a U+2028', line10k('', ' BIND-101', '\u2028y')],
    ['prefix, then the props form with TypeScript parts', line10k('app-1  | BIND-101 route / props a: m', '; TypeScript a:1:1', ' ')],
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

// The review's regression (PR #259): the cut ran before the tracing patterns
// and knew a tracing line only by an RFC 3339 time. tracing-subscriber's other
// timers (uptime(), a time-of-day format, set in the app's own src/main.rs)
// print no date, so a bare tracing line of theirs was cut at the props or load
// form inside its message and lost its level: verify full dropped the finding
// main gave, and check --log made a BIND-201 warning an error. A line that
// already is a tracing line is never cut.
describe('a bare tracing line whose timer is not RFC 3339 parses as it does without the cut (BB-042)', () => {
  const RFC = '2026-12-10T04:00:00.000000Z';
  /** tracing-subscriber timers that print no RFC 3339 time, as the line starts (trimmed by the parser). */
  const TIMERS: Array<[string, string]> = [
    ['uptime()', '   0.123456s'],
    ['a time of day', '04:00:00.123'],
    ['a short uptime', '0.5s'],
    ['a local time with a zone', '04:00:00.123+01:00'],
  ];
  const RENDER = 'ERROR minimal: RENDER-404 route /x props a.b: missing; TypeScript app.tsx:4:39; Rust src/main.rs:20:8 code="RENDER-404" route=/x';
  const BIND_WARN = ' WARN forma_server: BIND-201 route / props extra: extra Rust field is ignored and never encoded; Rust src/main.rs:22:5 code="BIND-201" route=/ path=extra';
  const LOAD = 'ERROR forma_server::ir: route /about: IR file about.87b21233.ir: LOAD-102 bad signature';
  const CODED = 'ERROR app: HEAD-102 title is not text';
  const QUIET = [
    ' INFO forma_server: startup replay: BIND-101 route / props label: msg; TypeScript app.tsx:4:39; Rust src/main.rs:20:8',
    'DEBUG app: RENDER-404 route / props count: retried',
    'TRACE forma_server::ir: route /about: IR file about.87b21233.ir: LOAD-102 seen before',
  ];

  it.each(TIMERS)('%s: verify\'s server parser reads a tracing ERROR and a tracing WARN line on stdout', (_name, timer) => {
    const ctx = context();
    const render = parseServerOutput(`${timer} ${RENDER}\n`, '', ctx);
    expect(render).toHaveLength(1);
    expect(render[0]).toMatchObject({ layer: 'serve', code: 'RENDER-404', severity: 'error', route: '/x', prop_path: 'a.b', message: 'missing', line: 4, column: 39 });
    expect(render[0].rust).toMatchObject({ line: 20, col: 8 });
    const warn = parseServerOutput(`${timer} ${BIND_WARN}\n`, '', ctx);
    expect(warn).toHaveLength(1);
    expect(warn[0]).toMatchObject({ layer: 'bind', code: 'BIND-201', severity: 'warning', route: '/', prop_path: 'extra' });
    expect(warn[0].rust).toMatchObject({ line: 22, col: 5 });
    // The same findings as the line with tracing's default timer gives.
    expect(render).toEqual(parseServerOutput(`${RFC} ${RENDER}\n`, '', ctx));
    expect(warn).toEqual(parseServerOutput(`${RFC} ${BIND_WARN}\n`, '', ctx));
  });

  it.each(TIMERS)('%s: tracing produces the same findings on stderr and stdout, including when both capture it', (_name, timer) => {
    const ctx = context();
    for (const rest of [RENDER, BIND_WARN, LOAD, CODED, ...QUIET]) {
      const line = `${timer} ${rest}\n`;
      const expected = parseServerOutput(line, '', ctx);
      expect(parseServerOutput('', line, ctx), rest).toEqual(expected);
      expect(parseServerOutput(line, line, ctx), rest).toEqual(expected);
    }
  });

  it.each(TIMERS)('%s: check --log\'s parser gives the findings the default timer\'s line gives', (_name, timer) => {
    const ctx = context();
    for (const rest of [RENDER, BIND_WARN, LOAD, CODED]) {
      const found = parseServerLog(`${timer} ${rest}\n`, ctx);
      expect(found, rest).toHaveLength(1);
      expect(found, rest).toEqual(parseServerLog(`${RFC} ${rest}\n`, ctx));
      expect(found, rest).toEqual(parseServerOutput(`${timer} ${rest}\n`, '', ctx));
    }
    expect(parseServerLog(`${timer} ${BIND_WARN}\n`, ctx)[0].severity).toBe('warning');
    // A load form inside a tracing message is a coded line of the stdout pass, with no route of its own.
    expect(parseServerLog(`${timer} ${LOAD}\n`, ctx)[0]).toMatchObject({ code: 'LOAD-102', severity: 'error', message: 'bad signature' });
  });

  it.each(TIMERS)('%s: a tracing INFO, DEBUG or TRACE line that quotes a props or load form is no finding, at either door', (_name, timer) => {
    const ctx = context();
    for (const rest of QUIET) {
      expect(parseServerLog(`${timer} ${rest}\n`, ctx), rest).toEqual([]);
      expect(parseServerOutput(`${timer} ${rest}\n`, `${timer} ${rest}\n`, ctx), rest).toEqual([]);
    }
  });

  it('the cut leaves every bare tracing line as it is, whatever its timer', () => {
    for (const [, timer] of TIMERS) {
      for (const rest of [RENDER, BIND_WARN, LOAD, CODED, ...QUIET]) {
        const line = `${timer} ${rest}`.trim();
        expect(cutCapturePrefix(line), line).toBe(line);
      }
    }
  });

  it('forma check --log: a bare uptime() WARN line with BIND-201 is a note, exit 0; the ERROR line is an error, exit 2; the INFO line is nothing', async () => {
    const run = async (log: string) => {
      const root = makeCheckApp(tempDir());
      writeFileSync(path.join(root, 'server.log'), log);
      const result = await checkCommand.run({ log: 'server.log', noTypes: true }, { cwd: root, cliVersion: ownVersion() });
      return [result.exit, result.data.ok, result.data.diagnostics.map((d) => `${d.severity} ${d.code}`)];
    };
    expect(await run(`   0.123456s ${BIND_WARN}\n`)).toEqual([0, true, ['note BIND-201']]);
    expect(await run(`   0.123456s ${RENDER}\n`)).toEqual([2, false, ['error RENDER-404']]);
    expect(await run(`0.5s ${QUIET[0]}\n`)).toEqual([0, true, []]);
  });

  it('a 10,000-character line that starts as a tracing line parses in linear time', () => {
    const ctx = context();
    for (const head of ['0.1s ERROR a: ', '0.1s  INFO a: ']) {
      const line = (head + 'BIND-101 route '.repeat(700)).slice(0, 10_000);
      const t0 = performance.now();
      parseServerLog(`${line}\n`.repeat(50), ctx);
      expect(performance.now() - t0, head).toBeLessThan(500);
    }
  });
});

// The review's second item (PR #259, D45): BIND-2xx is a warning whatever
// stream it came on, in the props form too. The stderr pass made every props
// line an error, so `BIND-201 route / props extra: ...` on stderr (or behind a
// capture prefix the cut removes) failed a check that the same code in any
// other form passes.
describe('a BIND-2xx finding is a warning on every stream and in every form (BB-042, D45)', () => {
  const TS = '2026-12-10T04:00:00.000000Z';
  const PROPS_201 = 'BIND-201 route / props extra: extra Rust field is ignored and never encoded; Rust src/main.rs:22:5';
  const FIELDS = ' code="BIND-201" route=/ path=extra';

  it('verify\'s server parser: the props form on stderr is a warning, and the same finding as the tracing WARN line on stdout', () => {
    const ctx = context();
    const onStderr = parseServerOutput('', `${PROPS_201}\n`, ctx);
    expect(onStderr).toHaveLength(1);
    expect(onStderr[0]).toMatchObject({ layer: 'bind', code: 'BIND-201', severity: 'warning', route: '/', prop_path: 'extra' });
    expect(onStderr[0].rust).toMatchObject({ line: 22, col: 5 });
    expect(onStderr).toEqual(parseServerOutput(`${C.BIND_201_STDOUT}\n`, '', ctx));
    // One finding when both streams carry it.
    expect(parseServerOutput(`${C.BIND_201_STDOUT}\n`, `${PROPS_201}\n`, ctx)).toEqual(onStderr);
  });

  it('check --log\'s parser: bare, behind every prefix, and behind a prefix with a timer that is not RFC 3339', () => {
    const ctx = context();
    const bare = parseServerLog(`${PROPS_201}\n`, ctx);
    expect(bare).toMatchObject([{ code: 'BIND-201', severity: 'warning' }]);
    for (const [name, prefix] of PREFIXES) expect(parseServerLog(`${prefix}${PROPS_201}\n`, ctx), name).toEqual(bare);
    for (const timer of ['   0.123456s', '04:00:00.123']) {
      const found = parseServerLog(`app-1  | ${timer}  WARN forma_server: ${PROPS_201}${FIELDS}\n`, ctx);
      expect(found, timer).toMatchObject([{ code: 'BIND-201', severity: 'warning', route: '/', prop_path: 'extra' }]);
    }
  });

  it('a tracing ERROR line cannot make BIND-2xx an error either, in the props form or outside it', () => {
    const ctx = context();
    expect(parseServerOutput(`${TS} ERROR app: ${PROPS_201}${FIELDS}\n`, '', ctx)).toMatchObject([{ code: 'BIND-201', severity: 'warning' }]);
    expect(parseServerOutput(`${TS} ERROR app: BIND-202 route / props a b: extra\n`, '', ctx)).toMatchObject([{ code: 'BIND-202', severity: 'warning' }]);
    expect(parseServerOutput('', 'BIND-201 route / props a b: extra\n', ctx)).toMatchObject([{ code: 'BIND-201', severity: 'warning' }]);
  });

  it('every other props code keeps its stream\'s severity', () => {
    const ctx = context();
    expect(parseServerOutput('', `${C.BIND_101_LABEL}\n${C.BIND_102_TYPE}\n`, ctx).map((d) => `${d.severity} ${d.code}`)).toEqual(['error BIND-101', 'error BIND-102']);
    expect(parseServerOutput('', 'RENDER-204 route / props a: m\nBIND-020 route / props a: m\nBIND-301 route / props a: m\n', ctx).map((d) => `${d.severity} ${d.code}`)).toEqual([
      'error RENDER-204',
      'error BIND-020',
      'error BIND-301',
    ]);
    expect(parseServerOutput(`${TS}  WARN app: RENDER-404 route / props a: m\n`, '', ctx)).toMatchObject([{ code: 'RENDER-404', severity: 'warning' }]);
    expect(parseServerOutput(`${C.RENDER_404_STDOUT}\n`, '', ctx)).toMatchObject([{ code: 'RENDER-404', severity: 'error' }]);
  });

  it('forma check --log: the props form of BIND-201 is a note, exit 0, bare and behind a prefix; with a BIND-101 the check still fails', async () => {
    const run = async (log: string) => {
      const root = makeCheckApp(tempDir());
      writeFileSync(path.join(root, 'server.log'), log);
      const result = await checkCommand.run({ log: 'server.log', noTypes: true }, { cwd: root, cliVersion: ownVersion() });
      return [result.exit, result.data.ok, result.data.diagnostics.map((d) => `${d.severity} ${d.code}`)];
    };
    expect(await run(`${PROPS_201}\n`)).toEqual([0, true, ['note BIND-201']]);
    expect(await run(`app-1  |    0.123456s  WARN forma_server: ${PROPS_201}${FIELDS}\n`)).toEqual([0, true, ['note BIND-201']]);
    expect(await run(`${PROPS_201}\n${C.BIND_101_LABEL}\n`)).toEqual([2, false, ['note BIND-201', 'error BIND-101']]);
  });
});

// The review's nit (PR #259), a change from main: a coded line in no fixed
// form that quotes a props, load or tracing form later was cut at the quote
// and gave the quoted code (or nothing) in place of its own. Text that names
// a server code is no capture prefix.
describe('a coded line in no fixed form keeps its own code when it quotes a fixed form later (BB-042)', () => {
  const TS = '2026-12-10T04:00:00.000000Z';
  /** A line, the code it must give, and the layer. */
  const LINES: Array<[string, string, string]> = [
    ['MANIFEST-101 bad manifest (while handling BIND-101 route / props x: y)', 'MANIFEST-101', 'bind'],
    ['Error: admin/dist/manifest.json: MANIFEST-101 bad manifest; last finding was RENDER-404 route / props count: missing', 'MANIFEST-101', 'bind'],
    ['HEAD-101 duplicate title (seen after route /about: IR file about.ir: LOAD-102 bad signature)', 'HEAD-101', 'serve'],
    [`FRAME-104 frame length 9 is past the body, logged at ${TS} ERROR app: x`, 'FRAME-104', 'bind'],
    ['startup refused: BIND-102 count is not a number, then BIND-101 route / props label: msg', 'BIND-102', 'bind'],
  ];

  it.each(LINES)('%s', (line, code, layer) => {
    const ctx = context();
    expect(cutCapturePrefix(line)).toBe(line);
    for (const found of [parseServerLog(`${line}\n`, ctx), parseServerOutput('', `${line}\n`, ctx)]) {
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ code, layer, severity: 'error' });
      expect(found[0].route).toBeUndefined();
    }
    // Behind a capture prefix the line is the same coded line.
    for (const [name, prefix] of PREFIXES) expect(parseServerLog(`${prefix}${line}\n`, ctx), name).toEqual(parseServerLog(`${line}\n`, ctx));
  });

  it('a prefix that names no code is still cut, and a code glued to a word is no code', () => {
    const props = 'BIND-101 route / props a: m';
    expect(cutCapturePrefix(`app-1  | ${props}`)).toBe(props);
    expect(cutCapturePrefix(`pod/xMANIFEST-101 MANIFEST-1011 ${props}`)).toBe(props);
    expect(cutCapturePrefix(`MANIFEST-101: ${props}`)).toBe(`MANIFEST-101: ${props}`);
  });

  it('a 10,000-character line of codes before a props form parses in linear time', () => {
    const ctx = context();
    const line = ('MANIFEST-101 '.repeat(760) + 'BIND-101 route / props a: m').padEnd(10_000, 'z');
    const t0 = performance.now();
    parseServerLog(`${line}\n`.repeat(50), ctx);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

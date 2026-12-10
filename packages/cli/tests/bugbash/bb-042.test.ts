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

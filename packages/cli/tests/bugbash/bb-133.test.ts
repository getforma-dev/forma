// BB-133 (bug bash round 5, B.7): tracing-subscriber's .pretty() format writes
// an event's fields as `, name: value` after its message. The parser knew only
// ` name=value`, so a RENDER or BIND finding lost both locations and kept the
// fields in its message.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseServerLog, parseServerOutput, type ResolveContext } from '../../src/core/bind-parse.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

function context(): ResolveContext {
  const root = makeCheckApp(tempDir());
  return { manifest: null, config: readBuildConfig(findProject(root)), root };
}

const HEAD = '2026-12-11T00:43:52.835947Z';
const TARGET = 'forma_server::pages';
/** An event as .pretty() writes it: indented, then where it was logged, and a blank line. */
const pretty = (level: string, message: string) => `  ${HEAD} ${level} ${TARGET}: ${message}\n    at src/pages.rs:99 on main\n    in app::request with method: GET, uri: /\n\n`;
const plain = (level: string, message: string) => `${HEAD} ${level} ${TARGET}: ${message}\n`;

const RENDER = 'RENDER-402 route / props count: number must be finite; TypeScript app.tsx:3:20; Rust src/main.rs:21:5';
const EXTRA = 'BIND-201 route / props extra: extra Rust field is ignored and never encoded; Rust src/main.rs:22:5';
const TS_ONLY = 'BIND-101 route / props count: gone; TypeScript app.tsx:3:20';
const UNBOUND = 'BIND-110 route /about props <root>: SSR module about.ir has no verified handler';
/** The message, and its fields in .pretty()'s spelling. */
const EVENTS: Array<[string, string, string, string]> = [
  ['a RENDER error', 'ERROR', RENDER, ', code: "RENDER-402", route: "/"'],
  ['a BIND-201 warning', ' WARN', EXTRA, ', code: "BIND-201", route: /, path: extra'],
  ['a field whose value holds spaces and commas', 'ERROR', RENDER, ', note: one, two and three, route: /'],
  ['a field whose value is a place', 'ERROR', RENDER, ', at: "src/a.rs:1:2", route: /'],
  ['a TypeScript place alone', 'ERROR', TS_ONLY, ', route: /'],
  ['a dotted field', 'ERROR', RENDER, ', http.route: "/", error.code: "RENDER-402"'],
  ['no place', 'ERROR', UNBOUND, ', code: "BIND-110", route: /about'],
];

describe("an error ends at its last place, whichever way tracing's fields are written (BB-133)", () => {
  it.each(EVENTS)('%s: the finding is the one the default format gives', (_name, level, message, fields) => {
    const ctx = context();
    const want = parseServerLog(plain(level, message), ctx);
    expect(want).toHaveLength(1);
    expect(parseServerLog(pretty(level, message + fields), ctx)).toEqual(want);
    expect(parseServerOutput(pretty(level, message + fields), '', ctx)).toEqual(want);
  });

  it('both locations are read, and the message is the error alone', () => {
    const ctx = context();
    expect(parseServerLog(pretty('ERROR', `${RENDER}, code: "RENDER-402", route: "/"`), ctx)).toMatchObject([
      { code: 'RENDER-402', message: 'number must be finite', route: '/', file: path.join(ctx.root, 'admin', 'src', 'home', 'app.tsx'), line: 3, column: 20, rust: { line: 21, col: 5 } },
    ]);
  });

  it('a handler\'s own text before the error, and the error as a field', () => {
    const ctx = context();
    const want = parseServerLog(plain('ERROR', RENDER), ctx);
    for (const message of [`render failed: ${RENDER}, route: /`, `render failed, error: ${RENDER}, route: /`, `render failed, code: "RENDER-402", error: ${RENDER}, route: /`]) {
      expect(parseServerLog(pretty('ERROR', message), ctx), message).toEqual(want);
    }
  });

  it('an error that is a String, whose value is quoted, with or without a text before it', () => {
    const ctx = context();
    const named = 'BIND-101 route / props label: TypeScript declares "label", but Rust has no such field (Rust fields: ["count"]); TypeScript app.tsx:3:20; Rust src/main.rs:21:5';
    for (const error of [RENDER, `RENDER-402 /: ${RENDER}`, UNBOUND, named]) {
      const want = parseServerLog(plain('ERROR', error), ctx);
      expect(want).toHaveLength(1);
      const value = JSON.stringify(error);
      for (const message of [`render failed, error: ${value}, route: "/"`, `render failed, error: ${value}`, `error: ${value}, route: "/"`, `error: ${value}`, `route: "/", error: ${value}, http.status: 500`]) {
        expect(parseServerLog(pretty('ERROR', message), ctx), message).toEqual(want);
        expect(parseServerOutput(pretty('ERROR', message), '', ctx), message).toEqual(want);
      }
    }
  });

  it('a dotted field in the default format', () => {
    const ctx = context();
    expect(parseServerLog(plain('ERROR', `${RENDER} http.route=/`), ctx)).toEqual(parseServerLog(plain('ERROR', RENDER), ctx));
  });

  it('a field whose value holds spaces, in the default format', () => {
    const ctx = context();
    expect(parseServerLog(plain('ERROR', `${RENDER} note=one two and three`), ctx)).toEqual(parseServerLog(plain('ERROR', RENDER), ctx));
  });

  it("errors joined with ', ' are still one finding each", () => {
    const ctx = context();
    expect(parseServerLog(pretty('ERROR', `${TS_ONLY}, ${UNBOUND}`), ctx).map((d) => `${d.code} ${d.line}`)).toEqual(['BIND-101 3', 'BIND-110 0']);
  });

  const UNITS: Array<[string, string]> = [
    ['places', '; Rust a:1:1'],
    ['fields', ', name: a:1:1'],
    ['codes', ', code: "BIND-101"'],
    ['digits', ':1111111111'],
    ['heads', '; TypeScript '],
    ['dotted names', ', a.b.c'],
    ['quoted errors', ', error: "BIND-101 route / '],
  ];
  it.each(UNITS)('linear time (D60): %s', (_name, unit) => {
    const ctx = context();
    const log = plain('ERROR', `BIND-101 route / props x: y${unit.repeat(Math.floor(500_000 / unit.length))}`);
    let best = Infinity;
    for (let k = 0; k < 3 && best >= 2000; k++) {
      const t0 = performance.now();
      parseServerLog(log, ctx);
      best = Math.min(best, performance.now() - t0);
    }
    expect(best).toBeLessThan(2000);
  });
});

// BB-101 (bug bash round 4, B.3): a props failure at request time.
// forma-server's Display for RenderError (crates/forma-server/src/render.rs)
// writes `<code> <route>: ` before PropsError's own text, and RENDER-405
// `<code> <route>` then `; <PropsError>` for each bind error. The parser knew
// PropsError's text alone, so the finding lost its route and both locations.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cutCapturePrefix, parseServerLog, parseServerOutput, type ResolveContext } from '../../src/core/bind-parse.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

function context(): ResolveContext {
  const root = makeCheckApp(tempDir());
  return { manifest: null, config: readBuildConfig(findProject(root)), root };
}

const TIME = '2026-12-10T04:00:00.000000Z';
/** The template's handler: tracing::error!(code = error.code(), route = error.route(), "{error}"). */
const handler = (error: string, code: string, route: string) => `${TIME} ERROR minimal: ${error} code="${code}" route="${route}"`;

const CAUSE = 'RENDER-402 route / props count: number must be finite; TypeScript app.tsx:3:20; Rust src/main.rs:21:5';
const PROPS = `RENDER-402 /: ${CAUSE}`;
const TYPE = 'BIND-102 route / props count: TypeScript declares string, Rust declares number; TypeScript app.tsx:3:20; Rust src/main.rs:21:5';
const GONE = 'BIND-110 route /about props <root>: SSR module about.ir has no verified handler; bind it before opening the listener';

describe("a request-time props failure has its route, its prop path and both locations (BB-101)", () => {
  it('RenderError::Props, as the template logs it, as a bare line and behind a capture prefix', () => {
    const ctx = context();
    const ts = { file: path.join(ctx.root, 'admin', 'src', 'home', 'app.tsx'), line: 3, col: 20 };
    const want = { layer: 'serve', code: 'RENDER-402', severity: 'error', route: '/', prop_path: 'count', message: 'number must be finite', file: ts.file, line: 3, column: 20, ts, rust: { file: path.join(ctx.root, 'src', 'main.rs'), line: 21, col: 5 } };
    const lines = [
      handler(PROPS, 'RENDER-402', '/'),
      `${TIME} ERROR ${PROPS}`,
      `${TIME} ERROR tokio-runtime-worker ${PROPS}`,
      PROPS,
      `app-1  | ${PROPS}`,
      `Dec 10 04:00:00 host app[123]: ${handler(PROPS, 'RENDER-402', '/')}`,
    ];
    for (const line of lines) expect(parseServerLog(`${line}\n`, ctx), line).toEqual([want]);
    expect(parseServerOutput(`${handler(PROPS, 'RENDER-402', '/')}\n`, '', ctx)).toEqual([want]);
    expect(cutCapturePrefix(`app-1  | ${PROPS}`)).toBe(PROPS);
  });

  it('a handler that writes text before the error: what the same text on a bare line gives', () => {
    const ctx = context();
    for (const error of [PROPS, `RENDER-405 /; ${TYPE}; ${GONE}`, TYPE]) {
      const want = parseServerLog(`${handler(error, error.split(' ')[0], '/')}\n`, ctx);
      expect(want[0].route, error).toBeTruthy();
      for (const line of [handler(`render failed: ${error}`, 'RENDER-402', '/'), `${TIME} ERROR minimal: render failed: ${error}`]) {
        expect(parseServerLog(`${line}\n`, ctx), line).toEqual(want);
      }
      const json = JSON.stringify({ timestamp: TIME, level: 'ERROR', fields: { message: `render failed: ${error}` }, target: 'minimal' });
      expect(parseServerLog(`${json}\n`, ctx), json).toEqual(want);
    }
    // Text that names another code first is that code's line; a WARN line is a warning, and an INFO line nothing.
    expect(parseServerLog(`${handler(`HEAD-101 bad title: ${PROPS}`, 'HEAD-101', '/')}\n`, ctx)).toMatchObject([{ code: 'HEAD-101', file: '' }]);
    expect(parseServerLog(`${TIME}  WARN minimal: render failed: ${PROPS}\n`, ctx)).toMatchObject([{ code: 'RENDER-402', severity: 'warning', route: '/', line: 3 }]);
    expect(parseServerLog(`${TIME}  INFO minimal: render failed: ${PROPS}\n`, ctx)).toEqual([]);
  });

  it('every props code, and a route with a colon and a parameter', () => {
    const ctx = context();
    for (const code of ['RENDER-401', 'RENDER-402', 'RENDER-403', 'RENDER-404']) {
      const error = `${code} /a:b/{id}: ${code} route /a:b/{id} props rows[3].when: bad value; Rust src/main.rs:9:5`;
      expect(parseServerLog(`${handler(error, code, '/a:b/{id}')}\n`, ctx), code).toMatchObject([{ code, route: '/a:b/{id}', prop_path: 'rows[3].when', message: 'bad value', rust: { line: 9, col: 5 } }]);
    }
  });

  it('RenderError::Binding (RENDER-405): one finding for each bind error it holds', () => {
    const ctx = context();
    const one = parseServerLog(`${handler(`RENDER-405 /; ${TYPE}`, 'RENDER-405', '/')}\n`, ctx);
    expect(one).toMatchObject([{ layer: 'serve', code: 'RENDER-405', severity: 'error', route: '/', prop_path: 'count', message: 'BIND-102: TypeScript declares string, Rust declares number', line: 3, column: 20, rust: { line: 21, col: 5 } }]);
    expect(one).toHaveLength(1);
    const two = parseServerLog(`${handler(`RENDER-405 /; ${TYPE}; ${GONE}`, 'RENDER-405', '/')}\n`, ctx);
    expect(two.map((d) => `${d.code} ${d.route} ${d.prop_path}`)).toEqual(['RENDER-405 / count', 'RENDER-405 /about <root>']);
    expect(two[1].message).toBe('BIND-110: SSR module about.ir has no verified handler; bind it before opening the listener');
  });

  it("every other variant's text keeps its code and its message", () => {
    const ctx = context();
    const OTHERS: Array<[string, string]> = [
      ['RENDER-103', '/app: route is not explicitly browser-rendered'],
      ['RENDER-406', '/: bind every SSR route and finalize Pages before serving'],
      ['RENDER-301', '/ in Page > Counter: rendered output exceeded the limit of 100 bytes (after 3 nodes, 101 bytes, 0 list rows)'],
      ['RENDER-399', '/: render panicked: index out of bounds (after 3 nodes, 101 bytes, 0 list rows)'],
    ];
    for (const [code, rest] of OTHERS) {
      const found = parseServerLog(`${handler(`${code} ${rest}`, code, '/')}\n`, ctx);
      expect(found, code).toMatchObject([{ layer: 'serve', code, severity: 'error', message: rest, file: '', line: 0 }]);
      expect(found, code).toHaveLength(1);
    }
  });

  const LONG: Array<[string, string]> = [
    ['error heads', 'RENDER-402 /: '],
    ['error heads, glued', 'RENDER-402 /:'],
    ['one long route', ':'],
    ['bind lists', 'RENDER-405 /; BIND-102 route '],
  ];
  it.each(LONG)('linear time (D60): %s', (_name, unit) => {
    const ctx = context();
    const log = `RENDER-405 /; ${unit.repeat(Math.floor(500_000 / unit.length))} x\n`;
    let best = Infinity;
    for (let k = 0; k < 3 && best >= 2000; k++) {
      const t0 = performance.now();
      parseServerLog(log, ctx);
      best = Math.min(best, performance.now() - t0);
    }
    expect(best).toBeLessThan(2000);
  });
});

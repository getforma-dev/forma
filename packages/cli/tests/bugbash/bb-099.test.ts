// BB-099 (bug bash round 4, B.1): the Debug form of forma-ir's PropsError and
// forma-server's IrLoadError. The bundled server.md's startup code
// (`map_err(|e| format!("{e:?}"))?` in a main that returns a Result),
// `.unwrap()` and `.expect()` print it; the parser read the Display form only,
// so `forma check --log` said "no findings" and verify full gave a bare
// VERIFY-003. The struct texts are what `#[derive(Debug)]` prints for
// crates/forma-ir/src/props/mod.rs and crates/forma-server/src/ir.rs.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { serveOutcome, VERIFY_NEXT, type RunState } from '../../src/commands/verify.js';
import { parseServerLog, parseServerOutput, type ResolveContext } from '../../src/core/bind-parse.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

function context(): ResolveContext {
  const root = makeCheckApp(tempDir());
  return { manifest: null, config: readBuildConfig(findProject(root)), root };
}

/** A Rust string's Debug form. */
const rust = (s: string) => `"${s.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n')}"`;

const MESSAGE = 'TypeScript declares "count", but Rust has no such field (Rust fields: ["total"])';
const PROPS = `PropsError { code: "BIND-101", route: "/", path: "count", message: ${rust(MESSAGE)}, typescript: Some(PropsSource { file: "app.tsx", line: 3, column: 20 }), rust: Some(PropsSource { file: "src/main.rs", line: 20, column: 8 }) }`;
const PROPS_DISPLAY = `BIND-101 route / props count: ${MESSAGE}; TypeScript app.tsx:3:20; Rust src/main.rs:20:8`;
const UNBOUND = 'SSR module about.ir has no verified handler; bind it before opening the listener';
const ROOT_PROPS = `PropsError { code: "BIND-110", route: "/about", path: "", message: "${UNBOUND}", typescript: None, rust: None }`;
const ROOT_DISPLAY = `BIND-110 route /about props <root>: ${UNBOUND}`;
const LOAD = 'IrLoadError { route: "/about", ir_file: "about.87b21233.ir", reason: "LOAD-102 bad signature: expected FMIR v3 signature" }';
const LOAD_DISPLAY = 'route /about: IR file about.87b21233.ir: LOAD-102 bad signature: expected FMIR v3 signature';

describe("the Debug form of Forma's server errors gives its Display form's findings (BB-099)", () => {
  const ONE: Array<[string, string, string]> = [
    ['PropsError', PROPS, PROPS_DISPLAY],
    ['PropsError of a whole page, with no locations', ROOT_PROPS, ROOT_DISPLAY],
    ['IrLoadError', LOAD, LOAD_DISPLAY],
  ];
  it.each(ONE)('%s: bare, in a list, in a quoted string, and as unwrap and expect print it', (_name, debug, display) => {
    const ctx = context();
    const want = parseServerOutput('', `${display}\n`, ctx);
    expect(want).toHaveLength(1);
    const lines = [
      debug,
      `[${debug}]`,
      `Error: [${debug}]`,
      `Error: ${rust(`[${debug}]`)}`,
      `Error: ${rust(rust(`[${debug}]`))}`,
      `thread 'main' (4242) panicked at src/main.rs:69:70:\ncalled \`Result::unwrap()\` on an \`Err\` value: [${debug}]\nnote: run with \`RUST_BACKTRACE=1\` environment variable to display a backtrace`,
      `thread 'main' panicked at src/main.rs:69:70:\nbind: ${rust(`[${debug}]`)}`,
      `app-1  | Error: ${rust(`[${debug}]`)}`,
    ];
    for (const line of lines) {
      expect(parseServerOutput('', `${line}\n`, ctx), line).toEqual(want);
      expect(parseServerLog(`${line}\n`, ctx), line).toEqual(want);
    }
  });

  it('the finding has the route, the prop path, the message and both locations', () => {
    const ctx = context();
    expect(parseServerLog(`Error: ${rust(`[${PROPS}]`)}\n`, ctx)).toMatchObject([
      { layer: 'bind', code: 'BIND-101', severity: 'error', route: '/', prop_path: 'count', message: MESSAGE, line: 3, column: 20, ts: { file: path.join(ctx.root, 'admin', 'src', 'home', 'app.tsx') }, rust: { line: 20, col: 8 } },
    ]);
  });

  it('several in one line give several findings', () => {
    const ctx = context();
    const second = PROPS.replace('path: "count"', 'path: "title"');
    const found = parseServerLog(`Error: ${rust(`[${PROPS}, ${second}, ${ROOT_PROPS}]`)}\n`, ctx);
    expect(found.map((d) => `${d.code} ${d.route} ${d.prop_path}`)).toEqual(['BIND-101 / count', 'BIND-101 / title', 'BIND-110 /about <root>']);
    expect(parseServerLog(`[${LOAD}, ${LOAD.replace('/about', '/')}]\n`, ctx).map((d) => `${d.code} ${d.route}`)).toEqual(['LOAD-102 /about', 'LOAD-102 /']);
  });

  it("a tracing line holds it by the line's level", () => {
    const ctx = context();
    const line = (level: string) => `2026-12-10T04:00:00.000000Z ${level} app: bind failed errors=[${PROPS}]\n`;
    expect(parseServerLog(line('ERROR'), ctx)).toEqual(parseServerLog(`${PROPS_DISPLAY}\n`, ctx));
    expect(parseServerLog(line(' WARN'), ctx)).toMatchObject([{ code: 'BIND-101', severity: 'warning', prop_path: 'count' }]);
    expect(parseServerLog(line(' INFO'), ctx)).toEqual([]);
  });

  it('a String that main returned as its error is read as its text: the Display form and a MANIFEST code', () => {
    const ctx = context();
    expect(parseServerLog(`Error: ${rust(PROPS_DISPLAY)}\n`, ctx)).toEqual(parseServerLog(`${PROPS_DISPLAY}\n`, ctx));
    // server.md: assets::load_manifest::<A>()? in a main that returns Result<(), String>.
    expect(parseServerLog('Error: "MANIFEST-101 unsupported manifest schema 1; reader requires schema 2"\n', ctx)).toMatchObject([
      { layer: 'bind', code: 'MANIFEST-101', severity: 'error', message: 'unsupported manifest schema 1; reader requires schema 2' },
    ]);
  });

  it('a panic whose message ends in a quoted String is read as its text: .expect() on load_manifest', () => {
    const ctx = context();
    const manifest = 'MANIFEST-101 unsupported manifest schema 1; reader requires schema 2';
    const want = parseServerLog(`${manifest}\n`, ctx);
    expect(want).toMatchObject([{ layer: 'bind', code: 'MANIFEST-101', message: 'unsupported manifest schema 1; reader requires schema 2' }]);
    for (const at of ["thread 'main' panicked at src/main.rs:69:70:", "thread 'main' (4242) panicked at src\\main.rs:69:70:"]) {
      expect(parseServerLog(`${at}\nmanifest: ${rust(manifest)}\nnote: run with\n`, ctx), at).toEqual(want);
      expect(parseServerLog(`app-1  | ${at}\r\napp-1  | the manifest: ${rust(manifest)}\r\n`, ctx), at).toEqual(want);
    }
    // A quoted text after any other line is what it was: no finding.
    for (const log of [`manifest: ${rust(manifest)}\n`, `panicked\nmanifest: ${rust(manifest)}\n`, `thread 'main' panicked at src/main.rs:69:70:\nboom\n{"a": 1,\n"code": "RENDER-301"\n`]) {
      expect(parseServerLog(log, ctx), log).toEqual([]);
    }
  });

  it('errors joined with "; " or ", " in their Display form are one finding each, with its own places', () => {
    const ctx = context();
    const second = 'BIND-102 route /about props x: wrong; Rust src/main.rs:30:8';
    const joined = `${PROPS_DISPLAY}; ${second}; ${ROOT_DISPLAY}`;
    const want = parseServerLog([PROPS_DISPLAY, second, ROOT_DISPLAY].map((l) => `${l}\n`).join(''), ctx);
    expect(want.map((d) => [d.code, d.line])).toEqual([['BIND-101', 3], ['BIND-102', 30], ['BIND-110', 0]]);
    const commas = `${PROPS_DISPLAY}, ${second}, ${ROOT_DISPLAY}`;
    for (const line of [joined, commas, `${PROPS_DISPLAY}, ${second}; ${ROOT_DISPLAY}`].flatMap((l) => [l, `Error: ${rust(l)}`, `app-1  | ${l}`, `2026-12-10T04:00:00.000000Z ERROR app: ${l}`])) {
      expect(parseServerLog(`${line}\n`, ctx), line).toEqual(want);
    }
    // Text that only starts as another error is its error's own message.
    expect(parseServerLog('BIND-101 route / props count: gone; BIND-102 route was read; Rust src/main.rs:20:8\n', ctx)).toMatchObject([
      { code: 'BIND-101', message: 'gone; BIND-102 route was read', line: 20 },
    ]);
    expect(parseServerLog('BIND-101 route / props count: gone, BIND-102 route was read; Rust src/main.rs:20:8\n', ctx)).toMatchObject([
      { code: 'BIND-101', message: 'gone, BIND-102 route was read', line: 20 },
    ]);
  });

  it('verify full: the finding replaces the bare VERIFY-003', () => {
    const ctx = context();
    const stderr = `thread 'main' panicked at src/main.rs:69:70:\ncalled \`Result::unwrap()\` on an \`Err\` value: [${PROPS}]\n`;
    const st: RunState = { diagnostics: [], info: [], steps: {}, next: [] };
    serveOutcome({ url: null, loopback: false, exitedEarly: true, exitCode: 101, stdout: '', stderr, findings: [], pages: 0 }, ctx, () => null, st);
    expect(st.diagnostics.map((d) => d.code)).toEqual(['BIND-101']);
    expect(st.next).toEqual([VERIFY_NEXT.onePage]);
  });

  it('a Debug form with an unknown code, or cut short, is no finding of its own', () => {
    const ctx = context();
    for (const line of [PROPS.replace('BIND-101', 'USER-101'), PROPS.slice(0, 60), 'PropsError { code: "BIND-101" }']) {
      expect(parseServerLog(`[${line}\n`, ctx), line).toEqual([]);
    }
  });

  const LONG: Array<[string, string]> = [
    ['heads that never close', 'PropsError { code: "BIND-101", route: "'],
    ['escaped heads', 'PropsError { code: \\"BIND-101\\", route: \\"'],
    ['escapes', '\\\\\\"'],
    ['load heads', 'IrLoadError { route: "/", ir_file: "a", reason: "'],
    ['quoted errors', 'Error: "BIND-101 '],
  ];
  it.each(LONG)('linear time (D60): %s', (_name, unit) => {
    const ctx = context();
    const log = `Error: "PropsError { ${unit.repeat(Math.floor(500_000 / unit.length))}\n`;
    let best = Infinity;
    for (let k = 0; k < 3 && best >= 2000; k++) {
      const t0 = performance.now();
      parseServerLog(log, ctx);
      best = Math.min(best, performance.now() - t0);
    }
    expect(best).toBeLessThan(2000);
  });
});

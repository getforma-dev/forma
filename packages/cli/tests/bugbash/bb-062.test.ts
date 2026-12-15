// BB-062 (bug bash stage 1 round 3, T1.5): signal words in quoted project
// text turned a Rust or build-script failure into CLI-014 (out of memory),
// exit 3, and the real error was dropped. parseCargo ran its signal match over
// all of cargo's stderr and all of its JSON stdout: the `rendered` field of a
// compiler message quotes source lines, and cargo's stderr quotes a failed
// build script's own output. The lock sentence (CLI-011) was read the same
// way.
//
// The signal, the lock and the environment words are cargo's and rustc's own
// only: cargo's stderr outside a `--- stdout` / `--- stderr` section, a build
// script's `warning: pkg@version:` line and a quoted source line left out, and
// the message text of a compiler error that points at no source. The messages
// are cargo 1.93.1's and rustc's own shapes.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCargo } from '../../src/core/cargo.js';

const ROOT = path.resolve('/work/app');
const WORDS = '(signal: 9, SIGKILL: kill)';
const LOCK = 'error: the lock file /x/Cargo.lock needs to be updated but --locked was passed to prevent this';
const COULD_NOT = 'error: could not compile `app` (bin "app") due to 1 previous error';

/** A rustc diagnostic as cargo's JSON stdout carries it. */
function message(level: 'error' | 'warning', text: string, source: string | null, code: string | null = null): string {
  const spans = source === null ? [] : [{ file_name: 'src/main.rs', line_start: 7, column_start: 20, is_primary: true, text: [{ text: source, highlight_start: 20, highlight_end: 30 }] }];
  return JSON.stringify({
    reason: 'compiler-message',
    manifest_path: path.join(ROOT, 'Cargo.toml'),
    target: { kind: ['bin'], name: 'app' },
    message: {
      level,
      message: text,
      code: code === null ? null : { code },
      spans,
      rendered: source === null ? `${level}: ${text}\n` : `${level}${code ? `[${code}]` : ''}: ${text}\n --> src/main.rs:7:20\n  |\n7 | ${source}\n  |\n`,
    },
  });
}

/** cargo's stderr for a build script that failed and printed `said` on its stderr. */
const buildScript = (said: string) =>
  [
    '   Compiling app v0.1.0 (/work/app)',
    'error: failed to run custom build command for `app v0.1.0 (/work/app)`',
    '',
    'Caused by:',
    "  process didn't exit successfully: `/work/app/target/debug/build/app-1/build-script-build` (exit status: 1)",
    '  --- stdout',
    '  cargo:rerun-if-changed=build.rs',
    '',
    '  --- stderr',
    `  ${said}`,
  ].join('\n');

describe('cargo failures: signal, lock and environment words are read from cargo and rustc only (BB-062)', () => {
  it('a type error on a line whose string holds the signal words is VERIFY-002, not CLI-014', () => {
    const stdout = message('error', 'mismatched types', `const KILLED: u32 = "child stopped ${WORDS}";`, 'E0308');
    const r = parseCargo(stdout, COULD_NOT, 101, ROOT, 'app');
    expect(r.environment).toBeNull();
    expect(r.findings.map((d) => [d.code, d.message, d.line])).toEqual([['VERIFY-002', 'E0308 mismatched types', 7]]);
  });

  it('an error, and only a warning on a line with the words: the error is kept', () => {
    const stdout = [
      message('error', 'mismatched types', 'const BAD: u32 = "x";', 'E0308'),
      message('warning', 'unused variable: `unused_status`', `fn report() { let unused_status = 9; } // the OOM killer shows as ${WORDS}`),
    ].join('\n');
    const r = parseCargo(stdout, COULD_NOT, 101, ROOT, 'app');
    expect(r.environment).toBeNull();
    expect(r.findings.map((d) => d.code)).toEqual(['VERIFY-002']);
  });

  it('an error whose own text is the project\'s (compile_error!) is the code\'s failure', () => {
    const stdout = message('error', `protoc ended: ${WORDS}`, `compile_error!("protoc ended: ${WORDS}");`);
    const r = parseCargo(stdout, COULD_NOT, 101, ROOT, 'app');
    expect(r.environment).toBeNull();
    expect(r.findings.map((d) => d.code)).toEqual(['VERIFY-002']);
  });

  it('a build script that fails and prints the signal words is VERIFY-002', () => {
    const r = parseCargo('', buildScript(`protoc ended: ${WORDS}`), 101, ROOT, 'app');
    expect(r.environment).toBeNull();
    expect(r.findings).toMatchObject([{ code: 'VERIFY-002', message: 'error: failed to run custom build command for `app v0.1.0 (/work/app)`' }]);
  });

  it('a build script that fails and prints cargo\'s lock sentence is VERIFY-002, not CLI-011', () => {
    const r = parseCargo('', buildScript(LOCK), 101, ROOT, 'app');
    expect(r.environment).toBeNull();
    expect(r.findings.map((d) => d.code)).toEqual(['VERIFY-002']);
  });

  it("a build script's cargo:warning line with the words, then a compile failure: VERIFY-002", () => {
    for (const said of [`protoc ended: ${WORDS}`, LOCK.replace(/^error: /, '')]) {
      const stderr = [`warning: app@0.1.0: ${said}`, 'error: could not compile `app` (bin "app")'].join('\n');
      const r = parseCargo('', stderr, 101, ROOT, 'app');
      expect(r.environment, said).toBeNull();
      expect(r.findings.map((d) => d.code), said).toEqual(['VERIFY-002']);
    }
  });

  it('a Cargo.toml line cargo quotes under its error is not read for the words', () => {
    for (const said of [WORDS, LOCK]) {
      const stderr = ['error: invalid type: string, expected a boolean', ' --> Cargo.toml:5:11', '  |', `5 | publish = "${said}"`, '  |           ^^^^^'].join('\n');
      const r = parseCargo('', stderr, 101, ROOT, 'app');
      expect(r.environment, said).toBeNull();
      expect(r.findings).toMatchObject([{ code: 'VERIFY-002', message: 'error: invalid type: string, expected a boolean' }]);
    }
  });

  it("cargo's and rustc's own signal lines are still CLI-014, and cargo's own lock line CLI-011", () => {
    // rustc killed: cargo's own line, no section.
    const oom = ['error: could not compile `app` (bin "app")', '', 'Caused by:', `  process didn't exit successfully: \`rustc --crate-name app src/main.rs\` ${WORDS}`].join('\n');
    expect(parseCargo('', oom, 101, ROOT, 'app').environment?.code).toBe('CLI-014');
    // A build script killed: cargo's own line, before the sections, whatever the script printed.
    const killed = buildScript('working').replace('(exit status: 1)', WORDS);
    const k = parseCargo('', killed, 101, ROOT, 'app');
    expect(k.environment?.code).toBe('CLI-014');
    expect(k.environment?.message).toContain('SIGKILL');
    // The linker killed: rustc's own message, which points at no source.
    const linker = message('error', 'linking with `cc` failed: signal: 9 (SIGKILL)', null);
    expect(parseCargo(linker, COULD_NOT, 101, ROOT, 'app').environment?.code).toBe('CLI-014');
    expect(parseCargo('', `${LOCK}\nhelp: remove the --locked flag`, 101, ROOT, 'app').environment?.code).toBe('CLI-011');
  });
});

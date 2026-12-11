// BB-146 (bug bash round 5, E.4, F.2, F.3): a full disk, a read-only file
// system and a toolchain rustup could not download were VERIFY-002, exit 2,
// "The Rust build failed". They are the machine's: one CLI-010, exit 3, that
// quotes the error, with a next line that fits it.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCargo } from '../../src/core/cargo.js';
import { CODES } from '../../src/core/codes.js';
import { stackApp, stubCargo, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const ROOT = path.resolve('/work/app');
const NOT_COMPILED = 'error: could not compile `serde` (lib) due to 1 previous error\nwarning: build failed, waiting for other jobs to finish...';
const NO_SPACE = 'failed to build archive at `target/debug/deps/liba.rlib`: No space left on device (os error 28)';

interface Said {
  text: string;
  code?: string;
  line?: number;
  rendered?: string;
}
const rustc = ({ text, code, line, rendered }: Said): string =>
  JSON.stringify({
    reason: 'compiler-message',
    message: { level: 'error', message: text, code: code ? { code } : null, spans: line ? [{ file_name: 'src/main.rs', line_start: line, column_start: 1, is_primary: true }] : [], rendered: rendered ?? `error: ${text}\n` },
  });

describe('BB-146: an error of the machine is CLI-010, not the code\'s', () => {
  for (const [what, stderr, quotes] of [
    ['a read-only file system', 'error: failed to create directory `/ro/registry/cache/x`\n\nCaused by:\n  Read-only file system (os error 30)', 'Read-only file system'],
    ['a full disk', 'error: failed to write `/x/target/debug/.fingerprint/a`\n\nCaused by:\n  No space left on device (os error 28)', 'No space left on device'],
    ['a quota', 'error: failed to write `/x/target/debug/.fingerprint/a`\n\nCaused by:\n  Disk quota exceeded (os error 122)', 'Disk quota exceeded'],
    ["rustup's download", "info: syncing channel updates for '1.86.0'\nerror: could not download file from 'https://static.rust-lang.invalid/x.sha256' to '/h/.rustup/tmp/y': error sending request: client error (Connect): dns error: failed to lookup address information", 'could not download file'],
    ['a build script that may not be started', "error: failed to run custom build command for `app v0.1.0`\n\nCaused by:\n  could not execute process `/x/build-script-build` (never executed)\n\nCaused by:\n  Permission denied (os error 13)", 'Permission denied'],
  ]) {
    it(what, () => {
      const r = parseCargo('', stderr, 101, ROOT);
      expect(r.environment).toMatchObject({ code: 'CLI-010' });
      expect(r.environment!.message).toContain(quotes);
      expect(r.findings).toEqual([]);
    });
  }

  it('in a rustc error with no code and no place: one finding, the placeless ones dropped, the placed kept', () => {
    const stdout = [rustc({ text: 'linking with `cc` failed: exit status: 1' }), rustc({ text: NO_SPACE }), rustc({ text: 'mismatched types', code: 'E0308', line: 7 })].join('\n');
    const r = parseCargo(stdout, NOT_COMPILED, 101, ROOT);
    expect(r.environment).toMatchObject({ code: 'CLI-010', message: NO_SPACE });
    expect(r.findings.map((d) => [d.message, d.line])).toEqual([['E0308 mismatched types', 7]]);
  });

  it("in the linker's words under a link that failed", () => {
    const r = parseCargo(rustc({ text: 'linking with `cc` failed: exit status: 1', rendered: 'error: linking with `cc` failed: exit status: 1\n  = note: ld: final close failed: No space left on device\n' }), NOT_COMPILED, 101, ROOT);
    expect(r.environment).toMatchObject({ code: 'CLI-010' });
    expect(r.environment!.message).toContain('ld: final close failed: No space left on device');
  });

  it('guard: the words in an error with a place or a code, and in a warning of cargo\'s beside a code failure, are no error of the machine', () => {
    expect(parseCargo(rustc({ text: "couldn't read `src/x`: Permission denied (os error 13)", line: 3 }), NOT_COMPILED, 101, ROOT).environment).toBeNull();
    expect(parseCargo(rustc({ text: 'Permission denied', code: 'E0001' }), NOT_COMPILED, 101, ROOT).environment).toBeNull();
    const retried = 'warning: spurious network error (2 tries remaining): Connection reset\nerror: could not compile `app` (bin "app") due to 1 previous error';
    expect(parseCargo(rustc({ text: 'mismatched types', code: 'E0308', line: 7 }), retried, 101, ROOT).environment).toBeNull();
  });

  it('CLI-010 says what it is in words that are true of a full disk', () => {
    expect(CODES['CLI-010'].meaning).toMatch(/disk/);
  });
});

describe.skipIf(process.platform === 'win32')('BB-146: the answer of verify full', () => {
  const full = (stderr: string, stdout = '') => verify(stackApp(WRITES_MANIFEST()), 'full', stubCargo(`cat >&2 <<'X'\n${stderr}\nX\ncat <<'X'\n${stdout}\nX\nexit 101`));

  it('a full disk: exit 3, and the next line is to free some', async () => {
    const r = await full(NOT_COMPILED, [rustc({ text: NO_SPACE }), rustc({ text: 'linking with `cc` failed: exit status: 1' })].join('\n'));
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['CLI-010']);
    expect(r.exit).toBe(3);
    expect(r.data.next).toEqual(['Free disk space, then run forma verify full again']);
  }, 60_000);

  it('beside an error with a place: both, exit 3', async () => {
    const r = await full(NOT_COMPILED, [rustc({ text: NO_SPACE }), rustc({ text: 'mismatched types', code: 'E0308', line: 7 })].join('\n'));
    expect(r.data.diagnostics.map((d) => d.code).sort()).toEqual(['CLI-010', 'VERIFY-002']);
    expect(r.exit).toBe(3);
  }, 60_000);

  it('a read-only file system: the next line asks for leave to write, not for the network', async () => {
    const r = await full('error: failed to create directory `/ro/registry`\n\nCaused by:\n  Read-only file system (os error 30)');
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['CLI-010']);
    expect(r.data.next).toHaveLength(1);
    expect(r.data.next[0]).toMatch(/permissions.*forma verify full again$/);
  }, 60_000);

  it('no network: the next line as before', async () => {
    const r = await full("error: could not download file from 'https://x.invalid/y': dns error: failed to lookup address information");
    expect(r.data.next).toEqual([CODES['CLI-010'].next]);
  }, 60_000);
});

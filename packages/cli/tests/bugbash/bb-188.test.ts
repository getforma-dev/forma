// BB-188 (bug bash round 7, D.4): a machine with no C linker, or without the
// rustc wrapper its cargo config names, was reported as VERIFY-002 errors of
// the app's Rust code, exit 2. A tool that is not there is the machine's:
// CLI-003, exit 3, with the words of cargo or rustc once.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCargo } from '../../src/core/cargo.js';
import { stackApp, stubCargo, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const ROOT = path.resolve('/work/app');
const NOT_COMPILED = 'error: could not compile `app` (bin "app") due to 1 previous error';

/** An error of rustc's own (no code, no place) with the notes under it, as cargo's JSON gives it. */
const rustc = (text: string, notes: string[] = []): string =>
  JSON.stringify({
    reason: 'compiler-message',
    message: { level: 'error', message: text, code: null, spans: [], children: notes.map((message) => ({ level: 'note', message, code: null, spans: [], children: [] })), rendered: `error: ${text}\n` },
  });
const NEVER = (program: string, cause: string) => `error: could not execute process \`${program} /h/.rustup/toolchains/stable/bin/rustc -vV\` (never executed)\n\nCaused by:\n  ${cause}\n`;

describe('BB-188: a tool that is not there is the machine', () => {
  it('a C linker that is not found: CLI-003, next a C toolchain', () => {
    for (const stdout of [
      rustc('linker `cc` not found', ['No such file or directory (os error 2)']),
      rustc('linker `link.exe` not found', ['program not found', 'the msvc targets depend on the msvc linker but `link.exe` was not found']),
      rustc('linking with `cc` failed: exit status: 1', ['"cc" "-arch" "arm64" ...', 'xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools), missing xcrun at: /Library/Developer/CommandLineTools/usr/bin/xcrun']),
    ]) {
      const r = parseCargo(stdout, NOT_COMPILED, 101, ROOT);
      expect(r.environment).toMatchObject({ code: 'CLI-003' });
      expect(r.environment!.next).toContain('build-essential');
      expect(r.environment!.next).toContain('xcode-select --install');
      expect(r.findings).toEqual([]);
    }
  });

  it('another tool: install it, or correct the setting that names it', () => {
    for (const [stdout, stderr] of [
      [rustc('linker `mold-nope` not found', ['No such file or directory (os error 2)']), NOT_COMPILED],
      ['', NEVER('sccache-nope', 'No such file or directory (os error 2)')],
    ]) {
      const r = parseCargo(stdout, stderr, 101, ROOT);
      expect(r.environment).toMatchObject({ code: 'CLI-003' });
      expect(r.environment!.next).toMatch(/^Install \S*-nope\b/);
      expect(r.environment!.next).toContain('.cargo/config.toml');
      expect(r.findings).toEqual([]);
    }
  });

  it("control: a build script that is gone (a clean beside the build) is not a tool to install", () => {
    const stderr = 'error: failed to run custom build command for `app v0.1.0 (/x)`\n\nCaused by:\n  could not execute process `/x/target/debug/build/app-1/build-script-build` (never executed)\n\nCaused by:\n  No such file or directory (os error 2)\n';
    const r = parseCargo('', stderr, 101, ROOT);
    expect(r.environment).toBeNull();
    expect(r.findings.map((d) => d.code)).toEqual(['VERIFY-002']);
  });

  it('control: a permission that is denied stays CLI-010', () => {
    expect(parseCargo('', NEVER('sccache', 'Permission denied (os error 13)'), 101, ROOT).environment).toMatchObject({ code: 'CLI-010' });
  });

  it.skipIf(process.platform === 'win32')('verify full: CLI-003, exit 3', async () => {
    const r = await verify(stackApp(WRITES_MANIFEST()), 'full', stubCargo(`cat >&2 <<'X'\n${NEVER('sccache-nope', 'No such file or directory (os error 2)')}\nX\nexit 101`));
    expect(r.data.diagnostics.map((d) => [d.layer, d.code])).toEqual([['rust', 'CLI-003']]);
    expect(r.exit).toBe(3);
  }, 60_000);
});

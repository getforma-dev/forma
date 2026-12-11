// BB-095 (bug bash round 4, A.9): a Rust toolchain that is not installed was
// VERIFY-002, exit 2, "Fix the Rust error at its file:line", though neither
// cargo nor rustc ran. It is CLI-003, exit 3, as a missing cargo is.

import { describe, expect, it } from 'vitest';
import { stackApp, stubCargo, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const NOT_INSTALLED = (name: string) => `error: toolchain '${name}' is not installed`;
const NONE = "error: rustup could not choose a version of cargo to run, because one wasn't specified explicitly, and no default is configured.";

describe.skipIf(process.platform === 'win32')('BB-095: a Rust toolchain that is not there is the environment', () => {
  for (const [stderr, next] of [
    [NOT_INSTALLED('1.79.0-aarch64-apple-darwin'), 'rustup toolchain install 1.79.0-aarch64-apple-darwin'],
    [NOT_INSTALLED('my tools; x'), 'rustup default stable'],
    [NONE, 'rustup default stable'],
    // The words for a toolchain that rust-toolchain.toml or RUSTUP_TOOLCHAIN names; one of the user's own is linked, not installed.
    ["error: custom toolchain 'mytool' specified in override file 'rust-toolchain.toml' is not installed", 'rustup toolchain link mytool <path>'],
    ["error: custom toolchain 'my tools; x' specified in override file 'rust-toolchain.toml' is not installed", 'rustup default stable'],
    ["error: override toolchain '1.79.0' is not installed: the RUSTUP_TOOLCHAIN environment variable specifies an uninstalled toolchain", 'rustup toolchain install 1.79.0'],
  ]) {
    it(`${stderr.slice(0, 60)}: CLI-003, exit 3, next ${next}`, async () => {
      const r = await verify(stackApp(WRITES_MANIFEST()), 'full', stubCargo(`cat >&2 <<'X'\n${stderr}\nhelp: run something\nX\nexit 1`));
      expect(r.data.diagnostics.map((d) => [d.code, d.message])).toEqual([['CLI-003', stderr]]);
      expect(r.data.diagnostics[0].title).toBeTruthy();
      expect(r.data.diagnostics[0].fix).toBeTruthy();
      expect(r.data.next).toEqual([next]);
      expect(r.data.steps).toEqual({ build: 'ok', dist: 'ok', cargo: 'failed' });
      expect(r.exit).toBe(3);
    }, 60_000);
  }

  it('the words in what a build script printed are not rustup\'s', async () => {
    const r = await verify(stackApp(WRITES_MANIFEST()), 'full', stubCargo(`cat >&2 <<'X'\nerror: failed to run custom build command for \`app v0.1.0\`\n  --- stderr\n  ${NOT_INSTALLED('nightly')}\nX\nexit 101`));
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['VERIFY-002']);
  }, 60_000);
});

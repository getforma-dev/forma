// BB-206 (bug bash round 10, C.1, D.1): with cargo in offline mode and a
// package that Cargo.lock records missing from its cache, the resolver's
// "no matching package ... you're using offline mode (--offline)" and the git
// source's "you are in the offline mode (--offline)" were VERIFY-002, exit 2,
// "Fix the error the message names", of an app whose code is fine. Offline
// cargo is the machine: CLI-010, exit 3, with the network next line and,
// where CARGO_NET_OFFLINE or a cargo config turns it on, a line naming which.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import { parseCargo } from '../../src/core/cargo.js';
import { cargoLock, tempDir, write } from '../fixtures.js';
import { CLI, stackApp, stubCargo, verifyEnv, WRITES_MANIFEST } from './r3-verify-app.js';

const ROOT = path.resolve('/work/app');
const RESOLVER = [
  'error: no matching package named `forma-ir` found',
  'location searched: crates.io index',
  'required by package `app v0.1.0 (/work/app)`',
  "As a reminder, you're using offline mode (--offline) which can sometimes cause surprising resolution failures, if this error is too confusing you may wish to retry without the offline flag.",
].join('\n');
const GIT = [
  'error: failed to get `acme-shared` as a dependency of package `app v0.1.0 (/work/app)`',
  '',
  'Caused by:',
  '  failed to load source for dependency `acme-shared`',
  '',
  'Caused by:',
  '  Unable to update https://example.invalid/acme/shared.git?rev=0123',
  '',
  'Caused by:',
  "  can't checkout from 'https://example.invalid/acme/shared.git': you are in the offline mode (--offline)",
].join('\n');

describe('BB-206: offline cargo is the machine', () => {
  it.each([
    ['the resolver', RESOLVER],
    ['a git source', GIT],
  ])('%s: CLI-010, no finding of the code', (_what, stderr) => {
    const r = parseCargo('', stderr, 101, ROOT);
    expect(r.environment).toMatchObject({ code: 'CLI-010' });
    expect(r.findings).toEqual([]);
  });

  it('a name Cargo.lock does not record is the code, offline too', () => {
    const root = tempDir();
    write(path.join(root, 'Cargo.lock'), cargoLock({ 'forma-ir': '3.2.0' }));
    expect(parseCargo('', RESOLVER.replace('forma-ir', 'serdee'), 101, root).environment).toBeNull();
    expect(parseCargo('', RESOLVER, 101, root).environment).toMatchObject({ code: 'CLI-010' });
  });

  it('control: a package missing online is still the code', () => {
    const online = 'error: no matching package named `serdee` found\nlocation searched: crates.io index\nrequired by package `app v0.1.0 (/work/app)`';
    expect(parseCargo('', online, 101, ROOT).environment).toBeNull();
  });
});

describe.skipIf(process.platform === 'win32')('BB-206: the answer of verify full', () => {
  const full = async (set: (env: NodeJS.ProcessEnv, home: string) => void) => {
    const home = tempDir();
    const env = verifyEnv(stubCargo(`cat >&2 <<'X'\n${RESOLVER}\nX\nexit 101`));
    env.CARGO_HOME = home;
    delete env.CARGO_NET_OFFLINE;
    set(env, home);
    return verifyCommand.run({ level: 'full' }, { cwd: stackApp(WRITES_MANIFEST()), cliVersion: CLI, env });
  };

  it('CARGO_NET_OFFLINE: exit 3, the fetch, and a line naming it', async () => {
    const r = await full((env) => {
      env.CARGO_NET_OFFLINE = 'true';
    });
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['CLI-010']);
    expect(r.exit).toBe(3);
    // The setting first: the fetch, run where it is printed, is offline until it is off.
    expect(r.data.next[0]).toContain('CARGO_NET_OFFLINE');
    expect(r.data.next[1]).toContain('cargo fetch --locked');
  }, 60_000);

  it('net.offline in a cargo config: a line naming it', async () => {
    const r = await full((_env, home) => write(path.join(home, 'config.toml'), '[net]\noffline = true\n'));
    expect(r.exit).toBe(3);
    expect(r.data.next.join('\n')).toContain('net.offline');
  }, 60_000);

  it('neither: the fetch alone', async () => {
    const r = await full(() => {});
    expect(r.exit).toBe(3);
    expect(r.data.next).toHaveLength(1);
  }, 60_000);
});

// BB-150 (bug bash round 5, F.4): verify full was stale on the first build of a
// healthy app whose cargo target folder is inside it under another name, when
// cargo builds for a named target: only <target>/<triple>/debug was left out,
// and a build script of the host writes its .rs files under <target>/debug.
// The same with cargo's build-dir. Both folders are left out whole.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { changedInputs, snapshotInputs, verifyCommand } from '../../src/commands/verify.js';
import type { VerifyData } from '../../src/core/render.js';
import { tempDir, write } from '../fixtures.js';
import { CLI, stackApp, stubCargo, verifyEnv, WRITES_MANIFEST } from './r3-verify-app.js';

/** The inputs that changed while verify full ran, with a cargo that does `sh` in the app root and says it writes these folders. */
async function changed(sh: string, env: NodeJS.ProcessEnv, writes: Record<string, string>): Promise<string[]> {
  const root = stackApp(WRITES_MANIFEST());
  const meta = JSON.stringify({ packages: [], ...Object.fromEntries(Object.entries(writes).map(([k, dir]) => [k, path.resolve(root, dir)])) });
  const bin = stubCargo(`if [ "$1" = metadata ]; then printf '%s\\n' '${meta}'; exit 0; fi\n${sh}\necho '{"reason":"build-finished","success":false}'\nexit 101`);
  const r = (await verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: CLI, env: { ...verifyEnv(bin), ...env } })) as { data: VerifyData };
  expect(r.data.steps.cargo).toBe('failed');
  return r.data.info.filter((l) => l.startsWith('inputs changed'));
}

describe.skipIf(process.platform === 'win32')('BB-150: what cargo writes is no input', () => {
  const GENERATES = (dir: string) => `mkdir -p ${dir}/debug/build/x/out\necho '// made' > ${dir}/debug/build/x/out/made.rs`;

  it('the target folder, whole, where cargo builds for a named target', async () => {
    const env = { CARGO_TARGET_DIR: 'ci-target', CARGO_BUILD_TARGET: 'aarch64-unknown-linux-gnu' };
    expect(await changed(GENERATES('ci-target'), env, { target_directory: 'ci-target', build_directory: 'ci-target' })).toEqual([]);
  }, 60_000);

  it('the build folder cargo metadata names', async () => {
    expect(await changed(GENERATES('bdir'), {}, { target_directory: 'target', build_directory: 'bdir' })).toEqual([]);
  }, 60_000);

  it('guard: a folder that is the app root, or holds the sources or the npm folder, is not left out', async () => {
    for (const dir of ['.', 'src', 'admin', '..']) {
      const edit = "echo '// edited' >> src/main.rs; echo '// edited' >> admin/src/home/app.tsx";
      const lines = await changed(edit, { CARGO_TARGET_DIR: dir }, { target_directory: dir, build_directory: dir });
      expect(lines, dir).toEqual(['inputs changed while verify ran: admin/src/home/app.tsx, src/main.rs']);
    }
  }, 120_000);
});

describe('BB-150: the target folder of a cargo config, before cargo has run', () => {
  it('is left out whole', () => {
    const root = tempDir();
    write(path.join(root, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n');
    write(path.join(root, '.cargo', 'config.toml'), '[build]\ntarget-dir = "out"\ntarget = "aarch64-unknown-linux-gnu"\n');
    const before = snapshotInputs(root, [], { env: {} });
    write(path.join(root, 'out', 'debug', 'build', 'x', 'out', 'made.rs'), '');
    expect(changedInputs(before, snapshotInputs(root, [], { env: {} }))).toEqual([]);
  });
});

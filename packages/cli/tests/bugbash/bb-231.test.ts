// BB-231 (stage 1 round 27, B.1). After moving a built app into a Cargo
// workspace the member's old .d file no longer belongs to an active target.
import { chmodSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

async function run(where: 'member' | 'workspace', explicit = false): Promise<string[]> {
  const workspace = tempDir();
  const root = makeStack(path.join(workspace, 'member'));
  write(path.join(workspace, 'Cargo.toml'), '[workspace]\nmembers = ["member"]\nresolver = "2"\n');
  write(path.join(root, 'src', 'main.rs'), 'fn main() {}\n');
  const admin = path.join(root, 'admin');
  const manifest = JSON.stringify({ routes: { '/': { mode: 'ssr' } }, aliases: {} });
  write(path.join(admin, 'package.json'), JSON.stringify({
    name: 'admin', private: true, scripts: { 'build:ssr': 'node build.cjs' }, dependencies: { '@getforma/core': '=3.2.0' },
  }));
  write(path.join(admin, 'build.cjs'), `const fs = require('fs'); fs.mkdirSync('dist', { recursive: true }); fs.writeFileSync('dist/manifest.json', ${JSON.stringify(manifest)});`);
  write(path.join(admin, 'build.ts'), "import { build } from '@getforma/build';\nawait build({ app: 'app', ssr: true, entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }], routes: { '/': { js: ['home'], css: [] } } });\n");
  write(path.join(admin, 'src/home/app.tsx'), "import { mount } from '@getforma/core';\n");
  const debug = path.join(where === 'member' ? root : workspace, 'target', 'debug');
  const previous = path.join(tempDir(), 'target', 'debug', 'app').replaceAll(' ', '\\ ');
  write(path.join(debug, 'app.d'), `${previous}: src/main.rs\n`);

  // Only the pre-build decision matters. The stand-in reports Cargo's actual
  // output directory, records clean commands and stops at the first build.
  const bin = tempDir();
  const metadata = {
    packages: [{ name: 'app', id: 'member', manifest_path: path.join(root, 'Cargo.toml'), targets: [{ kind: ['bin'], name: 'app' }] }],
    workspace_root: workspace,
    target_directory: path.join(explicit ? root : workspace, 'target'),
  };
  write(path.join(bin, 'metadata.json'), JSON.stringify(metadata));
  write(path.join(bin, 'cargo'), `#!/bin/sh
echo "$*" >> "$CARGO_HOME/trace"
case "$1" in
  metadata) cat "$CARGO_HOME/metadata.json" ;;
  clean) exit 0 ;;
  *) echo "error: stopping at build" >&2; exit 101 ;;
esac
`);
  chmodSync(path.join(bin, 'cargo'), 0o755);
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter), CARGO_HOME: bin };
  for (const key of ['FORMA_CLI_NO_EXEC', 'Path', 'CARGO_TARGET_DIR', 'CARGO_BUILD_TARGET_DIR', 'CARGO_BUILD_TARGET']) delete env[key];
  if (explicit) env.CARGO_TARGET_DIR = path.join(root, 'target');
  await verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: ownVersion(), env });
  const calls = readFileSync(path.join(bin, 'trace'), 'utf8').split('\n');
  expect(calls.some((s) => s.startsWith('build '))).toBe(true);
  return calls.filter((s) => s.startsWith('clean '));
}

describe.skipIf(process.platform === 'win32')('BB-231: verify consults the active Cargo workspace target', () => {
  it('ignores a copied .d left in the inactive member target', async () => {
    expect(await run('member')).toHaveLength(0);
  });
  it('still rebuilds a copied binary in the active workspace target', async () => {
    expect(await run('workspace')).toContain('clean --locked -p app');
  });
  it('keeps an explicit member-local target', async () => {
    expect(await run('member', true)).toContain('clean --locked -p app');
  });
});

// BB-015 (bug bash stage 1, T2.2): verify must prove that this run's build
// wrote admin/dist. A build script that exits 0 without writing the manifest
// leaves an older dist in place, and verify full then embeds and serves it.
// Plan §5: CLI-007 is "Stale or browser-mode dist for an SSR page".

import { utimesSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import type { VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const CLI = ownVersion();
const MANIFEST = JSON.stringify({ routes: { '/': { mode: 'ssr' } }, aliases: {} });

function app(script: string): string {
  const root = makeStack(tempDir());
  write(
    path.join(root, 'admin', 'package.json'),
    JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': script }, dependencies: { '@getforma/core': '=3.2.0' } }),
  );
  const manifest = path.join(root, 'admin', 'dist', 'manifest.json');
  write(manifest, MANIFEST);
  // An earlier build's output: an hour old.
  const old = new Date(Date.now() - 3600_000);
  utimesSync(manifest, old, old);
  return root;
}

async function verifyBuild(root: string): Promise<{ exit: number; data: VerifyData }> {
  const env = { ...process.env };
  delete env.FORMA_CLI_NO_EXEC;
  return (await verifyCommand.run({ level: 'build' }, { cwd: root, cliVersion: CLI, env })) as { exit: number; data: VerifyData };
}

describe('BB-015: verify proves this run wrote admin/dist', () => {
  it('a build script that exits 0 but writes no manifest is CLI-007 on a stale dist, never a pass', async () => {
    const r = await verifyBuild(app('node -e 0'));
    expect(r.data.diagnostics.map((d) => d.code)).toContain('CLI-007');
    expect(r.data.ok).toBe(false);
    expect(r.data.done).toBe(false);
    expect(r.exit).toBe(2);
  });

  it('a build script that rewrites the manifest passes', async () => {
    const r = await verifyBuild(app(`node -e "require('fs').writeFileSync('dist/manifest.json', '${MANIFEST.replace(/"/g, '\\"')}')"`));
    expect(r.data.diagnostics.map((d) => d.code)).not.toContain('CLI-007');
    expect(r.data.steps.build).toBe('ok');
    expect(r.exit).toBe(0);
  });
});

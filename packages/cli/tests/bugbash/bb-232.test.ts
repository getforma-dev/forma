// BB-232. Two app folders can build to the same target/ even when neither
// an environment variable nor a Cargo config names the shared directory.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { pidfileFor, verifyCommand } from '../../src/commands/verify.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { verifyEnv } from './r3-verify-app.js';

async function alongside(members: string, config?: string, sibling = false) {
  const base = tempDir();
  const workspace = sibling ? path.join(base, 'shared desk') : base;
  const root = makeStack(path.join(base, 'apps', 'returns'));
  if (sibling) appendFileSync(path.join(root, 'Cargo.toml'), 'workspace = "../../shared desk"\n');
  write(path.join(workspace, 'src', 'lib.rs'), 'pub fn harness() {}\n');
  // Give Cargo a real package target, including for implicit path dependencies.
  write(path.join(root, 'src', 'lib.rs'), 'pub fn library() {}\n');
  write(path.join(workspace, 'Cargo.toml'), '[workspace]\n' + members + '\n');
  if (config) write(path.join(root, '.cargo', 'config.toml'), config);
  const env = { ...verifyEnv(), CARGO_HOME: tempDir() };
  // The two runs need different pids, as in BB-203.
  const first = spawn(process.execPath, ['-e', 'process.stdin.resume(); console.log("ready")']);
  try {
    await once(first.stdout, 'data');
    const holder = { schema: 'forma-cli-lock/1', owner: first.pid, ownerCommand: process.execPath };
    write(pidfileFor(workspace) + '.lock', JSON.stringify(holder) + '\n');
    // No build script in this fixture. An independent target reaches the build step.
    return await verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: ownVersion(), env });
  } finally {
    first.stdin.end();
    if (first.exitCode === null) await once(first, 'exit');
  }
}

describe('BB-232: shared default Cargo targets', () => {
  it.each(['apps/returns', 'apps/*'])('recognizes the workspace member %s', async (member) => {
    await expect(alongside('members = ["' + member + '"]')).rejects.toMatchObject({ code: 'CLI-013', exit: 3 });
  });

  const independent = { data: { diagnostics: [expect.objectContaining({ code: 'CLI-003', layer: 'build' })] } };

  it('keeps an unrelated enclosing manifest separate', async () => {
    await expect(alongside('members = ["other"]')).resolves.toMatchObject(independent);
  });

  it('respects a member-local target selected by Cargo config', async () => {
    await expect(alongside('members = ["apps/*"]', '[build]\ntarget-dir = "target"\n')).resolves.toMatchObject(independent);
  });

  it('leaves an excluded app independent', async () => {
    await expect(alongside('members = ["apps/*"]\nexclude = ["apps/returns"]')).resolves.toMatchObject(independent);
  });
});

describe('BB-232: Cargo workspace member patterns and exclusions', () => {
  it.each(['apps/ret*', 'apps/re?urns', 'apps/[dr]eturns', '*/returns'])('recognizes %s', async (pattern) => {
    await expect(alongside('members = ["' + pattern + '"]')).rejects.toMatchObject({ code: 'CLI-013' });
  });

  it('keeps a literal member even when it is also excluded', async () => {
    await expect(alongside('members = ["apps/returns"]\nexclude = ["apps/returns"]')).rejects.toMatchObject({ code: 'CLI-013' });
  });

  it('respects a directory exclusion for a wildcard member', async () => {
    await expect(alongside('members = ["apps/*"]\nexclude = ["apps"]')).resolves.toMatchObject({ data: { diagnostics: [expect.objectContaining({ code: 'CLI-003' })] } });
  });

  it('does not interpret an exclusion as a glob', async () => {
    await expect(alongside('members = ["apps/*"]\nexclude = ["apps/ret*"]')).rejects.toMatchObject({ code: 'CLI-013' });
  });

  it.each(['apps/other-*', 'apps/ret?', 'apps/[ab]eturns', '*'])('does not match %s', async (pattern) => {
    await expect(alongside('members = ["' + pattern + '"]')).resolves.toMatchObject({ data: { diagnostics: [expect.objectContaining({ code: 'CLI-003' })] } });
  });
});

it('BB-232: a local path dependency is a member without a members entry', async () => {
  const manifest = [
    'resolver = "2"',
    '[package]',
    'name = "harness"',
    'version = "0.1.0"',
    '[lib]',
    'path = "src/lib.rs"',
    '[dependencies]',
    'app = { path = "apps/returns" }',
  ].join('\n');
  await expect(alongside(manifest)).rejects.toMatchObject({ code: 'CLI-013', exit: 3 });
});

it('BB-232: package.workspace selects an explicitly named sibling workspace', async () => {
  await expect(alongside('members = ["../apps/returns"]', undefined, true)).rejects.toMatchObject({ code: 'CLI-013', exit: 3 });
});

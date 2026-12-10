// The shell door hands over to the app's own installed CLI when it is a
// different version, once: the child runs with FORMA_CLI_REEXEC set and never
// re-executes again. Named versions-reexec so `npm test -- project versions`
// selects it.

import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findProject } from '../src/core/project.js';
import { REEXEC_ENV, ownPackageDir, planReexec } from '../src/core/versions.js';
import { makeStack, tempDir, write } from './fixtures.js';

const BIN = fileURLToPath(new URL('../bin/forma.js', import.meta.url));
const DIST = pathToFileURL(fileURLToPath(new URL('../dist/cli.js', import.meta.url))).href;

/** Installs a fake @getforma/cli in admin/node_modules whose launcher is `launcher`. */
function localCli(root: string, version: string, launcher: string): string {
  const dir = path.join(root, 'admin', 'node_modules', '@getforma', 'cli');
  write(path.join(dir, 'package.json'), JSON.stringify({ name: '@getforma/cli', version, type: 'module', bin: { forma: 'bin/forma.js' } }));
  write(path.join(dir, 'bin', 'forma.js'), launcher);
  return dir;
}

function bin(cwd: string, argv: string[]) {
  const env = { ...process.env };
  delete env[REEXEC_ENV];
  return spawnSync(process.execPath, [BIN, ...argv], { cwd, env, encoding: 'utf8', timeout: 20_000 });
}

describe('re-exec', () => {
  it('plans a hand-over only to a different version in another package, and never when off or already re-executed', () => {
    const root = makeStack(tempDir());
    const dir = localCli(root, '3.2.0', '');
    const project = findProject(root);
    const plan = planReexec(project, { enabled: true, env: {}, selfVersion: '3.2.1' });
    expect(plan).toEqual({ bin: realpathSync.native(path.join(dir, 'bin', 'forma.js')), version: '3.2.0' });
    expect(planReexec(project, { enabled: false, env: {}, selfVersion: '3.2.1' })).toBeNull();
    expect(planReexec(project, { enabled: true, env: { [REEXEC_ENV]: '1' }, selfVersion: '3.2.1' })).toBeNull();
    expect(planReexec(project, { enabled: true, env: {}, selfVersion: '3.2.0' })).toBeNull();
    expect(planReexec(project, { enabled: true, env: {}, selfVersion: '3.2.1', selfDir: dir })).toBeNull();
    expect(planReexec(findProject(makeStack(tempDir())), { enabled: true, env: {} })).toBeNull();
  });

  it('re-executes the app CLI with the same argv through node and exits with its status', () => {
    const root = makeStack(tempDir());
    localCli(
      root,
      '3.2.0',
      `process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), guard: process.env.${REEXEC_ENV} ?? null }));\nprocess.exitCode = 7;\n`,
    );
    const result = bin(path.join(root, 'admin'), ['info', '--json', '--extra']);
    expect(result.status).toBe(7);
    expect(JSON.parse(result.stdout)).toEqual({ argv: ['info', '--json', '--extra'], guard: '1' });
  });

  it('loop guard: a re-executed CLI that would hand over again runs the command itself', () => {
    const root = makeStack(tempDir());
    const count = path.join(root, 'runs.log');
    // The app's "3.2.0" CLI runs this package's own code, which on its own would
    // see a different-version local CLI and re-execute it again, forever. The
    // fixture caps its own depth: once runs.log has two lines it exits 99, so a
    // broken guard fails fast and the same way every time.
    localCli(
      root,
      '3.2.0',
      `import { appendFileSync, existsSync, readFileSync } from 'node:fs';\nif (existsSync(${JSON.stringify(count)}) && readFileSync(${JSON.stringify(count)}, 'utf8').split('\\n').filter(Boolean).length >= 2) process.exit(99);\nappendFileSync(${JSON.stringify(count)}, 'run\\n');\nconst { run } = await import(${JSON.stringify(DIST)});\nprocess.exitCode = await run(process.argv.slice(2));\n`,
    );
    const result = bin(root, ['info', '--json']);
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ schema: 'forma-info/1', match: true });
    expect(readFileSync(count, 'utf8')).toBe('run\n');
  });

  it('finds its own package directory from its module', () => {
    expect(JSON.parse(readFileSync(path.join(ownPackageDir(), 'package.json'), 'utf8')).name).toBe('@getforma/cli');
  });
});

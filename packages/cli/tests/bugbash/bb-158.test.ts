// BB-158 (bug bash round 6, A.3): with part of the CLI's own install missing
// (an npm ci that was killed), every forma command run by its path died with a
// Node stack, an empty stdout and exit 1.

import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { mcpCommand } from '../../src/commands/mcp.js';
import { CliRefusal } from '../../src/core/codes.js';
import { refusalJson, refusalText } from '../../src/core/refusal.js';
import { toJson } from '../../src/core/render.js';
import { tempDir, write } from '../fixtures.js';

// The chunk that only forma mcp loads.
vi.mock('../../src/mcp.js', () => {
  throw new Error('a chunk that cannot be loaded');
});

const BIN = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));
const REAL = new CliRefusal('CLI-003', "part of @getforma/cli's install is missing or broken; run npm ci in the folder whose node_modules holds it");

/** The launcher in an install whose dist/ holds `dist`, run with `args`. */
function forma(dist: Record<string, string>, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const pkg = path.join(tempDir(), 'node_modules', '@getforma', 'cli');
  mkdirSync(path.join(pkg, 'bin'), { recursive: true });
  copyFileSync(BIN, path.join(pkg, 'bin', 'forma.js'));
  write(path.join(pkg, 'package.json'), JSON.stringify({ name: '@getforma/cli', type: 'module' }));
  for (const [name, text] of Object.entries(dist)) write(path.join(pkg, 'dist', name), text);
  return spawnSync(process.execPath, [path.join(pkg, 'bin', 'forma.js'), ...args], { encoding: 'utf8', cwd: pkg });
}

const RUN = 'export const run = async () => 0;\n';
const BROKEN: ReadonlyArray<[string, Record<string, string>]> = [
  ['dist/cli.js is missing', {}],
  ['a package is missing', { 'cli.js': `import 'zod';\n${RUN}` }],
  ['a chunk is missing', { 'cli.js': `import './chunk.js';\n${RUN}` }],
  ['a chunk is cut short', { 'cli.js': `import './chunk.js';\n${RUN}`, 'chunk.js': 'export const a = {' }],
  ['a chunk does not export what is imported', { 'cli.js': `import { a } from './chunk.js';\n${RUN}`, 'chunk.js': '' }],
  ['dist/cli.js is empty', { 'cli.js': '' }],
  ['a module fails as it loads', { 'cli.js': `null.x;\n${RUN}` }],
];

describe('BB-158: the launcher of an install that is missing a part', () => {
  for (const [name, dist] of BROKEN) {
    it(`${name}: CLI-003, exit 3, in the CLI's own refusal form`, () => {
      const text = forma(dist, 'check');
      expect(text).toMatchObject({ status: 3, stdout: '', stderr: `${refusalText(REAL)}\n` });
      for (const flag of ['--json', '--json=true']) {
        expect(forma(dist, 'check', flag)).toMatchObject({ status: 3, stdout: `${toJson(refusalJson(REAL))}\n`, stderr: '' });
      }
    }, 60_000);
  }

  it('the chunk that only forma mcp loads: the same refusal', async () => {
    await expect(mcpCommand.run({}, { cwd: tempDir(), cliVersion: '3.2.1' })).rejects.toMatchObject({ code: 'CLI-003', message: REAL.message, next: REAL.next });
  });

  it('guard: what the CLI itself does stays as it was', () => {
    expect(forma({ 'cli.js': "export const run = async (argv) => { console.log(argv.join()); return 2; };" }, 'a', 'b')).toMatchObject({ status: 2, stdout: 'a,b\n', stderr: '' });
    const thrown = forma({ 'cli.js': "export const run = async () => { throw new Error('its own'); };" }, 'check', '--json');
    expect(thrown.status).toBe(1);
    expect(thrown.stdout).toBe('');
    expect(thrown.stderr).toContain('Error: its own');
  }, 60_000);
});

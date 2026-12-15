// BB-180 (bug bash round 7, A.3 and D.1): on a Node too old to load the CLI
// (16, 18.12), the launcher blamed the install and said npm ci, which changes
// nothing. The Node is said to be too old, and only after the load failed.

import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, write } from '../fixtures.js';

const BIN = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));

/** The launcher in an install whose dist/cli.js is `cli`, run on a Node that says it is `version`. */
function forma(cli: string, version: string, ...args: string[]) {
  const pkg = path.join(tempDir(), 'node_modules', '@getforma', 'cli');
  mkdirSync(path.join(pkg, 'bin'), { recursive: true });
  copyFileSync(BIN, path.join(pkg, 'bin', 'forma.js'));
  write(path.join(pkg, 'package.json'), JSON.stringify({ name: '@getforma/cli', type: 'module' }));
  write(path.join(pkg, 'dist', 'cli.js'), cli);
  const older = `data:text/javascript,Object.defineProperty(process.versions,'node',{value:'${version}'})`;
  return spawnSync(process.execPath, ['--import', older, path.join(pkg, 'bin', 'forma.js'), ...args], { encoding: 'utf8', cwd: pkg });
}

/** What Node 18.12 says of the CLI: a module of its own lacks an export. */
const FAILS = "import { isUtf8 } from 'node:buffer';\nimport './missing.js';\nexport const run = async () => 0;\n";

describe('BB-180: the launcher on a Node that is too old', () => {
  it('a load that fails on Node 18.12: CLI-003, exit 3, naming Node.js 22 and this version, in both forms', () => {
    const text = forma(FAILS, '18.12.0', '--version');
    expect(text.status).toBe(3);
    expect(text.stderr).toContain('CLI-003');
    expect(text.stderr).toContain('Node.js 22');
    expect(text.stderr).toContain('18.12.0');
    expect(text.stderr).not.toContain('npm ci');
    const json = forma(FAILS, '16.20.2', 'info', '--json');
    expect(json.status).toBe(3);
    const answer = JSON.parse(json.stdout) as { code: string; message: string; next: string[] };
    expect(answer.code).toBe('CLI-003');
    expect(answer.message).toContain('16.20.2');
    expect(answer.next[0]).toContain('Node.js 22');
  }, 60_000);

  it('control: a Node that loads the CLI runs it, whatever its version', () => {
    expect(forma('export const run = async () => { console.log(process.versions.node); return 0; };\n', '20.0.0', '--version')).toMatchObject({ status: 0, stdout: '20.0.0\n' });
  }, 60_000);
});

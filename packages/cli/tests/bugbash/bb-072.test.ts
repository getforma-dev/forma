// BB-072 (bug bash stage 1 round 3, T2.4): `forma check` answered with an
// uncoded internal error (exit 1, no next line, an absolute path in the
// message) when the installed @getforma/compiler or esbuild could not be
// LOADED, the state an interrupted `npm install` leaves: a dependency of the
// compiler missing, or a file of either package cut short. The neighbouring
// states (the package absent, its entry file absent) were CLI-003 already.
// The two imports were unguarded (core/compiler.ts loadCompiler, loadEsbuild).
//
// Each case runs the built bin, both doors' own text: CLI-003, exit 3, next
// `npm ci`, and neither 'internal error' nor the app's absolute path.

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { call, connect, textOf } from '../mcp-client.js';
import { BIN } from './r2-fixtures.js';

interface Refusal {
  ok: boolean;
  code: string | null;
  message: string;
  next: string[];
}

function check(root: string, json: boolean) {
  const env = { ...process.env, FORMA_CLI_REEXEC: '1' };
  const r = spawnSync(process.execPath, [BIN, 'check', '--no-types', ...(json ? ['--json'] : [])], { cwd: root, env, encoding: 'utf8', timeout: 20_000 });
  return { exit: r.status, stdout: r.stdout, stderr: r.stderr };
}

const COMPILER_FILE = ['admin', 'node_modules', '@getforma', 'compiler', 'dist', 'index.js'];
const ESBUILD_FILE = ['admin', 'node_modules', 'esbuild', 'lib', 'main.js'];

const CASES: Array<{ name: string; pkg: string; errorClass: string; damage: (root: string) => void }> = [
  {
    name: 'a dependency of the compiler is missing (an interrupted install)',
    pkg: '@getforma/compiler',
    errorClass: 'Error',
    damage: (root) => write(path.join(root, ...COMPILER_FILE), "import traverse from '@babel/traverse';\nexport function formaSsrPlugin() { return traverse; }\n"),
  },
  {
    name: "the compiler's entry file is cut short",
    pkg: '@getforma/compiler',
    errorClass: 'SyntaxError',
    damage: (root) => write(path.join(root, ...COMPILER_FILE), 'export function formaSsrPlugin(options) {\n  return call(options\n'),
  },
  {
    name: "esbuild's entry file is cut short",
    pkg: 'esbuild',
    errorClass: 'SyntaxError',
    damage: (root) => write(path.join(root, ...ESBUILD_FILE), 'exports.build = async (options) => {\n  return call(options\n'),
  },
];

describe('BB-072: an installed compiler or esbuild that fails to load is CLI-003, not an internal error', () => {
  for (const c of CASES) {
    it(`${c.name}: check --json`, () => {
      const root = makeCheckApp(tempDir());
      c.damage(root);
      const r = check(root, true);
      const body = JSON.parse(r.stdout) as Refusal;
      expect(body).toMatchObject({ ok: false, code: 'CLI-003', next: ['cd admin && npm install'] });
      expect(body.message).toBe(`the installed ${c.pkg} failed to load (${c.errorClass}); run npm install in admin/`);
      expect(r.exit).toBe(3);
      expect(r.stdout + r.stderr).not.toContain('internal error');
      expect(r.stdout + r.stderr).not.toContain(root);
    });

    it(`${c.name}: check, the text door`, () => {
      const root = makeCheckApp(tempDir());
      c.damage(root);
      const r = check(root, false);
      expect(r.stderr).toContain(`CLI-003 No app, or no install: the installed ${c.pkg} failed to load (${c.errorClass}); run npm install in admin/`);
      expect(r.stderr).toContain('next: cd admin && npm install');
      expect(r.exit).toBe(3);
      expect(r.stdout + r.stderr).not.toContain('internal error');
      expect(r.stdout + r.stderr).not.toContain(root);
    });
  }

  it('MCP: the same refusal', async () => {
    const root = makeCheckApp(tempDir());
    write(path.join(root, ...COMPILER_FILE), 'export function formaSsrPlugin(options) {\n  return call(options\n');
    const client = await connect(root);
    const first = await call(client, 'check', { noTypes: true });
    expect(first.isError).toBe(true);
    expect(first.structuredContent).toMatchObject({ code: 'CLI-003', next: ['cd admin && npm install'] });
    expect(textOf(first)).toContain('the installed @getforma/compiler failed to load (SyntaxError); run npm install in admin/');
    expect(textOf(first)).not.toContain(root);
  });
});

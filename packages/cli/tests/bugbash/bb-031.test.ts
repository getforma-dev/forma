// BB-031 (bug bash stage 1 round 2, T1.4 + RS.1): `forma check` with its
// launch folder deleted, mid-run in the shell or any time before the first
// check of an MCP session, answered with a false CHECK-001 on every page
// ('The service was stopped: spawn .../esbuild ENOENT'), or hung. Two defects
// in a row: the process stayed in the launch folder while it loaded the app's
// esbuild, which starts its service child in the folder it captured at load;
// and any rejection of esbuild.build, even one that names no source error,
// became a finding against the page. D43: CHECK-001 is an entry that could not
// be compiled, not a build service that could not start.
//
// The esbuild here is the real one (r2-fixtures.ts): the spawn is its own.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { checkEntry, type LoadedCompiler, type LoadedEsbuild } from '../../src/core/compiler.js';
import type { SsrEntry } from '../../src/core/entries.js';
import { tempDir } from '../fixtures.js';
import { installOwnCli, killAll, mcpChild, pidsNaming, POSIX, realEsbuildApp, type McpChild } from './r2-fixtures.js';

const PRELOAD = pathToFileURL(fileURLToPath(new URL('./bb-031-preload.mjs', import.meta.url))).href;
const TEST_MS = 60_000;

const roots: string[] = [];
const sessions: McpChild[] = [];
afterEach(async () => {
  for (const session of sessions.splice(0)) await session.close();
  for (const root of roots.splice(0)) killAll(pidsNaming(path.join(root, 'admin', 'node_modules', '@esbuild')));
});

function app(): { root: string; bin: string } {
  const root = realEsbuildApp();
  roots.push(root);
  return { root, bin: installOwnCli(root) };
}

interface CheckAnswer {
  ok?: boolean;
  code?: string | null;
  layers?: Record<string, string>;
  diagnostics?: Array<{ code: string; message: string }>;
}

describe('check with its launch folder deleted (BB-031)', () => {
  // The MCP door, deterministic: no race is needed. Not on Windows, where a
  // running process's working folder cannot be removed at all.
  it.skipIf(!POSIX)('MCP: the folder forma mcp was started in is removed before the first check: no findings, twice', async () => {
    const { bin } = app();
    const launch = path.join(tempDir(), 'client-folder');
    mkdirSync(launch);
    const session = await mcpChild(bin, launch);
    sessions.push(session);
    rmdirSync(launch);
    for (const round of [1, 2]) {
      const answer = await session.request('tools/call', { name: 'check', arguments: { noTypes: true } });
      const result = answer.result as { isError?: boolean; structuredContent: CheckAnswer };
      expect(result.isError, `round ${round}`).not.toBe(true);
      expect(result.structuredContent.diagnostics, `round ${round}`).toEqual([]);
      expect(result.structuredContent.layers!.compiler, `round ${round}`).toBe('ran');
    }
  }, TEST_MS);

  // The shell door: the folder goes at the moment esbuild's child is started.
  it.skipIf(!POSIX)('shell: the launch folder is removed as esbuild starts its service: exit 0, no findings, inside 15 s', () => {
    const { root, bin } = app();
    const launch = path.join(root, 'admin', 'gone');
    mkdirSync(launch);
    const env = { ...process.env, FORMA_CLI_REEXEC: '1', BB031_LAUNCH: launch, NODE_OPTIONS: `--import ${PRELOAD}` };
    const r = spawnSync(process.execPath, [bin, 'check', '--no-types', '--json'], { cwd: launch, env, encoding: 'utf8', timeout: 15_000 });
    // The preload did remove it: the test met the race.
    expect(existsSync(launch)).toBe(false);
    expect(r.signal).toBeNull();
    const body = JSON.parse(r.stdout) as CheckAnswer;
    expect(body.diagnostics).toEqual([]);
    expect(body.layers!.compiler).toBe('ran');
    expect(r.status).toBe(0);
  }, TEST_MS);
});

describe('a build service that failed is not a finding against the page (BB-031)', () => {
  const COMPILER: LoadedCompiler = { version: '3.2.0', file: '', formaSsrPlugin: () => ({ name: 'none', setup() {} }), catalogue: () => null, reportsReactiveReads: false };
  const ENTRY = { page: 'home', entry: '/app/admin/src/home/app.tsx', client: '/app/admin/src/home/app.tsx', navigationOwner: false } as SsrEntry;

  for (const message of ['The service was stopped: spawn /app/admin/node_modules/@esbuild/darwin-arm64/bin/esbuild ENOENT', 'The service is no longer running: write EPIPE']) {
    it(`a rejection with no errors[] ("${message.slice(0, 30)}..."): CLI-003, never CHECK-001`, async () => {
      const state = { abandons: 0 };
      const esbuild: LoadedEsbuild = { version: '0', file: '', build: () => Promise.reject(new Error(message)), abandon: () => void state.abandons++ };
      const outcome = await checkEntry(COMPILER, esbuild, ENTRY, '/app/admin').then(
        (found) => ({ found }),
        (err: unknown) => ({ err }),
      );
      expect(outcome).not.toHaveProperty('found');
      expect((outcome as { err: { code?: string; exit?: number; next?: string[] } }).err).toMatchObject({ code: 'CLI-003', exit: 3, next: ['npm install'] });
      // The dead service is given up, so the next call of a session starts a new one.
      expect(state.abandons).toBe(1);
    });
  }
});

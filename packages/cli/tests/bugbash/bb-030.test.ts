// BB-030 (bug bash stage 1 round 2, T1.1 + T1.2 + T1.3): `forma check` never
// answered when a file esbuild's resolver reads ON ITS OWN is a FIFO: a Yarn
// PnP manifest (.pnp.cjs), the package.json of a folder an entry imports, a
// tsconfig.json that extends a package. BB-022's guard lists the files esbuild
// reads, and the list can never be complete: the resolver also reads
// package.json, tsconfig.json and the .pnp files in every folder ABOVE the app
// root, which no walk inside the root reaches. So the class is closed with a
// bound, a deadline on each entry's esbuild.build, and the list is kept only
// for a better message. A2: a read-only command must answer.
//
// The esbuild here is the real one (r2-fixtures.ts): the hang is in its Go
// child, which no stand-in reproduces. Each case runs the built bin in a child
// with the triage's limit (20 s); it failed by timeout before the fix.

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { call, connect, textOf } from '../mcp-client.js';
import { write } from '../fixtures.js';
import { BIN, fifoAt, killAll, pidsNaming, POSIX, realEsbuildApp } from './r2-fixtures.js';

/** The triage's limit for one check. */
const LIMIT_MS = 20_000;
const TEST_MS = 60_000;

interface CheckAnswer {
  ok: boolean;
  info: string[];
  layers: Record<string, string>;
  diagnostics: Array<{ code: string }>;
}

const roots: string[] = [];
function app(): string {
  const root = realEsbuildApp();
  roots.push(root);
  return root;
}

/** The esbuild service children started from a fixture app's node_modules. */
function esbuildChildren(root: string): number[] {
  return pidsNaming(path.join(root, 'admin', 'node_modules', '@esbuild'));
}

// A red run leaves its esbuild child blocked on the FIFO: it is killed here.
afterEach(() => {
  for (const root of roots.splice(0)) killAll(esbuildChildren(root));
});

function check(root: string) {
  const env = { ...process.env, FORMA_CLI_REEXEC: '1' };
  const r = spawnSync(process.execPath, [BIN, 'check', '--no-types', '--json'], { cwd: root, env, encoding: 'utf8', timeout: LIMIT_MS });
  let body: CheckAnswer | null = null;
  try {
    body = JSON.parse(r.stdout) as CheckAnswer;
  } catch {
    // No answer: the run was killed at the limit.
  }
  return { exit: r.status, signal: r.signal, body, left: esbuildChildren(root) };
}

/** The answer every case must give: check answered, the page is skipped in an info line, nothing is a finding, no child is left. */
function expectSkipped(r: ReturnType<typeof check>, page: string): string {
  expect(r.signal).toBeNull();
  expect(r.exit).toBe(0);
  expect(r.body!.diagnostics).toEqual([]);
  const line = r.body!.info.find((l) => l.startsWith(`page ${page} skipped`) || l.startsWith(`page "${page}" skipped`));
  expect(line).toBeDefined();
  expect(r.left).toEqual([]);
  return line!;
}

describe.skipIf(!POSIX)('check answers when a file esbuild reads on its own is a FIFO (BB-030)', () => {
  it('control: the fixture app is clean on the real esbuild', () => {
    const r = check(app());
    expect(r.exit).toBe(0);
    expect(r.body!.layers.compiler).toBe('ran');
    expect(r.body!.info.filter((l) => l.includes('skipped') && l.startsWith('page'))).toEqual([]);
  }, TEST_MS);

  it('a FIFO at admin/.pnp.cjs (T1.1): the pages are skipped with an info line', () => {
    const root = app();
    fifoAt(path.join(root, 'admin', '.pnp.cjs'));
    expectSkipped(check(root), 'home');
  }, TEST_MS);

  it('a FIFO at the package.json of a folder an entry imports (T1.2): the page is skipped, the other page is checked', () => {
    const root = app();
    const entry = path.join(root, 'admin', 'src', 'home', 'app.tsx');
    writeFileSync(entry, `import "./dir";\n${readFileSync(entry, 'utf8')}`);
    fifoAt(path.join(root, 'admin', 'src', 'home', 'dir', 'package.json'));
    const r = check(root);
    expectSkipped(r, 'home');
    expect(r.body!.layers.compiler).toBe('ran');
    expect(r.body!.info.some((l) => l.includes('about') && l.includes('skipped'))).toBe(false);
  }, TEST_MS);

  it('a FIFO at the tsconfig.json of a package admin/tsconfig.json extends (T1.3): the pages are skipped', () => {
    const root = app();
    const admin = path.join(root, 'admin');
    write(path.join(admin, 'node_modules', 'sharedcfg', 'package.json'), JSON.stringify({ name: 'sharedcfg', version: '1.0.0' }));
    fifoAt(path.join(admin, 'node_modules', 'sharedcfg', 'tsconfig.json'));
    write(path.join(admin, 'tsconfig.json'), JSON.stringify({ extends: 'sharedcfg/tsconfig.json', compilerOptions: { strict: true }, include: ['src'] }));
    expectSkipped(check(root), 'home');
  }, TEST_MS);

  // The class test: a name no enumeration inside the root reaches.
  it('a FIFO at package.json in the folder ABOVE the app root: the pages are skipped, by the deadline', () => {
    const root = app();
    fifoAt(path.join(path.dirname(root), 'package.json'));
    const line = expectSkipped(check(root), 'home');
    expect(line).toMatch(/did not finish in \d+ s/);
  }, TEST_MS);

  it('MCP: after a check that met the FIFO, a second check in the same session still answers', async () => {
    const root = app();
    const above = path.join(path.dirname(root), 'package.json');
    fifoAt(above);
    const client = await connect(root);
    const first = await call(client, 'check', { noTypes: true });
    expect(first.isError).not.toBe(true);
    expect(textOf(first)).toMatch(/page "?home"? skipped/);
    // The FIFO is gone: the session's service was stopped, and this call starts a new one.
    spawnSync('rm', ['-f', above]);
    const second = await call(client, 'check', { noTypes: true });
    expect(second.isError).not.toBe(true);
    expect((second.structuredContent as { layers: Record<string, string>; info: string[] }).layers.compiler).toBe('ran');
    expect(textOf(second)).not.toMatch(/page \S+ skipped/);
  }, TEST_MS);
});

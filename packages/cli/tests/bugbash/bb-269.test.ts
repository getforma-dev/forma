// BB-269 (3.2.5 round 2, C.4): pnpm (.pnpm) and npm's install-strategy=linked
// (.store) keep each package in a store folder inside admin/node_modules, with
// a link to it at its usual place. forma mcp took that link for one out of the
// app and refused with CLI-015. It serves the app whose own admin/node_modules
// holds the bin's real path, and only that. Runs the built bin.

import { cpSync, mkdirSync, realpathSync, renameSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';
import { CliRefusal } from '../../src/core/codes.js';
import { BIN_UNDER_ROOT, mcpLaunch } from '../../src/mcp.js';
import { installFakeToolchain } from '../check-fixtures.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { call, textOf } from '../mcp-client.js';
import { scaffold } from '../scaffold-app.js';

const PKG = fileURLToPath(new URL('../..', import.meta.url));

/** Moves the package `name` of an app into `store`, and leaves a link in its place. Returns the node_modules that now holds it. */
function intoStore(root: string, name: string, store: string): string {
  const at = path.join(root, 'admin', 'node_modules', ...name.split('/'));
  const modules = path.join(store, `${name.replace('/', '+')}@1`, 'node_modules');
  const to = path.join(modules, ...name.split('/'));
  mkdirSync(path.dirname(to), { recursive: true });
  renameSync(at, to);
  symlinkSync(path.relative(realpathSync.native(path.dirname(at)), to), at, 'junction');
  return modules;
}

/** An app of the minimal template with this package's built CLI, each package in the store folder when one is named, by its path from admin/node_modules. */
function installed(store: string | null): string {
  const root = scaffold('minimal');
  const modules = path.join(root, 'admin', 'node_modules');
  installFakeToolchain(path.join(root, 'admin'));
  const cli = path.join(root, ...BIN_UNDER_ROOT.slice(0, -2));
  for (const part of ['package.json', 'bin', 'dist', 'knowledge']) cpSync(path.join(PKG, part), path.join(cli, part), { recursive: true });
  let beside = modules;
  if (store !== null) {
    for (const name of ['@getforma/core', '@getforma/build', '@getforma/compiler', 'esbuild']) intoStore(root, name, path.join(modules, store));
    beside = intoStore(root, '@getforma/cli', path.join(modules, store));
  }
  for (const dep of ['zod', '@babel/parser']) {
    mkdirSync(path.dirname(path.join(beside, dep)), { recursive: true });
    symlinkSync(path.join(PKG, 'node_modules', dep), path.join(beside, dep), 'junction');
  }
  return root;
}

const CALLS: Array<[string, Record<string, unknown>]> = [
  ['info', {}],
  ['check', {}],
  ['explain', { code: 'CLI-015' }],
  ['docs', {}],
  ['scaffold', { kind: 'page', name: 'signup', route: '/signup' }],
];

/** What the server started with `bin` answers to each of CALLS, with the app's own path taken out. */
async function answers(root: string, bin = path.join(root, ...BIN_UNDER_ROOT)): Promise<Array<{ tool: string; error: boolean; text: string }>> {
  const transport = new StdioClientTransport({ command: process.execPath, args: [bin, 'mcp'], cwd: root, stderr: 'pipe' });
  let stderr = '';
  transport.stderr?.on('data', (chunk) => (stderr += chunk));
  const client = new Client({ name: 'bb-269', version: '0.0.0' });
  try {
    await client.connect(transport);
    const out = [];
    for (const [tool, args] of CALLS) {
      const result = await call(client, tool, args);
      out.push({ tool, error: result.isError === true, text: textOf(result).replaceAll(root, '<root>').replace(/\b\d+(\.\d+)? m?s\b/g, '<time>') });
    }
    // A plain install says nothing on stderr either.
    expect(stderr).toBe('');
    return out;
  } catch (err) {
    throw new Error(`${String(err)}; stderr: ${stderr}`);
  } finally {
    await client.close();
  }
}

function refusal(bin: string): CliRefusal {
  try {
    mcpLaunch(bin);
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('no refusal');
}

describe.skipIf(process.platform === 'win32')('BB-269: forma mcp serves an install with a store folder in admin/node_modules', () => {
  it('.pnpm and .store: info, check, explain, docs and scaffold answer as in a plain install', async () => {
    const plain = await answers(installed(null));
    expect(plain.filter((a) => a.error)).toEqual([]);
    for (const store of ['.pnpm', '.store']) {
      const root = installed(store);
      expect(mcpLaunch(path.join(root, ...BIN_UNDER_ROOT))).toEqual({ root, modules: null });
      expect(await answers(root)).toEqual(plain);
    }
  }, 120_000);

  it("started by its path in the store, as pnpm's node_modules/.bin/forma starts it: the same app", () => {
    const root = installed('.pnpm');
    expect(mcpLaunch(realpathSync.native(path.join(root, ...BIN_UNDER_ROOT)))).toEqual({ root, modules: null });
  });

  it("a worktree whose admin/node_modules is a link to such an install serves itself and names the other's modules (BB-198)", () => {
    const main = installed('.pnpm');
    const feature = path.join(tempDir(), 'feature');
    write(path.join(feature, 'admin', 'package.json'), '{}');
    const modules = path.join(main, 'admin', 'node_modules');
    symlinkSync(modules, path.join(feature, 'admin', 'node_modules'), 'junction');
    expect(mcpLaunch(path.join(feature, ...BIN_UNDER_ROOT))).toEqual({ root: feature, modules });
  });

  it('a link that leaves admin/node_modules is still refused: a store above admin/, or a folder in no app', async () => {
    const outside: Array<(root: string) => string> = [(root) => path.join(root, 'node_modules', '.pnpm'), () => path.join(tempDir(), '.pnpm')];
    for (const store of outside) {
      const root = makeStack(path.join(tempDir(), 'app'));
      write(path.join(root, ...BIN_UNDER_ROOT), '');
      intoStore(root, '@getforma/cli', store(root));
      expect(refusal(path.join(root, ...BIN_UNDER_ROOT)).code).toBe('CLI-015');
      expect(refusal(realpathSync.native(path.join(root, ...BIN_UNDER_ROOT))).code).toBe('CLI-015');
    }
    const root = installed('../../node_modules/.pnpm');
    await expect(answers(root)).rejects.toThrow(/CLI-015/);
  }, 60_000);
});

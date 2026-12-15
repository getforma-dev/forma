// BB-198 (bug bash round 8, B.1): forma mcp launched from a worktree whose
// admin/node_modules is a link to another checkout's served that other
// checkout, in silence: its root came from the real path of the bin. The root
// comes from the bin path it was launched with, with no link inside it
// followed; stderr says once which folder its node_modules come from. Runs the
// built bin as an MCP client launches it.

import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BIN_UNDER_ROOT, mcpRootFromBin } from '../../src/mcp.js';
import { makeStack, tempDir } from '../fixtures.js';

const PKG = fileURLToPath(new URL('../..', import.meta.url));

/** Two apps, main-app with this package's built CLI installed, and feature-app whose admin/node_modules is a link to main-app's. */
function worktrees(): { main: string; feature: string } {
  const base = tempDir();
  const main = makeStack(path.join(base, 'main-app'));
  const nm = path.join(main, 'admin', 'node_modules');
  const cli = path.join(main, ...BIN_UNDER_ROOT.slice(0, -2));
  for (const part of ['package.json', 'bin', 'dist', 'knowledge']) cpSync(path.join(PKG, part), path.join(cli, part), { recursive: true });
  for (const dep of ['zod', '@babel/parser']) {
    mkdirSync(path.dirname(path.join(nm, dep)), { recursive: true });
    symlinkSync(path.join(PKG, 'node_modules', dep), path.join(nm, dep), 'junction');
  }
  const feature = makeStack(path.join(base, 'feature-app'));
  rmSync(path.join(feature, 'admin', 'node_modules'), { recursive: true, force: true });
  symlinkSync(nm, path.join(feature, 'admin', 'node_modules'), 'junction');
  return { main, feature };
}

describe('BB-198: forma mcp serves the app it was launched from', () => {
  it('the root of a bin reached through a linked admin/node_modules is the launch path\'s app', () => {
    const { feature } = worktrees();
    expect(path.basename(mcpRootFromBin(path.join(feature, ...BIN_UNDER_ROOT)))).toBe('feature-app');
  });

  it('the launched server answers for feature-app and says once on stderr where its node_modules come from', async () => {
    const { feature } = worktrees();
    const child = spawn(process.execPath, [path.join(feature, ...BIN_UNDER_ROOT), 'mcp'], { cwd: feature, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.stdin.on('error', () => {});
    const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
    const answer = (id: number) =>
      new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no answer ${id} in 20 s; stderr ${stderr}`)), 20_000);
        const look = () => {
          const line = stdout.split('\n').find((l) => l.includes(`"id":${id}`));
          if (line === undefined) return;
          clearTimeout(timer);
          child.stdout.off('data', look);
          resolve(line);
        };
        child.stdout.on('data', look);
        look();
      });
    const send = (msg: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
    try {
      send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bb-198', version: '0.0.0' } } });
      await answer(1);
      send({ method: 'notifications/initialized' });
      send({ id: 2, method: 'tools/call', params: { name: 'info', arguments: {} } });
      const info = await answer(2);
      expect(info).toContain('feature-app');
      expect(info).not.toContain('main-app');
      child.stdin.end();
      await exited;
      expect(stderr.split('\n').filter((l) => l.includes('main-app'))).toHaveLength(1);
      expect(stderr).toContain('node_modules');
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await exited;
      }
    }
  }, 60_000);
});

// Fixtures of the round 2 bug bash tests (BB-030 on): a stack app whose
// esbuild is the REAL one (this package's own install, copied in with its
// platform binary), because these defects live in what esbuild does on its own
// account: its Go resolver reads files no plugin sees, and its service child is
// spawned in the working folder the module captured at load. The compiler is
// the fast suite's stand-in (check-fixtures.ts); the real one runs in
// scripts/e2e-table.mjs.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILD_TS, FAKE_COMPILER } from '../check-fixtures.js';
import { makeStack, tempDir, write } from '../fixtures.js';

export const BIN = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));
export const POSIX = process.platform !== 'win32';
const PKG = fileURLToPath(new URL('../..', import.meta.url));

const OWN_ESBUILD = path.dirname(createRequire(import.meta.url).resolve('esbuild/package.json'));

/** Copies this package's esbuild, and the platform package beside it, under `npmDir/node_modules`. */
export function installRealEsbuild(npmDir: string): void {
  const nm = path.join(npmDir, 'node_modules');
  cpSync(OWN_ESBUILD, path.join(nm, 'esbuild'), { recursive: true });
  const platforms = path.join(path.dirname(OWN_ESBUILD), '@esbuild');
  if (existsSync(platforms)) {
    for (const name of readdirSync(platforms)) cpSync(path.join(platforms, name), path.join(nm, '@esbuild', name), { recursive: true });
  }
}

/**
 * A stack app at `<temp>/app` (so a test can plant a file ABOVE the app root,
 * in `<temp>`), with the stand-in compiler, the real esbuild, a build.ts and
 * its two entries. Returns the app root.
 */
export function realEsbuildApp(): string {
  const root = makeStack(path.join(tempDir(), 'app'), { core: '3.2.0', build: '3.2.0', compiler: '3.2.0' });
  const admin = path.join(root, 'admin');
  const nm = path.join(admin, 'node_modules');
  write(path.join(nm, '@getforma', 'compiler', 'package.json'), JSON.stringify({ name: '@getforma/compiler', version: '3.2.0', type: 'module', exports: { '.': { import: './dist/index.js' } } }));
  write(path.join(nm, '@getforma', 'compiler', 'dist', 'index.js'), FAKE_COMPILER);
  installRealEsbuild(admin);
  write(path.join(admin, 'build.ts'), BUILD_TS);
  for (const page of ['home', 'about']) write(path.join(admin, 'src', page, 'app.tsx'), "import { mount } from '@getforma/core';\n");
  write(path.join(admin, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, jsx: 'preserve', moduleResolution: 'bundler', module: 'esnext', target: 'es2022' }, include: ['src'] }));
  return root;
}

/** Puts a FIFO at the absolute path `file`, in place of whatever is there. */
export function fifoAt(file: string): void {
  rmSync(file, { force: true });
  write(path.join(path.dirname(file), '.keep'), '');
  const r = spawnSync('mkfifo', [file]);
  if (r.status !== 0) throw new Error(`mkfifo failed: ${r.stderr}`);
}

/** The pids of processes whose command line names `needle` (the esbuild binary under a fixture app). POSIX only. */
export function pidsNaming(needle: string): number[] {
  const r = spawnSync('ps', ['-Ao', 'pid=,args='], { encoding: 'utf8' });
  return r.stdout
    .split('\n')
    .filter((line) => line.includes(needle))
    .map((line) => Number(line.trim().split(/\s+/)[0]))
    .filter((pid) => Number.isInteger(pid) && pid !== process.pid);
}

/** Kills what a failing run left behind, so a red test leaves no process. */
export function killAll(pids: number[]): void {
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
}

/**
 * Installs this package's built CLI at `<root>/admin/node_modules/@getforma/cli`
 * (a copy, so the bin's real path is under the app, as `forma mcp` requires;
 * its runtime dependencies are links to this package's). Returns the bin.
 */
export function installOwnCli(root: string): string {
  const nm = path.join(root, 'admin', 'node_modules');
  const cli = path.join(nm, '@getforma', 'cli');
  for (const part of ['package.json', 'bin', 'dist', 'knowledge']) cpSync(path.join(PKG, part), path.join(cli, part), { recursive: true });
  for (const dep of ['zod', '@babel/parser']) {
    mkdirSync(path.dirname(path.join(nm, dep)), { recursive: true });
    symlinkSync(path.join(PKG, 'node_modules', dep), path.join(nm, dep), 'junction');
  }
  return path.join(cli, 'bin', 'forma.js');
}

export interface McpChild {
  child: ChildProcess;
  /** Sends a request and resolves with its response, or rejects after `ms`. */
  request(method: string, params: unknown, ms?: number): Promise<{ result?: Record<string, unknown>; error?: unknown }>;
  notify(method: string): void;
  close(): Promise<void>;
}

/** `forma mcp` as a stdio child started in `cwd`, already initialized. */
export async function mcpChild(bin: string, cwd: string): Promise<McpChild> {
  const child = spawn(process.execPath, [bin, 'mcp'], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map<number, (message: { result?: Record<string, unknown>; error?: unknown }) => void>();
  let buffer = '';
  let nextId = 1;
  child.stdin!.on('error', () => {});
  child.stdout!.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8');
    for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
      const message = JSON.parse(buffer.slice(0, i)) as { id?: number; result?: Record<string, unknown>; error?: unknown };
      buffer = buffer.slice(i + 1);
      if (typeof message.id === 'number') waiting.get(message.id)?.(message);
    }
  });
  const send = (message: unknown) => void child.stdin!.write(`${JSON.stringify(message)}\n`);
  const session: McpChild = {
    child,
    request(method, params, ms = 20_000) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no answer to ${method} within ${ms} ms`)), ms);
        waiting.set(id, (message) => {
          clearTimeout(timer);
          resolve(message);
        });
        send({ jsonrpc: '2.0', id, method, params });
      });
    },
    notify: (method) => send({ jsonrpc: '2.0', method }),
    async close() {
      child.stdin!.end();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 2_000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
  };
  await session.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'forma-cli-test', version: '0' } });
  session.notify('notifications/initialized');
  return session;
}

// Fixtures of the round 2 bug bash tests (BB-030 on): a stack app whose
// esbuild is the REAL one (this package's own install, copied in with its
// platform binary), because these defects live in what esbuild does on its own
// account: its Go resolver reads files no plugin sees, and its service child is
// spawned in the working folder the module captured at load. The compiler is
// the fast suite's stand-in (check-fixtures.ts); the real one runs in
// scripts/e2e-table.mjs.

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILD_TS, FAKE_COMPILER } from '../check-fixtures.js';
import { makeStack, tempDir, write } from '../fixtures.js';

export const BIN = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));
export const POSIX = process.platform !== 'win32';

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

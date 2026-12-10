// BB-030, the bound itself and each member of its class (the fix commit's
// tests): the deadline in checkEntry and checkEntries on a stand-in esbuild
// whose build never settles, the session toolchain's abandon() beside D57, and
// the names the walk now answers at once (the better message).

import { spawnSync } from 'node:child_process';
import { cpSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkEntries, checkEntry, type LoadedCompiler, type LoadedEsbuild } from '../../src/core/compiler.js';
import type { SsrEntry } from '../../src/core/entries.js';
import { oddSourceFrom } from '../../src/core/source-guard.js';
import { stalledPageInfo, unbuiltPageInfo } from '../../src/core/render.js';
import { sessionToolchain } from '../../src/core/toolchain.js';
import { makeCheckApp } from '../check-fixtures.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { BIN, fifoAt, POSIX } from './r2-fixtures.js';

const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));

const COMPILER: LoadedCompiler = {
  version: '3.2.0',
  file: '',
  formaSsrPlugin: () => ({ name: 'none', setup() {} }),
  catalogue: () => null,
  reportsReactiveReads: false,
};

function entry(page: string): SsrEntry {
  return { page, entry: `/app/admin/src/${page}/app.tsx`, client: `/app/admin/src/${page}/app.tsx`, navigationOwner: false } as SsrEntry;
}

/** An esbuild whose build never settles for the pages in `hung`, and counts its stops. */
function hangingEsbuild(hung: Set<string>) {
  const calls: string[] = [];
  const state = { stops: 0, abandons: 0 };
  const esbuild: LoadedEsbuild = {
    version: '0',
    file: '',
    build: (options) => {
      const page = path.basename(path.dirname((options.entryPoints as string[])[0]));
      calls.push(page);
      return hung.has(page) ? new Promise(() => {}) : Promise.resolve({});
    },
    stop: () => void state.stops++,
  };
  return { esbuild, calls, state };
}

describe('the deadline on one entry (BB-030)', () => {
  it('a build that never settles: the page is reported stalled, has no findings, and the service is stopped', async () => {
    const { esbuild, state } = hangingEsbuild(new Set(['home']));
    const stalled: Array<[string, number | null]> = [];
    const t0 = performance.now();
    const found = await checkEntry(COMPILER, esbuild, entry('home'), '/app/admin', undefined, { deadlineMs: 50, onStalled: (page, ms) => stalled.push([page, ms]) });
    expect(found).toEqual([]);
    expect(stalled).toEqual([['home', 50]]);
    expect(state.stops).toBe(1);
    expect(performance.now() - t0).toBeLessThan(2_000);
  });

  it('a handle with abandon(): that is called, not stop()', async () => {
    const { esbuild, state } = hangingEsbuild(new Set(['home']));
    esbuild.abandon = () => void state.abandons++;
    await checkEntry(COMPILER, esbuild, entry('home'), '/app/admin', undefined, { deadlineMs: 20 });
    expect(state).toEqual({ stops: 0, abandons: 1 });
  });

  it('a build that finishes in time is not stalled and stops nothing', async () => {
    const { esbuild, state } = hangingEsbuild(new Set());
    const stalled: string[] = [];
    await checkEntry(COMPILER, esbuild, entry('home'), '/app/admin', undefined, { deadlineMs: 5_000, onStalled: (page) => stalled.push(page) });
    expect(stalled).toEqual([]);
    expect(state.stops).toBe(0);
  });

  it('a rejection that arrives after the deadline is not an unhandled rejection', async () => {
    let reject: (err: Error) => void = () => {};
    const esbuild: LoadedEsbuild = { version: '0', file: '', build: () => new Promise((_, r) => (reject = r)), stop: () => {} };
    const unhandled: unknown[] = [];
    const onUnhandled = (err: unknown) => unhandled.push(err);
    process.on('unhandledRejection', onUnhandled);
    try {
      await checkEntry(COMPILER, esbuild, entry('home'), '/app/admin', undefined, { deadlineMs: 20 });
      reject(new Error('The service was stopped'));
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
    expect(unhandled).toEqual([]);
  });
});

describe('the bound on a whole run (BB-030)', () => {
  it('the other pages are still built; after a stall the deadline is the shorter one', async () => {
    const { esbuild, calls } = hangingEsbuild(new Set(['a', 'c']));
    const stalled: Array<[string, number | null]> = [];
    await checkEntries(COMPILER, esbuild, ['a', 'b', 'c'].map(entry), '/app/admin', undefined, {
      deadlineMs: 60,
      afterStallMs: 20,
      onStalled: (page, ms) => stalled.push([page, ms]),
    });
    expect(calls).toEqual(['a', 'b', 'c']);
    expect(stalled).toEqual([
      ['a', 60],
      ['c', 20],
    ]);
  });

  it('after maxStalled stalls the pages left are not built, and each is reported', async () => {
    const pages = ['a', 'b', 'c', 'd', 'e'];
    const { esbuild, calls } = hangingEsbuild(new Set(pages));
    const stalled: Array<[string, number | null]> = [];
    await checkEntries(COMPILER, esbuild, pages.map(entry), '/app/admin', undefined, { deadlineMs: 20, afterStallMs: 10, maxStalled: 2, onStalled: (page, ms) => stalled.push([page, ms]) });
    expect(calls).toEqual(['a', 'b']);
    expect(stalled).toEqual([
      ['a', 20],
      ['b', 10],
      ['c', null],
      ['d', null],
      ['e', null],
    ]);
  });

  it('the info lines say what happened, in whole seconds', () => {
    expect(stalledPageInfo('home', 6_000)).toBe('page home skipped: its bundle did not finish in 6 s; a file its build reads may not be a regular file');
    expect(unbuiltPageInfo('about', 3)).toBe('page about skipped: the bundles of 3 pages before it did not finish, so it was not built');
  });
});

describe("the session's service after an abandoned build (BB-030, beside D57)", () => {
  const stops = () => (globalThis as { __formaFakeStops?: number }).__formaFakeStops ?? 0;

  it('the only call holding the service: it is stopped at once, and the next call gets a working handle', async () => {
    const root = makeCheckApp(tempDir());
    const npmDir = path.join(root, 'admin');
    const session = sessionToolchain();
    const first = await session.esbuild(npmDir);
    const before = stops();
    await first.abandon!();
    expect(stops()).toBe(before + 1);
    await first.stop!();
    // Released after the stop: no second stop.
    expect(stops()).toBe(before + 1);
    const second = await session.esbuild(npmDir);
    expect(typeof second.build).toBe('function');
    await second.stop!();
    expect(stops()).toBe(before + 1);
    await session.close!();
  });

  it('another call holds the service (D57): nothing is stopped until that call lets go', async () => {
    const root = makeCheckApp(tempDir());
    const npmDir = path.join(root, 'admin');
    const session = sessionToolchain();
    const stalledCall = await session.esbuild(npmDir);
    const otherCall = await session.esbuild(npmDir);
    const before = stops();
    await stalledCall.abandon!();
    await stalledCall.stop!();
    // The other call's build is still running on the service.
    expect(stops()).toBe(before);
    await otherCall.stop!();
    expect(stops()).toBe(before + 1);
    // Stopped once: a later release with nothing abandoned stops nothing.
    const later = await session.esbuild(npmDir);
    await later.stop!();
    expect(stops()).toBe(before + 1);
    await session.close!();
  });
});

describe.skipIf(!POSIX)('names the walk answers at once (BB-030, the better message)', () => {
  function sources(): { root: string; entry: string } {
    const root = tempDir();
    const entry = path.join(root, 'admin', 'src', 'home', 'app.tsx');
    write(entry, "import './dir';\nexport {};\n");
    write(path.join(root, 'admin', 'tsconfig.json'), JSON.stringify({ extends: 'sharedcfg/tsconfig.json' }));
    return { root, entry };
  }

  for (const name of ['.pnp.cjs', '.pnp.js', '.pnp.data.json']) {
    it(`a FIFO at admin/${name}, and at the app root`, () => {
      for (const dir of ['admin', '.']) {
        const { root, entry } = sources();
        const file = path.join(root, dir, name);
        fifoAt(file);
        expect(oddSourceFrom(entry, root)).toEqual({ file, why: 'not-file' });
      }
    });
  }

  it("a FIFO at the package.json of a folder an entry imports ('./dir')", () => {
    const { root, entry } = sources();
    const file = path.join(root, 'admin', 'src', 'home', 'dir', 'package.json');
    fifoAt(file);
    expect(oddSourceFrom(entry, root)).toEqual({ file, why: 'not-file' });
  });

  it('a FIFO at the tsconfig.json of a package a tsconfig.json extends, in any of the three spellings', () => {
    for (const [spec, rel] of [
      ['sharedcfg/tsconfig.json', 'sharedcfg/tsconfig.json'],
      ['sharedcfg/base', 'sharedcfg/base.json'],
      ['sharedcfg', 'sharedcfg/tsconfig.json'],
    ]) {
      const { root, entry } = sources();
      write(path.join(root, 'admin', 'tsconfig.json'), JSON.stringify({ extends: spec }));
      const file = path.join(root, 'admin', 'node_modules', ...rel.split('/'));
      fifoAt(file);
      expect(oddSourceFrom(entry, root)).toEqual({ file, why: 'not-file' });
    }
  });

  it('a clean tree, with a package extends that exists, is not odd', () => {
    const { root, entry } = sources();
    write(path.join(root, 'admin', 'node_modules', 'sharedcfg', 'tsconfig.json'), '{}');
    write(path.join(root, 'admin', 'src', 'home', 'dir', 'package.json'), '{"main":"x.js"}');
    expect(oddSourceFrom(entry, root)).toBeNull();
  });
});

// Class member 3 (TypeScript): every read of the types layer goes through its
// bounded host, a package `extends` included. Alone here, with no compiler
// installed, because the compiler layer met the file first everywhere else.
describe.skipIf(!POSIX)('the types layer alone on a package extends that is a FIFO (BB-030)', () => {
  // Integration with BB-052 (#261): a config in the `extends` chain that the
  // CLI withheld makes the layer n/a, with the file named in an info line.
  // Before, TypeScript was told the file was missing and the layer ran on
  // part of the options, with TS6053. The bound (no hang) is BB-030's.
  it('check answers on the real TypeScript: no hang; the layer is n/a and the file is named (BB-052)', () => {
    const root = makeStack(tempDir(), { core: '3.2.0', build: '3.2.0' });
    const admin = path.join(root, 'admin');
    cpSync(OWN_TS, path.join(admin, 'node_modules', 'typescript'), { recursive: true });
    write(path.join(admin, 'src', 'home', 'app.ts'), 'export const n: number = 1;\n');
    write(path.join(admin, 'tsconfig.json'), JSON.stringify({ extends: 'sharedcfg/tsconfig.json', compilerOptions: { strict: true, noEmit: true, skipLibCheck: true }, include: ['src'] }));
    write(path.join(admin, 'node_modules', 'sharedcfg', 'package.json'), JSON.stringify({ name: 'sharedcfg', version: '1.0.0' }));
    fifoAt(path.join(admin, 'node_modules', 'sharedcfg', 'tsconfig.json'));
    const r = spawnSync(process.execPath, [BIN, 'check', '--json'], { cwd: root, env: { ...process.env, FORMA_CLI_REEXEC: '1' }, encoding: 'utf8', timeout: 20_000 });
    expect(r.signal).toBeNull();
    const body = JSON.parse(r.stdout) as { layers: Record<string, string>; info: string[]; diagnostics: Array<{ code: string; message: string }> };
    expect(body.layers).toMatchObject({ compiler: 'n/a', types: 'n/a' });
    expect(body.diagnostics.filter((d) => d.code.startsWith('TS'))).toEqual([]);
    expect(body.info).toContain("types layer n/a: tsconfig.json extends a config that was not read, so the options are not the app's");
    expect(body.info.some((line) => line.startsWith('types layer skipped ') && line.includes('sharedcfg/tsconfig.json') && line.endsWith(': it is not a regular file'))).toBe(true);
  }, 60_000);
});

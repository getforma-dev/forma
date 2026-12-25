// BB-068, the members of its class (the fix commit's tests): the worker the
// compiler layer runs in (src/core/compiler-host.ts, compiler-worker.ts).
// A. What crosses is plain data, and it is what the engine gives on a caller's
//    own thread: findings, the refusal of a dead service.
// B. D57 as D65d updates it, for the worker: one worker serves a session's
//    calls and is kept across them; a stall replaces it, at once when the call
//    that met it is the only holder, else when the last holder lets go.
// C. A terminated worker's esbuild child goes with it in a session that lives
//    on: one service is left, the new worker's (the real esbuild, over stdio).
//
// The worker is the built one (dist/compiler-worker.js): `npm test` builds
// before it runs the suite.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { CliRefusal } from '../../src/core/codes.js';
import { checkEntry, loadCompiler, loadEsbuild } from '../../src/core/compiler.js';
import { compilerWorker, type CompilerWorker } from '../../src/core/compiler-host.js';
import type { SsrEntry } from '../../src/core/entries.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { killAll, pidsNaming, POSIX, realEsbuildApp } from './r2-fixtures.js';
import { installCli, mcpChild } from './r3-fixtures.js';

const WORKER = pathToFileURL(path.resolve(import.meta.dirname, '..', '..', 'dist', 'compiler-worker.js'));

const open: CompilerWorker[] = [];
function worker(): CompilerWorker {
  const w = compilerWorker({ file: WORKER });
  open.push(w);
  return w;
}
afterEach(async () => {
  for (const w of open.splice(0)) await w.close();
});

function entry(root: string, page: string): SsrEntry {
  const file = path.join(root, 'admin', 'src', page, 'app.tsx');
  return { page, entry: file, client: file, navigationOwner: false };
}

/**
 * A compiler that writes one line to loads.txt each time a thread loads it,
 * and blocks its thread for good on a page whose entry says `// block`.
 */
const COUNTING_COMPILER = `
import { appendFileSync, readFileSync } from 'node:fs';
appendFileSync(new URL('./loads.txt', import.meta.url), 'loaded\\n');
export function formaSsrPlugin(options) {
  return {
    name: 'counts-its-loads',
    setup(build) {
      build.onStart(() => {
        if (readFileSync(options.entryPoint, 'utf8').includes('// block')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
      });
    },
  };
}
`;

function countingApp(pages: { home?: string; about?: string } = {}): { root: string; npmDir: string; loads: () => number } {
  const root = makeCheckApp(tempDir(), pages);
  const dist = path.join(root, 'admin', 'node_modules', '@getforma', 'compiler', 'dist');
  write(path.join(dist, 'index.js'), COUNTING_COMPILER);
  const file = path.join(dist, 'loads.txt');
  return { root, npmDir: path.join(root, 'admin'), loads: () => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0) };
}

describe('A. what crosses from the worker is plain data, the same as on the calling thread (BB-068)', () => {
  it("a page's findings: equal to checkEntry's on this thread", async () => {
    const root = makeCheckApp(tempDir(), { home: '// report: BUILD-501 3 7 a signal\n// note: BUILD-205 4 1 a note\n// esbuild: 9 2 Unexpected "}"\n' });
    const npmDir = path.join(root, 'admin');
    const here = await checkEntry((await loadCompiler(npmDir)).compiler!, await loadEsbuild(npmDir), entry(root, 'home'), npmDir);
    const there = await worker().entry(npmDir, entry(root, 'home'));
    expect(there).toEqual(here);
    expect(there.map((d) => d.code)).toEqual(['BUILD-501', 'BUILD-205', 'CHECK-001']);
  });

  it('a dead esbuild service: the CLI-003 refusal crosses as a refusal, and the kept worker runs the next build on a new service', async () => {
    const root = makeCheckApp(tempDir());
    const npmDir = path.join(root, 'admin');
    write(
      path.join(npmDir, 'node_modules', 'esbuild', 'lib', 'main.js'),
      "let dead = true;\nexports.build = async () => { if (dead) throw new Error('The service is no longer running: write EPIPE'); return {}; };\nexports.stop = () => { dead = false; };\n",
    );
    const w = worker();
    const refusal = await w.entry(npmDir, entry(root, 'home')).catch((err: unknown) => err);
    expect(refusal).toBeInstanceOf(CliRefusal);
    expect(refusal).toMatchObject({ code: 'CLI-003', exit: 3, next: ['npm install'] });
    expect((refusal as CliRefusal).message).toBe("esbuild's build service did not run (EPIPE), so no page was checked; run npm install, then forma check again");
    // The stand-in's stop() is what revives it: the same worker, the same module.
    expect(await w.entry(npmDir, entry(root, 'home'))).toEqual([]);
  });
});

describe('B. one worker per session, replaced only after a stall (BB-068, D57 as D65d updates it)', () => {
  it('kept across calls: the compiler is loaded once', async () => {
    const { root, npmDir, loads } = countingApp();
    const w = worker();
    await w.entry(npmDir, entry(root, 'home'));
    await w.entry(npmDir, entry(root, 'about'));
    await Promise.all([w.entry(npmDir, entry(root, 'home')), w.entry(npmDir, entry(root, 'about'))]);
    expect(loads()).toBe(1);
  });

  it('a blocked thread: the page is stalled at its deadline, the worker is replaced, and the next call is answered', async () => {
    const { root, npmDir, loads } = countingApp({ home: '// block\n' });
    const w = worker();
    const stalled: Array<[string, number | null]> = [];
    const t0 = performance.now();
    expect(await w.entry(npmDir, entry(root, 'home'), undefined, { deadlineMs: 300, onStalled: (page, ms) => stalled.push([page, ms]) })).toEqual([]);
    expect(stalled).toEqual([['home', 300]]);
    expect(performance.now() - t0).toBeLessThan(5_000);
    expect(await w.entry(npmDir, entry(root, 'about'))).toEqual([]);
    expect(loads()).toBe(2);
  });

  it('another call holds the worker when one stalls: it is not ended under that call, and both are answered', async () => {
    const { root, npmDir, loads } = countingApp({ home: '// block\n' });
    const w = worker();
    await w.entry(npmDir, entry(root, 'about'));
    const stalled: string[] = [];
    // Both go to the one worker; home blocks its thread, so about cannot finish either.
    const [home, about] = await Promise.all([
      w.entry(npmDir, entry(root, 'home'), undefined, { deadlineMs: 300, onStalled: (page) => stalled.push(page) }),
      w.entry(npmDir, entry(root, 'about'), undefined, { deadlineMs: 1_500, onStalled: (page) => stalled.push(page) }),
    ]);
    expect([home, about]).toEqual([[], []]);
    expect(stalled).toEqual(['home', 'about']);
    // One worker served all three; only the call after the last release starts the second.
    expect(loads()).toBe(1);
    expect(await w.entry(npmDir, entry(root, 'about'))).toEqual([]);
    expect(loads()).toBe(2);
  });
});

describe.skipIf(!POSIX)("C. a terminated worker's esbuild child does not outlive it in a session that lives on (BB-068)", () => {
  it('MCP over stdio, the real esbuild, a compiler that blocks after the service started', async () => {
    const root = realEsbuildApp();
    write(
      path.join(root, 'admin', 'node_modules', '@getforma', 'compiler', 'dist', 'index.js'),
      "export function formaSsrPlugin(options) {\n  return { name: 'blocks', setup(build) { build.onLoad({ filter: /.*/ }, () => { if (options.page === 'home') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); return undefined; }); } };\n}\n",
    );
    installCli(root);
    const children = () => pidsNaming(path.join(root, 'admin', 'node_modules', '@esbuild'));
    const session = await mcpChild(root);
    try {
      const first = await session.call('check', { noTypes: true });
      expect((first.structuredContent as { info: string[] }).info).toContain('page home skipped: its bundle did not finish in 6 s; a file its build reads may not be a regular file');
      expect(first.structuredContent).toMatchObject({ layers: { compiler: 'ran' } });
      // The session is still up, with the one service of its new worker (the
      // page after the stall was built on it); the esbuild of the terminated
      // worker is gone.
      await expect.poll(() => children().length, { timeout: 5_000 }).toBe(1);
      const kept = children();
      // Again: the stall replaces the worker once more, and still one service is left.
      await session.call('check', { noTypes: true });
      await expect.poll(() => children().length, { timeout: 5_000 }).toBe(1);
      expect(children()).not.toEqual(kept);
      expect(await session.close()).toBe(0);
      await expect.poll(children, { timeout: 5_000 }).toEqual([]);
    } finally {
      await session.close();
      killAll(children());
    }
  }, 60_000);
});

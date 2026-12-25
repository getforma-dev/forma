// BB-069, the members of its class (the fix commit's tests).
// A. The errno of a service failure is read from the error's code field, then
//    from its text; EMFILE and ENFILE are the machine's state wherever they
//    show (D66f); ENOENT and EPIPE keep CLI-003 with npm ci, as main pins
//    (tests/bugbash/bb-031-class.test.ts:252).
// B. The one-shot door's guard: an uncaught error before the answer is the
//    tool's failure in the door's own words, never a Node stack.
// C. A stall with the process out of file handles (the triage's state at
//    `ulimit -n 18`) is the machine's state too, and still counts as a stall.
// D. An MCP session over stdio lives through it.

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { compilerLayer } from '../../src/commands/check.js';
import { CliRefusal } from '../../src/core/codes.js';
import { checkEntry, errnoOf, type LoadedCompiler, type LoadedEsbuild } from '../../src/core/compiler.js';
import { compilerWorker, handleProbe, type CompilerWorker } from '../../src/core/compiler-host.js';
import type { SsrEntry } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { machinePageInfo, unbuiltPageInfo } from '../../src/core/render.js';
import { freshToolchain } from '../../src/core/toolchain.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { BIN } from './r2-fixtures.js';
import { checkBin, installCli, mcpChild } from './r3-fixtures.js';
import { unspawnableEsbuild } from './bb-069.test.js';

const WORKER = pathToFileURL(path.resolve(import.meta.dirname, '..', '..', 'dist', 'compiler-worker.js'));
const COMPILER: LoadedCompiler = { version: '3.2.0', file: '', formaSsrPlugin: () => ({ name: 'none', setup() {} }), catalogue: () => null, reportsReactiveReads: false };
const ENTRY = { page: 'home', entry: '/app/admin/src/home/app.tsx', client: '/app/admin/src/home/app.tsx', navigationOwner: false } as SsrEntry;

const open: CompilerWorker[] = [];
afterEach(async () => {
  for (const w of open.splice(0)) await w.close();
});

function app(esbuild: string): string {
  const root = makeCheckApp(tempDir());
  write(path.join(root, 'admin', 'node_modules', 'esbuild', 'lib', 'main.js'), esbuild);
  return root;
}

describe('A. the errno of a service failure (BB-069)', () => {
  it('errnoOf: the code field first, then the text; a Node error code is not an errno', () => {
    expect(errnoOf(Object.assign(new Error('spawn /x/esbuild EMFILE'), { code: 'EMFILE' }))).toBe('EMFILE');
    expect(errnoOf(Object.assign(new Error('write EPIPE'), { code: 'ENFILE' }))).toBe('ENFILE');
    expect(errnoOf(new Error('The service is no longer running: write EPIPE'))).toBe('EPIPE');
    expect(errnoOf(Object.assign(new Error('worker'), { code: 'ERR_WORKER_INIT_FAILED' }))).toBeUndefined();
    expect(errnoOf(new TypeError("Cannot read properties of undefined (reading 'on')"))).toBeUndefined();
    expect(errnoOf(null)).toBeUndefined();
  });

  for (const errno of ['EMFILE', 'ENFILE']) {
    it(`on the calling thread, a bare rejection that names ${errno}: the page is skipped as the machine's state, the service is given up`, async () => {
      let stops = 0;
      const esbuild: LoadedEsbuild = { version: '0', file: '', build: () => Promise.reject(new Error(`The service was stopped: spawn /x/esbuild ${errno}`)), stop: () => void stops++ };
      const machine: Array<[string, string]> = [];
      expect(await checkEntry(COMPILER, esbuild, ENTRY, '/app/admin', undefined, { onMachine: (page, e) => machine.push([page, e]) })).toEqual([]);
      expect(machine).toEqual([['home', errno]]);
      expect(stops).toBe(1);
    });
  }

  it('the late error wins when it names no handle left, whatever the rejection says', async () => {
    const esbuild: LoadedEsbuild = { version: '0', file: '', build: () => Promise.reject(new Error('The service is no longer running: write EPIPE')) };
    const machine: string[] = [];
    await checkEntry(COMPILER, esbuild, ENTRY, '/app/admin', undefined, { onMachine: (_page, e) => machine.push(e), lateError: async () => Object.assign(new Error('spawn x EMFILE'), { code: 'EMFILE' }) });
    expect(machine).toEqual(['EMFILE']);
  });

  for (const errno of ['ENOENT', 'EPIPE']) {
    it(`control, the built bin: a service that cannot be spawned for ${errno} keeps CLI-003 with npm install, exit 3`, () => {
      const r = checkBin(app(unspawnableEsbuild(errno)));
      expect(r.body).toMatchObject({ ok: false, code: 'CLI-003', next: ['cd admin && npm install'] });
      expect(r.body!.message).toBe(`esbuild's build service did not run (${errno}), so no page was checked; run npm install in admin/, then forma check again`);
      expect(r.exit).toBe(3);
      expect(r.stderr).toBe('');
    });
  }

  it('control, on the calling thread: a bare rejection with no errno keeps CLI-003 in the words main pins', async () => {
    const esbuild: LoadedEsbuild = { version: '0', file: '', build: () => Promise.reject(new Error('The service is no longer running: write EPIPE')) };
    const err = await checkEntry(COMPILER, esbuild, ENTRY, '/app/admin').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CliRefusal);
    expect((err as CliRefusal).message).toBe("esbuild's build service did not run (EPIPE), so no page was checked; run npm install, then forma check again");
  });
});

describe("B. the one-shot door's guard (BB-069)", () => {
  // An 'error' event nobody listens to, on the main thread, while the layers
  // run: a timer set as the compiler loads fires while its first page builds
  // in the worker, outside every await of the run.
  const EARLY_ON_MAIN = `
import { EventEmitter } from 'node:events';
import { isMainThread } from 'node:worker_threads';
if (isMainThread) setTimeout(() => new EventEmitter().emit('error', new Error('a dependency broke')), 0);
export function formaSsrPlugin() {
  return { name: 'none', setup() {} };
}
`;

  it("an uncaught error before the answer: the tool's failure in the door's words, exit 1, no Node stack", () => {
    const root = makeCheckApp(tempDir());
    write(path.join(root, 'admin', 'node_modules', '@getforma', 'compiler', 'dist', 'index.js'), EARLY_ON_MAIN);
    const json = checkBin(root);
    expect(JSON.parse(json.stdout)).toMatchObject({ ok: false, code: null, message: 'a dependency broke' });
    expect(json.exit).toBe(1);
    expect(json.stderr).toBe('');
    const text = spawnSync(process.execPath, [BIN, 'check', '--no-types'], { cwd: root, env: { ...process.env, FORMA_CLI_REEXEC: '1' }, encoding: 'utf8', timeout: 20_000 });
    expect(text.stderr.trim()).toBe('forma: internal error: "a dependency broke"');
    expect(text.status).toBe(1);
  });
});

describe('C. a stall with the process out of file handles (BB-068, BB-069, D66f)', () => {
  const BLOCKS = "export function formaSsrPlugin() {\n  return { name: 'blocks', setup(build) { build.onStart(() => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); }); } };\n}\n";

  it('handleProbe: a process with handles to spare answers undefined', () => {
    expect(handleProbe()).toBeUndefined();
  });

  it("the worker's deadline passed and the probe says EMFILE: the page's line is the machine's, and it counts as a stall", async () => {
    const root = makeCheckApp(tempDir());
    write(path.join(root, 'admin', 'node_modules', '@getforma', 'compiler', 'dist', 'index.js'), BLOCKS);
    const w = compilerWorker({ file: WORKER, probe: () => 'EMFILE' });
    open.push(w);
    const stalled: Array<[string, number | null, string | undefined]> = [];
    const file = path.join(root, 'admin', 'src', 'home', 'app.tsx');
    await w.entry(path.join(root, 'admin'), { page: 'home', entry: file, client: file, navigationOwner: false }, undefined, { deadlineMs: 200, onStalled: (page, ms, errno) => stalled.push([page, ms, errno]) });
    expect(stalled).toEqual([['home', 200, 'EMFILE']]);
  });

  it('the layer: each page says the machine had no file handle left, and the run stays bounded', async () => {
    const pages = ['a', 'b', 'c', 'd', 'e'];
    const root = makeCheckApp(
      tempDir(),
      {},
      `import { build } from '@getforma/build';\nawait build({ app: 'fake', ssr: true, entryPoints: [${pages.map((p) => `{ entry: 'src/${p}/app.tsx', outfile: '${p}.js' }`).join(', ')}], routes: {}, outputDir: 'dist' });\n`,
    );
    for (const p of pages) write(path.join(root, 'admin', 'src', p, 'app.tsx'), 'export {};\n');
    write(path.join(root, 'admin', 'node_modules', '@getforma', 'compiler', 'dist', 'index.js'), BLOCKS);
    const w = compilerWorker({ file: WORKER, probe: () => 'ENFILE' });
    open.push(w);
    const layer = await compilerLayer(findProject(root), { root, aliases: [root] }, { ...freshToolchain, worker: w });
    expect(layer.state).toBe('n/a');
    expect(layer.info).toEqual([
      machinePageInfo('a', 'ENFILE'),
      machinePageInfo('b', 'ENFILE'),
      machinePageInfo('c', 'ENFILE'),
      unbuiltPageInfo('d', 3),
      unbuiltPageInfo('e', 3),
      'compiler layer n/a: every server-rendered entry was skipped',
    ]);
  }, 30_000);
});

describe('D. an MCP session over stdio lives through a service that cannot be spawned (BB-069)', () => {
  it("EMFILE: the pages are skipped as the machine's state, twice, and the session ends cleanly", async () => {
    const root = app(unspawnableEsbuild('EMFILE'));
    installCli(root);
    const session = await mcpChild(root);
    try {
      for (let i = 0; i < 2; i++) {
        const answer = await session.call('check', { noTypes: true });
        expect(answer.isError).not.toBe(true);
        const info = (answer.structuredContent as { info: string[] }).info;
        expect(info).toContain(machinePageInfo('home', 'EMFILE'));
        expect(info).toContain(machinePageInfo('about', 'EMFILE'));
        expect(JSON.stringify(answer)).not.toContain('npm ci');
      }
      expect(session.stderr()).toBe('');
      expect(await session.close()).toBe(0);
    } finally {
      await session.close();
    }
  }, 60_000);
});

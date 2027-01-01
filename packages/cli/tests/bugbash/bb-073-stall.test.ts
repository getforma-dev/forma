// BB-073, the integration's fix-up: a service that does not answer, or is
// dead, must cost check one deadline, not one for each file, and every file
// that was not checked has its line.
//
// Until FORMA-586 esbuild was asked about up to 20 files in turn
// (unparsedFiles, transformVerdict), and the asking stopped at the first
// answer that was lost. Now it is asked once, for one bundle of all pages
// (src/core/bundle.ts), so there is one deadline by construction. What this
// file protects is the same:
// 1. The answer says when it is the service's failure and not the file's.
// 2. One deadline, on this thread (a fake service that never answers) and
//    through the worker, and the files' lines.

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { pagesBundle } from '../../src/commands/check.js';
import { bundlePages, type Bundled } from '../../src/core/bundle.js';
import type { LoadedEsbuild } from '../../src/core/compiler.js';
import { compilerWorker, type CompilerWorker } from '../../src/core/compiler-host.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { lintLayer, onceOnly } from '../../src/core/lint.js';
import { findProject } from '../../src/core/project.js';
import { freshToolchain, type Toolchain } from '../../src/core/toolchain.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const open: CompilerWorker[] = [];
afterEach(async () => {
  for (const w of open.splice(0)) await w.close();
});

/** A browser page whose three modules forma's parser cannot read. The app has an esbuild, which each test gives its own. */
function threeUnparsed(): { root: string; admin: string } {
  const root = makeStack(path.join(tempDir(), 'app'), { core: '3.2.0', build: '3.2.0' });
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'node_modules', 'esbuild', 'package.json'), JSON.stringify({ name: 'esbuild', version: '0.28.2', main: 'lib/main.js' }));
  write(
    path.join(admin, 'build.ts'),
    "import { build } from '@getforma/build';\nawait build({ app: 't', ssr: true, entryPoints: [{ entry: 'src/main.tsx', outfile: 'app.js', ssr: false }], routes: {}, outputDir: 'dist' });\n",
  );
  write(path.join(admin, 'src', 'main.tsx'), "import './a';\nimport './b';\nimport './c';\n");
  for (const name of ['a.ts', 'b.ts', 'c.ts']) write(path.join(admin, 'src', name), 'function (\n');
  return { root, admin };
}

/** The lint layer as check makes it, with the bundle that `toolchain` gives within `deadlineMs`. */
async function lint(root: string, toolchain: Toolchain, deadlineMs?: number) {
  const project = findProject(root);
  const config = readBuildConfig(project)!;
  const ctx = { root, aliases: [root] };
  const layer = lintLayer(project, config, ctx, { bundle: await pagesBundle(project, config, ctx, toolchain, undefined, undefined, deadlineMs) });
  onceOnly(layer, [], [], ctx);
  return layer;
}

const NOT_CHECKED = ['a', 'b', 'c'].map((name) => `admin/src/${name}.ts was not checked: forma's parser could not read it at 1:10`);
const NOT_BUNDLED = (why: string) => `the imports, style sheets and packages of the pages were not checked: ${why}; forma verify build runs the real build`;

/** An esbuild whose build is `build`, counting the stops it is given. */
function fakeEsbuild(build: LoadedEsbuild['build']): LoadedEsbuild & { stops: number } {
  const fake = { version: '0', file: '', build, stops: 0, stop: () => void fake.stops++ };
  return fake;
}

describe("1. the answer tells the service's failure from the file's (BB-073)", () => {
  it('a service that never answers, and one that is dead: no bundle, and the service is given up', async () => {
    const { root, admin } = threeUnparsed();
    const request = { npmDir: admin, root, entries: [path.join(admin, 'src', 'main.tsx')], deadlineMs: 30 };
    const silent = fakeEsbuild(() => new Promise(() => {}));
    expect(await bundlePages(silent, request)).toStrictEqual({ kind: 'none', why: 'stalled', ms: 30 });
    expect(silent.stops).toBe(1);
    const dead = fakeEsbuild(() => Promise.reject(new Error('The service is no longer running: write EPIPE')));
    expect(await bundlePages(dead, request)).toStrictEqual({ kind: 'none', why: 'service', errno: 'EPIPE' });
    expect(dead.stops).toBe(1);
  });

  it('an app with no file to ask about: esbuild is not asked, and nothing is lost', async () => {
    const { root, admin } = threeUnparsed();
    write(path.join(admin, 'build.ts'), "import { build } from '@getforma/build';\nawait build({ app: 't', entryPoints: [], routes: {}, outputDir: 'dist' });\n");
    let loads = 0;
    const layer = await lint(root, { ...freshToolchain, esbuild: async () => (loads++, fakeEsbuild(() => new Promise(() => {}))) }, 30);
    expect(loads).toBe(0);
    expect(layer.info).toEqual([]);
  });

  it('a worker that died before it answered: no bundle, and why', async () => {
    const { root, admin } = threeUnparsed();
    const gone = path.join(tempDir(), 'gone-worker.mjs');
    write(gone, 'process.exit(0);\n');
    const w = compilerWorker({ file: pathToFileURL(gone) });
    open.push(w);
    expect(await w.bundle({ npmDir: admin, root, entries: [path.join(admin, 'src', 'a.ts')] })).toStrictEqual({ kind: 'none', why: 'service' });
  });
});

describe('2. a service that is lost costs one deadline (BB-073)', () => {
  it('on this thread, a fake service that never answers is asked once: one deadline, and every file has its line', async () => {
    const { root } = threeUnparsed();
    let asks = 0;
    let loads = 0;
    const toolchain: Toolchain = {
      ...freshToolchain,
      esbuild: async () => {
        loads++;
        return fakeEsbuild(() => {
          asks++;
          return new Promise(() => {});
        });
      },
    };
    const layer = await lint(root, toolchain, 30);
    expect({ asks, loads }).toEqual({ asks: 1, loads: 1 });
    expect(layer.diagnostics).toEqual([]);
    expect(layer.info).toEqual([NOT_BUNDLED('esbuild did not bundle the pages in 1 s'), ...NOT_CHECKED]);
  });

  it('through the worker, a lost answer is one answer too; an answer about the files is their verdict', async () => {
    const { root, admin } = threeUnparsed();
    const asked: string[][] = [];
    const worker = (answer: Bundled): CompilerWorker => ({
      entry: async () => [],
      bundle: async (request) => {
        asked.push(request.entries.map((file) => path.basename(file)));
        return answer;
      },
      close: async () => {},
    });
    const lost = await lint(root, { ...freshToolchain, worker: worker({ kind: 'none', why: 'stalled', ms: 10_000 }) });
    expect(asked).toEqual([['main.tsx']]);
    expect(lost.diagnostics).toEqual([]);
    expect(lost.info).toEqual([NOT_BUNDLED('esbuild did not bundle the pages in 10 s'), ...NOT_CHECKED]);

    // esbuild rejects one of the three, and takes the two that only forma's parser cannot read.
    const src = (name: string) => path.join(admin, 'src', name);
    const files = ['main.tsx', 'a.ts', 'b.ts', 'c.ts'].map(src);
    const answered = await lint(root, {
      ...freshToolchain,
      worker: worker({
        kind: 'bundle',
        errors: [{ text: 'Expected identifier but found "("', file: src('b.ts'), line: 1, column: 9, lineText: 'function (', plugin: '' }],
        inputs: [{ file: files[0], imports: files.slice(1).map((file) => ({ file, original: `./${path.basename(file, '.ts')}`, external: false })) }, ...files.slice(1).map((file) => ({ file, imports: [] }))],
        own: files,
        outside: [],
        unread: [],
        replaced: [src('b.ts')],
        passes: 2,
      }),
    });
    expect(answered.diagnostics.map((d) => [d.code, path.basename(d.file), d.line, d.column])).toEqual([['CHECK-001', 'b.ts', 1, 10]]);
    expect(answered.info).toEqual([NOT_CHECKED[0], NOT_CHECKED[2]]);
  });
});

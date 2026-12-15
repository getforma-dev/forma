// BB-073, the integration's fix-up: unparsedFiles asks esbuild about up to 20
// files in turn, each with its own deadline. A service that does not answer,
// or is dead, will not answer the next file either, so the asking stops at the
// first such answer: a broken service costs one deadline, not twenty. The
// files after it get the 'not checked' line unasked, as the ones past the 20.
// 1. The verdict says when it is the service's failure and not the file's.
// 2. unparsedFiles stops asking: on this thread (a fake service that never
//    answers) and through the worker.

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { unparsedFiles } from '../../src/commands/check.js';
import { transformVerdict, type LoadedEsbuild, type TransformVerdict } from '../../src/core/compiler.js';
import { compilerWorker, type CompilerWorker } from '../../src/core/compiler-host.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { lintLayer } from '../../src/core/lint.js';
import { findProject } from '../../src/core/project.js';
import { freshToolchain, type Toolchain } from '../../src/core/toolchain.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const open: CompilerWorker[] = [];
afterEach(async () => {
  for (const w of open.splice(0)) await w.close();
});

/** A browser page whose three modules forma's parser cannot read. */
function threeUnparsed(): { root: string; admin: string } {
  const root = makeStack(path.join(tempDir(), 'app'), { core: '3.2.0', build: '3.2.0' });
  const admin = path.join(root, 'admin');
  write(
    path.join(admin, 'build.ts'),
    "import { build } from '@getforma/build';\nawait build({ app: 't', ssr: true, entryPoints: [{ entry: 'src/main.tsx', outfile: 'app.js', ssr: false }], routes: {}, outputDir: 'dist' });\n",
  );
  write(path.join(admin, 'src', 'main.tsx'), "import './a';\nimport './b';\nimport './c';\n");
  for (const name of ['a.ts', 'b.ts', 'c.ts']) write(path.join(admin, 'src', name), 'function (\n');
  return { root, admin };
}

function lint(root: string) {
  const project = findProject(root);
  return lintLayer(project, readBuildConfig(project), { root, aliases: [root] });
}

const NOT_CHECKED = ['a', 'b', 'c'].map((name) => `admin/src/${name}.ts was not checked: forma's parser could not read it at 1:10`);

/** An esbuild whose transform is `transform`, counting the stops it is given. */
function fakeEsbuild(transform: LoadedEsbuild['transform']): LoadedEsbuild & { stops: number } {
  const fake = { version: '0', file: '', build: async () => ({}), transform, stops: 0, stop: () => void fake.stops++ };
  return fake;
}

describe("1. the verdict tells the service's failure from the file's (BB-073)", () => {
  it('a service that never answers, and one that is dead: unknown, and lost', async () => {
    const { admin } = threeUnparsed();
    const file = path.join(admin, 'src', 'a.ts');
    const silent = fakeEsbuild(() => new Promise(() => {}));
    expect(await transformVerdict(silent, file, 30)).toStrictEqual({ verdict: 'unknown', lost: true });
    expect(silent.stops).toBe(1);
    const dead = fakeEsbuild(() => Promise.reject(new Error('The service is no longer running: write EPIPE')));
    expect(await transformVerdict(dead, file, 30)).toStrictEqual({ verdict: 'unknown', lost: true });
  });

  it('a file esbuild is not asked about is unknown, and not lost', async () => {
    const { admin } = threeUnparsed();
    const never = fakeEsbuild(() => new Promise(() => {}));
    expect(await transformVerdict(never, path.join(admin, 'src', 'gone.ts'), 30)).toStrictEqual({ verdict: 'unknown' });
    expect(await transformVerdict(never, path.join(admin, 'build.html'), 30)).toStrictEqual({ verdict: 'unknown' });
    expect(await transformVerdict({ version: '0', file: '', build: async () => ({}) }, path.join(admin, 'src', 'a.ts'), 30)).toStrictEqual({ verdict: 'unknown' });
  });

  it('a worker that died before it answered: unknown, and lost', async () => {
    const { admin } = threeUnparsed();
    const gone = path.join(tempDir(), 'gone-worker.mjs');
    write(gone, 'process.exit(0);\n');
    const w = compilerWorker({ file: pathToFileURL(gone) });
    open.push(w);
    expect(await w.transform(admin, path.join(admin, 'src', 'a.ts'))).toStrictEqual({ verdict: 'unknown', lost: true });
  });
});

describe('2. unparsedFiles stops asking at the first lost answer (BB-073)', () => {
  it('on this thread, a fake service that never answers is asked once: one deadline, and every file has its line', async () => {
    const { root, admin } = threeUnparsed();
    const layer = lint(root);
    expect(layer.unparsed).toHaveLength(3);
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
    await unparsedFiles(layer, new Set(), admin, { root, aliases: [root] }, toolchain, 30);
    expect({ asks, loads }).toEqual({ asks: 1, loads: 1 });
    expect(layer.diagnostics).toEqual([]);
    expect(layer.info).toEqual(NOT_CHECKED);
  });

  it("through the worker, a lost answer ends the asking too; an answer about the file does not", async () => {
    const { root, admin } = threeUnparsed();
    const asked: string[] = [];
    const worker = (answers: TransformVerdict[]): CompilerWorker => ({
      entry: async () => [],
      transform: async (_npmDir, file) => {
        asked.push(path.basename(file));
        return answers.shift() ?? { verdict: 'unknown' };
      },
      close: async () => {},
    });
    const lost = lint(root);
    await unparsedFiles(lost, new Set(), admin, { root, aliases: [root] }, { ...freshToolchain, worker: worker([{ verdict: 'unknown', lost: true }]) });
    expect(asked).toEqual(['a.ts']);
    expect(lost.diagnostics).toEqual([]);
    expect(lost.info).toEqual(NOT_CHECKED);

    // 'unknown' with no word of the service (a file esbuild is not asked about) is that file's answer only.
    asked.length = 0;
    const answered = lint(root);
    await unparsedFiles(answered, new Set(), admin, { root, aliases: [root] }, { ...freshToolchain, worker: worker([{ verdict: 'unknown' }, { verdict: 'rejected', line: 1, column: 10, text: 'Expected identifier but found "("' }, { verdict: 'unknown', lost: true }]) });
    expect(asked).toEqual(['a.ts', 'b.ts', 'c.ts']);
    expect(answered.diagnostics.map((d) => [d.code, path.basename(d.file), d.line, d.column])).toEqual([['CHECK-001', 'b.ts', 1, 10]]);
    expect(answered.info).toEqual([NOT_CHECKED[0], NOT_CHECKED[2]]);
  });
});

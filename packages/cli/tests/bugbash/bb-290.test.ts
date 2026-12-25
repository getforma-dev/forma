// BB-290 (3.2.6 bug hunt, round 2, B.2): verify said done although a file
// outside admin/ that the build had bundled changed while it ran: one of a linked
// package, or one that a relative import or a path of tsconfig.json leads to. The
// frontend's inputs are the files that the build reads, wherever they are.

import { mkdirSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { changedInputs, snapshotInputs, type InputSources } from '../../src/core/inputs.js';
import { lintApp, tsconfig, type Given } from '../lint-app.js';
import { write } from '../fixtures.js';
import { stackApp, stubCargo, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const FAR = '../../../packages/ui';
const UI: Given = {
  files: { [`${FAR}/package.json`]: '{ "name": "@acme/ui", "main": "src/index.ts" }', [`${FAR}/src/index.ts`]: "export * from './part';\n", [`${FAR}/src/part.ts`]: 'export const a = 1;\n', [`${FAR}/src/alone.ts`]: 'export {};\n' },
  links: { 'node_modules/@acme/ui': '../../../../../packages/ui' },
};
const at = (root: string, file: string) => path.join(root, 'admin', ...file.split('/'));
const snap = (root: string, more: InputSources = {}) => snapshotInputs(root, [path.join(root, 'admin/dist')], { npmDir: path.join(root, 'admin'), rust: false, ...more });

/** What counts as changed when each of the files gets another text between two snapshots. */
function changed(root: string, files: string[]): string[] {
  const before = snap(root);
  for (const file of files) write(at(root, file), 'edited\n');
  return changedInputs(before, snap(root)).map((file) => path.relative(path.join(root, 'admin'), file).split(path.sep).join('/'));
}

describe('BB-290: a file outside the npm folder that the build reads is an input', () => {
  it.each([
    ['a module of a linked package', "import '@acme/ui';\n", UI, `${FAR}/src/part.ts`],
    ['the package.json that leads to it', "import '@acme/ui';\n", UI, `${FAR}/package.json`],
    ['a relative import, inside the app root', "import '../../../shared/a';\n", { files: { '../shared/a.ts': 'export {};\n' } }, '../shared/a.ts'],
    ['JSON', "import a from '../../../shared/a.json';\nconsole.log(a);\n", { files: { '../shared/a.json': '{}' } }, '../shared/a.json'],
    ['a style sheet, and what it imports', "import '../../../shared/a.css';\n", { files: { '../shared/a.css': "@import './b.css';\n", '../shared/b.css': 'p {}\n' } }, '../shared/b.css'],
    ['a path of tsconfig.json', "import '@shared/a';\n", { files: { 'tsconfig.json': tsconfig({ paths: { '@shared/*': ['../../../shared/*'] } }), '../../../shared/a.ts': 'export {};\n' } }, '../../../shared/a.ts'],
    ['a config that tsconfig.json extends', "export {};\nimport '@/x';\n", { files: { 'tsconfig.json': tsconfig({}, { extends: '../../../base.json' }), '../../../base.json': '{}' } }, '../../../base.json'],
  ] as Array<[string, string, Given, string]>)('%s', (_what, home, given, file) => {
    expect(changed(lintApp(home, given), [file])).toEqual([file]);
  });

  it('what no module of the pages imports is none, and neither is an installed package', () => {
    const root = lintApp("import '@acme/ui';\nimport 'words';\n", { ...UI, files: { ...UI.files, '../node_modules/words/index.js': 'export {};\n' } });
    expect(changed(root, [`${FAR}/src/alone.ts`, '../node_modules/words/index.js'])).toEqual([]);
  });

  it('a file that only another changed file led to is not named with it, and a deleted one is', () => {
    const root = lintApp("import '@acme/ui';\n", UI);
    expect(changed(root, [`${FAR}/src/index.ts`])).toEqual([`${FAR}/src/index.ts`]);
    const other = lintApp("import '@acme/ui';\n", UI);
    const before = snap(other);
    rmSync(at(other, `${FAR}/src/part.ts`));
    expect(changedInputs(before, snap(other))).toHaveLength(1);
  });

  it('entries that build.ts does not say: from every source of the npm folder', () => {
    const root = lintApp("import '@acme/ui';\n", { ...UI, files: { ...UI.files, 'build.ts': "import { build } from '@getforma/build';\nawait build(options());\n" } });
    expect(changed(root, [`${FAR}/src/part.ts`])).toEqual([`${FAR}/src/part.ts`]);
  });

  it('what cannot be followed out of the npm folder is told', () => {
    const told = (home: string) => {
      const unwatched: string[] = [];
      snap(lintApp(home), { unwatched: ({ file, line }) => unwatched.push(`${path.basename(file)}:${line}`) });
      return unwatched;
    };
    expect(told('const l = String(Math.random());\nimport(`../../../shared/${l}.ts`);\n')).toEqual(['app.tsx:2']);
    expect(told('const l = String(Math.random());\nimport(`../about/${l}.tsx`);\n')).toEqual([]);
  });
});

describe.skipIf(process.platform === 'win32')('BB-290: verify', () => {
  function app(home: string): string {
    const root = stackApp(WRITES_MANIFEST());
    write(at(root, 'src/home/app.tsx'), home);
    write(path.join(root, 'shared/ui.ts'), 'export {};\n');
    return root;
  }
  const FAILS = "echo 'error: could not compile `app`' >&2\nexit 101";

  it('is stale by the name of a shared file that changed while cargo ran', async () => {
    const r = await verify(app("import '../../../shared/ui';\n"), 'full', stubCargo(`echo '// edit' >> shared/ui.ts\n${FAILS}`));
    expect(r.data).toMatchObject({ stale: true, done: false });
    expect(r.data.info).toContain('inputs changed while verify ran: shared/ui.ts');
  }, 60_000);

  it('names a file outside the app root by its place alone', async () => {
    const root = app("import '@acme/far';\n");
    const far = path.join(root, '..', `${path.basename(root)}-far`);
    write(path.join(far, 'package.json'), '{ "main": "index.ts" }');
    write(path.join(far, 'index.ts'), 'export const word = 1;\n');
    mkdirSync(at(root, 'node_modules/@acme'), { recursive: true });
    symlinkSync(far, at(root, 'node_modules/@acme/far'));
    const r = await verify(root, 'full', stubCargo(`echo '// secret-word' >> '${far}/index.ts'\n${FAILS}`));
    rmSync(far, { recursive: true });
    expect(r.data.info).toContain('inputs changed while verify ran: "<outside-root>/index.ts"');
    expect(JSON.stringify(r.data)).not.toMatch(/secret-word|-far/);
  }, 60_000);

  it('says once what it did not watch', async () => {
    const r = await verify(app('const l = String(1);\nimport(`../../../shared/${l}.ts`);\n'), 'build');
    expect(r.data.info.filter((line) => line.includes('not watched'))).toEqual([expect.stringMatching(/admin\/src\/home\/app\.tsx:2:8/)]);
    const quiet = await verify(app("import '../../../shared/ui';\n"), 'build');
    expect(quiet.data.info.join('\n')).not.toContain('not watched');
  }, 60_000);
});

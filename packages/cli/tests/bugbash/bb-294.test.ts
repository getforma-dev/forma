// BB-294 (3.2.7 bug hunt, A.1): where an app pins another esbuild than
// @getforma/build needs, npm keeps two copies, and the build loads the one
// below @getforma/build. forma check took the one on top: with an old pin there,
// CHECK-001 on an app that builds. Both layers, the session and the test for a
// missing program now take the copy that the build loads.

import { mkdirSync, readFileSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { loadEsbuild } from '../../src/core/compiler.js';
import { sessionToolchain } from '../../src/core/toolchain.js';
import { ownVersion } from '../../src/core/versions.js';
import { installRealEsbuild } from '../check-fixtures.js';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp } from '../lint-app.js';
import { pidsNaming, POSIX } from './r2-fixtures.js';
import { checkBin } from './r3-fixtures.js';

const BUILD = 'node_modules/@getforma/build';
const NESTED = `${BUILD}/node_modules/esbuild`;
const at = (root: string, name: string) => path.join(root, 'admin', ...name.split('/'));

/** In place of the esbuild on top, one as old as 0.14: it does not know an option that the build sets. */
function oldOnTop(root: string): void {
  write(at(root, 'node_modules/esbuild/package.json'), JSON.stringify({ name: 'esbuild', version: '0.14.54', main: 'lib/main.js' }));
  write(at(root, 'node_modules/esbuild/lib/main.js'), `exports.build = async () => { throw Object.assign(new Error('Build failed'), { errors: [{ text: 'Invalid option in build() call: "packages"', pluginName: '', location: null }] }); };\nexports.stop = () => {};\n`);
}

/** An app with an old esbuild on top, and the one that its build needs below @getforma/build. */
function twoCopies(home: string, ssr = false): string {
  const root = lintApp(home, { ssr });
  oldOnTop(root);
  installRealEsbuild(at(root, BUILD));
  return root;
}

describe('BB-294: check bundles with the esbuild that the build loads', () => {
  it.each(DOORS)('%s: an older one on top, on a browser page and on a server-rendered one', async (_door, door) => {
    for (const ssr of [false, true]) {
      expect((await check(twoCopies("import './part';\n", ssr), door)).found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 1, 8, 'Could not resolve "./part"']]);
      expect((await check(twoCopies('export {};\n', ssr), door)).data).toMatchObject({ ok: true, total: 0, layers: { lint: 'ran' } });
    }
  }, 60_000);

  it('the built CLI, whose bundles run in a worker', () => {
    expect(checkBin(twoCopies('export {};\n', true)).body).toMatchObject({ ok: true, total: 0 });
  }, 60_000);

  it("pnpm's store: the copy beside the real folder of @getforma/build", async () => {
    const root = twoCopies('export {};\n');
    const store = at(root, 'node_modules/.pnpm/@getforma+build@3.2.0/node_modules');
    mkdirSync(path.join(store, '@getforma'), { recursive: true });
    renameSync(at(root, NESTED), path.join(store, 'esbuild'));
    renameSync(at(root, `${BUILD}/node_modules/@esbuild`), path.join(store, '@esbuild'));
    rmSync(at(root, `${BUILD}/node_modules`), { recursive: true });
    renameSync(at(root, BUILD), path.join(store, '@getforma', 'build'));
    symlinkSync(path.join(store, '@getforma', 'build'), at(root, BUILD), 'junction');
    expect((await check(root)).data).toMatchObject({ ok: true, total: 0 });
  });

  it('no copy on top at all', async () => {
    const root = twoCopies("import './part';\n");
    rmSync(at(root, 'node_modules/esbuild'), { recursive: true });
    expect((await check(root)).found).toHaveLength(1);
  });

  it('the one on top, where @getforma/build is not there, or is a link to a folder outside the app', async () => {
    const root = lintApp('export {};\n');
    rmSync(at(root, BUILD), { recursive: true });
    const top = at(root, 'node_modules/esbuild');
    const file = async () => path.relative(top, (await loadEsbuild(path.join(root, 'admin'))).file).split(path.sep).join('/');
    expect(await file()).toBe('lib/main.js');
    installRealEsbuild(path.join(root, '..', '..', 'other', 'build'));
    write(path.join(root, '..', '..', 'other', 'build', 'package.json'), '{"name":"@getforma/build","version":"3.2.0"}');
    symlinkSync(path.join(root, '..', '..', 'other', 'build'), at(root, BUILD), 'junction');
    expect(await file()).toBe('lib/main.js');
  });

  it('a session takes the other copy once an install has moved it', async () => {
    const root = lintApp('export {};\n');
    const session = sessionToolchain();
    const loaded = async () => path.relative(at(root, 'node_modules'), (await session.esbuild(path.join(root, 'admin'))).file).split(path.sep).join('/');
    expect(await loaded()).toBe('esbuild/lib/main.js');
    oldOnTop(root);
    installRealEsbuild(at(root, BUILD));
    expect(await loaded()).toBe('@getforma/build/node_modules/esbuild/lib/main.js');
    await session.close?.();
  });

  it('the program that is missing is the one of that copy: the lockfile is named as the cause (BB-271)', async () => {
    const root = twoCopies('export {};\n');
    const program = `@esbuild/${process.platform}-${process.arch}`;
    const esbuild = { version: '0.28.1', optionalDependencies: { [program]: '0.28.1' } };
    write(at(root, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/@getforma/core': { version: '3.2.0' }, 'node_modules/@getforma/build': { version: '3.2.0' }, 'node_modules/esbuild': { version: '0.14.54' }, [NESTED]: esbuild } }));
    write(at(root, `${NESTED}/lib/main.js`), "throw new Error('no program');\n");
    rmSync(at(root, `${BUILD}/node_modules/@esbuild`), { recursive: true });
    // A refusal, and no answer with findings.
    expect(await DOORS[0][1](root)).toMatchObject({ code: 'CLI-003', message: expect.stringContaining('package-lock.json was made on another platform') });
  });

  // The compiler asks the copy that it finds itself for its transforms, the one on top: as in the locked install of each template.
  it.skipIf(!POSIX)("the service of the compiler's copy ends with the run, and with the session", async () => {
    const root = lintApp('export {};\n', { ssr: true });
    for (const dir of ['.', BUILD]) installRealEsbuild(at(root, dir), { copy: true });
    const compiler = at(root, 'node_modules/@getforma/compiler/dist/index.js');
    write(compiler, `import { transformSync } from 'esbuild';\n${readFileSync(compiler, 'utf8').replace('export function formaSsrPlugin(options) {', "$&\n  transformSync('1');")}`);
    const running = () => pidsNaming(at(root, 'node_modules/@esbuild')).length + pidsNaming(at(root, `${BUILD}/node_modules/@esbuild`)).length;
    const none = () => expect.poll(running, { timeout: 5_000 }).toBe(0);

    const { data } = await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: ownVersion() });
    expect(data).toMatchObject({ ok: true, layers: { compiler: 'ran' } });
    await none();

    const session = sessionToolchain();
    await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: ownVersion(), toolchain: session });
    expect(running()).toBeGreaterThan(0);
    await session.close!();
    await none();
  }, 60_000);
});

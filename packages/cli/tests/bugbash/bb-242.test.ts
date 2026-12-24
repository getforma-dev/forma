// BB-242 (3.2.4 bug hunt, B.1): the app imports a package that npm links in
// from a folder outside the app root (`npm i ../../packages/fmt`). A type error
// in it fails the app's own tsc; `forma check` said "no findings (layers run:
// compiler, lint, types)" and not that it had left the package out. One line
// names such a package, once whatever number of its files is imported, and
// nothing of what they hold is shown. An installed package stays silent.

import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CheckData } from '../../src/core/render.js';
import { resetTypesSessions } from '../../src/core/types.js';
import { makeCheckApp } from '../check-fixtures.js';
import { write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';

const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
/** A name that TypeScript's message about a file would quote. */
const SECRET = 'ghpFAKE0123456789';
const WRONG = (name: string) => `export const ${name}: ${SECRET} = 1;\nexport interface Row { id: number }\n`;

let mono: string;
let app: string;

/** Links `<mono>/<target>` as a package of the folder `from`, as npm does. */
function link(from: string, name: string, target: string): void {
  const at = path.join(from, 'node_modules', ...name.split('/'));
  mkdirSync(path.dirname(at), { recursive: true });
  symlinkSync(path.join(mono, ...target.split('/')), at, 'junction');
}

beforeAll(() => {
  mono = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-bb242-')));
  app = makeCheckApp(path.join(mono, 'apps', 'shop'), { about: 'export {};\n' });
  const admin = path.join(app, 'admin');
  cpSync(OWN_TS, path.join(admin, 'node_modules', 'typescript'), { recursive: true });
  write(path.join(admin, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', lib: ['ES2022'], types: [] }, include: ['src'] }));

  const files: Record<string, string> = {
    'packages/fmt/package.json': JSON.stringify({ name: '@acme/fmt', description: SECRET, exports: { '.': './src/index.ts' } }),
    'packages/fmt/src/index.ts': `export * from './more';\n${WRONG('LIMIT')}`,
    'packages/fmt/src/more.ts': WRONG('MORE').split('\n')[0],
    'packages/script/package.json': JSON.stringify({ name: '@acme/script', main: 'index.js' }),
    'packages/script/index.js': 'exports.run = () => 1;\n',
    'packages/outer/package.json': JSON.stringify({ name: '@acme/outer', main: 'index.ts' }),
    'packages/outer/index.ts': "export { LEAST } from '@acme/inner';\n",
    'packages/inner/package.json': JSON.stringify({ name: '@acme/inner', main: 'index.ts' }),
    'packages/inner/index.ts': WRONG('LEAST'),
    'packages/shapes/package.json': JSON.stringify({ name: '@acme/shapes', types: 'index.d.ts' }),
    'packages/shapes/index.d.ts': 'export interface Shape { id: number }\n',
    'node_modules/hoisted/package.json': JSON.stringify({ name: 'hoisted', main: 'index.ts' }),
    'node_modules/hoisted/index.ts': WRONG('HOISTED'),
    'store/node_modules/kept/package.json': JSON.stringify({ name: 'kept', main: 'index.ts' }),
    'store/node_modules/kept/index.ts': WRONG('KEPT'),
  };
  for (const [name, text] of Object.entries(files)) write(path.join(mono, ...name.split('/')), text);
  for (const name of ['fmt', 'script', 'outer', 'shapes']) link(admin, `@acme/${name}`, `packages/${name}`);
  link(path.join(mono, 'packages', 'outer'), '@acme/inner', 'packages/inner');
  link(admin, 'kept', 'store/node_modules/kept');
}, 60_000);

afterAll(() => rmSync(mono, { recursive: true, force: true }));
beforeEach(resetTypesSessions);

const DOORS: Array<[string, (args: { noTypes?: boolean }) => Promise<CheckData>]> = [
  ['the shell', async ({ noTypes }) => JSON.parse((await forma(app, ['check', '--json', ...(noTypes ? ['--no-types'] : [])])).out) as CheckData],
  ['forma mcp', async (args) => (await call(await connect(app), 'check', args)).structuredContent as unknown as CheckData],
];

/** The home page holds `source`: what check says is outside the app root. */
async function outside(source: string, args: { noTypes?: boolean } = {}, door = DOORS[0][1]): Promise<string[]> {
  write(path.join(app, 'admin', 'src', 'home', 'app.tsx'), source);
  const data = await door(args);
  // The app's own code is clean, and what is not read is no finding.
  expect(data).toMatchObject({ ok: true, total: 0 });
  expect(JSON.stringify(data)).not.toContain(SECRET);
  expect(JSON.stringify(data)).not.toContain(mono);
  return data.info.filter((line) => line.includes('outside the app root'));
}

const FMT = "import { LIMIT, MORE } from '@acme/fmt';\nexport const most = [LIMIT, MORE];\n";
const named = (...names: string[]) => names.map((name) => expect.stringContaining(name));

describe.each(DOORS)('BB-242, %s: a package that npm links in from outside the app root', (_door, door) => {
  it.each([
    ['TypeScript', {}],
    ['the lint alone (--no-types)', { noTypes: true }],
  ])('is named once, by %s', async (_layer, args) => {
    expect(await outside(FMT, args, door)).toEqual(named('@acme/fmt'));
  });

  it('control: an installed package stays silent, in a node_modules above the app or by a link into one', async () => {
    expect(await outside("import { HOISTED } from 'hoisted';\nimport { KEPT } from 'kept';\nexport const both = [HOISTED, KEPT];\n", {}, door)).toEqual([]);
  });
});

describe('BB-242: however it is imported', () => {
  it.each([
    ['by its name and by its path', `${FMT}export * from '../../../../../packages/fmt/src/more';\n`, ['@acme/fmt']],
    ['for a type alone', "import type { Row } from '@acme/fmt';\nexport const row: Row = { id: 1 };\n", ['@acme/fmt']],
    ['with import()', "export const later = () => import('@acme/fmt');\n", ['@acme/fmt']],
    ['a package of JavaScript, which TypeScript does not read', "import { run } from '@acme/script';\nrun();\n", ['@acme/script']],
    ['a package that links in another', "import { LEAST } from '@acme/outer';\nexport const least = LEAST;\n", ['<outside-root>/inner', '@acme/outer']],
  ])('%s: one line for each package', async (_how, source, names) => {
    expect((await outside(source)).sort()).toEqual(named(...names));
  });

  it.each([
    ['of declarations only', "import { Shape } from '@acme/shapes';\nexport const shape: Shape = { id: 1 };\n"],
    ['whose style sheet is imported', "import '@acme/fmt/style.css';\n"],
  ])('control: a linked package %s gets no line', async (_what, source) => {
    expect(await outside(source, { noTypes: source.includes('.css') })).toEqual([]);
  });
});

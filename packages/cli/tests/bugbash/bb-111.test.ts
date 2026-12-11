// BB-111 (bug bash round 4, E.1): in a forma mcp session check kept reporting
// TS2307 for a module that exists by now (a JSON file written, a package
// installed), until the importing file was edited: the warm program reused the
// failed resolution of an unchanged file. No check answers from a resolution
// of an earlier one, whichever way the module changed.

import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { findProject } from '../../src/core/project.js';
import { resetTypesSessions, typesLayer } from '../../src/core/types.js';
import { makeTsOnly, write } from '../fixtures.js';

const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));

let shared: string;
let app: string;

beforeAll(() => {
  shared = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-bb111-')));
  app = makeTsOnly(path.join(shared, 'app'));
  cpSync(OWN_TS, path.join(app, 'node_modules', 'typescript'), { recursive: true });
}, 60_000);

afterAll(() => rmSync(shared, { recursive: true, force: true }));

function start(source: string, options: Record<string, unknown> = {}): void {
  rmSync(path.join(app, 'src'), { recursive: true, force: true });
  rmSync(path.join(app, 'node_modules', 'pkg'), { recursive: true, force: true });
  rmSync(path.join(app, 'node_modules', '@types'), { recursive: true, force: true });
  write(
    path.join(app, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', resolveJsonModule: true, strict: true, lib: ['ES5'], types: [], ...options }, include: ['src/**/*.ts'] }),
  );
  write(path.join(app, 'src', 'use.ts'), source);
}

/** One check of the session: its findings. */
function check(): string[] {
  const layer = typesLayer(findProject(app));
  expect(layer.state).toBe('ran');
  return layer.diagnostics.map((d) => d.code);
}

const at = (...parts: string[]) => path.join(app, ...parts);
const pkg = (files: Record<string, string>, meta: Record<string, unknown> = {}) => {
  write(at('node_modules', 'pkg', 'package.json'), JSON.stringify({ name: 'pkg', version: '1.0.0', main: 'index.js', ...meta }));
  for (const [name, text] of Object.entries(files)) write(at('node_modules', 'pkg', name), text);
};

describe('BB-111: a check in a session never answers from an earlier resolution', () => {
  beforeEach(resetTypesSessions);

  it('a JSON file written after the import', () => {
    start("import items from './items.json';\nexport const n: number = items.length;\n");
    expect(check()).toEqual(['TS2307']);
    write(at('src', 'items.json'), '[1, 2]');
    expect(check()).toEqual([]);
    rmSync(at('src', 'items.json'));
    expect(check()).toEqual(['TS2307']);
  });

  it('a package with types, installed after the import', () => {
    start("import { one } from 'pkg';\nexport const n: number = one;\n");
    expect(check()).toEqual(['TS2307']);
    pkg({ 'index.js': 'exports.one = 1;\n', 'index.d.ts': 'export declare const one: number;\n' }, { types: 'index.d.ts' });
    expect(check()).toEqual([]);
  });

  it('a package without types, installed and removed, where an untyped package is no error', () => {
    start("import { one } from 'pkg';\nexport const n: number = one;\n", { noImplicitAny: false });
    expect(check()).toEqual(['TS2307']);
    pkg({ 'index.js': 'exports.one = 1;\n' });
    expect(check()).toEqual([]);
    rmSync(at('node_modules', 'pkg'), { recursive: true });
    expect(check()).toEqual(['TS2307']);
  });

  it("a package tsconfig's types names, installed later", () => {
    start('export const n: number = fromTypes;\n', { types: ['later'] });
    expect(check().sort()).toEqual(['TS2304', 'TS2688']);
    write(at('node_modules', '@types', 'later', 'index.d.ts'), 'declare const fromTypes: number;\n');
    expect(check()).toEqual([]);
  });

  it('a file that now comes first in the resolution of an unchanged import', () => {
    start("import { one } from './mod';\nexport const n: number = one;\n");
    write(at('src', 'mod', 'index.ts'), 'export const one = 1;\n');
    expect(check()).toEqual([]);
    write(at('src', 'mod.ts'), "export const one = 'x';\n");
    expect(check()).toEqual(['TS2322']);
  });
});

describe('BB-111: nor from the findings an unchanged file had in an earlier check', () => {
  beforeEach(resetTypesSessions);

  // c.ts is never edited; what it uses is, and then changed back.
  const NUMBER_C = 'export const n: number = v;\n';
  const CASES: Array<[name: string, options: Record<string, unknown>, c: string, dep: string, right: string, wrong: string, code: string]> = [
    ['an import', {}, `import { v } from './b';\n${NUMBER_C}`, 'b.ts', 'export const v: number = 1;\n', "export const v: string = 'x';\n", 'TS2322'],
    ['an import, with isolatedModules', { isolatedModules: true }, `import { v } from './b';\n${NUMBER_C}`, 'b.ts', 'export const v: number = 1;\n', "export const v: string = 'x';\n", 'TS2322'],
    ['an import through another module', {}, `import { v } from './via';\n${NUMBER_C}`, 'b.ts', 'export const v = 1;\n', "export const v = 'x';\n", 'TS2322'],
    ['an export that goes', {}, `import { v } from './b';\n${NUMBER_C}`, 'b.ts', 'export const v: number = 1;\n', 'export const w: number = 1;\n', 'TS2305'],
    ['a global declaration', {}, `import './via';\n${NUMBER_C}`, 'globals.d.ts', 'declare const v: number;\n', 'declare const v: string;\n', 'TS2322'],
    ['a JSON file', {}, "import v from './v.json';\nexport const n: number = v.n;\n", 'v.json', '{ "n": 1 }', '{ "n": "x" }', 'TS2322'],
    ['a module augmentation', {}, "import type { Base } from './base';\nexport const x: Base = { v: 1 };\n", 'augment.ts', "declare module './base' { interface Base { v: number } }\nexport {};\n", "declare module './base' { interface Base { v: string } }\nexport {};\n", 'TS2322'],
    ['a global augmentation in a module', {}, `import './via';\n${NUMBER_C}`, 'augment.ts', 'declare global { const v: number }\nexport {};\n', 'declare global { const v: string }\nexport {};\n', 'TS2322'],
    ['a module augmentation that goes', {}, "import type { Base } from './base';\nexport const x: Base = { v: 1 };\n", 'augment.ts', "declare module './base' { interface Base { v: number } }\nexport {};\n", 'export {};\n', 'TS2353'],
    ['a global augmentation that goes from a module', {}, `import './via';\n${NUMBER_C}`, 'augment.ts', 'declare global { const v: number }\nexport {};\n', 'export {};\n', 'TS2304'],
  ];

  it.each(CASES)('%s: the finding comes with the edit and goes with it', (_name, options, c, dep, right, wrong, code) => {
    start(c, options);
    write(at('src', 'via.ts'), dep === 'b.ts' ? "export * from './b';\n" : 'export {};\n');
    write(at('src', 'base.ts'), 'export interface Base { w?: number }\n');
    write(at('src', dep), right);
    expect(check()).toEqual([]);
    for (let i = 0; i < 2; i++) {
      write(at('src', dep), wrong);
      expect(check()).toEqual([code]);
      expect(check()).toEqual([code]);
      write(at('src', dep), right);
      expect(check()).toEqual([]);
    }
  }, 60_000);

  it('a declaration file outside the app root that changes, then goes', () => {
    const outside = path.join(shared, 'types', 'g.d.ts');
    start(`import './via';\n${NUMBER_C}`);
    write(at('src', 'via.ts'), 'export {};\n');
    const config = JSON.parse(readFileSync(at('tsconfig.json'), 'utf8')) as Record<string, unknown>;
    write(at('tsconfig.json'), JSON.stringify({ ...config, include: ['src', '../types'] }));
    write(outside, 'declare const v: number;\n');
    expect(check()).toEqual([]);
    write(outside, 'declare const v: string;\n');
    expect(check()).toEqual(['TS2322']);
    rmSync(outside);
    expect(check()).toEqual(['TS2304']);
    write(outside, 'declare const v: number;\n');
    expect(check()).toEqual([]);
    rmSync(path.dirname(outside), { recursive: true });
  }, 60_000);
});

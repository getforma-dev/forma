// BB-111 (bug bash round 4, E.1): in a forma mcp session check kept reporting
// TS2307 for a module that exists by now (a JSON file written, a package
// installed), until the importing file was edited: the warm program reused the
// failed resolution of an unchanged file. No check answers from a resolution
// of an earlier one, whichever way the module changed.

import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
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

// BB-109 (bug bash round 4, C.1): check reported a TS5069 on a healthy
// tsconfig.json with "declaration" and "declarationDir": the types layer took
// `declaration` away and left the option that needs it. The options that only
// concern emit go as one set, so none is left without its partner.
//
// The reference is the app's own `tsc --noEmit`: with its partner each option
// is healthy (tsc exits 0) and check has no finding; alone, whatever tsc says
// of the option, check says nothing tsc does not.

import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findProject } from '../../src/core/project.js';
import { typesLayer } from '../../src/core/types.js';
import { makeTsOnly, write } from '../fixtures.js';

const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));

let shared: string;
let app: string;

beforeAll(() => {
  shared = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-bb109-')));
  app = makeTsOnly(path.join(shared, 'app'));
  cpSync(OWN_TS, path.join(app, 'node_modules', 'typescript'), { recursive: true });
  write(path.join(app, 'src', 'rows.ts'), 'export const rows: number[] = [1];\n');
}, 60_000);

afterAll(() => rmSync(shared, { recursive: true, force: true }));

type Options = Record<string, unknown>;

function compare(options: Options): { tsc: string[]; check: string[]; state: string } {
  write(
    path.join(app, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', strict: true, lib: ['ES5'], types: [], ...options }, include: ['src'] }),
  );
  const r = spawnSync(process.execPath, [path.join(app, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '--pretty', 'false'], { cwd: app, encoding: 'utf8' });
  const layer = typesLayer(findProject(app));
  return { tsc: [...r.stdout.matchAll(/error (TS\d+)/g)].map((m) => m[1]).sort(), check: layer.diagnostics.map((d) => d.code).sort(), state: layer.state };
}

// Each option that only concerns emit, with what it needs to be healthy.
const CASES: Array<[name: string, alone: Options, partner: Options]> = [
  ['declaration', { declaration: true }, {}],
  ['declarationMap', { declarationMap: true }, { declaration: true }],
  ['declarationDir', { declarationDir: 'dist/types' }, { declaration: true }],
  ['declarationDir, with composite', { declarationDir: 'dist/types' }, { composite: true }],
  ['emitDeclarationOnly', { emitDeclarationOnly: true }, { declaration: true }],
  ['isolatedDeclarations', { isolatedDeclarations: true }, { declaration: true }],
  ['composite', { composite: true }, { tsBuildInfoFile: 'dist/info' }],
  ['composite, with declaration', { composite: true }, { declaration: true, outDir: 'dist' }],
  ['incremental', { incremental: true }, {}],
  ['tsBuildInfoFile', { tsBuildInfoFile: 'dist/info' }, { incremental: true }],
  ['sourceMap', { sourceMap: true }, {}],
  ['inlineSourceMap', { inlineSourceMap: true }, {}],
  ['inlineSources', { inlineSources: true }, { sourceMap: true }],
  ['sourceRoot', { sourceRoot: '/src' }, { inlineSourceMap: true }],
  ['mapRoot', { mapRoot: '/maps' }, { sourceMap: true }],
  ['mapRoot, with declarationMap', { mapRoot: '/maps' }, { declarationMap: true, declaration: true }],
  ['outFile', { outFile: 'dist/all.d.ts' }, { declaration: true, emitDeclarationOnly: true }],
];

type Declared = { name: string; type: string | Map<string, unknown>; category?: { message: string } };
const DECLARED = (ts as unknown as { optionDeclarations: Declared[] }).optionDeclarations;
const MORE: Array<[name: string, value: unknown]> = DECLARED.filter((o) => ['Emit', 'Projects'].includes(o.category?.message ?? '') && !CASES.some(([, alone]) => o.name in alone)).map((o) => [
  o.name,
  o.type === 'boolean' ? true : o.type === 'string' ? 'dist/out' : typeof o.type === 'string' ? [] : [...o.type.keys()][0],
]);

describe("BB-109: the types layer takes TypeScript's emit options away as one set", () => {
  it.each(CASES)('%s', (_name, alone, partner) => {
    const healthy = compare({ ...alone, ...partner });
    expect(healthy).toEqual({ tsc: [], check: [], state: 'ran' });
    const single = compare(alone);
    expect(single.state).toBe('ran');
    expect(single.check.filter((code) => !single.tsc.includes(code))).toEqual([]);
  }, 60_000);

  // The rest of TypeScript's own list, so that an emit option of a later TypeScript is tried too.
  it.each(MORE)("%s, from TypeScript's own list", (name, value) => {
    const { tsc, check, state } = compare({ [name]: value });
    expect(state).toBe('ran');
    expect(check.filter((code) => !tsc.includes(code))).toEqual([]);
  }, 60_000);

  it('a type error beside them is still the finding', () => {
    write(path.join(app, 'src', 'bad.ts'), 'export const n: number = "x";\n');
    try {
      expect(compare({ declaration: true, declarationDir: 'dist/types' })).toEqual({ tsc: ['TS2322'], check: ['TS2322'], state: 'ran' });
    } finally {
      rmSync(path.join(app, 'src', 'bad.ts'));
    }
  }, 60_000);
});

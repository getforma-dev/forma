// BB-140 (bug bash round 5, D.5): with a tsconfig.json that lists no file,
// only references to other projects, TypeScript had none of the app's files,
// and check said "no findings (layers run: ... types)". The types layer ran
// only when TypeScript had at least one file of the app.

import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { resetTypesSessions } from '../../src/core/types.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeTsOnly, write } from '../fixtures.js';

const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
const OPTIONS = { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', strict: true, lib: ['ES5'] };

let shared: string;
let app: string;

beforeAll(() => {
  shared = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-bb140-')));
  app = makeTsOnly(path.join(shared, 'app'));
  cpSync(OWN_TS, path.join(app, 'node_modules', 'typescript'), { recursive: true });
  // A types package is a file TypeScript reads, and not one of the app's.
  write(path.join(app, 'node_modules', '@types', 'some', 'index.d.ts'), 'declare const some: number;\n');
  write(path.join(app, 'src', 'total.ts'), "export const total: number = 'ten';\n");
  write(path.join(app, 'tsconfig.app.json'), JSON.stringify({ compilerOptions: { ...OPTIONS, composite: true }, include: ['src'] }));
}, 60_000);

afterAll(() => rmSync(shared, { recursive: true, force: true }));

beforeEach(resetTypesSessions);

async function check(tsconfig: unknown) {
  write(path.join(app, 'tsconfig.json'), JSON.stringify(tsconfig));
  const r = await checkCommand.run({}, { cwd: app, cliVersion: ownVersion() });
  return { types: r.data.layers.types, lines: r.data.info.filter((line) => line.startsWith('types layer')), codes: r.data.diagnostics.map((d) => d.code) };
}

describe('BB-140: the types layer ran only when TypeScript had a file of the app', () => {
  it('a tsconfig.json of references only: n/a, with one line that says why', async () => {
    expect(await check({ files: [], references: [{ path: './tsconfig.app.json' }] })).toEqual({
      types: 'n/a',
      lines: ['types layer n/a: tsconfig.json lists no file, only references, so TypeScript had no file of the app to check'],
      codes: [],
    });
  });

  it('a tsconfig.json whose include matches nothing: n/a, and what TypeScript says of it is still a finding', async () => {
    expect(await check({ compilerOptions: OPTIONS, include: ['nowhere'] })).toEqual({
      types: 'n/a',
      lines: ['types layer n/a: tsconfig.json lists no file, so TypeScript had no file of the app to check'],
      codes: ['TS18003'],
    });
  });

  it('one file of the app beside the references: ran', async () => {
    write(path.join(app, 'own', 'one.ts'), 'export const one: number = 1;\n');
    expect(await check({ compilerOptions: OPTIONS, files: ['own/one.ts'], references: [{ path: './tsconfig.app.json' }] })).toMatchObject({ types: 'ran', lines: [] });
  });
});

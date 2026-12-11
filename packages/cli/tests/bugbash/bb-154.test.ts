// BB-154 (bug bash round 5, G.4): tsconfig.json extended a base above the app
// root that held a misspelt option. tsc failed on it (TS5025); check dropped
// the error, because its file is outside the root, and said "no findings". An
// error in the configuration is a finding wherever its file is; only those of
// source files outside the root are dropped.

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

let shared: string;
let app: string;

beforeAll(() => {
  shared = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-bb154-')));
  app = makeTsOnly(path.join(shared, 'app'));
  cpSync(OWN_TS, path.join(app, 'node_modules', 'typescript'), { recursive: true });
  write(path.join(app, 'src', 'rows.ts'), 'export const rows: number[] = [1];\n');
}, 60_000);

afterAll(() => rmSync(shared, { recursive: true, force: true }));

beforeEach(resetTypesSessions);

const BASE = { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', lib: ['ES5'], types: [] };

async function check() {
  const r = await checkCommand.run({}, { cwd: app, cliVersion: ownVersion() });
  return { exit: r.exit, found: r.data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line}:${d.column}`), text: checkCommand.text(r.data) };
}

describe('BB-154: an error in the configuration is a finding wherever its file is', () => {
  it('an option error in a base above the app root, shown at <outside-root>', async () => {
    write(path.join(shared, 'tsconfig.base.json'), `{ "compilerOptions": ${JSON.stringify({ strictt: true, ...BASE })} }\n`);
    write(path.join(app, 'tsconfig.json'), JSON.stringify({ extends: '../tsconfig.base.json', include: ['src'] }));
    const r = await check();
    expect(r.found).toEqual(['TS5025 <outside-root>/tsconfig.base.json:1:23']);
    expect(r.exit).toBe(2);
    expect(r.text).not.toContain(shared);
  });

  it.each([
    ['inside the root', 'app', './liba', 'liba/tsconfig.json'],
    ['outside it', '.', '../liba', '<outside-root>/tsconfig.json'],
  ])('an error in the tsconfig.json of a referenced project %s', async (_name, dir, reference, shown) => {
    const project = (name: string, config: object) => {
      write(path.join(shared, dir, name, 'tsconfig.json'), JSON.stringify({ ...config, include: ['*.ts'] }));
      write(path.join(shared, dir, name, 'index.ts'), 'export {};\n');
    };
    project('libb', { compilerOptions: BASE });
    project('liba', { references: [{ path: '../libb' }], compilerOptions: { ...BASE, composite: true } });
    write(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions: BASE, include: ['src'], references: [{ path: reference }] }));
    const r = await check();
    expect(r.found).toEqual([`TS6306 ${shown}:1:16`]);
    expect(r.exit).toBe(2);
  });

  it('the errors of a source file outside the root are still dropped', async () => {
    write(path.join(shared, 'shared', 'bad.ts'), "export const bad: number = 'x';\n");
    write(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions: BASE, include: ['src', '../shared'] }));
    expect(await check()).toMatchObject({ exit: 0, found: [] });
  });
});

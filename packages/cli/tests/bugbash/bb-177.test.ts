// BB-177 (bug bash round 7, review of #277 and B.3): a message of esbuild or
// TypeScript whose place is a file outside the app root quoted that file's
// text: admin/tsconfig.json extending a file outside the app gave CHECK-001
// at <outside-root>/token with esbuild's 'Unexpected "<the file's first
// word>" in JSON'. The finding keeps its code and place; its message is
// forma's own, and holds nothing of the file.

import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { resetTypesSessions } from '../../src/core/types.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeTsOnly, write } from '../fixtures.js';
import { realEsbuildApp } from './r2-fixtures.js';

const SECRET = 'ghpFAKE0123456789abcdefFAKE';

async function check(cwd: string, noTypes: boolean) {
  const r = await checkCommand.run({ noTypes }, { cwd, cliVersion: ownVersion() });
  return { exit: r.exit, data: r.data, text: checkCommand.text(r.data), json: JSON.stringify(r.data) };
}

describe('BB-177: no text of a file outside the app root', () => {
  it("esbuild's error in a config that admin/tsconfig.json extends from outside the app", async () => {
    const root = realEsbuildApp();
    const token = path.join(path.dirname(root), 'token');
    write(token, `${SECRET}\n`);
    write(path.join(root, 'admin', 'tsconfig.json'), JSON.stringify({ extends: token, include: ['src'] }));
    const r = await check(root, true);
    expect(r.exit).toBe(2);
    const found = r.data.diagnostics.filter((d) => d.file === '<outside-root>/token');
    expect(found.map((d) => d.code)).toContain('CHECK-001');
    expect(found[0].message).toContain('outside the app root');
    expect(r.text).not.toContain(SECRET);
    expect(r.json).not.toContain(SECRET);
  }, 60_000);
});

describe("BB-177: TypeScript's error in a base config above the app root", () => {
  const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
  let shared: string;
  let app: string;
  beforeAll(() => {
    shared = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-bb177-')));
    app = makeTsOnly(path.join(shared, 'app'));
    cpSync(OWN_TS, path.join(app, 'node_modules', 'typescript'), { recursive: true });
    write(path.join(app, 'src', 'rows.ts'), 'export const rows: number[] = [1];\n');
  }, 60_000);
  afterAll(() => rmSync(shared, { recursive: true, force: true }));
  beforeEach(resetTypesSessions);

  it('keeps the code and the place, and shows none of the option the file names', async () => {
    const options = { [SECRET]: true, target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', lib: ['ES5'], types: [] };
    write(path.join(shared, 'tsconfig.base.json'), JSON.stringify({ compilerOptions: options }));
    write(path.join(app, 'tsconfig.json'), JSON.stringify({ extends: '../tsconfig.base.json', include: ['src'] }));
    const r = await check(app, false);
    expect(r.exit).toBe(2);
    const [d] = r.data.diagnostics;
    expect([d.code, d.file]).toEqual(['TS5023', '<outside-root>/tsconfig.base.json']);
    expect(d.message).toContain('outside the app root');
    expect(r.text).not.toContain(SECRET);
    expect(r.json).not.toContain(SECRET);
  }, 60_000);
});

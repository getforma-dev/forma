// BB-112 (bug bash round 4, E.3): check's info lines had no bound. An app that
// imports 120 files of a shared folder outside its root had 120 of them in
// every answer, and the findings were cut to one a page to make room. At most
// 16 lines, as forma info's: past that, the last one counts the rest.

import { cpSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { checkText, renderCheck, type CheckInput } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeTsOnly, tempDir, write } from '../fixtures.js';

const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));

const answer = (lines: number, cursor = 0) => {
  const input: CheckInput = {
    versions: {} as never,
    layers: { types: 'ran' },
    info: Array.from({ length: lines }, (_, i) => `types layer skipped "<outside-root>/design-token-${i + 1}.ts": its real path is outside the app root`),
    diagnostics: Array.from({ length: 5 }, (_, i) => ({ layer: 'types' as const, code: 'TS2322', strict: true, page: '', file: '/app/src/use.ts', line: i + 2, column: 14, message: "Type 'string' is not assignable to type 'number'." })),
    cursor,
    ctx: { root: '/app' },
    catalogue: () => null,
  };
  return renderCheck(input);
};

describe("BB-112: check's info lines are bounded", () => {
  it.each([0, 1, 16])('%i lines are all there', (n) => {
    const data = answer(n);
    expect(data.info).toHaveLength(n);
    expect(data.info.join()).not.toContain('left out');
  });

  it.each([17, 120, 1_000])('%i lines: 16, the last of which counts the rest, and every finding on one page', (n) => {
    const data = answer(n);
    expect(data.info).toHaveLength(16);
    expect(data.info[0]).toContain('design-token-1.ts');
    expect(data.info[15]).toBe(`${n - 15} more info lines were left out`);
    expect(data.diagnostics).toHaveLength(5);
    expect(data.truncated).toBe(false);
    expect(checkText(data).length).toBeLessThan(12_000);
  });

  it('a cursor past the end is still said first', () => {
    const data = answer(120, 40);
    expect(data.info).toHaveLength(16);
    expect(data.info[0]).toContain('cursor 40 is past the end');
  });

  it("a line that says what was not read stays: the log's, and a layer's n/a", async () => {
    const mono = tempDir();
    const app = makeTsOnly(path.join(mono, 'app'));
    cpSync(OWN_TS, path.join(app, 'node_modules', 'typescript'), { recursive: true });
    for (let i = 0; i < 40; i++) write(path.join(mono, 'shared', `token-${i}.ts`), `export const t${i} = ${i};\n`);
    write(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions: { module: 'ESNext', moduleResolution: 'bundler', lib: ['ES5'], types: [] }, include: ['src', '../shared'] }));
    write(path.join(app, 'src', 'a.ts'), 'export const a = 1;\n');
    write(path.join(app, 'server.log'), 'a line of the log\n'.repeat(80_000));
    const { info } = (await checkCommand.run({ log: 'server.log' }, { cwd: app, cliVersion: ownVersion() })).data;
    expect(info).toHaveLength(16);
    expect(info.filter((l) => l.startsWith('log cut at 1 MiB'))).toHaveLength(1);
    expect(info.filter((l) => l.startsWith('compiler layer n/a'))).toHaveLength(1);
    expect(info[15]).toMatch(/^\d+ more info lines were left out$/);
  }, 60_000);
});

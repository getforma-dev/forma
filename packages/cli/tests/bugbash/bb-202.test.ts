// BB-202 (bug bash round 9, A.1): esbuild's column is 0-based and counts
// UTF-8 bytes; check (CHECK-001) and verify (VERIFY-001) gave it plus 1, so a
// character of more than one byte earlier on the line moved the place right,
// while TypeScript and lint findings in the same answer count characters from
// 1. Every finding's column is now the 1-based character column of its line.
//
// The line below has six 3-byte characters before the `;` esbuild stops at:
// character 31, byte 42.

import { afterEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { placeBuildFindings } from '../../src/commands/verify.js';
import { parseBuildOutput } from '../../src/core/build-report.js';
import { checkEntry, loadCompiler, loadEsbuild } from '../../src/core/compiler.js';
import { tempDir, write } from '../fixtures.js';
import { check, lintApp } from '../lint-app.js';
import { realEsbuildApp } from './r2-fixtures.js';

const LINE = "export const a = '件数件数件数' + (1;";
const AT = 31;

const stops: Array<() => unknown> = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

describe('BB-202: a column counts characters, not bytes', () => {
  it('check: CHECK-001 from the build of a page', async () => {
    const root = realEsbuildApp();
    const admin = path.join(root, 'admin');
    const entry = path.join(admin, 'src', 'home', 'app.tsx');
    write(entry, `export const b = 2;\n${LINE}\n`);
    const esbuild = await loadEsbuild(admin);
    if (esbuild.stop) stops.push(esbuild.stop);
    const found = await checkEntry((await loadCompiler(admin)).compiler!, esbuild, { page: 'home', entry, client: entry, navigationOwner: false }, admin);
    expect(found.map((d) => [d.code, d.line, d.column])).toEqual([['CHECK-001', 2, AT]]);
  }, 60_000);

  // FORMA-586: esbuild is no longer asked about one file (transformVerdict); the bundle of the pages gives the same place.
  it("check: CHECK-001 from the bundle of a browser page", async () => {
    const root = lintApp("import './list';\n", { files: { 'src/home/list.ts': `${LINE}\n` } });
    expect((await check(root)).found).toEqual([['CHECK-001', 'admin/src/home/list.ts', 1, AT, 'Expected ")" but found ";"']]);
  }, 60_000);

  it("verify: esbuild's line in the build's output, with the file's line", () => {
    const npmDir = tempDir();
    write(path.join(npmDir, 'src', 'a.tsx'), `export const b = 2;\n${LINE}\n`);
    const placed = placeBuildFindings(parseBuildOutput('src/a.tsx:2:42: ERROR: Expected ")" but found ";"\n', true, npmDir), npmDir, 'output');
    expect(placed.map((d) => [d.line, d.column])).toEqual([[2, AT]]);
  });

  it('verify: a byte column past the end of the line is no column', () => {
    const npmDir = tempDir();
    write(path.join(npmDir, 'src', 'a.tsx'), 'const x = 1;\n');
    const placed = placeBuildFindings(parseBuildOutput('src/a.tsx:1:40: ERROR: Unexpected end of file\n', true, npmDir), npmDir, 'output');
    expect(placed.map((d) => d.column)).toEqual([0]);
  });

  it('verify places a first-line byte column in a file with a BOM and multibyte characters', () => {
    const npmDir = tempDir();
    write(path.join(npmDir, 'src', 'a.tsx'), '\uFEFF' + LINE);
    const placed = placeBuildFindings(parseBuildOutput('src/a.tsx:1:45: ERROR: Expected ")" but found ";"\n', true, npmDir), npmDir, 'output');
    expect(placed[0].column).toBe(AT + 1);
  });

  it('an ASCII line keeps its column', () => {
    const npmDir = tempDir();
    write(path.join(npmDir, 'src', 'a.tsx'), 'const x = (1;\n');
    const placed = placeBuildFindings(parseBuildOutput('src/a.tsx:1:12: ERROR: Expected ")" but found ";"\n', true, npmDir), npmDir, 'output');
    expect(placed.map((d) => d.column)).toEqual([13]);
  });
});

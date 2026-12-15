// BB-161 (bug bash round 6, A.7): a syntax error in admin/package.json was
// CLI-003 "No app, or no install", exit 3, fix npm ci, from verify, where
// check names the file and the line. It is a fault in the app's own file.

import { symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CliRefusal } from '../../src/core/codes.js';
import { CREATE_APP_LINE, findProject } from '../../src/core/project.js';
import { tempDir, write } from '../fixtures.js';
import { stackApp, tsOnlyApp, verify } from './r3-verify-app.js';

async function withPackage(text: string) {
  const root = stackApp('');
  write(path.join(root, 'admin', 'package.json'), text);
  return verify(root, 'build');
}

describe("BB-161: a package.json that does not parse is the app's own fault", () => {
  it('a trailing comma: VERIFY-001 at its file, line and column, exit 2', async () => {
    const r = await withPackage('{\n  "name": "admin",\n  "scripts": { "build:ssr": "tsx build.ts" },\n}\n');
    expect(r.data.diagnostics.map((d) => [d.layer, d.code, d.file, d.line, d.column])).toEqual([['build', 'VERIFY-001', 'admin/package.json', 4, 1]]);
    expect(r.data.diagnostics[0].message).toContain('package.json does not parse');
    expect(r.data.diagnostics[0].message).toContain('JSON');
    expect(r.data.next).toEqual(['Fix each finding at its file:line, then run forma verify build again']);
    expect(r.data.steps).toEqual({ build: 'failed' });
    expect(r.exit).toBe(2);
  });

  // The parser gives no place for these: a conflict marker, and a file that ends too soon.
  for (const text of ['<<<<<<< HEAD\n{ "name": "admin" }\n', '{ "name": "admin"', '']) {
    it(`${JSON.stringify(text.slice(0, 20))}: VERIFY-001 at the file, exit 2`, async () => {
      const r = await withPackage(text);
      expect(r.data.diagnostics.map((d) => [d.code, d.file])).toEqual([['VERIFY-001', 'admin/package.json']]);
      expect(r.exit).toBe(2);
    });
  }

  it('one without a build script stays CLI-003, exit 3', async () => {
    const r = await withPackage('{ "name": "admin" }');
    expect(r.data.diagnostics.map((d) => [d.code, d.message])).toEqual([['CLI-003', 'package.json has no build:ssr or build script']]);
    expect(r.exit).toBe(3);
  });

  it('one that cannot be read stays CLI-003, exit 3', async () => {
    const r = await withPackage(`{ "name": "${'x'.repeat(4 * 1024 * 1024)}" }`);
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['CLI-003']);
    expect(r.exit).toBe(3);
  });
});

describe('BB-161: a TypeScript-only app whose package.json does not parse', () => {
  const refused = (cwd: string): CliRefusal => {
    try {
      findProject(cwd);
    } catch (err) {
      return err as CliRefusal;
    }
    return expect.unreachable('an app was found');
  };

  it('is not only "no app": the file that may be it is named, and the place', () => {
    const root = tsOnlyApp('');
    write(path.join(root, 'package.json'), '{\n  "name": "web",\n  "dependencies": { "@getforma/core": "3.2.0" },\n}\n');
    write(path.join(root, 'src', 'deep', 'x.ts'), '');
    for (const [cwd, shown] of [[root, 'package.json'], [path.join(root, 'src', 'deep'), '../../package.json']]) {
      const err = refused(cwd);
      expect([err.code, err.message]).toEqual(['CLI-003', `No Forma app found here: ${shown} is not valid JSON (line 4 column 1)`]);
      expect(err.next).toEqual([`Fix ${shown}, then run the command again`, CREATE_APP_LINE]);
    }
  });

  // It may be a link to any file of the machine, and the parser quotes what it stopped at.
  it.skipIf(process.platform === 'win32')("shows none of the file's text", () => {
    const root = tempDir();
    const elsewhere = path.join(tempDir(), 'token');
    write(elsewhere, 'ghp_0123456789abcdef\n');
    symlinkSync(elsewhere, path.join(root, 'package.json'));
    expect(refused(root).message).toBe('No Forma app found here: package.json is not valid JSON');
  });

  it('the nearest one is named', () => {
    const root = tempDir();
    write(path.join(root, 'package.json'), '<<<<<<< HEAD\n{}\n');
    write(path.join(root, 'web', 'package.json'), '');
    write(path.join(root, 'web', 'src', 'x.ts'), '');
    expect(refused(path.join(root, 'web', 'src')).next[0]).toBe('Fix ../package.json, then run the command again');
  });

  it('guard: where every package.json parses, the refusal is as it was', () => {
    const root = tempDir();
    write(path.join(root, 'package.json'), '{ "name": "web" }');
    expect(refused(root).message).toBe('No Forma app found here: no Cargo.toml beside admin/package.json, and no package.json that depends on @getforma/core');
    expect(refused(root).next).toEqual([CREATE_APP_LINE]);
  });
});

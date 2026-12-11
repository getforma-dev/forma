// BB-161 (bug bash round 6, A.7): a syntax error in admin/package.json was
// CLI-003 "No app, or no install", exit 3, fix npm ci, from verify, where
// check names the file and the line. It is a fault in the app's own file.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { stackApp, verify } from './r3-verify-app.js';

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

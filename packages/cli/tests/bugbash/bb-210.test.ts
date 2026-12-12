// BB-210 (bug bash round 11, A.1): an install npm never finished left
// @getforma/core's package.json but not the dist/index.d.ts it names. check
// took the install as sound and blamed the app's code with TypeScript
// findings. A package the CLI gates or loads that lacks a file its
// package.json names is CLI-003: the install was not finished.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CliRefusal } from '../../src/core/codes.js';
import { findProject } from '../../src/core/project.js';
import { readVersions } from '../../src/core/versions.js';
import { makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';

/** Writes `pkg` as the package.json of `name` in `npmDir`, and each of `files` beside it. */
function installed(npmDir: string, name: string, pkg: Record<string, unknown>, files: string[]): void {
  const dir = path.join(npmDir, 'node_modules', name);
  write(path.join(dir, 'package.json'), JSON.stringify(pkg));
  for (const file of files) write(path.join(dir, file), '');
}

const CORE = { name: '@getforma/core', version: '3.2.0', main: './dist/index.cjs', types: './dist/index.d.ts', exports: { '.': { import: { types: './dist/index.d.ts', default: './dist/index.js' } } } };

function refusal(root: string): CliRefusal {
  try {
    readVersions(findProject(root), '3.2.1');
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('BB-210: an install npm never finished', () => {
  it("@getforma/core without the types file its package.json names: CLI-003 naming both, npm install where no lockfile stands", () => {
    const root = makeStack(tempDir());
    installed(path.join(root, 'admin'), '@getforma/core', CORE, ['dist/index.cjs', 'dist/index.js']);
    const err = refusal(root);
    expect(err.code).toBe('CLI-003');
    expect(err.exit).toBe(3);
    expect(err.message).toContain('@getforma/core');
    expect(err.message).toContain('dist/index.d.ts');
    expect(err.next).toEqual(['npm install']);
  });

  it('npm ci where a package-lock.json stands', () => {
    const root = makeTsOnly(tempDir());
    write(path.join(root, 'package-lock.json'), '{"lockfileVersion":3}');
    installed(root, '@getforma/build', { name: '@getforma/build', version: '3.2.0', main: 'dist/index.js' }, []);
    const err = refusal(root);
    expect(err.code).toBe('CLI-003');
    expect(err.message).toContain('@getforma/build');
    expect(err.next).toEqual(['npm ci']);
  });

  it("typescript without its main entry: CLI-003 naming it", () => {
    const root = makeStack(tempDir());
    installed(path.join(root, 'admin'), 'typescript', { name: 'typescript', version: '5.9.3', main: './lib/typescript.js', typings: './lib/typescript.d.ts' }, ['lib/typescript.d.ts']);
    const err = refusal(root);
    expect(err.code).toBe('CLI-003');
    expect(err.message).toContain('typescript');
    expect(err.message).toContain('lib/typescript.js');
  });

  it("a subpath's types file named only in exports (core's dist/http.d.ts): CLI-003 naming it", () => {
    const root = makeStack(tempDir());
    const core = { ...CORE, exports: { ...CORE.exports, './http': { types: './dist/http.d.ts', development: './dist/dev/http.js', default: './dist/http.js' } } };
    installed(path.join(root, 'admin'), '@getforma/core', core, ['dist/index.cjs', 'dist/index.js', 'dist/index.d.ts', 'dist/dev/http.js', 'dist/http.js']);
    const err = refusal(root);
    expect(err.code).toBe('CLI-003');
    expect(err.message).toContain('dist/http.d.ts');
  });

  it('control: every named file there, or a typescript that names no main entry (TypeScript 7): no refusal', () => {
    const root = makeStack(tempDir());
    installed(path.join(root, 'admin'), '@getforma/core', CORE, ['dist/index.cjs', 'dist/index.js', 'dist/index.d.ts']);
    installed(path.join(root, 'admin'), 'typescript', { name: 'typescript', version: '7.0.2' }, []);
    expect(readVersions(findProject(root), '3.2.1').match).toBe(true);
  });
});

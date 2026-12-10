// BB-020 (bug bash stage 1, T1.7, T2.9, T3.9): CHECK-001 for an SSR entry that
// esbuild cannot read (missing, unreadable) is located at the entry, never
// inside admin/node_modules/esbuild (plan §5: `file:line:col CODE title`,
// "Fix each finding at its file:line"; D43).

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUNDLE_FAILURE, checkEntry, type LoadedCompiler, type LoadedEsbuild } from '../../src/core/compiler.js';
import type { SsrEntry } from '../../src/core/entries.js';

const NPM_DIR = path.resolve(path.sep, 'work', 'app', 'admin');
const ENTRY: SsrEntry = {
  page: 'home',
  entry: path.join(NPM_DIR, 'src', 'home', 'missing.tsx'),
  client: path.join(NPM_DIR, 'src', 'home', 'app.tsx'),
  navigationOwner: false,
};

const compiler = {
  version: '3.2.0',
  file: path.join(NPM_DIR, 'node_modules', '@getforma', 'compiler', 'dist', 'index.js'),
  formaSsrPlugin: () => ({ name: 'fake', setup() {} }),
  catalogue: () => null,
  reportsReactiveReads: false,
} satisfies LoadedCompiler;

function rejecting(messages: Array<{ text: string; location: { file: string; line: number; column: number } | null }>): LoadedEsbuild {
  return {
    version: '0.28.1',
    file: path.join(NPM_DIR, 'node_modules', 'esbuild', 'lib', 'main.js'),
    build: async () => {
      throw Object.assign(new Error('Build failed'), { errors: messages });
    },
  };
}

describe('BB-020: CHECK-001 for an entry esbuild cannot read is located at the entry', () => {
  it('an fs error whose location is inside node_modules/esbuild is placed at the entry, page-level', async () => {
    const esbuild = rejecting([
      { text: `ENOENT: no such file or directory, lstat '${ENTRY.entry}'`, location: { file: 'node_modules/esbuild/lib/main.js', line: 1426, column: 20 } },
    ]);
    const [d] = await checkEntry(compiler, esbuild, ENTRY, NPM_DIR);
    expect(d.code).toBe(BUNDLE_FAILURE);
    expect(d.file).not.toContain('node_modules');
    expect(d.file).toBe(ENTRY.entry);
    expect([d.line, d.column]).toEqual([0, 0]);
    expect(d.page).toBe('home');
    expect(d.message).toContain('ENOENT');
  });

  it('an EACCES located in esbuild is placed at the entry too', async () => {
    const esbuild = rejecting([{ text: `EACCES: permission denied, open '${ENTRY.entry}'`, location: { file: 'node_modules/esbuild/lib/main.js', line: 1552, column: 27 } }]);
    const [d] = await checkEntry(compiler, esbuild, ENTRY, NPM_DIR);
    expect(d.file).toBe(ENTRY.entry);
  });

  it('a real location in the page (a missing import) is kept', async () => {
    const esbuild = rejecting([{ text: 'Could not resolve "./nope"', location: { file: 'src/home/app.tsx', line: 1, column: 7 } }]);
    const [d] = await checkEntry(compiler, esbuild, ENTRY, NPM_DIR);
    expect([d.file, d.line, d.column]).toEqual([path.join(NPM_DIR, 'src', 'home', 'app.tsx'), 1, 8]);
  });
});

describe('BB-020: the message keeps the name the user wrote', () => {
  it.skipIf(process.platform === 'win32')('a backslash in a POSIX path tail is not rewritten to /, so a missing src\\home\\app.tsx does not read as src/home/app.tsx', async () => {
    const { relativizeText } = await import('../../src/core/render.js');
    const ctx = { root: path.join(path.sep, 'work', 'app') };
    const text = `ENOENT: no such file or directory, lstat '${path.join(ctx.root, 'admin')}/src\\home\\app.tsx'`;
    expect(relativizeText(text, ctx)).toBe("ENOENT: no such file or directory, lstat 'admin/src\\home\\app.tsx'");
  });
});

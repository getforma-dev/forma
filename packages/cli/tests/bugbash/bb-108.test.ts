// BB-108 (bug bash round 4, B.6): CHECK-001 gave the wrong line for an error on
// a page with an island. The compiler's plugin returns the entry's text with
// lines of its own added (the island's registration), and esbuild's place is in
// that text; it was reported as the authored file's. esbuild quotes the line it
// means (lineText): when the file's own line there is another one, the place is
// the one line of the file that equals it, and the file alone (0:0) when there
// is none, or more than one.
//
// The real esbuild, with a compiler that prepends four lines to the home page.

import { afterEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { checkEntry, loadCompiler, loadEsbuild } from '../../src/core/compiler.js';
import { write } from '../fixtures.js';
import { realEsbuildApp } from './r2-fixtures.js';

// The added lines, and one line of the page rewritten, as the registration rewrites activateIslands.
const ADDS_LINES = `
import { readFileSync } from 'node:fs';
export function formaSsrPlugin() {
  return {
    name: 'adds-lines',
    setup(build) {
      build.onLoad({ filter: /home[\\\\/]app\\.tsx$/ }, (args) => ({
        contents: '// 1\\n// 2\\n// 3\\n// 4\\n' + readFileSync(args.path, 'utf8').replace('register(', 'import "./rewritten.css"; register('),
        loader: 'tsx',
      }));
    },
  };
}
`;

const stops: Array<() => unknown> = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

/** CHECK-001's places, `file:line:column`, on a home page of these lines. */
async function places(lines: string[], eol = '\n', bom = ''): Promise<string[]> {
  const root = realEsbuildApp();
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'node_modules', '@getforma', 'compiler', 'dist', 'index.js'), ADDS_LINES);
  const entry = path.join(admin, 'src', 'home', 'app.tsx');
  write(entry, lines.join(eol));
  write(path.join(admin, 'src', 'home', 'list.ts'), "export const a = 1;\nimport './gone.js';\n");
  write(path.join(admin, 'src', 'home', 'bom.ts'), bom);
  const esbuild = await loadEsbuild(admin);
  if (esbuild.stop) stops.push(esbuild.stop);
  const found = await checkEntry((await loadCompiler(admin)).compiler!, esbuild, { page: 'home', entry, client: entry, navigationOwner: false }, admin);
  expect(found.map((d) => d.code)).toEqual(found.map(() => 'CHECK-001'));
  return found.map((d) => `${path.relative(path.join(admin, 'src', 'home'), d.file)}:${d.line}:${d.column}`);
}

describe('BB-108: CHECK-001 is at the line of the file, not of the text the plugin gave esbuild', () => {
  it('a missing import on a page the plugin added lines to: the line that says it', async () => {
    expect(await places(['export const a = 1;', "import './nope.css';", 'export const b = 2;', 'export const c = 3;', 'export const d = 4;', 'export const e = 5;', ''])).toEqual(['app.tsx:2:8']);
  });

  it('the same in a file with CRLF lines', async () => {
    expect(await places(["import './nope.css';", 'export const b = 2;', ''], '\r\n')).toEqual(['app.tsx:1:8']);
  });

  it('a line the file has twice: the file alone, never a guess', async () => {
    expect(await places(["import './nope.css';", 'export const b = 2;', "import './nope.css';", ''])).toEqual(['app.tsx:0:0']);
  });

  it('a line the plugin wrote: the file alone', async () => {
    expect(await places(['const register = (x: unknown) => x;', 'register({});', ''])).toEqual(['app.tsx:0:0']);
  });

  it('a module the page imports, whose text the plugin left alone: the place as esbuild gave it', async () => {
    expect(await places(["import './list';", ''])).toEqual(['list.ts:2:8']);
  });

  // esbuild quotes the line without the BOM, and counts it in the column.
  const BOM = String.fromCharCode(0xfeff);

  it.each([['LF', '\n'], ['CRLF', '\r\n']])('the first line of a file saved with a BOM, %s lines', async (_name, eol) => {
    expect(await places([`${BOM}import './nope.css';`, 'export const b = 2;', ''], eol)).toEqual(['app.tsx:1:11']);
  });

  it('the first line of an imported module saved with a BOM', async () => {
    expect(await places(["import './bom';", ''], '\n', `${BOM}import './gone.js';\nexport const a = 1;\n`)).toEqual(['bom.ts:1:11']);
  });
});

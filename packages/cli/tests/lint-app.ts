// What the tests of the files that the lint reads share (BB-249, BB-253, BB-257,
// BB-258, FORMA-586): an app beside other folders of its repository, with the
// real esbuild installed, what the first pass of the app's build makes of its
// pages, and check's answer at both doors.

import { mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { afterAll } from 'vitest';
import type { CheckData } from '../src/core/render.js';
import { BUILD_TS, installRealEsbuild, makeCheckApp } from './check-fixtures.js';
import { tempDir, write } from './fixtures.js';
import { call, connect } from './mcp-client.js';
import { forma } from './scaffold-app.js';

const esbuild = await import('esbuild');
afterAll(() => esbuild.stop());

/** A component whose signal is read once: the files with a CHECK-101 are the files that the lint read. */
export const READ_ONCE = "import { createSignal, h } from '@getforma/core';\nexport function Counter() {\n  const [n, setN] = createSignal(0);\n  return <p onClick={() => setN(n() + 1)}>{n()}</p>;\n}\n";

export const tsconfig = (compilerOptions: object, more: object = {}) => JSON.stringify({ ...more, compilerOptions });

export interface Given {
  /** Files by their path from admin/. */
  files?: Record<string, string>;
  /** Links, by their path from admin/, to a path from the folder that holds them. */
  links?: Record<string, string>;
  /** The pages are server-rendered; else they are browser pages. */
  ssr?: boolean;
}

/**
 * An app at <temp>/apps/shop whose home page (admin/src/home/app.tsx) holds
 * `home`. Its esbuild is the real one, which bundles the pages for check
 * (FORMA-586); its compiler is the stand-in. Returns its root.
 */
export function lintApp(home: string, { files = {}, links = {}, ssr = false }: Given = {}): string {
  const root = makeCheckApp(path.join(tempDir(), 'apps', 'shop'), { home, about: '' }, ssr ? BUILD_TS : BUILD_TS.replace('ssr: true', 'ssr: false'));
  installRealEsbuild(path.join(root, 'admin'));
  // The repository's own install, above the app: a file outside the app root finds core there, as the app's files find it in admin/.
  write(path.join(root, '..', '..', 'node_modules', '@getforma', 'core', 'index.js'), 'module.exports = {};\n');
  const at = (name: string) => path.join(root, 'admin', ...name.split('/'));
  for (const [name, text] of Object.entries(files)) write(at(name), text);
  for (const [name, target] of Object.entries(links)) {
    mkdirSync(path.dirname(at(name)), { recursive: true });
    symlinkSync(path.resolve(path.dirname(at(name)), target), at(name), 'junction');
  }
  return root;
}

const PAGES = ['src/home/app.tsx', 'src/about/app.tsx'];

/**
 * The first pass of the app's build (@getforma/build 3.2 assertNoServerFunctions,
 * with sharedOptions): one bundle of every entry, with the installed packages.
 * The files that esbuild bundles with the pages, by their path from admin/
 * (but the pages themselves and the stand-in of a Forma package), or its errors.
 */
export async function build(root: string): Promise<{ files: string[] } | { errors: string[] }> {
  try {
    const { metafile } = await esbuild.build({ entryPoints: Object.fromEntries(PAGES.map((entry, i) => [`entry-${i}`, entry])), absWorkingDir: path.join(root, 'admin'), bundle: true, write: false, metafile: true, outdir: 'dist', format: 'esm', target: 'es2022', jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment', minify: false, sourcemap: false, logLevel: 'silent' });
    return { files: Object.keys(metafile.inputs).filter((file) => !PAGES.includes(file) && !/(?:^|\/)node_modules\/@getforma\//.test(file)).sort() };
  } catch (err) {
    return { errors: (err as { errors: Array<{ text: string }> }).errors.map((e) => e.text).sort() };
  }
}

export type Door = (root: string, args?: { noTypes?: boolean }) => Promise<CheckData>;
export const DOORS: Array<[string, Door]> = [
  ['the shell', async (root, { noTypes = true } = {}) => JSON.parse((await forma(root, ['check', '--json', ...(noTypes ? ['--no-types'] : [])])).out) as CheckData],
  ['forma mcp', async (root, { noTypes = true } = {}) => (await call(await connect(root), 'check', { noTypes })).structuredContent as unknown as CheckData],
];

/** What check says: the files it read, by the signal that each reads once; its other findings; its lines on imports that it did not check. */
export async function check(root: string, door: Door = DOORS[0][1], args?: { noTypes?: boolean }) {
  const data = await door(root, args);
  return {
    data,
    read: data.diagnostics.filter((d) => d.code === 'CHECK-101').map((d) => d.file.replace(/^admin\//, '')).sort(),
    found: data.diagnostics.filter((d) => d.code !== 'CHECK-101').map((d) => [d.code, d.file, d.line, d.column, d.message]),
    unread: data.info.filter((line) => /outside the app root|did not check/.test(line)),
  };
}

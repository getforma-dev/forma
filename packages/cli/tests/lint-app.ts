// What the tests of the lint's walk share (BB-249, BB-253, BB-257, BB-258): an
// app beside other folders of its repository, what the real esbuild makes of its
// home page, called as the app's build calls it, and check's answer at both doors.

import { mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { afterAll } from 'vitest';
import type { CheckData } from '../src/core/render.js';
import { BUILD_TS, makeCheckApp } from './check-fixtures.js';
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

/** An app at <temp>/apps/shop whose home page (admin/src/home/app.tsx) holds `home`. Returns its root. */
export function lintApp(home: string, { files = {}, links = {}, ssr = false }: Given = {}): string {
  const root = makeCheckApp(path.join(tempDir(), 'apps', 'shop'), { home, about: '' }, ssr ? BUILD_TS : BUILD_TS.replace('ssr: true', 'ssr: false'));
  const at = (name: string) => path.join(root, 'admin', ...name.split('/'));
  for (const [name, text] of Object.entries(files)) write(at(name), text);
  for (const [name, target] of Object.entries(links)) {
    mkdirSync(path.dirname(at(name)), { recursive: true });
    symlinkSync(path.resolve(path.dirname(at(name)), target), at(name), 'junction');
  }
  return root;
}

/** The files that esbuild bundles with the home page, by their path from admin/, or its errors. */
export async function build(root: string): Promise<{ files: string[] } | { errors: string[] }> {
  try {
    const { metafile } = await esbuild.build({ entryPoints: ['src/home/app.tsx'], absWorkingDir: path.join(root, 'admin'), bundle: true, write: false, metafile: true, outdir: 'out', format: 'esm', target: 'es2022', jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment', minify: true, external: ['@getforma/core'], logLevel: 'silent' });
    return { files: Object.keys(metafile.inputs).filter((file) => file !== 'src/home/app.tsx').sort() };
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

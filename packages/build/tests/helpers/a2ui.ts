/** `@getforma/a2ui` as it is installed, made from source: its build-time entries, what a page calls, and the Basic Catalog's views. */
import { expect } from 'vitest';
import * as compiler from '@getforma/compiler';
import { build as bundle } from 'esbuild';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { compileViews } from '../../src/catalogs';

const A2UI = resolve(__dirname, '../../../a2ui');
const BASIC = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';

export async function installA2ui(installed: string): Promise<void> {
  const { name, version, type, exports } = JSON.parse(readFileSync(join(A2UI, 'package.json'), 'utf8')) as Record<string, unknown>;
  mkdirSync(join(installed, 'dist/views'), { recursive: true });
  writeFileSync(join(installed, 'package.json'), JSON.stringify({ name, version, type, exports }));
  writeFileSync(join(installed, 'dist/index.js'), 'export const createCatalog = parts => parts; export const component = parts => parts; export const extendSchema = (id, rows) => rows;');
  await bundle({ entryPoints: { build: join(A2UI, 'src/build/index.ts'), define: join(A2UI, 'src/define.ts') }, outdir: join(installed, 'dist'), bundle: true, splitting: true, format: 'esm', platform: 'node', logLevel: 'warning' });

  // In the package, not in the system's folder: on Windows that can be on another drive.
  const near = join(__dirname, '../../node_modules');
  mkdirSync(near, { recursive: true });
  const files = readdirSync(join(A2UI, 'src/basic')).filter(file => file.endsWith('.tsx')).sort().map(file => join(A2UI, 'src/basic', file));
  const { modules, diagnostics } = compileViews(compiler, files, near);
  expect(diagnostics).toEqual([]);
  for (const [view, bytes] of modules) writeFileSync(join(installed, `dist/views/${view}.ir`), bytes);
  const server = JSON.parse(readFileSync(join(A2UI, 'src/generated/basic-server.json'), 'utf8')) as object;
  writeFileSync(join(installed, 'dist/views.json'), JSON.stringify({ id: BASIC, server, views: Object.fromEntries([...modules.keys()].map(view => [view, `views/${view}.ir`])) }));
}

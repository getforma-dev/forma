// The server's half of gate G5: `forma-a2ui` draws each surface, with views that are compiled here as a build compiles them.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { compileViews } from '@getforma/build/catalogs';
import * as compiler from '@getforma/compiler';
import type { Surface } from '../../pages/parity.js';

const PACKAGE = resolve(import.meta.dirname, '../../..');
const REPOSITORY = resolve(PACKAGE, '../..');
const read = (path: string): unknown => JSON.parse(readFileSync(resolve(PACKAGE, path), 'utf8'));

export interface CatalogDocument { readonly catalogId: string; readonly components: Record<string, object>; readonly functions?: Record<string, object>; readonly $defs?: Record<string, object> }
interface Source { readonly document: string; readonly server: string; readonly views: string }

/** The catalogs that a server and the page have here: the standard's own, the two examples of an application's, and the one of `@getforma/a2ui-data`. */
const SOURCES: readonly Source[] = [
  { document: '../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json', server: 'src/generated/basic-server.json', views: 'src/basic' },
  ...['controls', 'reports'].map(name => ({ document: `tests/fixtures/${name}/generated/catalog.json`, server: `tests/fixtures/${name}/generated/server.json`, views: `tests/fixtures/${name}` })),
  { document: '../a2ui-data/src/generated/catalog.json', server: '../a2ui-data/src/generated/server.json', views: '../a2ui-data/src' },
];
export const CATALOGS = SOURCES.map(({ document }) => read(document) as CatalogDocument);
export const [BASIC, CONTROLS, REPORTS, DATA] = CATALOGS.map(({ catalogId }) => catalogId) as [string, string, string, string];

export interface Drawn { readonly html?: string; readonly refused?: string }

/** Builds the crate's example, and gives the program. */
function build(): string {
  const said = execFileSync('cargo', ['build', '--quiet', '--locked', '-p', 'forma-a2ui', '--features', 'ssr', '--example', 'served_surface', '--message-format', 'json'], { cwd: REPOSITORY, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 500_000 });
  const programs = said.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line) as { executable?: string | null; target?: { name: string } }).filter(({ executable, target }) => executable && target?.name === 'served_surface');
  const [{ executable } = {}] = programs;
  if (!executable) throw new Error('Cargo names no program for served_surface.');
  return executable;
}

/** A server that answers with surfaces. `draw` runs the crate once, for all of them. */
export function startServer(): { draw(surfaces: readonly Surface[]): Map<string, Drawn>; stop(): void } {
  // Beside the package's dependencies, where a view finds what it imports.
  const program = build();
  mkdirSync(join(PACKAGE, 'node_modules'), { recursive: true });
  const folder = mkdtempSync(join(PACKAGE, 'node_modules/.forma-parity-'));
  const stop = (): void => rmSync(folder, { recursive: true, force: true });
  try {
    const catalogs = Object.fromEntries(SOURCES.map(({ document, server, views }, at) => {
      const { catalogId, components } = read(document) as CatalogDocument;
      const files = readdirSync(resolve(PACKAGE, views)).filter(file => file.endsWith('.tsx') && basename(file, '.tsx') in components);
      const { modules, diagnostics } = compileViews(compiler, files.map(file => resolve(PACKAGE, views, file)), folder);
      if (diagnostics.length > 0) throw new Error(`A view does not compile for a server: ${JSON.stringify(diagnostics)}`);
      mkdirSync(join(folder, String(at)));
      for (const [name, module] of modules) writeFileSync(join(folder, String(at), `${name}.ir`), module);
      return [catalogId, { views: Object.fromEntries([...modules.keys()].map(name => [name, `${at}/${name}.ir`])), server: read(server) }];
    }));
    writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ catalogs }));
  } catch (error) {
    stop();
    throw error;
  }
  return {
    stop,
    draw(surfaces) {
      const entries = join(folder, 'entries.json');
      writeFileSync(entries, JSON.stringify({ entries: surfaces }));
      const drawn = execFileSync(program, [entries, folder, ...SOURCES.map(({ document }) => resolve(PACKAGE, document))], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 120_000 });
      return new Map(Object.entries(JSON.parse(drawn) as Record<string, Drawn>));
    },
  };
}

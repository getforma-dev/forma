/** Writes what a page, a server and a model need from a declared catalog. For a build, in Node. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DeclaredCatalog, JsonSchema } from '../define.ts';
import { buildChecks, tableId } from './checks.ts';
import { emitPage, emitProps, emitServer } from './emit.ts';
import { emitInstructions } from './instructions.ts';
import { readCatalog } from './read.ts';
import { keepPublished } from './published.ts';
import { CATALOG_FILE, MARKS, ROOTS } from './standard.ts';
import { emitTypes } from './typescript.ts';

export { CatalogError } from '../define.ts';

const HEADER = '// Generated from catalog.ts by @getforma/a2ui/build. Do not edit.\n';
const RUNTIME = '@getforma/a2ui';
const DOCUMENT = 'generated/catalog.json';

/**
 * The files of one catalog as text, by their path from `folder`, the folder of its declaration and its views.
 * Throws a `CatalogError` for what is wrong with the declaration.
 */
export function emitCatalog(declared: DeclaredCatalog, folder: string): Map<string, string> {
  const catalog = readCatalog(declared, folder);
  const { model, document, components } = catalog;
  const table = buildChecks(model, components.map(({ name }) => `${name}Component`), { extend: ROOTS, marks: MARKS });
  const types = emitTypes(model, '', { holds: ({ file }) => file === CATALOG_FILE, imports: RUNTIME, flat: true }).trimStart();
  const handlers = components.some(({ browserOnly }) => !browserOnly) ? `import type { ${['Handlers', ...(components.some(({ exports }) => exports.derive) ? ['PageLocale'] : [])].join(', ')} } from '${RUNTIME}';\n` : '';
  return new Map([
    [DOCUMENT, `${JSON.stringify(document, null, 2)}\n`],
    ['generated/types.ts', `${HEADER}\n${handlers}${types}\n${emitProps(components)}`],
    ['generated/page.ts', emitPage(catalog, {
      header: HEADER, runtime: RUNTIME, types: './types.js', views: '..', document: './catalog.json', rows: { id: tableId(table.nodes.slice(0, table.base)), table },
    })],
    ['generated/server.json', emitServer(components)],
    ['generated/instructions.md', emitInstructions(document)],
  ]);
}

/**
 * Writes the files of one catalog under `generated/` in `folder`, and returns the paths of those that changed. With
 * `check` it writes nothing and returns what is out of date. A declaration that is refused changes no file. One that
 * changes a document kept in `published/` under the same id is refused.
 */
export function writeCatalog(declared: DeclaredCatalog, folder: string, { check = false }: { readonly check?: boolean } = {}): string[] {
  const files = emitCatalog(declared, folder);
  keepPublished(JSON.parse(files.get(DOCUMENT) ?? '{}') as JsonSchema, folder, declared.at.catalog);
  const changed = [...files].filter(([path, text]) => textOf(join(folder, path)) !== text);
  if (!check) for (const [path, text] of changed) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  return changed.map(([path]) => path);
}

function textOf(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

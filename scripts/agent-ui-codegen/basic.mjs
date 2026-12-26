/**
 * The Basic Catalog's parts for the page, the server and the model, from its declaration (FORMA-488).
 *
 * `index.mjs` writes the types and the table from the schemas alone. This reads `packages/a2ui/src/basic/catalog.ts`,
 * which lays drawing notes over the same document, with the generator that applications use.
 *
 * Usage:
 *   node scripts/agent-ui-codegen/basic.mjs            write the files
 *   node scripts/agent-ui-codegen/basic.mjs --check    fail if any would change
 *
 * Verified by: scripts/agent-ui-codegen-basic.test.mjs
 */
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import declared from '../../packages/a2ui/src/basic/catalog.ts';
import { emitPage, emitProps, emitServer } from '../../packages/a2ui/src/build/emit.ts';
import { emitInstructions } from '../../packages/a2ui/src/build/instructions.ts';
import { readCatalog } from '../../packages/a2ui/src/build/read.ts';
import { CATALOG_FILE } from '../../packages/a2ui/src/build/standard.ts';
import { A2UI, BASIC_FILES } from './a2ui.mjs';
import { headerOf, readSource, REPOSITORY } from './index.mjs';

const COMMAND = 'node scripts/agent-ui-codegen/basic.mjs';
const FOLDER = 'packages/a2ui/src';
const DOCUMENT = A2UI.documents.find(({ file }) => file === CATALOG_FILE).path;

/**
 * The text settings that a server writes as Markdown (D60). A note of this catalog alone, and none that a declaration can
 * have: the page has to draw the same elements, and only the package's own Text does (`basic/rich-text.ts`).
 */
const MARKDOWN = { Text: ['text'] };

/** The files as `path -> text`, with paths relative to `root`, from the drawing notes and the catalog document of `root`. */
export function generateBasic(root = REPOSITORY, document = documentOf(root)) {
  const header = headerOf(A2UI, root, COMMAND);
  const read = readCatalog({ ...declared, document }, join(root, FOLDER, 'basic'), readSource(A2UI, root, { [CATALOG_FILE]: document }));
  const texts = {
    'basic-props.ts': `${header}\nimport type { Handlers, PageLocale } from '../renderer/parts.js';\n\n${emitProps(read.components)}`,
    'basic-page.ts': emitPage(read, { header, runtime: '../renderer/parts.js', types: './basic-props.js', views: '../basic', document: `../../../../${A2UI.vendor}/${DOCUMENT}`, rows: './basic-schema.js' }),
    'basic-server.json': emitServer(read.components.map(each => (Object.hasOwn(MARKDOWN, each.name) ? { ...each, drawing: { ...each.drawing, markdown: MARKDOWN[each.name] } } : each))),
    'basic-instructions.md': emitInstructions(read.document),
  };
  return new Map(BASIC_FILES.map(file => [`${A2UI.typescript}/${file}`, texts[file]]));
}

const documentOf = root => JSON.parse(readFileSync(join(root, A2UI.vendor, DOCUMENT), 'utf8'));

/** The files that differ from what is on disk. */
export const outdatedBasic = (root = REPOSITORY) => [...generateBasic(root)].filter(([path, text]) => !existsSync(join(root, path)) || readFileSync(join(root, path), 'utf8') !== text);

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const unknown = process.argv.slice(2).filter(argument => argument !== '--check');
  if (unknown.length > 0) {
    console.error(`unknown argument ${unknown[0]}\nusage: ${COMMAND} [--check]`);
    process.exit(2);
  }
  const outdated = outdatedBasic();
  if (outdated.length === 0) console.log(`${BASIC_FILES.length} generated files are up to date`);
  else if (process.argv.includes('--check')) {
    for (const [path] of outdated) console.error(`${path} is out of date`);
    console.error(`run \`${COMMAND}\` and commit the result`);
    process.exitCode = 1;
  } else for (const [path, text] of outdated) {
    writeFileSync(join(REPOSITORY, path), text);
    console.log(`wrote ${path}`);
  }
}

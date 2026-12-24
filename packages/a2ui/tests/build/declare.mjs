// Runs declarations the way an application's build does: Node reads each `catalog.ts` as it is, and `writeCatalog`
// writes beside it. Takes folders on the command line and prints, for each, the files or the error.
// To write the example catalog again after a change: node tests/build/declare.mjs tests/fixtures/reports
import { registerHooks } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const source = new URL('../../src/', import.meta.url);
registerHooks({ resolve: (specifier, context, next) => next(specifier === '@getforma/a2ui/define' ? new URL('define.ts', source).href : specifier, context) });
const { emitCatalog, writeCatalog } = await import(new URL('build/index.ts', source).href);

const results = [];
for (const folder of process.argv.slice(2).map(path => resolve(path))) {
  try {
    const { default: declared } = await import(pathToFileURL(join(folder, 'catalog.ts')).href);
    results.push({ files: Object.fromEntries(emitCatalog(declared, folder)), written: writeCatalog(declared, folder), again: writeCatalog(declared, folder, { check: true }) });
  } catch (error) {
    const { name, message, file, line, column, stack } = error;
    results.push({ error: { name, message, file, line, column, stack } });
  }
}
process.stdout.write(JSON.stringify(results));

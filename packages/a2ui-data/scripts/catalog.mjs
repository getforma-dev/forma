// Writes src/generated/ from src/catalog.ts, as the build of an application does for its own catalog.
//   node scripts/catalog.mjs           write what is out of date
//   node scripts/catalog.mjs --check   write nothing, and fail if something is out of date
import { resolve } from 'node:path';
import { runCatalogs } from '@getforma/build/catalogs';

const check = process.argv.includes('--check');
const [run] = await runCatalogs([resolve(import.meta.dirname, '../src/catalog.ts')], { check });
for (const { file, line, column, message } of run.findings) console.error(`${file ?? 'src/catalog.ts'}${line === undefined ? '' : `:${line}:${column}`}  ${message}`);
if (run.findings.length > 0) process.exit(1);
if (run.changed.length > 0) console.log(`${check ? 'out of date' : 'wrote'}: ${run.changed.join(', ')}`);
if (check && run.changed.length > 0) {
  console.error('run `npm run catalog -w packages/a2ui-data` and commit the result');
  process.exit(1);
}

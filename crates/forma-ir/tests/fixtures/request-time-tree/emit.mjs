// Writes one module for each component of views.tsx, with this checkout's compiler.
// Run from the repository root after `npm run build -w packages/compiler`.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectDiagnostics, generateRealIr } from '../../../../../packages/compiler/dist/index.js';

const here = fileURLToPath(new URL('./', import.meta.url));
// Beside the views, because the compiler follows a relative import only.
const scratch = mkdtempSync(join(here, '.emit-'));
try {
  for (const name of ['Card', 'Column', 'List', 'Row', 'Label', 'Tabs', 'Field', 'Note', 'Panel']) {
    const entry = join(scratch, `${name}.tsx`);
    writeFileSync(entry, `import { h, mount } from '@getforma/core';\nimport { ${name} } from '../views';\nmount(() => ${name}({}), '#app');\n`);
    const { result, diagnostics } = collectDiagnostics(() => generateRealIr(entry));
    if (!result || diagnostics.length > 0) throw new Error(`${name} refused: ${JSON.stringify(diagnostics)}`);
    if (result.islands.length !== 0) throw new Error(`${name} unexpectedly has islands`);
    writeFileSync(join(here, `${name.toLowerCase()}.ir`), result.binary);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

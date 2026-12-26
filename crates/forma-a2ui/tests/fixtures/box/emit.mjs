// Writes src/ssr/box.ir from box.tsx, with this checkout's compiler.
// Run from the repository root after `npm run build -w packages/compiler`: node crates/forma-a2ui/tests/fixtures/box/emit.mjs
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectDiagnostics, generateRealIr } from '../../../../../packages/compiler/dist/index.js';

const here = fileURLToPath(new URL('./', import.meta.url));
// Beside the view, because the compiler follows a relative import only.
const scratch = mkdtempSync(join(here, '.emit-'));
try {
  const entry = join(scratch, 'Box.tsx');
  writeFileSync(entry, "import { h, mount } from '@getforma/core';\nimport { Box } from '../box';\nmount(() => Box(), '#app');\n");
  const { result, diagnostics } = collectDiagnostics(() => generateRealIr(entry));
  if (!result || diagnostics.length > 0) throw new Error(`refused: ${JSON.stringify(diagnostics)}`);
  writeFileSync(join(here, '../../../src/ssr/box.ir'), result.binary);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

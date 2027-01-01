// The page with a bridge of docs/agent-ui/by-hand-page.md, as the page shows it, and beside it the tests of an
// application for such a page, which are the files of examples/: a test of the whole page, and a stage for a browser
// with its test. They stand in a folder of their own, so that they find what an application installs.
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { namedExamples } from '../../../../scripts/agent-ui-readme.mjs';
import { assertBuilt } from '../../e2e/support/page.js';

const PACKAGE = resolve(import.meta.dirname, '../..');
const EXAMPLES = join(PACKAGE, 'tests/testing/examples');
/** The scripts of the guide that the examples import. */
const OF_THE_GUIDE = ['page.ts'];

/** Writes them into a folder inside this package. Whoever asks takes the folder away. */
export function writeExamples(): { folder: string; remove(): void } {
  assertBuilt();
  const folder = mkdtempSync(join(PACKAGE, 'tests/testing/run-'));
  const remove = (): void => rmSync(folder, { recursive: true, force: true });
  try {
    const shown = namedExamples(readFileSync(resolve(PACKAGE, '../../docs/agent-ui/by-hand-page.md'), 'utf8'));
    for (const name of OF_THE_GUIDE) {
      const code = shown.get(name);
      if (code === undefined) throw new Error(`docs/agent-ui/by-hand-page.md has no script that begins with "// ${name}"`);
      writeFileSync(join(folder, name), code);
    }
    // Each is kept with `.txt` after its name, so that no runner of this package takes it for a test of its own.
    for (const name of readdirSync(EXAMPLES)) copyFileSync(join(EXAMPLES, name), join(folder, name.replace(/\.txt$/, '')));
  } catch (error) {
    remove();
    throw error;
  }
  return { folder, remove };
}

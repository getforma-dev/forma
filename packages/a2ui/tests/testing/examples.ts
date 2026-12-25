// The files of the README, each by the name in its first line, in a folder of their own: a catalog, its view, and the
// tests of an application for them. They stay as they are, and nothing of them is kept here.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { namedExamples } from '../../../../scripts/agent-ui-readme.mjs';
import { writeCatalog } from '../../dist/build.js';
import { assertBuilt } from '../../e2e/support/page.js';

const PACKAGE = resolve(import.meta.dirname, '../..');

/** Writes them into a folder inside this package, so that they find what an application installs. Whoever asks takes the folder away. */
export async function writeExamples(): Promise<{ folder: string; remove(): void }> {
  assertBuilt();
  const folder = mkdtempSync(join(PACKAGE, 'tests/testing/readme-'));
  const remove = (): void => rmSync(folder, { recursive: true, force: true });
  try {
    for (const [name, code] of namedExamples(readFileSync(join(PACKAGE, 'README.md'), 'utf8'))) writeFileSync(join(folder, name), code);
    const { default: declared } = await import(pathToFileURL(join(folder, 'catalog.ts')).href) as { default: Parameters<typeof writeCatalog>[0] };
    writeCatalog(declared, folder);
  } catch (error) {
    remove();
    throw error;
  }
  return { folder, remove };
}

import { buildSync, type BuildOptions } from 'esbuild';
import { join, resolve } from 'node:path';
import { REPORTS } from './support.ts';

/** The package that a generated page imports. Here that is the source. */
const PACKAGE = resolve(__dirname, '../../src/index.ts');

/** A page over the catalog in `folder`, as a bundler makes it. */
export function bundlePage(contents: string, options: BuildOptions = {}, folder = REPORTS): string {
  const [file] = buildSync({
    // As JavaScript: in TypeScript a name that is imported and not used is no import.
    stdin: { contents, resolveDir: folder, loader: 'js' }, bundle: true, format: 'esm', target: 'es2022', platform: 'browser', logLevel: 'silent',
    jsx: 'transform', jsxFactory: 'h', external: ['@getforma/core', '*.json'], alias: { '@getforma/a2ui': PACKAGE }, ...options, write: false,
  }).outputFiles;
  if (file === undefined) throw new Error('the bundler wrote nothing');
  return file.text;
}

type Page = Pick<typeof import('../fixtures/reports/generated/page.ts'), 'parts' | 'catalog'>;
/** The generated page of the example, or of the catalog in `folder`, run. Its views are not drawn: they only have to be there. */
export async function loadPage(folder = REPORTS): Promise<Page> {
  const code = bundlePage("export { parts, catalog } from './generated/page';", { external: ['*.json'], platform: 'node', alias: { '@getforma/core': resolve(__dirname, '../../../core/dist/index.js'), '@getforma/a2ui': PACKAGE } }, folder);
  return await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`) as Page;
}
export const GENERATED = join(REPORTS, 'generated');

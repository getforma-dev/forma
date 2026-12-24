import { buildSync, type BuildOptions } from 'esbuild';
import { join, resolve } from 'node:path';
import { REPORTS } from './support.ts';

const CONTRACT = resolve(__dirname, '../fixtures/renderer-contract.ts');

/** A page of the example catalog as a bundler makes it. `renderer` is what stands in for `@getforma/a2ui`, or nothing to leave it out. */
export function bundlePage(contents: string, { renderer = CONTRACT, ...options }: BuildOptions & { renderer?: string | undefined } = {}): string {
  const [file] = buildSync({
    stdin: { contents, resolveDir: REPORTS, loader: 'ts' }, bundle: true, write: false, format: 'esm', target: 'es2022', platform: 'browser', logLevel: 'silent',
    jsx: 'transform', jsxFactory: 'h', external: ['@getforma/core', '*.json'], alias: { '@getforma/a2ui': renderer }, ...options,
  }).outputFiles;
  return file?.text ?? '';
}

type Page = Pick<typeof import('../fixtures/reports/generated/page.ts'), 'parts' | 'catalog'>;
/** The generated page of the example, run. Its views are not drawn: they only have to be there. */
export async function loadPage(): Promise<Page> {
  const code = bundlePage("export { parts, catalog } from './generated/page';", { external: ['*.json'], platform: 'node', alias: { '@getforma/core': resolve(__dirname, '../../../core/dist/index.js'), '@getforma/a2ui': CONTRACT } });
  return await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`) as Page;
}
export const GENERATED = join(REPORTS, 'generated');

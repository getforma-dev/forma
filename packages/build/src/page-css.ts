/**
 * @getforma/build: the style sheet a page brings (FORMA-650).
 *
 * `import './widget.css'` in a page, or in anything the page imports, is a sheet of that page. The bundler gathers
 * what an entry reaches into one sheet: its own imports, those of the modules and shared chunks it imports, and
 * those of chunks that come later through `import()`, since a browser loads no sheet when a chunk arrives. The build
 * writes that sheet under a name of its own, `<entry>.page.css`, and the manifest links it to each route of the
 * entry, before the sheets of `cssEntries`, so the application's own sheet has the last word over a library's. That is
 * of rules in no cascade layer: the README says what layers change.
 *
 * The bundler names the sheet after the entry, `dashboard.css`, which is the name an application gives its own
 * sheet in `cssEntries`. Written under that name it replaced the application's sheet, or was linked by no route.
 *
 * Verified by: packages/build/tests/page-css.test.ts
 */
import { realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import type { Metafile } from 'esbuild';
import type { BuildConfig } from './types.js';

/** The sheet of the entry `outfile`, as `aliases` and `serverInlined` name it: `dashboard.js` has `dashboard.page.css`. */
export const pageSheet = (outfile: string): string => `${basename(outfile, '.js')}.page.css`;

/**
 * Whether the `cssEntries` outfile `css` is the file, or the name in a route, of the sheet of the entry `outfile`.
 * `./a.page.css` is `a.page.css`, and the file systems of macOS and Windows compare names without case.
 */
export const isPageSheet = (css: unknown, outfile: string): boolean =>
  basename(String(css)).toLowerCase() === pageSheet(outfile).toLowerCase();

/** The file the sheet is written as: `bundled` is the bundler's name, `dashboard.css` or `dashboard.<hash>.css`. */
export function pageSheetFile(outfile: string, bundled: string): string {
  const base = basename(outfile, '.js');
  return `${base}.page${bundled.slice(base.length)}`;
}

/**
 * Sheets that a page's server entry imports and its browser entry does not reach, as refusals. A page's sheet is
 * what its `entryPoints` entry reaches. Where `ssrEntryPoints` names another file for the server, a sheet that only
 * that file imports would be written nowhere and linked by no route. `metafile` is of a pass that bundled both.
 *
 * Verified by: packages/build/tests/page-css.test.ts > "refuses a sheet that only a separate server entry imports, naming both files, before anything is written"
 */
export function sheetsOfServerEntryAlone(config: BuildConfig, metafile: Metafile): string[] {
  const sheetsOf = (entry: string): string[] => {
    const real = realpathSync(entry);
    const bundle = Object.values(metafile.outputs)
      .find(output => output.entryPoint !== undefined && realpathSync(resolve(output.entryPoint)) === real)?.cssBundle;
    return Object.keys((bundle !== undefined && metafile.outputs[bundle]?.inputs) || {});
  };
  return config.entryPoints.flatMap(entry => {
    const server = config.ssr && entry.ssr !== false ? config.ssrEntryPoints?.[basename(entry.outfile, '.js')] : undefined;
    if (!server || realpathSync(server) === realpathSync(entry.entry)) return [];
    const linked = new Set(sheetsOf(entry.entry));
    return sheetsOf(server).filter(sheet => !linked.has(sheet)).map(sheet =>
      `${server} imports ${sheet}, which the page's entry ${entry.entry} does not reach. A page is linked the sheets that its entry reaches: import it there too`);
  });
}

/** Whether the sheet `file` of a bundling pass holds a CSS module, whose class names the bundler shortens. */
export function holdsCssModule(metafile: Metafile, file: string | undefined): boolean {
  return Object.entries(metafile.outputs).some(([path, output]) =>
    basename(path) === file && Object.keys(output.inputs).some(input => input.endsWith('.module.css')));
}

/**
 * Routes whose entries bring CSS modules from bundles of their own, as refusals. The bundler shortens the class
 * names of each bundle by itself, so two classes of one page can get one name, and the rule of one then styles the
 * element of the other. `bundleOf` says which bundle an entry's modules are in, by the entry's name without `.js`.
 *
 * Verified by: packages/build/tests/page-css.test.ts > "refuses CSS modules of one route that are bundled apart, and takes them from one bundle"
 */
export function cssModulesBundledApart(routes: BuildConfig['routes'], bundleOf: ReadonlyMap<string, unknown>): string[] {
  return Object.entries(routes).flatMap(([route, { js }]) => {
    const entries = js.filter(name => bundleOf.has(name));
    if (new Set(entries.map(name => bundleOf.get(name))).size < 2) return [];
    return [`${route} has CSS modules in ${entries.map(name => `${name}.js`).join(' and ')}, which are bundled apart, so two of their classes can get the same short name. Set codeSplitting: true and leave these entries in the shared graph (not isolated), which names the classes apart`];
  });
}

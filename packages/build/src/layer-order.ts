/**
 * @getforma/build: a library's cascade layer that loses to the application's without a word (BUILD-828, FORMA-655).
 *
 * Layers count in the order in which a page first names them, and the later one wins. The sheets that a page imports
 * are linked before those of `cssEntries`, so a layer of a library's sheet is named first and every layer of the
 * application wins over it, a reset too. The browser says nothing of that. The build reads the finished sheets, warns,
 * and gives the lines that say the order. It does not refuse: a layer may be meant to lose.
 *
 * Verified by: packages/build/tests/layer-order.test.ts
 */
import type { Metafile } from 'esbuild';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { layersIn, type Layers } from './css-read.js';
import { shownPath } from './sheet-files.js';
import type { AssetManifest, BuildConfig } from './types.js';

/** One warning for each route and layer. `folder` has the sheets that the manifest names, and `metafiles` what they were made of. */
export function layerWarnings(config: BuildConfig, manifest: AssetManifest, metafiles: readonly Metafile[], folder: string): string[] {
  const known = new Map<string, Layers>();
  const layersOf = (path: string): Layers => {
    const layers = known.get(path) ?? layersIn(readFileSync(path, 'utf8'));
    known.set(path, layers);
    return layers;
  };
  return Object.entries(config.routes).flatMap(([route, { js, css }]) => {
    const all = (manifest.routes[route]?.css ?? []).map(file => layersOf(join(folder, file)));
    // First what the page's entries import, then the application's own (manifest.ts).
    const pages = all.slice(0, all.length - css.length), own = new Set(all.slice(pages.length).flatMap(({ named }) => named).filter(Boolean));
    const order = [...new Set(all.flatMap(({ named }) => named))];
    const winnersOver = (layer: string): string[] => order.slice(order.indexOf(layer) + 1).filter(name => own.has(name));
    /** Whether a statement has the layer together with one of the application's, and the browser follows it: the first one to name them counts. One without a name is in no statement, and wins over a layer that is named before it. */
    const isStated = (layer: string): boolean => (layer === '' ? order.slice(0, order.indexOf('')).some(name => own.has(name)) : all.some(({ orders }) => orders.some(stated => {
      const others = stated.filter(name => name !== layer && own.has(name));
      const isBefore = (names: readonly string[], other: string): boolean => names.indexOf(other) < names.indexOf(layer);
      return stated.includes(layer) && others.length > 0 && others.every(other => isBefore(stated, other) === isBefore(order, other));
    })));
    const losing = [...new Set(pages.flatMap(({ filled }) => filled))].filter(layer => winnersOver(layer).length > 0 && !isStated(layer));
    if (losing.length === 0) return [];
    const isTailwind = config.cssEntries?.some(entry => entry.tailwind && css.includes(basename(entry.outfile, '.css'))) === true;
    const wanted = orderFor(order, losing, isTailwind);
    const entries = js.flatMap(name => config.entryPoints.find(entry => entry.outfile === `${name}.js`)?.entry ?? []);
    return losing.map(layer => {
      const origin = originOf(layer, entries, metafiles, layersOf);
      return `BUILD-828 warning: on ${route} ${layer === '' ? 'a layer without a name' : `the layer ${layer}`}${origin ? ` of ${shownPath(resolve(origin.sheet))}` : ''} loses to layers of the application: ${winnersOver(layer).join(', ')}. `
        + `The page's own sheet names it first, and of two layers the one that is named first loses, whatever its rules are.`
        + (layer === '' ? ' It has no name to write into an order: a sheet of your own can import its sheet into a layer that has one, as in @import "library.css" layer(library);' : `\n${repair(layer, wanted, origin)}`);
    });
  });
}

/** Tailwind's own, in its order. It names `properties` and `components` only where a class needs them, which can be tomorrow. */
const TAILWIND = ['properties', 'theme', 'base', 'components', 'utilities'];

interface Order { names: string[]; hasReset: boolean }

/** The order to write: each losing layer behind the application's reset. Where no layer has the name of one, nothing says what the library should win over, and it stays first. */
function orderFor(order: readonly string[], losing: readonly string[], isTailwind: boolean): Order {
  const names = order.filter(name => name !== '' && !losing.includes(name));
  if (isTailwind) TAILWIND.forEach((name, i) => { if (!names.includes(name)) names.splice(i === 0 ? 0 : names.indexOf(TAILWIND[i - 1]!) + 1, 0, name); });
  const reset = names.map(name => /(?:^|[-_])(?:reset|base|normalize|preflight)(?:$|[-_])/i.test(name)).lastIndexOf(true);
  names.splice(reset + 1, 0, ...losing.filter(name => name !== '' && !names.includes(name)));
  return { names, hasReset: reset >= 0 };
}

/** Where a layer comes from: its sheet, and the line of the application that brings it. */
interface Origin {
  sheet: string;
  from?: { file: string; specifier: string };
}

/** The first sheet with rules in the layer, in the order in which the bundler puts the sheets of these entries together. */
function originOf(layer: string, entries: readonly string[], metafiles: readonly Metafile[], layersOf: (path: string) => Layers): Origin | undefined {
  for (const { inputs } of metafiles) {
    const seen = new Set<string>(), later: (() => Origin | undefined)[] = [];
    const visit = (file: string, from: Origin['from']): Origin | undefined => {
      const input = inputs[file];
      if (!input || seen.has(file)) return undefined;
      seen.add(file);
      for (const { path, kind, original = path, external } of input.imports) {
        if (external) continue;
        const next = (): Origin | undefined => visit(path, /(?:^|\/)node_modules\//.test(file) ? from : { file, specifier: original });
        if (kind === 'dynamic-import') { later.push(next); continue; }
        const found = next();
        if (found) return found;
      }
      return file.endsWith('.css') && existsSync(file) && layersOf(file).filled.includes(layer) ? { sheet: file, ...(from && { from }) } : undefined;
    };
    for (const entry of entries) {
      const real = realpathSync(entry), file = Object.keys(inputs).find(each => existsSync(each) && realpathSync(each) === real);
      const found = file === undefined ? undefined : visit(file, undefined);
      if (found) return found;
    }
    for (const next of later) { const found = next(); if (found) return found; } // `later` grows while it is read.
  }
  return undefined;
}

/** What to write, in the files of the application: one statement, in a sheet that comes before the library's. */
function repair(layer: string, { names, hasReset }: Order, origin: Origin | undefined): string {
  const statement = `@layer ${names.join(', ')};`;
  const from = origin?.from, file = from && shownPath(resolve(from.file));
  const text: string[] = [];
  const write = (where: string, line: string): void => { text.push(`   ${where}:`, `      ${line}`); };
  if (from?.file.endsWith('.css')) write(`To say the order, write as the first line of ${file}`, statement);
  else {
    const sheet = from ? resolve(dirname(from.file), 'layers.css') : resolve('layers.css');
    write(`To say the order, write ${existsSync(sheet) ? 'as the first line of' : 'into'} ${shownPath(sheet)}`, statement);
    write(from ? `and in ${file}, before the line that imports '${from.specifier}'` : 'and in the page, before its other imports', "import './layers.css';");
  }
  if (hasReset) write(`If ${layer} is meant to lose to all of them, write it first in that line`, `@layer ${[layer, ...names.filter(name => name !== layer)].join(', ')};`);
  else text.push(`   No layer of the application has the name of a reset, so this line leaves the order as it is. If ${layer} is meant to win over a layer, write it behind that one.`);
  return text.join('\n');
}

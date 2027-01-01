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

/** One warning for each sheet whose layers lose, with the routes where it is so. `folder` has the sheets that the manifest names, and `metafiles` what they were made of. */
export function layerWarnings(config: BuildConfig, manifest: AssetManifest, metafiles: readonly Metafile[], folder: string): string[] {
  const known = new Map<string, Layers>();
  const layersOf = (path: string): Layers => {
    const layers = known.get(path) ?? layersIn(readFileSync(path, 'utf8'));
    known.set(path, layers);
    return layers;
  };
  /** The routes of each warning, by its words behind them. */
  const routesOf = new Map<string, string[]>();
  for (const [route, { js, css }] of Object.entries(config.routes)) {
    const all = (manifest.routes[route]?.css ?? []).map(file => layersOf(join(folder, file)));
    // First what the page's entries import, then the application's own (manifest.ts).
    const pages = all.slice(0, all.length - css.length), own = new Set(all.slice(pages.length).flatMap(({ named }) => named).filter(Boolean));
    const order = [...new Set(all.flatMap(({ named }) => named))], filled = new Set(all.flatMap(layers => layers.filled)), ofPages = new Set(pages.flatMap(layers => layers.filled));
    const winnersOver = (layer: string): string[] => order.slice(order.indexOf(layer) + 1).filter(name => own.has(name));
    /** Whether a statement has the layer together with one of the application's, and the browser follows it: the first one to name them counts. One without a name is in no statement, and wins over a layer that is named before it. */
    const isStated = (layer: string): boolean => (layer === '' ? order.slice(0, order.indexOf('')).some(name => own.has(name)) : all.some(({ orders }) => orders.some(stated => {
      const others = stated.filter(name => name !== layer && own.has(name));
      const isBefore = (names: readonly string[], other: string): boolean => names.indexOf(other) < names.indexOf(layer);
      return stated.includes(layer) && others.length > 0 && others.every(other => isBefore(stated, other) === isBefore(order, other));
    })));
    // In the order that the page gives them, which a library may have stated: its blocks can stand in another.
    const losing = order.filter(layer => ofPages.has(layer) && winnersOver(layer).length > 0 && !isStated(layer));
    if (losing.length === 0) continue;
    const isTailwind = config.cssEntries?.some(entry => entry.tailwind && css.includes(basename(entry.outfile, '.css'))) === true;
    // One that is only named goes with them, so that the library's own order stays.
    const isOnlyNamed = (layer: string): boolean => !own.has(layer) && !filled.has(layer), moves = (layer: string): boolean => losing.includes(layer) || isOnlyNamed(layer);
    const wanted = orderFor(order, moves, isTailwind);
    // A statement with a layer of the application is no library's own.
    const stated = pages.flatMap(({ orders }) => orders).filter(names => !names.some(name => own.has(name)));
    /** Losing layers of one sheet, and those that are in an order with them: what goes first where they are meant to lose. */
    const togetherWith = (layers: readonly string[], sheet: string | undefined): string[] => {
      const together = new Set([...layers, ...(sheet === undefined ? [] : layersOf(sheet).named.filter(isOnlyNamed))]);
      for (const layer of together) for (const names of stated) if (names.includes(layer)) names.filter(moves).forEach(name => together.add(name)); // It grows while it is read.
      return order.filter(layer => layer !== '' && together.has(layer));
    };
    const entries = js.flatMap(name => config.entryPoints.find(entry => entry.outfile === `${name}.js`)?.entry ?? []);
    const bySheet = new Map<string, { origin: Origin | undefined; layers: string[] }>();
    for (const layer of losing) {
      const origin = originOf(layer, entries, metafiles, layersOf), sheet = origin?.sheet ?? '';
      const found = bySheet.get(sheet) ?? { origin, layers: [] };
      found.layers.push(layer);
      bySheet.set(sheet, found);
    }
    for (const { origin, layers } of bySheet.values()) {
      const words = wordsFor(layers, winnersOver, { ...wanted, first: togetherWith(layers, origin?.sheet) }, origin);
      routesOf.set(words, [...routesOf.get(words) ?? [], route]);
    }
  }
  return [...routesOf].map(([words, routes]) => `BUILD-828 warning: on ${routes.slice(0, 2).join(', ')}${routes.length > 2 ? ` and ${routes.length - 2} more` : ''} ${words}`);
}

/** What a warning says of the losing layers of one sheet, behind the routes. */
function wordsFor(layers: readonly string[], winnersOver: (layer: string) => string[], wanted: Lines, origin: Origin | undefined): string {
  const named = layers.filter(Boolean), one = layers.length === 1;
  const called = (some: readonly string[]): string => {
    const names = some.filter(Boolean);
    return [...(names.length > 0 ? [`the layer${names.length > 1 ? 's' : ''} ${names.join(', ')}`] : []), ...(some.includes('') ? ['a layer without a name'] : [])].join(' and ');
  };
  // Mostly all lose to the same ones. One that the application names between them loses to fewer.
  const byWinners = new Map<string, string[]>();
  for (const layer of layers) { const winners = winnersOver(layer).join(', '); byWinners.set(winners, [...byWinners.get(winners) ?? [], layer]); }
  const of = origin ? ` of ${shownPath(resolve(origin.sheet))}` : '';
  const losses = [...byWinners].map(([winners, some], i) => `${called(some)}${i === 0 ? of : ''} ${some.length > 1 ? 'lose' : 'loses'} to layers of the application: ${winners}`);
  return `${losses.join('; ')}. The page's own sheet names ${one ? 'it' : 'them'} first, and of two layers the one that is named first loses, whatever its rules are.`
    + (layers.includes('') ? ` ${one ? 'It has no name' : 'The one without a name has none'} to write into an order: a sheet of your own can import its sheet into a layer that has one, as in @import "library.css" layer(library);` : '')
    + (named.length > 0 ? `\n${repair(named, wanted, origin)}` : '');
}

/** Tailwind's own, in its order. It names `properties` and `components` only where a class needs them, which can be tomorrow. */
const TAILWIND = ['properties', 'theme', 'base', 'components', 'utilities'];

interface Order { names: string[]; hasReset: boolean }
/** With the layers that go first where those of the warning are meant to lose. */
interface Lines extends Order { first: string[] }

/** The order to write: the layers that move, in their own order, behind the application's reset. Where no layer has the name of one, nothing says what the library should win over, and the order stays as it is. */
function orderFor(order: readonly string[], moves: (layer: string) => boolean, isTailwind: boolean): Order {
  const all = order.filter(Boolean), names = all.filter(name => !moves(name));
  if (isTailwind) TAILWIND.forEach((name, i) => { if (!names.includes(name)) names.splice(i === 0 ? 0 : names.indexOf(TAILWIND[i - 1]!) + 1, 0, name); });
  const reset = names.map(name => /(?:^|[-_])(?:reset|base|normalize|preflight)(?:$|[-_])/i.test(name)).lastIndexOf(true);
  if (reset < 0) return { names: all, hasReset: false };
  names.splice(reset + 1, 0, ...all.filter(name => !names.includes(name)));
  return { names, hasReset: true };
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
function repair(layers: readonly string[], { names, hasReset, first }: Lines, origin: Origin | undefined): string {
  const one = layers.length === 1, it = one ? layers[0]! : 'one of them';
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
  if (hasReset) write(`If ${one ? it : 'they'} ${one ? 'is' : 'are'} meant to lose to all of them, write ${one ? 'it' : 'them'} first in that line${first.length > layers.length ? `, with what ${one ? 'it is' : 'they are'} in an order with` : ''}`, `@layer ${[...first, ...names.filter(name => !first.includes(name))].join(', ')};`);
  else text.push(`   No layer of the application has the name of a reset, so this line leaves the order as it is. If ${it} is meant to win over a layer, write it behind that one.`);
  return text.join('\n');
}

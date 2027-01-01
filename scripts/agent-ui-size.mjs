// Sizes of the two agent UI packages as a page downloads them. Each public entry is
// bundled from the built package with esbuild (minified ESM, es2022, production),
// leaving out @getforma/core and alien-signals, which a page has already.
//
//   node scripts/agent-ui-size.mjs            compare with the ratchets; fail on growth
//   node scripts/agent-ui-size.mjs --write    move the ratchets and print each change, unless the
//                                             ceiling is exceeded
//   node scripts/agent-ui-size-where.mjs      where the bytes of the whole page are, by row of the byte plan
//
// The ratchets are scripts/agent-ui-size.json, one line per entry so that two branches
// that change different entries merge. The total has no ratchet, only the ceiling.
// A stylesheet among the entries is measured as the file a page links. It has a ratchet
// of its own and is no part of the total, which is JavaScript.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { EXPERIMENTAL_NPM_PACKAGES } from './experimental-line.mjs';

export const ROOT = resolve(import.meta.dirname, '..');
export const RATCHETS = 'scripts/agent-ui-size.json';
/** All of the page code of `@getforma/ag-ui` and `@getforma/a2ui`, with every component. Equals AGENT_UI_CEILING_GZIP in packages/build/src/route-size.ts. */
export const CEILING_GZIP = 68_500;
/** Development entries: measured like the rest, never part of a page and so never part of the total. */
export const DEVELOPMENT_ENTRIES = Object.freeze(['./testing', './inspector', './define', './build']);
/**
 * Page entries that most pages do not have, with what each may add to the page that has everything else, gzip. They are
 * no part of the total, so that the ceiling says what it costs to draw what an agent sends.
 */
export const ADDED_ENTRIES = Object.freeze({ '@getforma/a2ui/approvals': 4_950, '@getforma/a2ui/adopt': 2_100, '@getforma/a2ui/conversation': 5_150, '@getforma/a2ui-data': 3_500 });
/**
 * Functions of such an entry that are not in its allowance, because a page that does not name them carries nothing of
 * them. Each has a line of its own, which the size test of the package holds.
 */
export const APART = Object.freeze({ '@getforma/a2ui/conversation': ['showTalk'] });
/** Of the development entries, the ones a build runs in Node. A page that reaches one must not bundle. */
export const NODE_ENTRIES = Object.freeze(['./define', './build']);
/** What a build reads and hands to a server. No page may download it, so it has no size here. */
export const SERVER_ENTRIES = Object.freeze(['./views.json', './catalog.json']);
const MEASURES = ['raw', 'gzip', 'brotli'];

/** Every public entry that is code or a stylesheet, from the packages' own exports maps. `style` is the built file of a stylesheet. */
export function publicEntries(root = ROOT) {
  return EXPERIMENTAL_NPM_PACKAGES.flatMap(name => {
    const manifest = JSON.parse(readFileSync(resolve(root, `packages/${name}/package.json`), 'utf8'));
    return Object.entries(manifest.exports).filter(([entry]) => !SERVER_ENTRIES.includes(entry)).map(([entry, target]) => {
      const style = entry.endsWith('.css') ? resolve(root, `packages/${name}`, target) : undefined;
      const specifier = manifest.name + entry.slice(1);
      return { specifier, page: !style && !DEVELOPMENT_ENTRIES.includes(entry) && !(specifier in ADDED_ENTRIES), adds: ADDED_ENTRIES[specifier], node: NODE_ENTRIES.includes(entry), ...(style && { style }) };
    });
  });
}

/** The entries of SERVER_ENTRIES that the packages have, each with its built file. */
export const serverEntries = (root = ROOT) => EXPERIMENTAL_NPM_PACKAGES.flatMap(name => {
  const { name: scoped, exports } = JSON.parse(readFileSync(resolve(root, `packages/${name}/package.json`), 'utf8'));
  return SERVER_ENTRIES.filter(entry => entry in exports).map(entry => ({ specifier: scoped + entry.slice(1), file: resolve(root, `packages/${name}`, exports[entry]) }));
});

/**
 * The production bundle of `source`, whose imports resolve as an application's would. For a page, unless it is for Node.
 * `code` is all of it, and `loaded` what a page downloads at once: a part behind an `import()`, such as a catalog's
 * document, is a file of its own that most pages never ask for.
 */
export async function bundle(source, root = ROOT, platform = 'browser', plugins = []) {
  const { metafile: { inputs, outputs }, outputFiles } = await build({
    stdin: { contents: source, resolveDir: root }, absWorkingDir: root, write: false, metafile: true, logLevel: 'silent', splitting: true, outdir: root,
    bundle: true, minify: true, format: 'esm', target: 'es2022', platform, conditions: ['production'], legalComments: 'none',
    external: ['@getforma/core', '@getforma/core/*', 'alien-signals'], plugins,
  });
  const entry = Object.keys(outputs).find(path => outputs[path].entryPoint === '<stdin>');
  const first = new Set([entry]);
  for (const path of first) for (const { path: next, kind, external } of outputs[path].imports) if (!external && kind !== 'dynamic-import') first.add(next);
  const text = paths => Buffer.concat(outputFiles.filter(({ path }) => paths.has(relative(root, path))).map(({ contents }) => contents));
  return { code: text(new Set(Object.keys(outputs))), loaded: text(first), exports: outputs[entry].exports, inputs: Object.keys(inputs) };
}

export const measure = code => ({
  raw: code.length,
  gzip: gzipSync(code, { level: 9 }).length,
  brotli: brotliCompressSync(code, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
});

/** Each public entry's size, and `page`: the source of the page the ceiling is about, which names all that the page entries export. */
export async function measureEntries(root = ROOT) {
  const entries = {}, everything = [], names = {};
  for (const [index, { specifier, page, node, style }] of publicEntries(root).entries()) {
    if (style) {
      entries[specifier] = measure(readFileSync(style));
      continue;
    }
    const built = await bundle(`export * from ${JSON.stringify(specifier)};`, root, node ? 'node' : 'browser');
    entries[specifier] = measure(built.loaded);
    names[specifier] = built.exports.filter(name => !APART[specifier]?.includes(name));
    // Named one by one: `export *` twice would drop a name that both entries export.
    if (page && built.exports.length) everything.push(`export { ${built.exports.map(name => `${name} as e${index}_${name}`).join(', ')} } from ${JSON.stringify(specifier)};`);
  }
  const page = everything.join('\n'), total = measure((await bundle(page, root)).loaded), added = {};
  for (const { specifier, adds } of publicEntries(root)) if (adds !== undefined) {
    const { gzip } = measure((await bundle(`${page}\nexport { ${names[specifier].join(', ')} } from ${JSON.stringify(specifier)};`, root)).loaded);
    added[specifier] = { gzip: gzip - total.gzip, allowance: adds };
  }
  return { entries, page, total, added };
}

const show = size => MEASURES.map(name => `${size[name].toLocaleString('en-US')} B ${name}`).join(', ');

/** Raw bytes are exact. A compressor may differ by a few bytes between processors, so its figures get 0.2 percent. */
const allowed = (ratchet, name) => name === 'raw' ? ratchet : Math.ceil(ratchet * 1.002);

/** Why the measured sizes may not pass: growth, an entry without a ratchet, a ratchet without an entry, the ceiling, an allowance. */
export function sizeFailures({ entries, total, added = {} }, ratchets) {
  const failures = [];
  for (const [entry, size] of Object.entries(entries)) {
    const ratchet = ratchets[entry];
    if (!ratchet) failures.push(`${entry} has no ratchet`);
    else for (const name of MEASURES) if (!(size[name] <= allowed(ratchet[name], name))) failures.push(`${entry} grew to ${size[name]} B ${name} from ${ratchet[name]} B`);
  }
  for (const entry of Object.keys(ratchets)) if (!entries[entry]) failures.push(`${entry} has a ratchet and is not a public entry`);
  if (total.gzip > CEILING_GZIP) failures.push(`the two packages together are ${total.gzip} B gzip, over the ${CEILING_GZIP} B ceiling`);
  for (const [entry, { gzip, allowance }] of Object.entries(added)) if (!(gzip <= allowance)) failures.push(`${entry} adds ${gzip} B gzip to a page, over its allowance of ${allowance} B`);
  return failures;
}

/** One line per entry. */
export const serializeRatchets = entries =>
  `{\n${Object.entries(entries).map(([entry, size]) => `  ${JSON.stringify(entry)}: ${JSON.stringify(size).replaceAll(':', ': ').replaceAll(',', ', ')}`).join(',\n')}\n}\n`;

async function main(args) {
  assert(args.length === 0 || (args.length === 1 && args[0] === '--write'), 'usage: agent-ui-size.mjs [--write]');
  const file = resolve(ROOT, RATCHETS), measured = await measureEntries();
  let ratchets = JSON.parse(readFileSync(file, 'utf8'));
  console.log('Agent UI sizes (minified ESM, production, without @getforma/core and alien-signals)');
  for (const [entry, size] of Object.entries(measured.entries)) console.log(`  ${entry}: ${show(size)}`);
  console.log(`  both packages, all components: ${show(measured.total)}; ceiling ${CEILING_GZIP.toLocaleString('en-US')} B gzip`);
  for (const [entry, { gzip, allowance }] of Object.entries(measured.added)) console.log(`  ${entry} adds to that page: ${gzip.toLocaleString('en-US')} B gzip; allowance ${allowance.toLocaleString('en-US')} B`);
  // Against themselves the sizes can only fail on the ceiling, which --write does not accept.
  if (args.length && sizeFailures(measured, measured.entries).length === 0) {
    for (const entry of new Set([...Object.keys(ratchets), ...Object.keys(measured.entries)])) {
      const before = ratchets[entry], after = measured.entries[entry];
      if (!before || !after || MEASURES.some(name => before[name] !== after[name])) console.log(`moved ${entry}: ${before ? show(before) : 'none'} -> ${after ? show(after) : 'none'}`);
    }
    writeFileSync(file, serializeRatchets(measured.entries));
    ratchets = measured.entries;
  }
  const failures = sizeFailures(measured, ratchets);
  for (const failure of failures) console.error(`::error::agent UI size: ${failure}`);
  if (failures.length) {
    console.error(`Make it smaller, or accept the growth with: node scripts/agent-ui-size.mjs --write (the ceiling does not move).`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));

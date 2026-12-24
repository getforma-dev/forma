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
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { EXPERIMENTAL_NPM_PACKAGES } from './experimental-line.mjs';

export const ROOT = resolve(import.meta.dirname, '..');
export const RATCHETS = 'scripts/agent-ui-size.json';
/** All of both packages' page code, with every component. Equals AGENT_UI_CEILING_GZIP in packages/build/src/route-size.ts. */
export const CEILING_GZIP = 48_000;
/** Development entries: measured like the rest, never part of a page and so never part of the total. */
export const DEVELOPMENT_ENTRIES = Object.freeze(['./testing', './inspector', './define', './build']);
/** Of those, the ones a build runs in Node. A page that reaches one must not bundle. */
export const NODE_ENTRIES = Object.freeze(['./define', './build']);
const MEASURES = ['raw', 'gzip', 'brotli'];

/** Every public entry, from the packages' own exports maps. */
export function publicEntries(root = ROOT) {
  return EXPERIMENTAL_NPM_PACKAGES.flatMap(name => {
    const manifest = JSON.parse(readFileSync(resolve(root, `packages/${name}/package.json`), 'utf8'));
    return Object.keys(manifest.exports).map(entry => ({ specifier: manifest.name + entry.slice(1), page: !DEVELOPMENT_ENTRIES.includes(entry), node: NODE_ENTRIES.includes(entry) }));
  });
}

/** The production bundle of `source`, whose imports resolve as an application's would. For a page, unless it is for Node. */
export async function bundle(source, root = ROOT, platform = 'browser', plugins = []) {
  const result = await build({
    stdin: { contents: source, resolveDir: root }, absWorkingDir: root, write: false, metafile: true, logLevel: 'silent',
    bundle: true, minify: true, format: 'esm', target: 'es2022', platform, conditions: ['production'], legalComments: 'none',
    external: ['@getforma/core', '@getforma/core/*', 'alien-signals'], plugins,
  });
  return { code: result.outputFiles[0].contents, exports: Object.values(result.metafile.outputs)[0].exports, inputs: Object.keys(result.metafile.inputs) };
}

export const measure = code => ({
  raw: code.length,
  gzip: gzipSync(code, { level: 9 }).length,
  brotli: brotliCompressSync(code, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
});

/** Each public entry's size, and `page`: the source of the page the ceiling is about, which names all that the page entries export. */
export async function measureEntries(root = ROOT) {
  const entries = {}, everything = [];
  for (const [index, { specifier, page, node }] of publicEntries(root).entries()) {
    const built = await bundle(`export * from ${JSON.stringify(specifier)};`, root, node ? 'node' : 'browser');
    entries[specifier] = measure(built.code);
    // Named one by one: `export *` twice would drop a name that both entries export.
    if (page && built.exports.length) everything.push(`export { ${built.exports.map(name => `${name} as e${index}_${name}`).join(', ')} } from ${JSON.stringify(specifier)};`);
  }
  const page = everything.join('\n');
  return { entries, page, total: measure((await bundle(page, root)).code) };
}

const show = size => MEASURES.map(name => `${size[name].toLocaleString('en-US')} B ${name}`).join(', ');

/** Raw bytes are exact. A compressor may differ by a few bytes between processors, so its figures get 0.2 percent. */
const allowed = (ratchet, name) => name === 'raw' ? ratchet : Math.ceil(ratchet * 1.002);

/** Why the measured sizes may not pass: growth, an entry without a ratchet, a ratchet without an entry, the ceiling. */
export function sizeFailures({ entries, total }, ratchets) {
  const failures = [];
  for (const [entry, size] of Object.entries(entries)) {
    const ratchet = ratchets[entry];
    if (!ratchet) failures.push(`${entry} has no ratchet`);
    else for (const name of MEASURES) if (!(size[name] <= allowed(ratchet[name], name))) failures.push(`${entry} grew to ${size[name]} B ${name} from ${ratchet[name]} B`);
  }
  for (const entry of Object.keys(ratchets)) if (!entries[entry]) failures.push(`${entry} has a ratchet and is not a public entry`);
  if (total.gzip > CEILING_GZIP) failures.push(`the two packages together are ${total.gzip} B gzip, over the ${CEILING_GZIP} B ceiling`);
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

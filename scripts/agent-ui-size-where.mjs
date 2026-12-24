// Where the bytes of the page are that the ceiling is about, by row of the byte plan
// (docs/design/agent-ui/ARCHITECTURE.md, section 9).
//
//   node scripts/agent-ui-size-where.mjs             one line for each row
//   node scripts/agent-ui-size-where.mjs --modules   one line for each module too
//
// A row's figure is what the page loses without it: gzip of the page, less gzip of the page with
// that text taken out. A compressor shares what repeats between rows, so the rows add up to less
// than the page. tsup writes the path of each module above its code. Here each path becomes a
// statement that the minifier keeps, the bundle is cut at those, and they are taken out again.
// The cuts keep a few declarations apart, so this page is some bytes larger than the gate's.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { ROOT, bundle, measureEntries } from './agent-ui-size.mjs';

/** The rows of the byte plan, and the modules of each as `package:path`. A row names its modules one by one, so that a new module has to be given a row. */
export const ROWS = [
  ['ag-ui: transport, stop, timeouts, framing, limits, client', /^ag-ui:(src\/(transport|stop|timeout|sse|limits|client|failure|json|messages|version)\.ts|\.\.\/shared\/json\.ts)$/],
  ['ag-ui: enforcement, its table and the checker', /^ag-ui:(src\/enforce\.ts|src\/generated\/schema\.ts|\.\.\/shared\/check\.ts)$/],
  ['ag-ui: sequence check, store, text(), steps(), activities()', /^ag-ui:src\/(sequence|store|families\/(text|steps|activities))\.ts$/],
  ['ag-ui: chunks.ts', /^ag-ui:src\/chunks\.ts$/],
  ['ag-ui: json-patch.ts', /^ag-ui:src\/json-patch\.ts$/],
  ['ag-ui: state(), snapshots(), metadata(), usage(), interrupts(), ./forma', /^ag-ui:src\/(families\/(state|snapshots|metadata|usage|interrupts)|forma)\.ts$/],
  ['ag-ui: tools(), the registry, consent, parameters', /^ag-ui:src\/(tools|parameters|families\/tools)\.ts$/],
  ['a2ui engine: JSON, pointer, data model', /^a2ui:src\/engine\/(json|pointer|data-model)\.ts$/],
  ['a2ui engine: surface, component model, processor', /^a2ui:src\/engine\/(surface|processor|catalog|older-keys|listeners)\.ts$/],
  ['a2ui engine: check.ts, topology.ts, validation.ts, limits.ts, the message table and the checker', /^a2ui:(src\/engine\/(check|topology|validation|limits)\.ts|src\/generated\/schema\.ts|\.\.\/shared\/check\.ts)$/],
  ['a2ui engine: dynamic values, expressions, functions.ts, actions', /^a2ui:src\/engine\/(dynamic|expression|functions|action|coerce|address)\.ts$/],
  ['a2ui engine: reports, capabilities, metadata', /^a2ui:src\/engine\/(errors|capabilities|metadata)\.ts$/],
  ['a2ui renderer: compiled.ts, values.ts, gestures.ts, parts.ts', /^a2ui:src\/renderer\/(compiled|values|gestures|parts)\.ts$/],
  ['a2ui renderer: binding, checks, the editing rule, accessibility, focus, fallbacks', /^a2ui:src\/renderer\/(binding|accessibility|focus|fallbacks|status)\.ts$/],
  ['a2ui renderer: kernel, context, child lists, mount', /^a2ui:src\/renderer\/(kernel|context|media|tracked|children|element|mount)\.ts$/],
  ['a2ui basic: the tables and the catalog', /^a2ui:src\/(generated\/basic-|basic\/index\.ts$)/],
  ['a2ui basic: the 14 functions', /^a2ui:src\/basic\/(functions|date|regex)\.ts$/],
  ['a2ui basic: display set', /^a2ui:src\/basic\/(simple\/)?(Text|Image|Icon|Divider|Video|AudioPlayer|icons|rich-text)\./],
  ['a2ui basic: layout set', /^a2ui:src\/basic\/(simple\/)?(Row|Column|List|Card|Tabs|Modal)\./],
  ['a2ui basic: choice inputs', /^a2ui:src\/basic\/(simple\/)?(Button|CheckBox|ChoicePicker|Slider)\./],
  ['a2ui basic: text inputs', /^a2ui:src\/basic\/(simple\/)?(TextField|DateTimeInput)\./],
  ['a2ui/ag-ui: the bridge', /^a2ui:(src\/bridge\/(index|carriage|repaint)\.ts|\.\.\/shared\/json\.ts)$/],
  ['what joins the chunks of a package', /:(\(joins\)|src\/(index|engine|basic|ag-ui)\.ts)$/],
];

export const rowOf = module => ROWS.find(([, modules]) => modules.test(module))?.[0];

const MARK = /globalThis\.\$M\?\.\("([^"]+)"\)[;,]?\n?/g;
const mark = name => `globalThis.$M?.(${JSON.stringify(name)});`;
const marks = {
  name: 'marks',
  setup(build) {
    build.onLoad({ filter: /[\\/]packages[\\/](ag-ui|a2ui)[\\/]dist[\\/][^\\/]+\.js$/ }, ({ path }) => {
      const name = /[\\/](ag-ui|a2ui)[\\/]dist[\\/]/.exec(path)[1];
      const code = readFileSync(path, 'utf8').replace(/^\/\/ ((?:src|\.\.)\/\S+)$/gm, (_, module) => mark(`${name}:${module}`));
      return { contents: `${mark(`${name}:(joins)`)}\n${code}`, loader: 'js' };
    });
  },
};

/** The page as `[{ module, text }]`, in the order of the bundle. The texts together are the page. */
export async function pageParts(root = ROOT) {
  const code = new TextDecoder().decode((await bundle((await measureEntries(root)).page, root, 'browser', [marks])).loaded);
  const parts = [];
  let last = 0, module;
  for (const match of [...code.matchAll(MARK), { index: code.length, 0: '' }]) {
    if (match.index > last) parts.push({ module, text: code.slice(last, match.index) });
    [last, module] = [match.index + match[0].length, match[1]];
  }
  return parts;
}

const gzip = text => gzipSync(text, { level: 9 }).length;

/** For each key that `keyOf` gives: the minified bytes, and the gzip bytes the page loses without them. */
export function leftOut(parts, keyOf) {
  const page = gzip(parts.map(part => part.text).join(''));
  const sizes = new Map();
  for (const part of parts) sizes.set(keyOf(part.module), (sizes.get(keyOf(part.module)) ?? 0) + part.text.length);
  return [...sizes].map(([key, raw]) => ({ key, raw, gzip: page - gzip(parts.map(part => (keyOf(part.module) === key ? '' : part.text)).join('')) }));
}

async function main(args) {
  const parts = await pageParts();
  const page = parts.map(part => part.text).join('');
  const show = lines => { for (const { key, raw, gzip: bytes } of lines) console.log(`  ${String(bytes).padStart(6)} B gzip ${String(raw).padStart(7)} B minified  ${key}`); };
  console.log(`The page with both packages: ${page.length} B minified, ${gzip(page)} B gzip. What it loses without each row of the byte plan:`);
  const order = key => (ROWS.findIndex(([row]) => row === key) + ROWS.length + 1) % (ROWS.length + 1);
  show(leftOut(parts, module => rowOf(module) ?? `NO ROW: ${module}`).sort((a, b) => order(a.key) - order(b.key)));
  if (args.includes('--modules')) {
    console.log('Without each module:');
    show(leftOut(parts, module => module).sort((a, b) => b.gzip - a.gzip));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));

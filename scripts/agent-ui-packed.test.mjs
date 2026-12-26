// The steps the two READMEs give an application that wants the packages before their
// first release: pack the built packages, install the archives, import them. Real
// archives, a real `npm install` without a registry, and Node's own resolution.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { compileViews } from '@getforma/build/catalogs';
import * as compiler from '@getforma/compiler';
import { ROOT, publicEntries, serverEntries } from './agent-ui-size.mjs';
import { run } from './release-set.mjs';

/** What `npm pack` says of each archive it wrote: its files too. */
const packed = new Map();
const pack = (folder, out) => {
  const [archive] = JSON.parse(run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', out], resolve(ROOT, folder)));
  packed.set(folder, archive.files.map(file => file.path));
  return join(out, archive.filename);
};

/** A project outside the checkout with only these archives installed. */
function application(scratch, name, archives) {
  const directory = join(scratch, name);
  mkdirSync(directory);
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ name, private: true, type: 'module' }));
  run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', ...archives], directory);
  return directory;
}
const importAll = (directory, specifiers) => JSON.parse(run(process.execPath, ['--input-type=module', '-e',
  `const loaded = {}; for (const name of ${JSON.stringify(specifiers)}) loaded[name] = [import.meta.resolve(name), Object.keys(await import(name))]; console.log(JSON.stringify(loaded));`], directory));

test('packed archives install and import in a project outside the checkout', t => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'forma-agent-ui-packed-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const out = join(scratch, 'archives');
  mkdirSync(out);
  // Core's one dependency, from this install: the test asks no registry for anything.
  const signalsFolder = resolve(createRequire(resolve(ROOT, 'packages/core/package.json')).resolve('alien-signals'), '../..');
  const [agUi, a2ui, core, signals] = ['packages/ag-ui', 'packages/a2ui', 'packages/core', signalsFolder].map(folder => pack(folder, out));
  // A stylesheet is linked by a page and never imported by Node.
  const entries = publicEntries().filter(entry => !entry.style).map(entry => entry.specifier);
  const styles = publicEntries().filter(entry => entry.style);

  // The base entry on its own: core is an optional peer, and npm installs nothing for it.
  const alone = application(scratch, 'protocol-only', [agUi]);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(alone, 'package-lock.json'), 'utf8')).packages), ['', 'node_modules/@getforma/ag-ui']);
  assert(importAll(alone, ['@getforma/ag-ui'])['@getforma/ag-ui'][1].includes('AG_UI_PROTOCOL_VERSION'));

  const both = application(scratch, 'surface', [core, signals, agUi, a2ui]);
  const loaded = importAll(both, entries);
  assert.deepEqual(Object.keys(loaded), entries);
  for (const [name, [url]] of Object.entries(loaded)) assert(url.includes('/surface/node_modules/@getforma/'), `${name} resolved to ${url}`);
  assert(loaded['@getforma/a2ui'][1].includes('A2UI_PROTOCOL_VERSION'));

  // The stylesheet of the Basic Catalog is in the archive, under the name a page links, and is the built file.
  assert.deepEqual(styles.map(entry => entry.specifier), ['@getforma/a2ui/basic.css']);
  const sheet = JSON.parse(run(process.execPath, ['--input-type=module', '-e', "console.log(JSON.stringify(import.meta.resolve('@getforma/a2ui/basic.css')))"], both));
  assert(sheet.endsWith('/surface/node_modules/@getforma/a2ui/dist/basic.css'), sheet);
  const text = readFileSync(new URL(sheet), 'utf8');
  assert.equal(text, readFileSync(styles[0].style, 'utf8'));
  assert.match(text, /^@layer a2ui\{/);
  // The compiled views are in it too: under upstream's id, with the generated notes for the server, and each is what the
  // compiler makes of the source of that name. Every application's server draws with these files.
  const [{ specifier }] = serverEntries();
  const list = createRequire(join(both, 'package.json')).resolve(specifier);
  assert.equal(list, join(both, 'node_modules/@getforma/a2ui/dist/views.json'));
  const { id, server, views } = JSON.parse(readFileSync(list, 'utf8'));
  const upstream = JSON.parse(readFileSync(resolve(ROOT, 'spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json'), 'utf8'));
  assert.equal(id, upstream.catalogId);
  assert.deepEqual(server, JSON.parse(readFileSync(resolve(ROOT, 'packages/a2ui/src/generated/basic-server.json'), 'utf8')));
  const names = Object.keys(upstream.components);
  assert.equal(names.length, 18);
  assert.deepEqual(Object.keys(views).sort(), names.sort());
  const { modules, diagnostics } = compileViews(compiler, names.map(name => resolve(ROOT, `packages/a2ui/src/basic/${name}.tsx`)), resolve(ROOT, 'node_modules'));
  assert.deepEqual(diagnostics.filter(({ strict }) => strict), []);
  for (const name of names) assert(readFileSync(join(list, '..', views[name])).equals(modules.get(name)), `${views[name]} is not the module of ${name}.tsx: build packages/a2ui again`);
  // The gallery is a fixture of the repository: its page, its data and its tests stay out of what is published.
  const files = packed.get('packages/a2ui');
  assert(files.includes('dist/basic.css') && files.includes('dist/basic.js'), 'the list of packed files must be read');
  assert.deepEqual(files.filter(file => /gallery|e2e|tests|\.png$|^src\//.test(file)), []);

  // The three-line script of an application without the Forma build: Node runs its catalog.ts as it is, and the
  // archive holds all that the generator reads.
  const example = resolve(ROOT, 'packages/a2ui/tests/fixtures/reports'), catalog = join(both, 'reports');
  mkdirSync(catalog);
  for (const file of ['catalog.ts', 'SummaryTable.tsx', 'PeriodPicker.tsx', 'Trend.ts']) cpSync(join(example, file), join(catalog, file));
  writeFileSync(join(catalog, 'write.mjs'), "import { writeCatalog } from '@getforma/a2ui/build';\nimport declared from './catalog.ts';\nconsole.log(JSON.stringify(writeCatalog(declared, import.meta.dirname)));\n");
  const written = JSON.parse(run(process.execPath, ['write.mjs'], catalog));
  assert.equal(written.length, 5);
  for (const file of written) assert.equal(readFileSync(join(catalog, file), 'utf8'), readFileSync(join(example, file), 'utf8'), file);
});

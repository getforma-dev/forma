// The steps the two READMEs give an application that wants the packages before their
// first release: pack the built packages, install the archives, import them. Real
// archives, a real `npm install` without a registry, and Node's own resolution.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ROOT, publicEntries } from './agent-ui-size.mjs';
import { run } from './release-set.mjs';

const pack = (folder, out) => join(out, JSON.parse(run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', out], resolve(ROOT, folder)))[0].filename);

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
  const entries = publicEntries().map(entry => entry.specifier);

  // The base entry on its own: core is an optional peer, and npm installs nothing for it.
  const alone = application(scratch, 'protocol-only', [agUi]);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(alone, 'package-lock.json'), 'utf8')).packages), ['', 'node_modules/@getforma/ag-ui']);
  assert(importAll(alone, ['@getforma/ag-ui'])['@getforma/ag-ui'][1].includes('AG_UI_PROTOCOL_VERSION'));

  const both = application(scratch, 'surface', [core, signals, agUi, a2ui]);
  const loaded = importAll(both, entries);
  assert.deepEqual(Object.keys(loaded), entries);
  for (const [name, [url]] of Object.entries(loaded)) assert(url.includes('/surface/node_modules/@getforma/'), `${name} resolved to ${url}`);
  assert(loaded['@getforma/a2ui'][1].includes('A2UI_PROTOCOL_VERSION'));
});

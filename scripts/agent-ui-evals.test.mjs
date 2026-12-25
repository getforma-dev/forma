// The evaluation of generated surfaces (evals/agent-ui) reads a screen from the HTML that a server writes. For the
// example catalog of a workshop that takes its compiled views, which are committed so that the crate's test needs no
// Node. This holds them to their sources. After a change that is meant: FORMA_WRITE_FIXTURE=1 node --test scripts/agent-ui-evals.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { compileViews } from '@getforma/build/catalogs';
import * as compiler from '@getforma/compiler';

const ROOT = resolve(import.meta.dirname, '..');
const CATALOG = resolve(ROOT, 'packages/a2ui/tests/fixtures/workshop');
const VIEWS = resolve(ROOT, 'evals/agent-ui/views');
const json = path => JSON.parse(readFileSync(path, 'utf8'));

test('the compiled views of the workshop catalog are what its sources compile to', () => {
  const { catalogId, components } = json(join(CATALOG, 'generated/catalog.json'));
  const names = Object.keys(components);
  const { modules, diagnostics } = compileViews(compiler, names.map(name => join(CATALOG, `${name}.tsx`)), resolve(ROOT, 'node_modules'));
  assert.deepEqual(diagnostics, []);
  assert.deepEqual([...modules.keys()].sort(), [...names].sort());
  const manifest = { catalogs: { [catalogId]: { views: Object.fromEntries(names.map(name => [name, `${name}.ir`])), server: json(join(CATALOG, 'generated/server.json')) } } };
  if (process.env.FORMA_WRITE_FIXTURE === '1') {
    for (const file of existsSync(VIEWS) ? readdirSync(VIEWS) : []) rmSync(join(VIEWS, file));
    for (const name of names) writeFileSync(join(VIEWS, `${name}.ir`), modules.get(name));
    writeFileSync(join(VIEWS, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  }
  assert.deepEqual(json(join(VIEWS, 'manifest.json')), manifest, 'write the views again');
  assert.deepEqual(readdirSync(VIEWS).sort(), [...names.map(name => `${name}.ir`), 'manifest.json'].sort());
  for (const name of names) assert(readFileSync(join(VIEWS, `${name}.ir`)).equals(modules.get(name)), `${name}.ir is not the module of ${name}.tsx: write the views again`);
});

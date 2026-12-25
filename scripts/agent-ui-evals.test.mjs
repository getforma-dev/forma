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

test('the requests are thirty: ten of the study, ten for the Basic Catalog, ten for an application, half of the new ones held back', () => {
  const requests = json(resolve(ROOT, 'evals/agent-ui/requests.json'));
  const count = holds => requests.filter(holds).length;
  assert.equal(requests.length, 30);
  assert.equal(new Set(requests.map(({ id }) => id)).size, 30);
  assert.deepEqual(['study', 'basic', 'application'].map(kind => count(request => request.kind === kind)), [10, 10, 10]);
  // The study's are in its words, and open: their answers of 2026-12-23 are in the repository.
  const study = new Map(json(resolve(ROOT, 'spec/agent-ui/corpus/model/requests.json')).map(({ id, ask }) => [id, ask]));
  for (const { id, ask, held } of requests.filter(({ kind }) => kind === 'study')) assert.deepEqual([ask, held], [study.get(id), false], id);
  assert.deepEqual(['basic', 'application'].map(kind => count(request => request.kind === kind && request.held)), [5, 5]);
  assert.ok(count(({ shown }) => shown !== undefined) >= 8, 'eight change a screen that is up');
  assert.ok(count(({ data }) => data !== undefined) >= 8, 'eight have data that the application places');
  // Each is owed something, in the four checks there are.
  const kinds = check => Object.keys(check).filter(key => ['reads', 'lacks', 'control', 'either'].includes(key));
  for (const { id, owed } of requests) {
    assert.ok(owed.length > 0, id);
    for (const check of owed.flatMap(check => [check, ...(check.either ?? []).flat()])) assert.equal(kinds(check).length, 1, `${id}: ${JSON.stringify(check)}`);
  }
});

// The evaluation of generated surfaces (evals/agent-ui) reads a screen from the HTML that a server writes. For the
// example catalog of a workshop that takes its compiled views, which are committed so that the crate's test needs no
// Node. This holds them to their sources. After a change that is meant: FORMA_WRITE_FIXTURE=1 node --test scripts/agent-ui-evals.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { compileViews } from '@getforma/build/catalogs';
import * as compiler from '@getforma/compiler';
import { basicCatalog } from '@getforma/a2ui/basic';
import { MessageProcessor, newBudget, resolveDynamic } from '@getforma/a2ui/engine';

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

test('a page in English writes the texts that the reader of the evaluation is held to', async () => {
  const { data, texts } = json(resolve(ROOT, 'evals/agent-ui/formats.json'));
  // What writes a date is a file that a page loads with its first date. This asks what it writes, so it is here first.
  await basicCatalog.functions.formatDate.load();
  const processor = new MessageProcessor({ catalogs: [basicCatalog], locale: 'en-US', timeZone: 'UTC' });
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Column', children: [] }], dataModel: data } });
  const surface = processor.surface('s');
  const written = value => resolveDynamic(value, { surface, scope: { path: '/' }, read: path => surface.dataModel.get(path), isUserActivated: false, inAction: false, budget: newBudget() });
  // Intl puts spaces of several kinds, which differ between its versions.
  for (const [call, text] of texts) {
    if (text === null) assert.throws(() => written(call), { code: 'EXPRESSION_ERROR' }, JSON.stringify(call));
    else assert.equal(written(call).replace(/\s/g, ' '), text, JSON.stringify(call));
  }
  assert.ok(texts.length > 30);
});

test('the requests are forty: ten of the study, fifteen for the Basic Catalog, fifteen for an application, the ten newest held back', () => {
  const requests = json(resolve(ROOT, 'evals/agent-ui/requests.json'));
  const count = holds => requests.filter(holds).length;
  assert.equal(requests.length, 40);
  assert.equal(new Set(requests.map(({ id }) => id)).size, 40);
  assert.deepEqual(['study', 'basic', 'application'].map(kind => count(request => request.kind === kind)), [10, 15, 15]);
  // The study's are in its words, and open: their answers of 2026-12-23 are in the repository.
  const study = new Map(json(resolve(ROOT, 'spec/agent-ui/corpus/model/requests.json')).map(({ id, ask }) => [id, ask]));
  for (const { id, ask, held } of requests.filter(({ kind }) => kind === 'study')) assert.deepEqual([ask, held], [study.get(id), false], id);
  // The ten that were held back for the first evaluation are open. The ten written after it took their place (FORMA-602).
  const held = requests.filter(({ held }) => held).map(({ id }) => id);
  assert.deepEqual(held, ['n11', 'n12', 'n13', 'n14', 'n15', 'w11', 'w12', 'w13', 'w14', 'w15']);
  assert.ok(count(({ shown }) => shown !== undefined) >= 12, 'twelve change a screen that is up');
  assert.ok(count(({ data }) => data !== undefined) >= 14, 'fourteen have data that the application places');
  assert.ok(count(({ shown, held }) => held && shown !== undefined) >= 4 && count(({ data, held }) => held && data !== undefined) >= 5, 'of those that are held back too');
  // Each is owed something, in the four checks there are.
  const kinds = check => Object.keys(check).filter(key => ['reads', 'lacks', 'control', 'either'].includes(key));
  for (const { id, owed } of requests) {
    assert.ok(owed.length > 0, id);
    for (const check of owed.flatMap(check => [check, ...(check.either ?? []).flat()])) assert.equal(kinds(check).length, 1, `${id}: ${JSON.stringify(check)}`);
  }
});

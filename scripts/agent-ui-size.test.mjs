import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CEILING_GZIP, RATCHETS, ROOT, bundle, measure, measureEntries, publicEntries, serializeRatchets, sizeFailures } from './agent-ui-size.mjs';

const size = gzip => ({ raw: gzip * 3, gzip, brotli: gzip - 5 });

test('growth, a missing or stale ratchet and the ceiling each fail; shrinking and equality pass', () => {
  const ratchets = { a: size(1000), b: size(2000) }, total = size(CEILING_GZIP);
  assert.deepEqual(sizeFailures({ entries: { a: size(1000), b: size(1500) }, total }, ratchets), []);
  assert.deepEqual(sizeFailures({ entries: { a: { ...size(1000), raw: 3001 }, b: size(2000) }, total }, ratchets), ['a grew to 3001 B raw from 3000 B']);
  // Two bytes in a thousand belong to the compressor, not to the code.
  assert.deepEqual(sizeFailures({ entries: { a: { ...size(1000), gzip: 1002 }, b: size(2000) }, total }, ratchets), []);
  assert.deepEqual(sizeFailures({ entries: { a: { ...size(1000), gzip: 1003 }, b: size(2000) }, total }, ratchets), ['a grew to 1003 B gzip from 1000 B']);
  assert.deepEqual(sizeFailures({ entries: { a: size(1000), c: size(1) }, total }, ratchets), ['c has no ratchet', 'b has a ratchet and is not a public entry']);
  assert.match(sizeFailures({ entries: ratchets, total: size(CEILING_GZIP + 1) }, ratchets)[0], /68501 B gzip, over the 68500 B ceiling/);
  assert.match(sizeFailures({ entries: { a: size(1000), b: size(2000) }, total }, { a: { raw: 3000 }, b: size(2000) })[0], /a grew/, 'a ratchet without a figure refuses');
  const adds = gzip => ({ entries: ratchets, total, added: { a: { gzip, allowance: 500 } } });
  assert.deepEqual(sizeFailures(adds(500), ratchets), []);
  assert.deepEqual(sizeFailures(adds(501), ratchets), ['a adds 501 B gzip to a page, over its allowance of 500 B']);
  assert.equal(sizeFailures(adds(undefined), ratchets).length, 1, 'an entry that was not measured refuses');
});

test('the ratchet file has one line for each public entry and is what --write writes', () => {
  const text = readFileSync(resolve(ROOT, RATCHETS), 'utf8'), ratchets = JSON.parse(text);
  assert.equal(serializeRatchets(ratchets), text);
  assert.deepEqual(Object.keys(ratchets), publicEntries().map(entry => entry.specifier));
  assert.equal(text.trim().split('\n').length, publicEntries().length + 2);
});

test('the total is all page code once: never larger than its parts, never missing one, without the development entries', async () => {
  const { entries, total, page, added } = await measureEntries();
  // What only some pages have is not in it, and is measured by what it adds.
  assert.deepEqual(Object.keys(added), publicEntries().filter(entry => entry.adds !== undefined).map(entry => entry.specifier));
  for (const [entry, { gzip }] of Object.entries(added)) assert(!page.includes(`"${entry}"`) && gzip > 1_000 && gzip < entries[entry].gzip, entry);
  const pages = publicEntries().filter(entry => entry.page).map(entry => entry.specifier);
  assert(!pages.some(entry => /testing|inspector/.test(entry)));
  assert(total.raw >= Math.max(...pages.map(entry => entries[entry].raw)));
  const { code } = await bundle('export { AG_UI_PROTOCOL_VERSION } from "@getforma/ag-ui"; export { A2UI_PROTOCOL_VERSION } from "@getforma/a2ui";');
  assert(total.raw >= measure(code).raw);
});

test('a page that names every page entry of both packages has nothing of their tests in it', async () => {
  const { page, added } = await measureEntries();
  const all = [page, ...Object.keys(added).map(entry => `export * from ${JSON.stringify(entry)};`)].join('\n');
  // A sentence of each testing entry, which the bundle keeps.
  const sentences = /has no answer to request|Call reports\(\) first/;
  const { code, inputs } = await bundle(all);
  assert.doesNotMatch(code.toString(), sentences);
  assert.deepEqual(inputs.filter(path => /dist\/testing\.js$/.test(path)), []);
  // And the sentences are the right ones: a page that names an entry has its own.
  for (const name of ['ag-ui', 'a2ui']) {
    const wrong = await bundle(`export * from "@getforma/${name}/testing";`);
    assert.match(wrong.code.toString(), sentences, name);
  }
});

test('what a page loads later is no part of its size, and is still part of the bundle that the guards read', async () => {
  const { code, loaded } = await bundle('export { basicCatalog } from "@getforma/a2ui/basic";');
  assert.match(code.toString(), /The text content to display/);
  assert.doesNotMatch(loaded.toString(), /The text content to display/);
  assert.match(loaded.toString(), /a2ui-button/);
  const { code: all, loaded: once } = await bundle('export { A2UI_PROTOCOL_VERSION } from "@getforma/a2ui";');
  assert.deepEqual(once, all);
});

test("the ceiling is the allowance the build gives a route", () => {
  const source = readFileSync(resolve(ROOT, 'packages/build/src/route-size.ts'), 'utf8');
  assert.equal(Number(/AGENT_UI_CEILING_GZIP = ([\d_]+);/.exec(source)[1].replaceAll('_', '')), CEILING_GZIP);
});

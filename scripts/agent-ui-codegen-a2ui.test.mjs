import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { A2UI, errorCodes } from './agent-ui-codegen/a2ui.mjs';
import { buildChecks } from '../packages/a2ui/src/build/checks.ts';
import { functionsOf, generate, readSource, REPOSITORY, SOURCES } from './agent-ui-codegen/index.mjs';
import { readModel, SchemaError } from '../packages/a2ui/src/build/model.ts';
import { tableRows } from '../packages/a2ui/src/build/typescript.ts';

const text = path => readFileSync(join(REPOSITORY, A2UI.vendor, path), 'utf8');
const documents = () => A2UI.documents.map(({ path, ...entry }) => ({ ...entry, schema: JSON.parse(text(path)) }));

/** Reads the schemas with one of them changed, and expects the run to stop there. */
const refusal = (file, change, pointer, message, model = A2UI.model) => {
  const changed = documents();
  change(changed.find(entry => entry.file === file).schema);
  assert.throws(() => readModel(changed, model), error => {
    assert.ok(error instanceof SchemaError, String(error.stack));
    assert.equal(error.pointer, pointer);
    assert.match(error.message, message);
    return true;
  });
};

test('the committed corpus is what the script writes', () => {
  const script = fileURLToPath(new URL('./agent-ui-codegen/a2ui-corpus.mjs', import.meta.url));
  const check = spawnSync(process.execPath, [script, '--check'], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
  assert.equal(check.stdout, 'spec/derived/a2ui-corpus.json is up to date\n');
});

test('the error codes come from the protocol document, and a document without the list is refused', () => {
  const document = text(A2UI.enumerations.ErrorCode.path);
  const codes = errorCodes(document);
  assert.equal(codes.length, 14);
  assert.deepEqual([codes[0], codes[2], codes.at(-1)], ['VALIDATION_FAILED', 'UNALLOWED_CHILD', 'INVALID_RESERVED_KEY']);
  assert.throws(() => errorCodes(document.replace('Standard wire error codes are:', 'Codes:')), /no list of the standard wire error codes/);
  assert.throws(() => errorCodes(document.replace('`"DATA_ERROR"`', '`"CATALOG_ERROR"`')), /no list of the standard wire error codes/);
  const generated = generate().get('packages/a2ui/src/generated/types.ts');
  assert.deepEqual(generated.split('export type ErrorCode =')[1].match(/[A-Z_]{5,}/g), codes);
});

test('a constraint left out, or an inline schema given a name, that is no longer there stops the run', () => {
  const min = 'catalog.json#/components/DateTimeInput/allOf/1/properties/min/allOf/1';
  refusal('catalog.json', schema => { schema.components.DateTimeInput.allOf[1].properties.min = { type: 'string' }; }, min, /listed as left out and is not in the schema/);
  refusal('common_types.json', schema => { schema.$defs.Checkable.properties = {}; }, 'common_types.json#/$defs/Checkable/properties/@checks', /is given a name and is not in the schema/);
  // A constraint that took the place of the one left out was not decided on.
  refusal('catalog_definition.json', schema => { schema.$defs.FunctionDefinition.allOf[2] = { required: ['description'] }; },
    'catalog_definition.json#/$defs/FunctionDefinition/allOf/2', /listed as left out and has changed: it is now \{"required":\["description"\]\}/);
  refusal('catalog.json', schema => { schema.components.DateTimeInput.allOf[1].properties.max.allOf[1].then.oneOf.pop(); },
    'catalog.json#/components/DateTimeInput/allOf/1/properties/max/allOf/1', /has changed/);
  // One name for two places means one shape.
  refusal('agent_to_renderer.json', schema => { schema.$defs.CreateSurfaceMessage.properties.createSurface.properties.metadata.properties.owner = { type: 'string' }; },
    'agent_to_renderer.json#/$defs/CreateSurfaceMessage/properties/createSurface/properties/metadata', /is named Metadata, which has another shape/);
});

test('a way of composing schemas that the generator does not read stops the run', () => {
  const common = change => schema => change(schema.$defs);
  const at = '#/$defs';
  refusal('common_types.json', common(defs => { defs.CheckRule.properties.condition.oneOf[1] = { type: 'object', properties: { '@path': {} }, required: ['@path'], additionalProperties: false }; }),
    `common_types.json${at}/CheckRule/properties/condition/oneOf`, /share no required property/);
  refusal('common_types.json', common(defs => { delete defs.DataBinding.additionalProperties; }), `common_types.json${at}/DynamicString/oneOf`, /share no required property/);
  refusal('common_types.json', common(defs => { defs.Extensions.patternProperties['^x'] = {}; }), `common_types.json${at}/Extensions/patternProperties`, /only one pattern for every name/);
  refusal('common_types.json', common(defs => { defs.FunctionResponse.oneOf[1].properties = {}; }), `common_types.json${at}/FunctionResponse/oneOf/1`, /only required names are read/);
  refusal('common_types.json', common(defs => { defs.Checkable.properties['@checks'].uniqueItems = true; }), `common_types.json${at}/Checkable/properties/@checks/uniqueItems`, /unknown keyword/);
  refusal('common_types.json', common(defs => { defs.ComponentCommon.properties.id.$ref = 'elsewhere.json#/$defs/Id'; }), `common_types.json${at}/ComponentCommon/properties/id/$ref`, /is read, not "elsewhere/);
  refusal('common_types.json', common(defs => { defs.DynamicValue.oneOf[4].not.maxLength = 3; }), `common_types.json${at}/DynamicValue/oneOf/4/not`, /only a list of names that must be absent/);
  refusal('catalog_definition.json', schema => { schema.$defs.FunctionCallValidationSchema.properties.properties.properties.args.required = ['a']; },
    `catalog_definition.json${at}/FunctionCallValidationSchema/properties/properties/properties/args/required`, /"required" is not read beside "\$ref"/);
  refusal('renderer_to_agent.json', schema => { schema.maxProperties = 3; }, 'renderer_to_agent.json#/maxProperties', /not the number of properties each branch requires/);
  refusal('agent_to_renderer.json', schema => { schema.$defs.CallRendererFunctionMessage.properties.callRendererFunction.properties.callFunction.allOf[1].required = ['nothing']; },
    'agent_to_renderer.json#/$defs/CallRendererFunctionMessage/properties/callRendererFunction/properties/callFunction/allOf/1', /no value satisfies/);
  refusal('catalog.json', schema => { schema.components.Text.additionalProperties = false; }, 'catalog.json#/components/Text', /expected an open object/);
  // The same schemas are not read for a source that does not say it composes them this way.
  assert.throws(() => readModel(documents(), { ...A2UI.model, composed: false }), SchemaError);
});

test('a call from the agent names its catalog, and a system function is not one', () => {
  const model = readSource(A2UI);
  const names = type => model.properties({ kind: 'ref', name: type }).map(({ name, required }) => `${name}${required ? '' : '?'}`);
  assert.deepEqual(names('RendererFunctionCall'), ['@call', 'catalogId', 'args?']);
  assert.deepEqual(names('CatalogFunctionCall'), ['@call', 'catalogId?', 'args?']);
  assert.deepEqual(model.type('FunctionCall').otherwise, { kind: 'ref', name: 'CatalogFunctionCall' });
  const call = model.properties({ kind: 'ref', name: 'CallAgentFunction' }).find(({ name }) => name === 'callFunction');
  assert.deepEqual(call.type, { kind: 'ref', name: 'CatalogFunctionCall' }, 'the pattern the message repeats adds nothing');
});

test('a table that extends another starts with exactly its rows', () => {
  const model = readSource(A2UI);
  const [first, ...rest] = A2UI.tables;
  const base = buildChecks(model, first.roots, { marks: A2UI.marks });
  assert.ok(rest.length >= 3);
  for (const table of rest) {
    assert.equal(table.extends, first.file);
    const extended = buildChecks(model, table.roots, { extend: first.roots, marks: A2UI.marks });
    assert.equal(extended.base, base.nodes.length);
    assert.deepEqual(extended.nodes.slice(0, extended.base), base.nodes, table.file);
    assert.ok(extended.nodes.length > extended.base);
    // What it adds is not already there.
    const known = new Set(base.nodes.map(node => JSON.stringify(node)));
    assert.deepEqual(extended.nodes.slice(extended.base).filter(node => known.has(JSON.stringify(node))), []);
  }
});

test('a page pays for the Basic Catalog only through its own entry', () => {
  const files = generate();
  assert.doesNotMatch(files.get('packages/a2ui/src/generated/schema.ts'), /AudioPlayer|accountCircle|formatCurrency/);
  assert.match(files.get('packages/a2ui/src/generated/basic-schema.ts'), /AudioPlayer[^]*accountCircle[^]*formatCurrency/);
  const source = join(REPOSITORY, 'packages/a2ui/src');
  const importers = readdirSync(source, { recursive: true }).filter(file => file.endsWith('.ts') && !file.startsWith('generated'))
    .filter(file => /generated\/basic-/.test(readFileSync(join(source, file), 'utf8')));
  assert.deepEqual(importers.sort(), ['basic.ts', 'basic/functions.ts', 'basic/index.ts']);

  // One file with every table in it, as a bundler writes a shared chunk, and then a page that uses one of them.
  const bundle = contents => buildSync({ stdin: { contents, resolveDir: REPOSITORY, loader: 'ts' }, bundle: true, write: false, format: 'esm', target: 'es2022' }).outputFiles[0].text;
  const chunk = bundle(A2UI.tables.map(({ file }) => `export * from './packages/a2ui/src/generated/${file}';`).join('\n'));
  const page = constant => bundle(`${chunk}\n`.replace(/export \{[^}]*\};\s*$/, '') + `globalThis.used = ${constant};`);
  assert.match(page('A2UI_BASIC_SCHEMA'), /accountCircle/);
  assert.match(page('A2UI_CAPABILITIES_SCHEMA'), /supportedCatalogIds/);
  assert.match(page('A2UI_SCHEMA'), /createSurface/);
  assert.doesNotMatch(page('A2UI_SCHEMA'), /accountCircle|supportedCatalogIds|rendererFunctionResponse/);
});

test('a catalog function that does not say what it returns stops the run', () => {
  const generated = generate().get('packages/a2ui/src/generated/basic-schema.ts');
  assert.equal([...generated.split('export const BASIC_FUNCTIONS')[1].matchAll(/^ {2}\w+: \[[A-Z_]+_CALL, '\w+'(, 1)?\],$/gm)].length, 14);
  const changed = documents();
  delete changed.find(({ file }) => file === 'catalog.json').schema.functions.openUrl.returnType;
  assert.throws(() => functionsOf(readModel(changed, { ...A2UI.model, enumerations: {} })), /the function openUrl does not say what it returns/);
});

test('the marks reach the browser tables, and Rust and AG-UI have none', () => {
  const files = generate();
  const marks = path => [...files.get(path).matchAll(/ r: '(\w+)'/g)].map(match => match[1]);
  assert.deepEqual([...new Set(marks('packages/a2ui/src/generated/schema.ts'))].sort(), ['action', 'checks', 'child', 'children', 'value']);
  assert.deepEqual(marks('packages/ag-ui/src/generated/schema.ts'), []);
  const model = readSource(A2UI);
  assert.deepEqual(buildChecks(model, A2UI.roots).nodes.filter(node => node.role !== undefined || node.urlContext !== undefined), []);
  assert.deepEqual(SOURCES.map(source => source.marks === undefined), [true, false]);
});

test('the rows that only choose among the Basic Catalog stand apart, and a page that checks each component by its own row does not carry them', async () => {
  const basic = A2UI.tables.find(({ file }) => file === 'basic-schema.ts');
  assert.deepEqual(basic.apart.roots, ['BasicComponent', 'BasicFunctionCall']);
  const model = readSource(A2UI);
  const [first] = A2UI.tables;
  const together = buildChecks(model, basic.roots, { extend: first.roots, marks: A2UI.marks });
  const parted = buildChecks(model, basic.roots, { extend: first.roots, marks: A2UI.marks, apart: basic.apart.roots });
  // The same rows, and the two that choose are the last. No other row names one of them.
  assert.equal(parted.apart, 2);
  assert.equal(parted.nodes.length, together.nodes.length);
  const [components, calls] = parted.nodes.slice(-2);
  assert.deepEqual([components.tag, calls.tag, parted.definitions.get('BasicComponent'), parted.definitions.get('BasicFunctionCall')], ['component', '@call', parted.nodes.length - 2, parted.nodes.length - 1]);
  const named = parted.nodes.slice(0, -2).flatMap(node => [node.items, node.rest, node.otherwise, ...(node.properties ?? []).map(entry => entry[1]), ...(node.variants ?? []).map(entry => (Array.isArray(entry) ? entry[1] : entry))]);
  assert.equal(named.some(place => place >= parted.nodes.length - 2), false);
  // Each of them still chooses every component and every call, at the row that has its name.
  assert.equal(components.variants.length, 18);
  assert.equal(calls.variants.length, 14);
  for (const [name, at] of [...components.variants, ...calls.variants]) assert.ok(parted.nodes[at].properties.some(entry => entry[1] === name), name);
  // A root that a row names cannot stand apart, and neither can what is no root of the table.
  assert.throws(() => buildChecks(model, basic.roots, { extend: first.roots, apart: ['TextComponent'] }), /a root that stands apart is not one of this table, or a row names it/);
  assert.throws(() => buildChecks(model, basic.roots, { extend: first.roots, apart: ['Child'] }), /a root that stands apart/);

  // A row that would have to say its type again comes after all others, so after those that stand apart.
  const small = { nodes: [{ type: 'object', properties: [] }, { variants: [0] }], definitions: new Map(), named: new Set(), base: 1 };
  assert.deepEqual(tableRows(small), ['/* 1 */ { u: [2] },\n', "/* 2 */ { t: 'object', p: {  } },\n"]);
  assert.throws(() => tableRows({ ...small, apart: 1 }), /a table with rows apart has a union that is the first to choose a row of the other table by JSON type/);

  const source = generate().get('packages/a2ui/src/generated/basic-schema.ts');
  assert.match(source, /^export const BASIC_COMPONENT: Place<'A2UI_BASIC_SCHEMA'> = 132;$/m);
  assert.match(source, /^export const TEXT_COMPONENT: Place<'A2UI_BASIC_MEMBERS'> = \d+;$/m);
  const bundle = contents => buildSync({ stdin: { contents, resolveDir: REPOSITORY, loader: 'ts' }, bundle: true, write: false, minify: true, format: 'esm', target: 'es2022' }).outputFiles[0].text;
  const from = './packages/a2ui/src/generated/basic-schema.ts';
  // What chooses by `component` is in the whole table alone. The page of the Basic Catalog names the other one.
  const [page, whole] = [bundle(`export { A2UI_BASIC_MEMBERS, BASIC_FUNCTIONS } from '${from}';`), bundle(`export { A2UI_BASIC_SCHEMA } from '${from}';`)];
  assert.match(whole, /d:"component"/);
  assert.doesNotMatch(page, /d:"component"|d:"@call",m:\{required/);
  assert.match(page, /component:"AudioPlayer"/);
  // The entry itself, with all that it imports: none of it names the whole table.
  const entry = bundle("export * from './packages/a2ui/src/basic.ts';");
  assert.match(entry, /component:"AudioPlayer"/);
  assert.doesNotMatch(entry, /d:"component"|d:"@call",m:\{required/);
  // The whole table is the page's own with the two rows after it.
  const tables = await import(`data:text/javascript,${encodeURIComponent(bundle(`export { A2UI_BASIC_MEMBERS, A2UI_BASIC_SCHEMA, BASIC_COMPONENT } from '${from}';`))}`);
  assert.equal(tables.A2UI_BASIC_SCHEMA.length, tables.A2UI_BASIC_MEMBERS.length + 2);
  assert.deepEqual(tables.A2UI_BASIC_SCHEMA.slice(0, -2), tables.A2UI_BASIC_MEMBERS);
  assert.equal(tables.A2UI_BASIC_SCHEMA[tables.BASIC_COMPONENT].d, 'component');
});

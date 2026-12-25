/**
 * The messages in A2UI's own conformance suites, and what the raw schemas say
 * about them (FORMA-475). One extraction, shared by the tests in both languages.
 *
 * The TypeScript tests import this module. Rust has no YAML reader here, so
 * this module also writes `spec/derived/a2ui-corpus.json` for it: every valid
 * message, and one small broken value for each rule of the raw schemas,
 * with the one issue the browser's checker finds in it.
 *
 * Usage:
 *   node scripts/agent-ui-codegen/a2ui-corpus.mjs            write the corpus
 *   node scripts/agent-ui-codegen/a2ui-corpus.mjs --check    fail if it would change
 *
 * Unlike the generator it needs three development packages: `yaml` to read the
 * suites, `ajv` as an independent judge, and `esbuild` to run the browser's checker.
 *
 * Verified by: scripts/agent-ui-codegen-a2ui.test.mjs > "the committed corpus is what the script writes"
 */
import Ajv from 'ajv/dist/2020.js';
import { buildSync } from 'esbuild';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { isIPv6 } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { A2UI } from './a2ui.mjs';
import { REPOSITORY } from './index.mjs';
import { leaveOut } from '../../packages/a2ui/src/build/model.ts';
import { placeName } from '../../packages/a2ui/src/build/typescript.ts';

const UPSTREAM = join(REPOSITORY, A2UI.vendor, 'upstream');
const CORPUS = 'spec/derived/a2ui-corpus.json';
const COMMAND = 'node scripts/agent-ui-codegen/a2ui-corpus.mjs';

export const DOWN = ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface', 'callRendererFunction', 'agentFunctionResponse'];
export const UP = ['action', 'callAgentFunction', 'rendererFunctionResponse', 'error'];

/**
 * Messages that upstream does not mark as an error and that its own schemas refuse:
 * the suite, the case, a text the message holds, and why. The tests hold this
 * list to exactly that: an entry whose message conforms is an error too.
 */
export const NOT_MESSAGES = [
  ['agent/agent_functions.yaml', 'test_handle_agent_function_with_a_malformed_message', 'callAgentFunction', 'malformed on purpose: the case expects an error reply'],
  ['agent/agent_functions.yaml', 'test_handle_agent_function_with_an_empty_name', 'callAgentFunction', 'malformed on purpose: the case expects an error reply'],
  ['agent/agent_functions.yaml', 'test_handle_agent_function_with_return_type_on_wire_call', 'callAgentFunction', 'malformed on purpose: the case expects an error reply'],
  ['agent/agent_functions.yaml', 'test_process_malformed_action_without_its_callback', 'action', 'malformed on purpose: the case expects it to be dropped'],
  ['agent/agent_functions.yaml', 'test_process_call_agent_function_with_an_empty_surface_id', 'agentFunctionResponse', 'an expected reply that leaves out the error text'],
  ['agent/macros/macros.yaml', '36_surface_lifecycle_delete_recreate_and_null_catalog_id', '"@catalogId":null', 'input of the macro expander, which reads a null catalog id as an absent one'],
  ['agent/renderer_function_calls.yaml', 'test_call_renderer_function_builds_the_message_without_waiting', 'callRendererFunction', 'an expected message that leaves out the generated id'],
  ['agent/renderer_function_calls.yaml', 'test_call_renderer_function_without_surface_or_args', 'callRendererFunction', 'an expected message that leaves out the generated id'],
  ['agent/renderer_function_calls.yaml', 'test_call_renderer_function_with_an_empty_surface_id', 'callRendererFunction', 'an expected message that leaves out the generated id'],
  ['agent/renderer_function_calls.yaml', 'test_call_renderer_function_checked_allows_a_renderer_or_agent_function', 'callRendererFunction', 'an expected message that leaves out the generated id'],
  ['core/adapter_conformance.yaml', 'action_execution_event_vs_local_function_call', '"$match"', 'an expected message with a pattern in place of the time'],
  ['core/adapter_conformance.yaml', 'agent_function_action_failure_reports_expression_error', '"$match"', 'an expected message with a pattern in place of the generated id'],
  ['core/rpc_functions.yaml', 'test_rpc_call_renderer_function_invalid_payload_missing_catalog_id', 'callRendererFunction', 'malformed on purpose: the case expects an error reply'],
  ['core/rpc_functions.yaml', 'test_rpc_ui_binding_triggers_call_agent_function_async_resolution', 'callAgentFunction', 'an expected message that leaves out the generated id'],
  ['core/rpc_functions.yaml', 'test_rpc_ui_action_missing_local_function_fallback_to_agent', 'callAgentFunction', 'an expected message that leaves out the generated id'],
  ['core/rpc_functions.yaml', 'test_rpc_ui_binding_agent_error_resolves_null', 'callAgentFunction', 'an expected message that leaves out the generated id'],
  ['core/rpc_functions.yaml', 'test_rpc_ui_check_agent_error_invalidates_rule', 'callAgentFunction', 'an expected message that leaves out the generated id'],
  ['core/rpc_functions.yaml', 'test_rpc_ui_action_agent_error_halts_pipeline', 'callAgentFunction', 'an expected message that leaves out the generated id'],
  ['e2e/missing_surface_error.yaml', 'missing_surface_error', '"$match"', 'an expected message with a pattern in place of the text'],
];

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const chosen = message => [...DOWN, ...UP].filter(key => Object.hasOwn(message, key));

/** Whether a message goes to the renderer or to the agent. */
export const directionOf = message => (chosen(message).some(key => UP.includes(key)) ? 'RendererToAgentMessage' : 'AgentToRendererMessage');

/** The suite files: every YAML suite, and the JSON files two of them name as the expected result. */
export function suites() {
  return readdirSync(join(UPSTREAM, 'conformance'), { recursive: true })
    .map(file => file.replaceAll('\\', '/')) // as Windows names them
    .filter(file => /^(core|agent|extensions|adapter|e2e)\/.*\.(yaml|json)$/.test(file))
    .sort();
}

/**
 * Every 1.0 message in the suites, as `{ suite, name, message, error }`.
 *
 * A message is an object with `version: "1.0"` and one of the ten message keys,
 * wherever a suite holds it: as input, as an expected result, or as JSON in a
 * string of model output, alone or between the `<a2ui-json>` tags. `error` is
 * true when its case or step expects an error.
 */
export function readMessages() {
  const found = [];
  for (const suite of suites()) {
    const text = readFileSync(join(UPSTREAM, 'conformance', suite), 'utf8');
    const walk = (value, name, error) => {
      if (typeof value === 'string') {
        // An unfinished or templated text is what a parser is tested with, not a message.
        if (!value.includes('"version"') || value.includes('{i}')) return;
        for (const part of [value, ...[...value.matchAll(/<a2ui-json>([\s\S]*?)<\/a2ui-json>/g)].map(match => match[1])]) {
          let parsed;
          try {
            parsed = JSON.parse(part);
          } catch {
            continue;
          }
          walk(parsed, name, error);
        }
      } else if (Array.isArray(value)) value.forEach(item => walk(item, name, error));
      else if (isObject(value)) {
        const here = error || Object.keys(value).some(key => /^expect_?error/i.test(key));
        if (value.version === '1.0' && chosen(value).length > 0) found.push({ suite, name, message: value, error: here });
        else for (const item of Object.values(value)) walk(item, name, here);
      }
    };
    const document = suite.endsWith('.json') ? JSON.parse(text) : parse(text, { maxAliasCount: -1 });
    const cases = Array.isArray(document) ? document : document?.tests ?? document?.cases ?? [document];
    for (const entry of cases) walk(entry, entry?.name ?? entry?.id, false);
  }
  return found;
}

/** Whether a message is listed as one that is not whole or not meant to be valid. */
export const isListed = ({ suite, name, message }) => NOT_MESSAGES.some(([in_, of, holds]) => in_ === suite && of === name && JSON.stringify(message).includes(holds));

/** The cases of `core/common_types.yaml` that check a value against a common type of 1.0. */
export function readCommonTypeCases() {
  return parse(readFileSync(join(UPSTREAM, 'conformance/core/common_types.yaml'), 'utf8'))
    .filter(entry => entry.action === 'validate_common_type' && entry.protocolVersion === '1.0')
    .flatMap(({ name, definition, steps }) => steps.map(({ value, expectError }) => ({ name, definition, value, valid: expectError === undefined })));
}

/** The Basic Catalog's own examples: `{ file, messages }`. */
export function readExamples() {
  const folder = join(UPSTREAM, 'catalogs/basic/v1/examples');
  return readdirSync(folder).sort().map(file => ({ file, messages: readJson(join(folder, file)).messages }));
}

/** Catalog documents: the Basic Catalog and the ones the suites are run with, but for one that is not JSON on purpose. */
export function readCatalogs() {
  const folder = join(UPSTREAM, 'conformance/test_data/catalogs');
  return [join(UPSTREAM, 'catalogs/basic/v1/catalog.json'), ...readdirSync(folder).sort().filter(file => file.endsWith('.json')).map(file => join(folder, file))]
    .flatMap(path => {
      try {
        return [readJson(path)];
      } catch {
        return [];
      }
    }).filter(catalog => catalog.protocolVersion === '1.0');
}

/** `uri` as RFC 3986 writes it: a scheme, then a host and a path or a path alone, then what follows `?` and `#`. The host may be an IPv6 address in brackets. */
const CHAR = String.raw`(?:[\w.~!$&'()*+,;=:@-]|%[\da-f]{2})`;
const HOST = String.raw`(?:(?:[\w.~!$&'()*+,;=:-]|%[\da-f]{2})*@)?(?:\[(?:v[\da-f]+\.[\w.~!$&'()*+,;=:-]+|([\da-f:.]+))\]|(?:[\w.~!$&'()*+,;=-]|%[\da-f]{2})*)(?::\d*)?`;
const URI = new RegExp(`^[a-z][a-z\\d+.-]*:(?://${HOST}(?:/${CHAR}*)*|/?(?:${CHAR}+(?:/${CHAR}*)*)?)(?:\\?(?:${CHAR}|[/?])*)?(?:#(?:${CHAR}|[/?])*)?$`, 'i');
const isUri = text => {
  const found = URI.exec(text);
  return found !== null && (found[1] === undefined || isIPv6(found[1]));
};

/** The formats that a date, a time and both have in JSON Schema: those of RFC 3339, where a time has its offset. A second 60 is a leap second. */
const isDate = text => /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text);
const isTime = text => /^(?:[01]\d|2[0-3]):[0-5]\d:(?:[0-5]\d|60)(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i.test(text);
const isDateTime = text => /^.{10}T/i.test(text) && isDate(text.slice(0, 10)) && isTime(text.slice(11));

/**
 * The raw schemas, judged by ajv: `judge(definition)(value)` is the first error, or undefined.
 *
 * Three things differ from the vendored files, all on purpose. What `unread` in
 * `a2ui.mjs` lists is taken out, a JSON Schema inside a catalog document only
 * has to be a boolean or an object, and of the formats only `uri` is a rule. It
 * is judged by the platform's own URL parser, not by the pattern of the tables.
 *
 * With `whole` nothing is taken out, and `uri` and the formats of dates are
 * rules as RFC 3986 and RFC 3339 write them.
 */
export function rawSchemas({ whole = false } = {}) {
  const schemas = new Map(A2UI.documents.map(({ file, path }) => [file, readJson(join(REPOSITORY, A2UI.vendor, path))]));
  if (!whole) for (const [pointer, { was }] of Object.entries(A2UI.model.unread)) leaveOut(file => schemas.get(file), pointer, was);
  const meta = 'https://json-schema.org/draft/2020-12/schema';
  const loosen = value => {
    if (Array.isArray(value)) return value.map(loosen);
    if (!isObject(value)) return value;
    const copy = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, loosen(item)]));
    if (copy.$ref !== meta) return copy;
    const { $ref: _, ...rest } = copy;
    return { type: ['boolean', 'object'], ...rest };
  };
  const ajv = new Ajv({ strict: false, formats: whole ? { uri: isUri, date: isDate, time: isTime, 'date-time': isDateTime } : { uri: text => !/\s/.test(text) && URL.canParse(text), date: true, time: true, 'date-time': true } });
  for (const schema of schemas.values()) ajv.addSchema(loosen(schema));
  // The catalog refers to the common types as if they were beside it.
  const common = schemas.get('common_types.json');
  const basic = schemas.get('catalog.json').$id;
  const beside = new URL('common_types.json', basic).href;
  if (beside !== common.$id) ajv.addSchema({ ...loosen(common), $id: beside });

  // How an envelope combines a catalog's open schema with its own properties, and closes the result.
  const closed = (envelope, catalog) => ({ allOf: [{ $ref: `${common.$id}#/$defs/${envelope}` }, { $ref: `${basic}#/$defs/${catalog}` }], unevaluatedProperties: false });
  const composed = { BasicComponent: closed('ComponentCommon', 'anyComponent'), BasicFunctionCall: closed('FunctionCommon', 'anyFunction') };
  const roots = new Map(A2UI.documents.filter(({ root }) => root !== undefined).map(({ file, root }) => [root, schemas.get(file).$id]));
  const compiled = new Map();
  return definition => {
    if (!compiled.has(definition)) compiled.set(definition, ajv.compile(composed[definition] ?? { $ref: roots.get(definition) ?? `${common.$id}#/$defs/${definition}` }));
    const validate = compiled.get(definition);
    return value => (validate(value) ? undefined : validate.errors[0]);
  };
}

const REPLACEMENTS = [null, true, 0, 1.5, -1, '', 'text', '@text', 'a b', '1.0', [], ['a'], [1], {}, { a: 1 }, { '@path': '/a' }, { '@path': 1 }, { '@call': 'f' }, { '@call': '@index' }, { '@a': 1 }];
const ADDITIONS = [['forma_unknown', 1], ['@unknown', 1], ['__proto__', 1], ['@path', '/a'], ['@call', 'f'], ['catalogId', 'c'], ['args', {}], ['value', 1], ['error', { code: 'c', message: 'm' }], ['event', { name: 'n' }], ['createSurface', { surfaceId: 's' }], ['surfaceId', 's'], ['functionCallId', 'f']];

/** The value with one thing changed, in every way listed above at every place in it. */
export function* breakages(value) {
  yield* REPLACEMENTS;
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) for (const changed of breakages(item)) yield value.with(index, changed);
  } else if (isObject(value)) {
    const entries = Object.entries(value);
    for (const [key, item] of entries) {
      yield Object.fromEntries(entries.filter(([other]) => other !== key));
      yield Object.fromEntries(entries.map(([other, kept]) => [other === key ? `${key}x` : other, kept]));
      for (const changed of breakages(item)) yield Object.fromEntries(entries.map(([other, kept]) => [other, other === key ? changed : kept]));
    }
    for (const [key, added] of ADDITIONS) if (!Object.hasOwn(value, key)) yield Object.fromEntries([...entries, [key, added]]);
  }
}

/** The same keys in the same places, whatever the text in them. */
const shapeOf = value => JSON.stringify(value, (key, item) => (typeof item === 'string' && !['component', '@call', 'version', 'code'].includes(key) ? 's' : typeof item === 'number' ? 0 : item));

/**
 * Values to break, by definition: one of each shape, the smallest first. They
 * come from the suites, the examples and the catalogs.
 */
export function seeds() {
  const found = new Map();
  const add = (definition, value) => {
    const values = found.get(definition) ?? found.set(definition, new Map()).get(definition);
    const shape = shapeOf(value);
    if (!values.has(shape)) values.set(shape, value);
  };
  const basic = readJson(join(UPSTREAM, 'catalogs/basic/v1/catalog.json'));
  const walk = value => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (isObject(value)) {
      if (Object.hasOwn(basic.components, value.component)) add('BasicComponent', value);
      if (Object.hasOwn(basic.functions, value['@call'])) add('BasicFunctionCall', value);
      Object.values(value).forEach(walk);
    }
  };
  for (const message of [...readMessages().map(entry => entry.message), ...readExamples().flatMap(example => example.messages)]) {
    add(directionOf(message), message);
    walk(message);
  }
  for (const { definition, value } of readCommonTypeCases()) add(definition, value);
  for (const definition of ['DynamicString', 'DynamicNumber', 'DynamicBoolean', 'DynamicStringList', 'CheckRule', 'AccessibilityAttributes', 'Child']) {
    for (const value of ['s', 1, true, ['s'], { '@path': '/a' }, { '@call': 'f', args: {} }, { condition: { '@path': '/a' }, message: 'm' }, { label: 'l', description: 'd', live: 'polite', hidden: false }]) add(definition, value);
  }
  add('CatalogDefinition', {
    catalogId: 'c', protocolVersion: '1.0', metadata: { extensions: { a: 1 } }, $defs: { anyComponent: {}, anyFunction: true, Leaf: {} },
    components: { Box: { type: 'object', allowedParents: ['Surface'], allowedChildren: [], metadata: {} } },
    functions: { now: { type: 'object', properties: { '@call': { const: 'now' }, args: {} }, required: ['@call'], returnType: 'string', allowedCallers: 'agentOnly', requiresUserActivation: false } },
  });
  for (const catalog of readCatalogs()) add('CatalogDefinition', catalog);
  add('RendererDataModel', { version: '1.0', surfaces: { s: { a: 1 } } });
  add('RendererCapabilities', { '1.0': { supportedCatalogIds: ['c'], inlineCatalogs: [{ catalogId: 'c' }] } });
  add('AgentCapabilities', { '1.0': { supportedCatalogIds: ['c'], acceptsInlineCatalogs: true } });
  return new Map([...found].map(([definition, values]) => [definition, [...values.values()].sort((a, b) => JSON.stringify(a).length - JSON.stringify(b).length)]));
}

/** The browser's checker over the generated tables: `check(definition, value)` is its list of issues. */
export async function browserChecker() {
  const generated = join(REPOSITORY, A2UI.typescript);
  const modules = A2UI.tables.map(({ file, constant }) => ({ file, constant }));
  const { outputFiles: [bundle] } = buildSync({
    stdin: {
      contents: [`export { check } from ${JSON.stringify(join(REPOSITORY, 'packages/shared/check.ts'))};`, ...modules.map(({ file }, index) => `export * as t${index} from ${JSON.stringify(join(generated, file))};`)].join('\n'),
      resolveDir: REPOSITORY,
    },
    bundle: true, write: false, format: 'esm', target: 'es2024',
  });
  const loaded = await import(`data:text/javascript;base64,${Buffer.from(bundle.text).toString('base64')}`);
  return (definition, value) => {
    const at = modules.findIndex((_, index) => loaded[`t${index}`][placeName(definition)] !== undefined);
    if (at === -1) return undefined;
    const table = loaded[`t${at}`];
    return loaded.check(table[modules[at].constant], table[placeName(definition)], value);
  };
}

/** The text of the corpus file. */
export async function corpus() {
  const check = await browserChecker();
  const judge = rawSchemas();
  const { commit, license, standard } = readJson(join(REPOSITORY, A2UI.vendor, 'PROVENANCE.json'));
  const counts = {};
  const valid = new Map();
  for (const entry of readMessages()) {
    if (entry.error || isListed(entry)) continue;
    counts[entry.suite] = (counts[entry.suite] ?? 0) + 1;
    const definition = directionOf(entry.message);
    valid.set(JSON.stringify(entry.message), { definition, value: entry.message });
  }
  // For each rule of the raw schemas, the first value of ordinary size that breaks it and nothing else.
  const broken = [];
  const rules = new Set();
  for (const [definition, values] of seeds()) {
    if (definition.startsWith('Basic')) continue; // Rust checks a component against a catalog document, not a table
    for (const seed of values.filter(value => JSON.stringify(value).length < 1200)) {
      for (const value of [seed, ...breakages(seed)]) {
        const error = judge(definition)(value);
        if (error === undefined) continue;
        const issues = check(definition, value);
        const rule = `${error.schemaPath} ${issues[0]?.kind}`;
        if (issues.length !== 1 || rules.has(rule)) continue;
        rules.add(rule);
        broken.push({ definition, value, issue: `${issues[0].kind} ${issues[0].path}` });
      }
    }
  }
  const lines = list => list.map(item => `    ${JSON.stringify(item)}`).join(',\n');
  return `{
  "about": ${JSON.stringify(`Written by \`${COMMAND}\`. Do not edit. From the conformance suites of ${standard} at upstream commit ${commit}. License ${license}: ${A2UI.vendor}/upstream/LICENSE.`)},
  "suites": ${JSON.stringify(counts, null, 2).replace(/\n/g, '\n  ')},
  "valid": [
${lines([...valid.values()])}
  ],
  "broken": [
${lines(broken)}
  ]
}
`;
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const file = join(REPOSITORY, CORPUS);
  const text = await corpus();
  const same = existsSync(file) && readFileSync(file, 'utf8') === text;
  if (process.argv.includes('--check')) {
    if (!same) {
      console.error(`${CORPUS} is out of date\nrun \`${COMMAND}\` and commit the result`);
      process.exit(1);
    }
    console.log(`${CORPUS} is up to date`);
  } else if (same) console.log('nothing changed');
  else {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    console.log(`wrote ${CORPUS}`);
  }
}

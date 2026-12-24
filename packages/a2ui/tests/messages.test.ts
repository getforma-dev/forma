import { expect, it } from 'vitest';
import {
  breakages, directionOf, isListed, NOT_MESSAGES, rawSchemas, readCommonTypeCases, readExamples, readMessages, seeds,
} from '../../../scripts/agent-ui-codegen/a2ui-corpus.mjs';
import { check, type Issue, type Schema } from '../../shared/check.js';
import * as basic from '../src/generated/basic-schema.js';
import * as capabilities from '../src/generated/capabilities-schema.js';
import * as messages from '../src/generated/schema.js';
import * as outgoing from '../src/generated/renderer-to-agent-schema.js';

// The generated check tables against upstream's own suites, examples and raw schemas.
const TABLES: { table: Schema; places: Record<string, unknown> }[] = [
  { table: messages.A2UI_SCHEMA, places: messages },
  { table: outgoing.A2UI_RENDERER_TO_AGENT_SCHEMA, places: outgoing },
  { table: capabilities.A2UI_CAPABILITIES_SCHEMA, places: capabilities },
  { table: basic.A2UI_BASIC_SCHEMA, places: basic },
];

/** The issues in a value read as a definition. `RendererDataModel` has its place in the constant `RENDERER_DATA_MODEL`. */
function issuesOf(definition: string, value: unknown): Issue[] {
  const name = definition.replace(/(?<=[a-z0-9])(?=[A-Z])/g, '_').toUpperCase();
  const found = TABLES.find(({ places }) => typeof places[name] === 'number');
  if (found === undefined) throw new Error(`no table has a place for ${definition}`);
  return check(found.table, found.places[name] as number, value);
}

it('accepts every message the conformance suites hold as valid', () => {
  const valid = readMessages().filter(entry => !entry.error && !isListed(entry));
  const suites: Record<string, number> = {};
  for (const { suite, name, message } of valid) {
    expect(issuesOf(directionOf(message), message), `${suite} ${name}`).toEqual([]);
    suites[suite] = (suites[suite] ?? 0) + 1;
  }
  console.log(`A2UI 1.0 conformance messages marked valid: ${valid.length} accepted, from ${Object.keys(suites).length} suite files\n${Object.entries(suites).map(([suite, count]) => `  ${count} ${suite}`).join('\n')}`);
  expect(valid.length).toBeGreaterThan(900);
  // Both directions are there, and the suites the engine is built against.
  expect(new Set(valid.map(({ message }) => directionOf(message))).size).toBe(2);
  for (const suite of ['core/message_processor_v1_0.yaml', 'core/validator_v1_0.yaml', 'core/rpc_functions.yaml', 'agent/renderer_state.yaml', 'e2e/login_form_action.yaml']) expect(suites[suite], suite).toBeGreaterThan(0);
});

it('leaves out only messages the raw schemas refuse, each for a written reason', () => {
  const listed = readMessages().filter(entry => !entry.error && isListed(entry));
  const judge = rawSchemas();
  for (const { suite, name, message } of listed) {
    expect(judge(directionOf(message))(message), `${suite} ${name} is a whole message`).toBeDefined();
    expect(issuesOf(directionOf(message), message), `${suite} ${name}`).not.toEqual([]);
  }
  for (const [suite, name] of NOT_MESSAGES) expect(listed.some(entry => entry.suite === suite && entry.name === name), `${suite} ${name} is listed and not found`).toBe(true);
});

it('gives the verdict upstream records for every value of a common type', () => {
  const cases = readCommonTypeCases();
  for (const { name, definition, value, valid } of cases) {
    expect(issuesOf(definition, value).length === 0, `${name}: ${definition} ${JSON.stringify(value)}`).toBe(valid);
  }
  expect(cases.filter(entry => entry.valid).length).toBeGreaterThan(20);
  expect(cases.filter(entry => !entry.valid).length).toBeGreaterThan(30);
});

it('accepts every example of the Basic Catalog, down to its components and function calls', () => {
  const examples = readExamples();
  const seen = { components: new Set<string>(), calls: new Set<string>() };
  let components = 0;
  const calls = (value: unknown, where: string): void => {
    if (value === null || typeof value !== 'object') return;
    const name = (value as Record<string, unknown>)['@call'];
    if (typeof name === 'string' && name !== '@index') {
      seen.calls.add(name);
      expect(issuesOf('BasicFunctionCall', value), where).toEqual([]);
    }
    for (const item of Object.values(value)) calls(item, where);
  };
  for (const { file, messages: sent } of examples) {
    for (const message of sent) {
      expect(issuesOf('AgentToRendererMessage', message), file).toEqual([]);
      const { components: list = [] } = (message.createSurface ?? message.updateComponents ?? {}) as { components?: { id: string; component: string }[] };
      for (const component of list) {
        components += 1;
        seen.components.add(component.component);
        expect(issuesOf('BasicComponent', component), `${file} ${component.id}`).toEqual([]);
        calls(component, `${file} ${component.id}`);
      }
    }
  }
  console.log(`Basic Catalog examples: ${examples.length} files, ${components} components of ${seen.components.size} kinds, ${seen.calls.size} functions`);
  expect(examples.length).toBeGreaterThan(40);
  expect(components).toBeGreaterThan(400);
  expect(seen.components.size).toBeGreaterThan(14);
});

it('agrees with the raw JSON Schemas on every value, whole or broken', () => {
  const judge = rawSchemas();
  const totals = { values: 0, refused: 0 };
  const read: string[] = [];
  for (const [definition, values] of seeds() as Map<string, unknown[]>) {
    const refuse = judge(definition);
    let refused = 0;
    for (const seed of values) {
      for (const value of [seed, ...breakages(seed)]) {
        // ajv takes an own property named __proto__ for one it has already seen, where a schema is closed by unevaluatedProperties.
        if (definition.startsWith('Basic') && Object.hasOwn((value ?? {}) as object, '__proto__')) continue;
        const error = refuse(value);
        const issues = issuesOf(definition, value);
        totals.values += 1;
        if (error !== undefined) refused += 1;
        if ((error === undefined) !== (issues.length === 0)) {
          expect.fail(`${definition} ${JSON.stringify(value)}\n  raw schema: ${error === undefined ? 'accepts' : `${error.instancePath} ${error.message}`}\n  table: ${JSON.stringify(issues)}`);
        }
      }
    }
    expect(refused, `${definition} has broken values`).toBeGreaterThan(0);
    totals.refused += refused;
    read.push(definition);
  }
  console.log(`Differential check: ${totals.values} values of ${read.length} definitions, ${totals.refused} refused by both, 0 differences`);
  expect(totals.values).toBeGreaterThan(400_000);
  expect(totals.refused).toBeGreaterThan(200_000);
  expect(read).toEqual(expect.arrayContaining(['AgentToRendererMessage', 'RendererToAgentMessage', 'BasicComponent', 'BasicFunctionCall', 'CatalogDefinition', 'RendererDataModel', 'RendererCapabilities', 'AgentCapabilities']));
}, 120_000);

// Our Basic Catalog, as a page has it, and the document that upstream publishes: do they take and refuse the same
// component instances? The document is judged by ajv, with every rule in it, and never by our own tables. The tables
// alone are compared in tests/messages.test.ts, and whole messages with upstream's own validator in differential.test.ts.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { breakages, rawSchemas, readExamples, readMessages } from '../../../../scripts/agent-ui-codegen/a2ui-corpus.mjs';
import { basicCatalog } from '../../src/basic.js';
import { FORMA_VALIDATION, MessageProcessor, type A2uiReport } from '../../src/index.js';
import { isFields, readUpstream, readUpstreamJson, type Fields } from '../conformance/suites.js';

const judge = rawSchemas({ whole: true }) as (definition: string) => (value: unknown) => unknown;
const [component, call, dynamic] = [judge('BasicComponent'), judge('BasicFunctionCall'), judge('DynamicValue')];

/** Whether the document takes an instance: the component, and each call of a function of the catalog inside it. What an extension holds is for nobody to judge. */
function isTakenByDocument(instance: unknown): boolean {
  const callsConform = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.every(callsConform);
    if (!isFields(value)) return true;
    return (!Object.hasOwn(value, '@call') || value['@call'] === '@index' || call(value) === undefined) && Object.entries(value).every(([key, member]) => key === '@metadata' || callsConform(member));
  };
  return component(instance) === undefined && callsConform(instance);
}

/** What the page says of an instance, inside a list so that `@index` has a row. What is about the tree is let through. */
function reportOf(instance: unknown): A2uiReport | undefined {
  const processor = new MessageProcessor({ catalogs: [basicCatalog], validation: { ...FORMA_VALIDATION, allowCycles: true } });
  let error: A2uiReport | undefined;
  processor.onReport(report => { if (report.level === 'error') error ??= report; });
  const id = isFields(instance) ? instance.id : undefined;
  const list = { id: 'root', component: 'List', children: { componentId: typeof id === 'string' && /^[a-z]\w*$/i.test(id) ? id : 'other', path: '/rows' } };
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id, components: [...(id === 'root' ? [] : [list]), instance] } });
  return error;
}

/** Whether something in a literal list or object is no value that may stand there: a binding or a call that is not whole, or a key with one `@`. */
function holdsWrongValue(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(item => dynamic(item) !== undefined || holdsWrongValue(item));
  return isFields(value) && Object.entries(value).some(([key, member]) => key !== '@metadata' && holdsWrongValue(member));
}

/** The instance with the names that 1.0 gives the four keys that every component can carry. One that has a key twice stays as it is. */
function withCurrentKeys(instance: Fields): Fields {
  const older = ['catalogId', 'metadata', 'accessibility', 'checks'].filter(key => Object.hasOwn(instance, key) && !Object.hasOwn(instance, `@${key}`));
  return Object.fromEntries(Object.entries(instance).map(([key, value]) => [older.includes(key) ? `@${key}` : key, value]));
}

/** The instance with a right date in place of each limit that is a fixed text. */
const withRightLimits = (instance: Fields): Fields =>
  Object.fromEntries(Object.entries(instance).map(([key, value]) => [key, instance.component === 'DateTimeInput' && /^(?:min|max)$/.test(key) && typeof value === 'string' ? '2026-01-31' : value]));

const PROTOCOL = 'specification/v1_0/docs/a2ui_protocol.md';
/** Every reason why the two may differ, with the sentence of the standard that decides it, and the instances it is for. */
const REASONS: Record<string, { sentence: string; file: string; explains(instance: Fields, report: A2uiReport | undefined): boolean }> = {
  'The older names of @catalogId, @metadata, @accessibility and @checks, which only the page takes': {
    file: 'specification/v1_0/docs/evolution_guide.md', sentence: 'renderers and Core SDKs still accept a legacy bare `catalogId`, `metadata`, `accessibility`, or `checks` on a v1.0 component',
    explains: (instance, report) => report === undefined && isTakenByDocument(withCurrentKeys(instance)),
  },
  'A fixed limit of a DateTimeInput in another form than RFC 3339 has, which only the page takes': {
    file: 'catalogs/basic/v1/basic_catalog_implementation_guide.md', sentence: 'correctly parse ISO 8601 strings coming from the model into the input field',
    explains: (instance, report) => report === undefined && isTakenByDocument(withRightLimits(instance)),
  },
  'A catalog that the page does not have': {
    file: PROTOCOL, sentence: '`createSurface` or `updateComponents` references an unregistered `catalogId`',
    explains: (_, report) => report?.code === 'CATALOG_NOT_FOUND',
  },
  '@index outside a list': {
    file: PROTOCOL, sentence: 'The `@index` function MUST ONLY be available when evaluating template items within a list rendering context',
    explains: ({ id }, report) => id === 'root' && report?.message.startsWith('@index function') === true,
  },
  'A path that is no JSON Pointer': {
    file: PROTOCOL, sentence: 'Data bindings in A2UI are defined using **JSON Pointers**',
    explains: (_, report) => /^Invalid path syntax: |@path must be a string\.$/.test(report?.message ?? ''),
  },
  'A binding or a call where the setting has neither': {
    file: PROTOCOL, sentence: 'Unrecognized or misplaced `@`-prefixed reserved key in a component or `DynamicValue` object.',
    explains: (_, report) => report?.code === 'INVALID_RESERVED_KEY',
  },
  'A binding in a literal list that is not whole, which the document does not look into': {
    file: 'blueprints/modules/a2ui_core.blueprint.md', sentence: '`resolveDynamicValue` recurses into plain objects and arrays, resolving bindings at any depth.',
    explains: (instance, report) => report !== undefined && holdsWrongValue(instance),
  },
  'Calls nested deeper than any message may be': {
    file: 'blueprints/modules/a2ui_core.blueprint.md', sentence: 'Per-message JSON nesting depth limit (>50, depth 0 per message), which also bounds call nesting',
    explains: (_, report) => report?.code === 'RECURSION_LIMIT_EXCEEDED',
  },
};

/** How often each reason was needed. */
const used = new Map<string, number>();
/** Whether the document takes the instance. A difference that no reason explains is a failure. */
function compare(instance: Fields): boolean {
  const [taken, report] = [isTakenByDocument(instance), reportOf(instance)];
  if (taken === (report === undefined)) return taken;
  const reason = Object.keys(REASONS).find(name => REASONS[name]!.explains(instance, report));
  if (reason === undefined) expect.fail(`${JSON.stringify(instance)}\n  the document ${taken ? 'takes' : 'refuses'} it, and the page ${report ? `does not: ${report.code} ${report.message}` : 'takes it'}`);
  used.set(reason, (used.get(reason) ?? 0) + 1);
  return taken;
}

const componentsIn = (messages: Fields[]): Fields[] => messages.flatMap(message => {
  const { components } = (message.createSurface ?? message.updateComponents ?? {}) as { components?: Fields[] };
  return Array.isArray(components) ? components : [];
});

const print = (line: string): void => void process.stdout.write(`${line}\n`);

it("every component in upstream's suites, in its examples and in our gallery gets one answer", () => {
  const gallery = (JSON.parse(readFileSync(resolve(__dirname, '../../gallery/gallery.json'), 'utf8')) as { entries: { messages: Fields[] }[] }).entries;
  const sources = {
    "upstream's suites": readMessages().map(({ message }) => message), "upstream's examples": readExamples().flatMap(({ messages }) => messages), 'the gallery': gallery.flatMap(({ messages }) => messages),
  };
  const taken = Object.entries(sources).map(([name, messages]) => {
    const components = componentsIn(messages);
    const taken = components.filter(compare).length;
    print(`Basic Catalog against upstream's document: ${components.length} components of ${name}, ${taken} taken`);
    return [components.length, taken] as const;
  });
  const [[suites, some], [examples, all], [ours, whole]] = taken as [readonly [number, number], readonly [number, number], readonly [number, number]];
  // Some of the suites' components are wrong on purpose, or belong to another catalog.
  expect([suites > 1_000, some > 1_000, some < suites, examples > 400, ours > 400]).toEqual(Array(5).fill(true));
  expect([all, whole]).toEqual([examples, ours]);
});

/** The same numbers for the same seed. */
function randomOf(seed: number): (below: number) => number {
  let state = seed;
  return below => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) % below; };
}

const DOCUMENT = readUpstreamJson('catalogs/basic/v1/catalog.json');
const COMMON = readUpstreamJson('specification/v1_0/json/common_types.json');
const NAMES = ['a', 'b2', '_c', 'größe'];

/** Makes instances from the schemas of the document. It follows the words that they use, and knows no component. `depth` is how deep calls may stand in calls, and without calls every setting is there. */
function maker(random: (below: number) => number, depth: number) {
  const pick = <T>(list: readonly T[]): T => list[random(list.length)]!;
  function make(schema: Fields, left: number, name = ''): unknown {
    const { $ref, type, properties, items, required, additionalProperties, minItems, minimum } = schema;
    if (typeof $ref === 'string') {
      const [file = '', pointer = ''] = $ref.split('#');
      if (pointer === '/$defs/FunctionCall') return makeCall(left - 1);
      return make(pointer.split('/').slice(1).reduce<Fields>((at, key) => at[key] as Fields, file.endsWith('common_types.json') || !(pointer.split('/')[2]! in (DOCUMENT.$defs as Fields)) ? COMMON : DOCUMENT), left, name);
    }
    if ('const' in schema) return schema.const;
    if (Array.isArray(schema.enum)) return pick(schema.enum);
    if (Array.isArray(schema.oneOf)) return make(pick((schema.oneOf as Fields[]).filter(({ $ref }) => left > 0 || $ref !== '#/$defs/FunctionCall')), left, name);
    if (Array.isArray(schema.allOf)) {
      const parts = (schema.allOf as Fields[]).filter(part => part.if === undefined).map(part => make(part, left, name));
      const isDated = parts.length < schema.allOf.length && typeof parts[0] === 'string';
      return isDated ? pick(['2026-01-31', '09:30:00Z', '2026-01-31T09:30:00+01:00']) : parts.every(isFields) ? Object.assign({}, ...parts) as unknown : parts[0];
    }
    if (type === 'string') return /^@?catalogId$/.test(name) ? basicCatalog.id : 'pattern' in schema ? pick(NAMES) : schema.format === 'uri' ? 'https://example.com/a' : pick(['', 'text', '/a/b', 'USD', '${/a}', '2026-01-31']);
    if (type === 'number' || type === 'integer') return Math.max(pick(type === 'integer' ? [0, 1, 7] : [0, 1, -2.5, 100]), Number(minimum ?? -Infinity));
    if (type === 'boolean') return random(2) === 0;
    if (type === 'array') return Array.from({ length: Number(minItems ?? 0) + random(3) }, () => (items === undefined ? pick(['a', 1, { b: null }]) : make(items as Fields, left, name)));
    if (schema.patternProperties !== undefined || type !== 'object') return type === 'object' ? { [pick(NAMES)]: pick(['x', [1], {}]) } : pick(['a', 1, true]);
    if (properties === undefined) return isFields(additionalProperties) ? Object.fromEntries(NAMES.slice(random(NAMES.length)).map(key => [key, make(additionalProperties, left, key)])) : { a: 1, '@@path': '/a' };
    return Object.fromEntries(Object.entries(properties as Record<string, Fields>).filter(([key]) => depth === 0 || (required as string[] | undefined)?.includes(key) || random(3) === 0).map(([key, property]) => [key, make(property, left, key)]));
  }
  const makeCall = (left: number): unknown => make(random(8) === 0 ? (COMMON.$defs as Record<string, Fields>).IndexSystemFunction! : pick(Object.values(DOCUMENT.functions as Record<string, Fields>)), left);
  return (name: string): Fields => {
    const { ComponentCommon } = COMMON.$defs as Record<string, Fields>;
    return { ...make(ComponentCommon!, depth) as Fields, ...make((DOCUMENT.components as Record<string, Fields>)[name]!, depth) as Fields };
  };
}

const COMPONENTS = Object.keys(DOCUMENT.components as Fields);
/** Everything that an instance is with one thing changed. ajv takes an own property named __proto__ for one it has already seen, where a schema is closed by unevaluatedProperties. */
const changesTo = (instance: Fields): Fields[] => [...breakages(instance)].filter((value): value is Fields => isFields(value) && !JSON.stringify(value).includes('"__proto__"'));

it('a component with all of its settings gets one answer, whole and with each fault that one of them can have', () => {
  const make = maker(randomOf(498), 0);
  let [compared, faulty] = [0, 0];
  for (const name of COMPONENTS) {
    const whole = make(name);
    expect(compare(whole), JSON.stringify(whole)).toBe(true);
    for (const changed of changesTo(whole)) {
      compared += 1;
      if (!compare(changed)) faulty += 1;
    }
  }
  print(`Basic Catalog against upstream's document: ${COMPONENTS.length} components with all settings, changed in ${compared} ways, ${faulty} of them a fault`);
  expect(faulty).toBeGreaterThan(5_000);
});

it('at least 5,000 random instances with one fault each get one answer, and so do the whole ones they are made of', () => {
  const random = randomOf(498);
  const make = maker(random, 2);
  const total = { whole: 0, faulty: 0, harmless: 0, again: 0 };
  while (total.faulty < 6_000) {
    const instance = make(COMPONENTS[total.whole % COMPONENTS.length]!);
    // The schemas say some things that the maker does not follow, such as which one of two settings must be there.
    if (!isTakenByDocument(instance)) { total.again += 1; continue; }
    total.whole += 1;
    compare(instance);
    const changed = changesTo(instance);
    for (let times = 0; times < 5; times += 1) total[compare(changed[random(changed.length)]!) ? 'harmless' : 'faulty'] += 1;
  }
  print(`Basic Catalog against upstream's document: ${total.whole} random components, ${total.faulty} with one fault, ${total.harmless} with a change that is none`);
  expect(total.again).toBeLessThan(total.whole / 10);
  expect(total.harmless).toBeGreaterThan(100);
});

it('every reason is needed, and its sentence stands in the standard', () => {
  print(`Basic Catalog against upstream's document: the differences\n${[...used].map(([reason, count]) => `  ${count} ${reason}`).join('\n')}`);
  expect([...used.keys()].sort()).toEqual(Object.keys(REASONS).sort());
  for (const { file, sentence } of Object.values(REASONS)) expect(readUpstream(file)).toContain(sentence);
});

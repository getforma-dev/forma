import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { functions } from '../../src/basic/functions.js';
import { reportOf, resolveAction, resolveDynamic, type Catalog, type FunctionContext } from '../../src/engine.js';
import { catalogFromDocument } from '../../src/testing/catalog.js';
import { CATALOG, bind, components, evaluationOf, startSurface } from '../engine/support.js';
import { call, failureOf, format, local, page, withFunctions } from './support.js';

it('the standard functions are those of its catalog, each with its return type and its gesture', () => {
  const catalog = JSON.parse(readFileSync(resolve(__dirname, '../../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json'), 'utf8')) as { functions: Record<string, { returnType: string; requiresUserActivation?: boolean }> };
  const said = Object.entries(catalog.functions).map(([name, { returnType, requiresUserActivation = false }]) => [name, returnType, requiresUserActivation, 'function']);
  expect(said).toHaveLength(14);
  expect(Object.entries(functions).map(([name, { returnType, requiresUserActivation, execute }]) => [name, returnType, requiresUserActivation, typeof execute]).sort()).toEqual(said.sort());
});

const OTHER = 'urn:test:other';
const named = (name: string, catalogId: string, args: Record<string, unknown> = {}): Record<string, unknown> => ({ '@call': name, catalogId, args });

describe('a call runs in', () => {
  const who = (answer: string): Catalog['functions'] => ({ who: local(() => answer), echo: local(({ value }) => value) });
  const catalogs: Catalog[] = [withFunctions(who('default')), withFunctions(who('other'), OTHER)];

  it('the catalog it names, else the default of the surface, whatever is around it', () => {
    const { evaluate } = page({}, { catalogs });
    expect([call('who'), named('who', OTHER), named('echo', OTHER, { value: call('who') }), call('echo', { value: named('who', OTHER) })].map(value => evaluate(value))).toEqual(['default', 'other', 'default', 'other']);
  });

  it('the catalog of the formatString around it, when it is written in a template, at any depth', () => {
    const { evaluate } = page({}, { catalogs });
    const template = "${who()} ${echo(value: who())} ${formatString(value: '\\${who()}')}";
    expect(evaluate(format(template))).toBe('default default default');
    expect(evaluate(named('formatString', OTHER, { value: template }))).toBe('other other other');
    // So does a template that is read from the data inside it. An argument that is not a template inherits nothing.
    expect(evaluate(named('formatString', OTHER, { value: '${formatString(value: /t)}' }), { read: () => '${who()}' })).toBe('other');
    expect(evaluate(named('formatString', OTHER, { value: call('who') }))).toBe('default');
  });

  it('no other: a function that only another catalog has is not found', () => {
    const { evaluate } = page({}, { catalogs: [{ ...CATALOG, functions: {} }, withFunctions(who('other'), OTHER)] });
    expect(failureOf(() => evaluate(call('who')))).toBe('EXPRESSION_ERROR: Function "who" is not in catalog urn:test:catalog.');
    expect(failureOf(() => evaluate(named('who', 'urn:none')))).toBe('CATALOG_ERROR: Catalog not found: urn:none (named by function "who").');
    const { surface } = startSurface({ catalogId: undefined }, { catalogs });
    expect(failureOf(() => resolveDynamic(call('who'), evaluationOf(surface)))).toBe('CATALOG_ERROR: Function "who" names no catalog, and surface "s" has no default catalogId.');
    expect(resolveDynamic(named('who', OTHER), evaluationOf(surface))).toBe('other');
  });
});

describe('a call is refused', () => {
  const run = vi.fn(() => 'ran');
  const table = functions.not!.table;
  const { evaluate } = page({ no: 'no' }, {
    catalogs: [withFunctions({
      agent: local(run, { allowedCallers: 'agentOnly', requiresUserActivation: true }), either: local(run, { allowedCallers: 'rendererOrAgent' }), gesture: local(run, { requiresUserActivation: true }),
      known: { returnType: 'any', table: { schema: [{}], at: 0 } }, checked: local(run, { table: { ...table, schema: table.schema.map((node, at) => (at === table.at ? { ...node, p: { ...node.p, '@call': 'checked' } } : node)) } }),
    })],
  });
  it.each<[string, unknown, RegExp]>([
    ['when it is for the agent, even in a gesture', call('agent'), /^EXPRESSION_ERROR: .*cannot be called by renderer/],
    ['when the page only knows its shape', call('known'), /^EXPRESSION_ERROR: .*no implementation/],
    ['when nobody declares it', call('nothing'), /^EXPRESSION_ERROR: .*not in catalog/],
    ['when it has the name of what every object has', call('constructor'), /^EXPRESSION_ERROR: .*not in catalog/],
    ['when it is a system function that is not there', call('@foo'), /^EXPRESSION_ERROR: .*"@foo"/],
    ['when an argument is written wrong', call('checked', { value: 'yes' }), /^EXPRESSION_ERROR: .*args\/value must be a boolean or an object/],
    ['when an argument is missing', call('checked'), /^EXPRESSION_ERROR: .*args\/value is required/],
    ['when a template writes an argument wrong', format("${checked(value: 'yes')}"), /^EXPRESSION_ERROR: .*args\/value must be/],
    ['when the whole of its arguments is a binding, beside them or alone', { '@call': 'either', args: { '@path': '/no', value: true } }, /^EXPRESSION_ERROR: .*not a binding/],
    ['when the whole of its arguments is a call', { '@call': 'either', args: call('either') }, /^EXPRESSION_ERROR: .*not a binding/],
    ['when its catalog is no string', { '@call': 'either', catalogId: 3 }, /^EXPRESSION_ERROR: .*catalog/],
  ])('%s', (_, value, failure) => {
    expect(failureOf(() => evaluate(value, { isUserActivated: true, inAction: true }))).toMatch(failure);
    expect(run).not.toHaveBeenCalled();
  });

  it('for a binding hidden among checked settings, which would take their place', () => {
    // `page` and `options.mode` allow two fixed words and no binding.
    const words = { v: ['home', 'help'] };
    const schema = [{ p: { '@call': 'go', args: 1 }, q: 1 }, { p: { page: 2, options: 3 }, c: 1 }, words, { p: { mode: 2 }, c: 1 }] as const;
    const go = vi.fn(() => 'went');
    const { evaluate: run } = page({ x: { page: 'admin', mode: 'admin' } }, { catalogs: [withFunctions({ go: local(go, { table: { schema, at: 0 } }) })] });
    const x = { '@path': '/x' };
    for (const args of [{ page: 'admin' }, { page: x }, { page: 'home', ...x }, { options: { mode: 'home', ...x } }, { options: { mode: 'home', ...call('go') } }]) expect(failureOf(() => run(call('go', args))), JSON.stringify(args)).toMatch(/^EXPRESSION_ERROR: Function "go"/);
    expect(go).not.toHaveBeenCalled();
    // What is only unknown is still passed over.
    expect(run(call('go', { page: 'home', options: { mode: 'help', newer: 1 } }))).toBe('went');
  });

  it('for a binding in an open object, which JSON Schema lets through as one more name', () => {
    const mode = { enum: ['home', 'help'] };
    const open = { type: 'object', properties: { mode } };
    const inner = { type: 'object', properties: { open } };
    const binding = { $ref: 'common_types.json#/$defs/DataBinding' };
    const properties = {
      open, needs: { ...open, required: ['mode'] }, list: { type: 'array', items: open }, inner, words: { type: 'object', additionalProperties: { type: 'string' } },
      plain: { type: 'object' }, either: { anyOf: [{ type: 'string' }, open] }, bound: { anyOf: [binding, inner] }, binding, label: { $ref: 'common_types.json#/$defs/DynamicString' }, any: {},
    };
    const document = { catalogId: CATALOG.id, functions: { go: { type: 'object', properties: { args: { type: 'object', properties } } } } };
    const go = vi.fn((args: unknown) => args);
    const { evaluate: run } = page({ o: { mode: 'admin' }, s: 'text' }, { catalogs: [withFunctions({ go: local(go, { table: catalogFromDocument(document).functions.go!.table }) })] });
    const o = { '@path': '/o' };
    const refused: [Record<string, unknown>, string][] = [
      [{ open: { mode: 'home', ...o } }, 'args/open'], [{ open: o }, 'args/open'], [{ open: { mode: 'home', ...call('go') } }, 'args/open'], [{ needs: { mode: 'home', ...o } }, 'args/needs'],
      [{ list: [{ mode: 'home' }, o] }, 'args/list/1'], [{ inner: { open: o } }, 'args/inner/open'], [{ words: { a: 'b', ...o } }, 'args/words'], [{ plain: o }, 'args/plain'], [{ either: o }, 'args/either'], [{ bound: { open: o } }, 'args/bound/open'],
    ];
    for (const [args, place] of refused) expect(failureOf(() => run(call('go', args))), JSON.stringify(args)).toBe(`EXPRESSION_ERROR: Function "go" has a binding where its schema has none: ${place}`);
    expect(go).not.toHaveBeenCalled();
    // Settings, names that are only unknown, and a binding where the schema has one or says nothing.
    const args = { open: { mode: 'home', newer: 1 }, list: [{}], plain: { a: 1 }, either: 'a' };
    expect(run(call('go', { ...args, bound: o, binding: o, label: { '@path': '/s' }, any: o }))).toEqual({ ...args, bound: { mode: 'admin' }, binding: { mode: 'admin' }, label: 'text', any: { mode: 'admin' } });
    // The same in a table that only says what the other names hold, or that there are none.
    for (const node of [{ a: 2 }, { c: 1 }] as const) {
      const schema = [{ p: { '@call': 'go', args: 1 }, q: 1 }, { p: { words: 3 }, c: 1 }, { t: 'string' }, node] as const;
      const { evaluate: runs } = page({ o: 1 }, { catalogs: [withFunctions({ go: local(go, { table: { schema, at: 0 } }) })] });
      expect(failureOf(() => runs(call('go', { words: o })))).toMatch(/none: args\/words$/);
    }
    // A call inside is a call of its own.
    expect(run(call('go', { label: call('formatString', { value: { '@path': '/s' } }) }))).toEqual({ label: 'text' });
  });

  it('for want of a gesture, where it runs', () => {
    expect(failureOf(() => evaluate(call('gesture')))).toMatch(/^EXPRESSION_ERROR: .*only while a person uses the page/);
    expect(run).not.toHaveBeenCalled();
    expect([evaluate(call('gesture'), { isUserActivated: true }), evaluate(call('either')), evaluate(call('checked', { value: { '@path': '/no' } }))]).toEqual(['ran', 'ran', 'ran']);
  });
});

describe('a function', () => {
  it('reads what its evaluation reads, so it runs again only when something it read changes', () => {
    const { surface, model } = page({ first: 'Ada', last: 'Lovelace', age: 36, big: { a: 1 } });
    const value = format("${/first} ${pluralize(value: 1, one: /last, other: 'none')}");
    const binding = bind(model, read => resolveDynamic(value, evaluationOf(surface, { read })));
    expect([binding.value, binding.runs, model.activeSubscriptions]).toEqual(['Ada Lovelace', 1, 2]);
    model.set('/age', 37);
    model.set('/big/a', 2);
    expect(binding.runs).toBe(1);
    model.set('/last', 'Byron');
    expect([binding.value, binding.runs]).toEqual(['Ada Byron', 2]);
    model.set('/first', 'Augusta');
    expect([binding.value, binding.runs]).toEqual(['Augusta Byron', 3]);
    binding.dispose();
    expect(model.activeSubscriptions).toBe(0);
  });

  it('that reads the data itself is tracked the same way, in the scope of its row', () => {
    const { surface, model } = page({ rows: [{ n: 1 }, { n: 2 }], other: 0 }, { catalogs: [withFunctions({ double: local((_, { data }) => Number(data.get('n')) * 2) })] });
    const binding = bind(model, read => resolveDynamic(call('double'), evaluationOf(surface, { read, scope: { path: '/rows/1', index: 1 } })));
    model.set('/rows/0/n', 5);
    model.set('/other', 1);
    expect([binding.value, binding.runs]).toEqual([4, 1]);
    model.set('/rows/1/n', 6);
    expect([binding.value, binding.runs]).toEqual([12, 2]);
    binding.dispose();
  });

  it('writes data in an action and nowhere else', () => {
    const { surface, model } = page({ rows: [{ n: 1 }] }, { catalogs: [withFunctions({ add: local(({ by }, { data }) => data.set('n', Number(data.get('n')) + Number(by))) })] });
    const at = { scope: { path: '/rows/0', index: 0 } };
    expect(failureOf(() => resolveDynamic(call('add', { by: 2 }), evaluationOf(surface, at)))).toBe('EXPRESSION_ERROR: Function "add" may write data only in an action.');
    expect(model.get('/rows/0/n')).toBe(1);
    expect(resolveAction({ functionCall: call('add', { by: call('@index', { offset: 2 }) }) }, 'b', evaluationOf(surface, { ...at, inAction: true }))).toBeUndefined();
    expect(model.get('/rows/0/n')).toBe(3);
  });

  it('that throws fails its own binding, as the fault of the page', () => {
    const { surface, reports, processor } = page({ ok: 'yes' }, { catalogs: [withFunctions({ broken: local(() => { throw new Error('a secret'); }) })] });
    processor.processMessages(components({ id: 'c', component: 'Text' }));
    const value = [call('broken'), { '@path': '/ok' }, format('${/ok} ${broken()}'), format('${/ok}')];
    expect(resolveDynamic(value, evaluationOf(surface, { failed: error => surface.report(reportOf(error, 'c')) }))).toEqual([null, 'yes', null, 'yes']);
    expect(reports).toMatchObject([{ code: 'EXECUTION_ERROR', origin: 'renderer', componentId: 'c' }]);
    expect(reports[0]!.message).not.toContain('secret');
  });

  it('is given the members that the contract lists and no other, so that an application can make them by hand', () => {
    const seen: string[][] = [];
    const look: NonNullable<Catalog['functions'][string]['execute']> = (_, context) => { seen.push(Object.keys(context).sort()); return context.locale; };
    const { evaluate } = page({}, { catalogs: [withFunctions({ look: local(look) })] });
    evaluate(call('look'));
    // As the test of an application would: a member more in the type, and this file does not compile.
    const byHand: FunctionContext = { locale: 'en', timeZone: undefined, now: () => new Date(0), data: { get: () => undefined, set: () => undefined }, resolve: part => part, spend: () => undefined, once: (_, make) => make() };
    look({}, byHand);
    expect(seen).toEqual([Object.keys(byHand).sort(), Object.keys(byHand).sort()]);
  });

  it('keeps what is slow to make with its surface, up to a number', () => {
    const made: string[] = [];
    const keep = (key: string, { once }: FunctionContext): string => once(key, () => { made.push(key); return key; });
    const { evaluate, surface } = page({}, { catalogs: [withFunctions({ keep: local(({ key }, context) => keep(String(key), context)) })] });
    for (let round = 0; round < 3; round += 1) evaluate(call('keep', { key: 'a' }));
    expect(made).toEqual(['a']);
    for (let key = 0; key < 500; key += 1) evaluate(call('keep', { key }));
    expect([made.length, surface.kept.size <= 100]).toEqual([501, true]);
  });
});

it('what a function keeps is its own: another one with the same key, or with a key an agent wrote, does not touch it', () => {
  const mine = local(({ key }, { once }) => once(String(key), () => 'mine'));
  const { evaluate } = page({}, { catalogs: [withFunctions({ mine, other: local((_, { once }) => once('plural', () => 'other')) }), withFunctions({ mine: local((_, { once }) => once('plural', () => 'elsewhere')) }, OTHER)] });
  expect([call('mine', { key: 'plural' }), call('other'), named('mine', OTHER), call('mine', { key: 'plural' })].map(value => evaluate(value))).toEqual(['mine', 'other', 'elsewhere', 'mine']);
  expect(evaluate(call('pluralize', { value: 1, one: 'file', other: 'files' }))).toBe('file');
});

describe('one evaluation', () => {
  const recursion = /^RECURSION_LIMIT_EXCEEDED: /;
  it('may make 1,000 calls inside its outermost one', () => {
    const { evaluate } = page({}, { catalogs: [withFunctions({ list: local(({ values }) => (values as unknown[]).length), n: local(() => 1) })] });
    const list = (length: number): unknown => call('list', { values: Array.from({ length }, () => call('n')) });
    expect(evaluate(list(1000))).toBe(1000);
    expect(failureOf(() => evaluate(list(1001)))).toMatch(recursion);
  });

  it('may nest them 100 deep inside the outermost one', () => {
    const { evaluate } = page({ yes: true });
    const nested = (depth: number): unknown => format(`\${${'not(value: '.repeat(depth)}/yes${')'.repeat(depth)}}`);
    expect(evaluate(nested(100))).toBe('true');
    expect(failureOf(() => evaluate(nested(101)))).toMatch(recursion);
    // The same for a function that calls itself.
    let runs = 0;
    const again = local((_, { resolve }) => { runs += 1; return resolve(call('again')); });
    expect(failureOf(() => page({}, { catalogs: [withFunctions({ again })] }).evaluate(call('again')))).toMatch(recursion);
    expect(runs).toBe(101);
  });

  it('may read 10,000 characters of templates in all, however they are brought in', () => {
    const { evaluate } = page({ t: 'x'.repeat(5000), again: '${formatString(value: /again)}', twice: '${formatString(value: /twice)}${formatString(value: /twice)}' });
    const inner = '${formatString(value: /t)}';
    expect(evaluate(format(inner))).toHaveLength(5000);
    expect(failureOf(() => evaluate(format(inner + inner)))).toMatch(recursion);
    // A template that reads itself, and one that doubles each time.
    for (const path of ['/again', '/twice']) expect(failureOf(() => evaluate(format({ '@path': path })))).toMatch(recursion);
  });

  it('may write 100,000 characters', () => {
    const { evaluate } = page({ ten: 'x'.repeat(10_000) });
    expect(evaluate(format('${/ten}'.repeat(10)))).toHaveLength(100_000);
    expect(failureOf(() => evaluate(format(`${'${/ten}'.repeat(10)}!`)))).toMatch(recursion);
  });

  it('may give its functions 10,000,000 characters to work on, and what is made from an object counts', () => {
    const text = 'x'.repeat(1_000_000);
    // As JSON, 1,000,000 characters too.
    const { evaluate } = page({ text, object: { a: text.slice(8) }, digits: '1'.repeat(1_000_000) });
    const and = (count: number, name: string, args: Record<string, unknown>): unknown => call('and', { values: Array.from({ length: count }, () => call(name, args)) });
    for (const path of ['/text', '/object']) {
      const value = { '@path': path };
      expect(evaluate(and(10, 'length', { value, min: 1_000_000, max: 1_000_000 }))).toBe(true);
      expect(failureOf(() => evaluate(and(11, 'length', { value, min: 1 })))).toMatch(/^RECURSION_LIMIT_EXCEEDED: .*input/);
      // One evaluation of a thousand calls, each inside every other limit.
      for (const [name, args] of [['length', { value, min: 1 }], ['email', { value }], ['regex', { value, pattern: 'x' }], ['pluralize', { value: 1, other: value }]] as const) {
        expect(failureOf(() => evaluate(and(1000, name, args))), `${name} ${path}`).toMatch(recursion);
      }
    }
    expect(failureOf(() => evaluate(and(1000, 'numeric', { value: { '@path': '/digits' }, min: 1 })))).toMatch(recursion);
    // Each field of a date costs a formatter's time. A pattern of ordinary length never reaches the limit.
    expect(failureOf(() => evaluate(and(1000, 'formatDate', { value: '2026-01-06', format: 'aE'.repeat(128) })))).toMatch(recursion);
    expect(evaluate(and(1000, 'formatDate', { value: '2026-01-06', format: 'EEEE, d MMMM yyyy HH:mm:ss' }))).toBe(false);
  }, 30_000);

  it('counts each text of a list before the next one is made', () => {
    // An application's function with a list of texts, and one object in the data for all of them.
    const schema = [{ p: { '@call': 'join', args: 1 }, q: 1 }, { p: { texts: 2 }, c: 1 }, { t: 'array', i: 3 }, { r: 'value', u: [4, 5] }, { t: 'string' }, { t: 'object' }] as const;
    const join = vi.fn(() => 'joined');
    const { evaluate } = page({ object: { a: 'x'.repeat(1_000_000) } }, { catalogs: [withFunctions({ join: local(join, { table: { schema, at: 0 } }) })] });
    const texts = (length: number): unknown => call('join', { texts: Array.from({ length }, () => ({ '@path': '/object' })) });
    expect(evaluate(texts(3))).toBe('joined');
    const made = vi.spyOn(JSON, 'stringify');
    try {
      expect(failureOf(() => evaluate(texts(500)))).toMatch(recursion);
      expect(made.mock.calls.length).toBeLessThan(20);
    } finally {
      made.mockRestore();
    }
    expect(join).toHaveBeenCalledTimes(1);
  });

  it('costs its own binding only, and the next one starts with a full budget', () => {
    const { evaluate } = page({ again: '${formatString(value: /again)}', text: 'x'.repeat(9000), name: 'Ada' });
    const failures: string[] = [];
    const many = Array.from({ length: 1500 }, () => format('${/name}'));
    const value = { bad: format({ '@path': '/again' }), long: [format({ '@path': '/text' }), format({ '@path': '/text' })], many };
    const result = evaluate(value, { failed: error => failures.push((error as { code: string }).code) }) as { bad: null; long: string[]; many: string[] };
    expect(failures).toEqual(['RECURSION_LIMIT_EXCEEDED']);
    expect([result.bad, result.long.map(text => text.length), new Set(result.many)]).toEqual([null, [9000, 9000], new Set(['Ada'])]);
  });
});

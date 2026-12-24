// What a view is given for what an agent sent: DEFINITION.md section 7, row by row. The catalog is declared and
// generated like an application's (tests/fixtures/controls), and only its views are these.
import { createEffect, h } from '@getforma/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createCatalog, MessageProcessor, mountSurface, type A2uiReport, type CatalogParts, type ComponentImplementation, type MountOptions, type ComponentParts } from '../../src/index.js';
import type { RenderContext } from '../../src/renderer/types.js';
import { kindsOf } from '../../src/renderer/values.js';
import { parts } from '../fixtures/controls/generated/page.js';
import type { EntryProps, PhotoProps, SheetProps } from '../fixtures/controls/generated/types.js';
import { optionsFor } from './options.js';

type Settings = Readonly<Record<string, unknown>>;
afterEach(() => document.body.replaceChildren());

/** One component of the controls, drawn by a view that hands its props out. */
function drawn<P>(name: string, settings: Settings, dataModel: Settings = {}, options?: MountOptions, change: object = {}) {
  let props: P | undefined;
  const draw = (given: P): unknown => { props = given; return h('div', null); };
  const components = { ...parts.components, [name]: { ...parts.components[name] as ComponentParts<never>, ...change, draw } as ComponentParts<never> };
  const catalog = createCatalog({ ...parts, components } as CatalogParts);
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
  const reports: A2uiReport[] = [];
  processor.onReport(report => reports.push(report));
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog.id, dataModel, components: [{ id: 'root', component: name, ...settings }] } });
  const surface = processor.surface('s');
  if (surface === undefined) throw new Error(JSON.stringify(reports));
  const view = mountSurface(surface, document.body, options);
  return {
    props: props as P, view, processor, reports, surface,
    set: (path: string, value: unknown) => processor.processMessages({ version: '1.0', updateDataModel: { surfaceId: 's', path, value } }),
    send: (more: Settings) => processor.processMessages({ version: '1.0', updateComponents: { surfaceId: 's', components: [{ id: 'root', component: name, ...more }] } }),
    warnings: async () => { await null; return reports.map(({ code, level, path, message }) => `${level} ${code} ${path} ${message}`); },
  };
}
const at = (path: string): object => ({ '@path': path });
const sheet = (settings: Settings, dataModel?: Settings) => drawn<SheetProps>('Sheet', { title: 'T', ...settings }, dataModel);
/** How often an effect that reads this runs, without its first time. */
function runs(read: () => unknown): () => number {
  let count = -1;
  createEffect(() => { read(); count += 1; });
  return () => count;
}

describe('one value', () => {
  it('a text whose binding gives nothing is absent, and any other value is the text of it', () => {
    const { props, set } = sheet({ title: at('/v') });
    expect(props.title).toBeUndefined();
    for (const [value, text] of [['a', 'a'], ['', ''], [4, '4'], [false, 'false'], [{ a: [1] }, '{"a":[1]}'], [null, undefined]] as const) {
      set('/v', value);
      expect(props.title, JSON.stringify(value)).toBe(text);
    }
  });

  it.each([
    [3, 3, 3], [-1.5, -1.5, undefined], ['12', 12, 12], [' 1.5e2 ', 150, 150], ['+.5', 0.5, undefined], ['3.0', 3, 3], ['', undefined, undefined], ['0x10', undefined, undefined], ['12 pieces', undefined, undefined],
    ['1e999', undefined, undefined], ['Infinity', undefined, undefined], [true, undefined, undefined], [[1], undefined, undefined], [{ valid: true }, undefined, undefined], [null, undefined, undefined],
  ])('%j is the number %s, and the whole number %s', (value, number, whole) => {
    const { props } = sheet({ price: at('/v'), count: at('/v') }, { v: value });
    expect([props.price, props.count]).toEqual([number, whole]);
  });

  it('a word is one of the declared ones or absent, and a default stands in only where the agent left it out', () => {
    const { props, set, send } = sheet({ size: at('/v') }, { v: 'huge' });
    expect([props.size, props.tone, props.open]).toEqual([undefined, 'plain', true]);
    set('/v', 'large');
    expect(props.size).toBe('large');
    set('/v', ['large']);
    expect(props.size).toBeUndefined();
    send({ title: 'T', tone: 'bad', open: false });
    expect([props.tone, props.open, props.size]).toEqual(['bad', false, undefined]);
    send({ title: 'T' });
    expect([props.tone, props.open]).toEqual(['plain', true]);
  });

  it('a choice of one word is there when it was sent, as a setting and in a row, and has its default', () => {
    const { props, set, send } = sheet({ kind: 'order', lines: at('/v') }, { v: [{ id: 'a', amount: 1, seal: 'sealed' }, { id: 'b', amount: 1, seal: 'open' }] });
    expect([props.kind, props.unit, props.lines.map(({ seal }) => seal)]).toEqual(['order', 'kg', ['sealed', undefined]]);
    set('/v/1/seal', 'sealed');
    expect(props.lines[1]!.seal).toBe('sealed');
    send({ title: 'T' });
    expect([props.kind, props.unit]).toEqual([undefined, 'kg']);
  });

  it('a boolean is there without being sent', () => {
    const { props, set } = sheet({ paid: at('/v') });
    expect(props.paid).toBe(false);
    set('/v', 'TRUE');
    expect(props.paid).toBe(true);
    set('/v', { valid: false });
    expect(props.paid).toBe(false);
  });

  it('an address is there only when the page allows it, bound or not and in a row', () => {
    const others = [{ id: 'a', source: 'a.png' }, { id: 'b', source: 'https://evil.example/b.png' }, { id: 'c', source: 'javascript:alert(1)' }];
    const { props, set } = drawn<PhotoProps>('Photo', { source: at('/v'), others }, { v: 'https://media.example/x.png' });
    expect([props.source, props.others.map(({ source }) => source)]).toEqual([undefined, ['a.png', undefined, undefined]]);
    set('/v', '/x.png?a=1');
    expect(props.source).toBe('/x.png?a=1');
    const wider = drawn<PhotoProps>('Photo', { source: 'https://media.example/x.png', others }, {}, { mediaOrigins: ['https://media.example'] });
    expect([wider.props.source, wider.props.others.map(({ source }) => source)]).toEqual(['https://media.example/x.png', [undefined, undefined, undefined]]);
  });

  it('`domId` is there always, and another one in another drawing', () => {
    expect([sheet({}).props.domId, drawn<SheetProps>('Sheet', { title: 'T' }, {}, { idPrefix: 'other' }).props.domId]).toEqual(['a2ui-s::root:', 'other::root:']);
  });
});

describe('lists and objects', () => {
  it('a list of plain values holds each in its type, and is the same list while it holds the same', () => {
    const { props, set } = sheet({ tags: at('/v') }, { v: ['a', 2, null, { b: 1 }, true] });
    const list = props.tags;
    expect(list).toEqual(['a', '2', '{"b":1}', 'true']);
    const count = runs(() => props.tags);
    set('/v', ['a', '2', { b: 1 }, 'true']);
    expect([props.tags === list, count()]).toEqual([true, 0]);
    set('/v/0', 'z');
    expect([props.tags, count()]).toEqual([['z', '2', '{"b":1}', 'true'], 1]);
    expect(list[0], 'a view keeps what it was given').toBe('a');
  });

  it('what is no list has no items and no rows, and stays the same nothing', () => {
    const { props, set } = sheet({ tags: at('/v'), lines: at('/v') });
    const [tags, lines] = [props.tags, props.lines];
    expect([tags, lines]).toEqual([[], []]);
    const count = runs(() => [props.tags, props.lines]);
    for (const value of ['a', 4, { 0: 'a', length: 1 }, [], null]) set('/v', value);
    expect([props.tags === tags, props.lines === lines, count()]).toEqual([true, true, 0]);
    expect(() => (tags as string[]).push('x'), 'one view cannot put something into the nothing of another').toThrow(TypeError);
  });

  it('an object is always there, each of its fields wakes its own readers, and data that changes in place is seen', () => {
    const { props, set } = sheet({ buyer: at('/v') });
    const { buyer } = props;
    expect([buyer.name, buyer.age]).toEqual([undefined, undefined]);
    const [names, ages, whole] = [runs(() => buyer.name), runs(() => buyer.age), runs(() => props.buyer)];
    set('/v', { name: 'Ada', age: '36' });
    expect([buyer.name, buyer.age, props.buyer === buyer]).toEqual(['Ada', 36, true]);
    set('/v/age', 37);
    expect([buyer.age, names(), ages(), whole()]).toEqual([37, 1, 2, 0]);
    set('/v', 'nobody');
    expect([buyer.name, buyer.age]).toEqual([undefined, undefined]);
  });

  it('a field of an object that is the same with and without the object wakes nobody when that comes or goes', () => {
    const { props, set } = sheet({ lines: at('/v') }, { v: [{ id: 'a', amount: 1 }] });
    const { by } = props.lines[0]!;
    const count = runs(() => by.tone);
    set('/v/0/by', { name: 'Bo' });
    set('/v/0/by', { tone: 'good' });
    set('/v/0/by', null);
    expect([by.tone, count()]).toEqual(['good', 0]);
    set('/v/0/by', { tone: 'bad' });
    expect([by.tone, count()]).toEqual(['bad', 1]);
  });

  it('a row has what is declared of it: text of another type, defaults, an object, a list and rows of its own', () => {
    const line = { id: 7, text: 5, amount: '2', by: { name: 'Bo' }, marks: [1, '2', 'x'], steps: [{ text: 'cut' }, 'no row', { text: 4 }], more: 'not declared' };
    const { props, set } = sheet({ lines: at('/v') }, { v: [line, { id: 'b', amount: 'none', tone: 'loud' }] });
    const plain = (): unknown => JSON.parse(JSON.stringify(props.lines));
    expect(plain()).toEqual([
      { id: '7', text: '5', amount: 2, tone: 'plain', sent: false, by: { name: 'Bo', tone: 'good' }, marks: [1, 2], steps: [{ text: 'cut' }, { text: '4' }] },
      { id: 'b', tone: 'plain', sent: false, by: { tone: 'good' }, marks: [], steps: [] },
    ]);
    const [first, second] = props.lines;
    expect(first!.steps.map(({ key }) => key)).toEqual(['0', '2']);
    const steps = first!.steps;
    const count = [runs(() => props.lines), runs(() => first!.steps), runs(() => steps[0]!.text), runs(() => second!.by.name), runs(() => first!.marks)];
    set('/v/0/steps/0/text', 'sew');
    expect([steps[0]!.text, count.map(each => each())]).toEqual(['sew', [0, 0, 1, 0, 0]]);
    set('/v/1/by', { name: 'Cy', tone: 'bad' });
    expect([second!.by.name, second!.by.tone, count.map(each => each())]).toEqual(['Cy', 'bad', [0, 0, 1, 1, 0]]);
  });

  it('a row is left out when it is no object, has no key or repeats one, and keeps its view when the others move', () => {
    const row = (id: unknown, amount = 0): object => ({ id, amount });
    const { props, set } = sheet({ lines: at('/v') }, { v: [row('a', 1), null, 'text', row(null), row('b', 2), row('a', 3)] });
    const [a, b] = props.lines;
    expect(props.lines.map(({ id, amount }) => [id, amount])).toEqual([['a', 1], ['b', 2]]);
    set('/v', [row('c'), row('b', 20), row('a', 10)]);
    expect([props.lines.map(({ id }) => id), props.lines[2] === a, props.lines[1] === b, a!.amount]).toEqual([['c', 'b', 'a'], true, true, 10]);
    set('/v', [row('b', 21)]);
    expect([props.lines.length, a!.amount, b!.amount]).toEqual([1, 10, 21]);
    set('/v', [row('a', 11)]);
    expect([props.lines[0]!.amount, props.lines[0] === a]).toEqual([11, false]);
  });

  it('a list of objects without an entry in `keys` is refused when the catalog is made', () => {
    const incomplete = { ...parts.components.Sheet as ComponentParts<never>, keys: { 'lines.steps': '@index' } };
    expect(() => createCatalog({ ...parts, components: { Sheet: incomplete } })).toThrow('The rows of "lines" have no key.');
  });
});

it('every entry of a list counts against what a surface may draw, also a number and a row without a text', () => {
  const Sheet = parts.components.Sheet as ComponentParts<never>;
  const kind = kindsOf(parts.schema, Sheet, [])(parts.schema[Sheet.at]!.p!.lines as number, 'lines');
  let characters = 0;
  const reading = { context: {} as RenderContext, count: (more: number): void => { characters += more; } };
  kind.fit([{ id: 'ab', amount: 1, marks: Array.from({ length: 1_000 }, () => 1), steps: Array.from({ length: 100 }, () => ({})) }], reading);
  expect(characters).toBe(1 + 'ab'.length + 1_000 + 100);
});

describe('what is worked out', () => {
  it('a rule follows what it reads, for the component and for each row, and wakes only who shows something else', () => {
    const { props, set } = sheet({ lines: at('/lines'), tags: at('/tags') }, { tags: ['b'], lines: [{ id: 'a', amount: 1, tone: 'bad' }, { id: 'b', amount: 2 }, { id: 'c', amount: 3 }] });
    const read = (): unknown => props.lines.map(({ tagged, shade }) => [tagged, shade]);
    expect(read()).toEqual([[false, 2], [true, 0], [false, 0]]);
    const count = props.lines.map(line => runs(() => line.tagged));
    set('/tags', ['c', 'b']);
    expect([read(), count.map(each => each())]).toEqual([[[false, 2], [true, 0], [true, 0]], [0, 0, 1]]);
    set('/lines/0/tone', 'good');
    expect(read()).toEqual([[false, 1], [true, 0], [true, 0]]);
  });

  it('a function of the view file works in the page, and a rule may read the state', () => {
    const { props, set } = drawn<EntryProps>('Entry', { label: 'L', value: at('/v'), secret: true }, { v: 'four' });
    expect([props.type, props.length]).toEqual(['password', 4]);
    set('/v', 'fours');
    expect(props.length).toBe(5);
    const long = sheet({ lines: at('/v') }, { v: [{ id: 'a', amount: 1, text: 'x'.repeat(81) }, { id: 'b', amount: 1 }] });
    expect(long.props.lines.map(line => line.long)).toEqual([true, false]);
  });
});

describe('a function of the view file that throws', () => {
  const change = { later: { 'lines.long': (_: SheetProps, line: SheetProps['lines'][number]) => line.text!.toUpperCase() === 'LONG' } };
  const said = 'warning DATA_ERROR /lines/long Component "root": "lines.long" could not be worked out, and has its first value.';

  it('gives its first value, is reported with what it threw, and is asked again when the data is mended', async () => {
    const { props, set, warnings, reports } = drawn<SheetProps>('Sheet', { title: 'T', lines: at('/v') }, { v: [{ id: 'a', amount: 1, text: 'long' }, { id: 'b', amount: 2 }] }, undefined, change);
    const now = (): unknown => props.lines.map(({ id, long }) => [id, long]);
    expect(now()).toEqual([['a', true], ['b', false]]);
    expect(await warnings()).toEqual([said]);
    expect(reports[0]!.detail).toBeInstanceOf(TypeError);
    set('/v/1/text', 'Long');
    expect(now()).toEqual([['a', true], ['b', true]]);
  });

  it('a row that comes with it is drawn, and so is what the agent mends', async () => {
    const Sheet = { ...parts.components.Sheet as ComponentParts<never>, ...change };
    const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [createCatalog({ ...parts, components: { Sheet } })], ...optionsFor('permissive') });
    const set = (path: string, value: unknown): void => processor.processMessages({ version: '1.0', updateDataModel: { surfaceId: 's', path, value } });
    processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: parts.id, dataModel: { v: [{ id: 'a', amount: 1, text: 'a' }] }, components: [{ id: 'root', component: 'Sheet', title: 'T', lines: at('/v') }] } });
    mountSurface(processor.surface('s')!, document.body);
    const shown = (): unknown => [...document.querySelectorAll<HTMLElement>('ol > li')].map(row => [row.querySelector('span')!.textContent, row.hidden]);
    set('/v/1', { id: 'b', amount: 2 });
    expect(shown()).toEqual([['1', false], ['2', false]]);
    set('/v/1/text', 'long');
    expect(shown()).toEqual([['1', false], ['2', true]]);
  });
});

describe('checks', () => {
  const rule = (condition: object, message?: string): object => ({ condition, ...(message !== undefined && { message }) });
  it('an error makes the control invalid and shows its message, and anything else is a hint', () => {
    const entry = { label: 'L', value: at('/v'), '@checks': [rule(at('/length')), rule(at('/word'), 'Another word.'), rule(at('/taken'), 'Taken.')] };
    const { props, set } = drawn<EntryProps>('Entry', entry, { v: 'x', length: true, word: { valid: true }, taken: true });
    const now = (): unknown[] => [props.invalid, props.error, props.hint];
    expect(now()).toEqual([false, '', '']);
    set('/length', { valid: false, severity: 'warning', message: 'Short.' });
    set('/word', { valid: false, severity: 'info', message: 'The data says so.' });
    expect(now()).toEqual([false, '', 'Short.']);
    set('/taken', false);
    expect(now()).toEqual([true, 'Taken.', 'Short.']);
    set('/length', null);
    // The first rule failed now, and it has no message.
    expect(now()).toEqual([true, '', 'The data says so.']);
    set('/length', true);
    const count = runs(() => props.error);
    set('/word/message', 'Other words.');
    expect([now(), count()]).toEqual([[true, 'Taken.', 'Other words.'], 0]);
  });

  it('a component that was sent without checks is valid, and gets them later', () => {
    const { props, send } = drawn<EntryProps>('Entry', { label: 'L', value: 'v' });
    expect([props.invalid, props.error, props.hint]).toEqual([false, '', '']);
    send({ label: 'L', value: 'v', '@checks': [rule({ '@call': 'nothing' }, 'No.')] });
    expect([props.invalid, props.error]).toEqual([true, 'No.']);
  });

  it('messages that are more than the surface may draw leave the control invalid', async () => {
    const { props, reports } = drawn<EntryProps>('Entry', { label: 'L', value: 'v', '@checks': [rule(at('/m')), rule(at('/m'))] }, { m: { valid: false, severity: 'warning', message: 'm'.repeat(6_000_000) } });
    expect([props.invalid, props.error, props.hint]).toEqual([true, '', '']);
    await null;
    expect(reports.map(({ code, componentId }) => [code, componentId])).toEqual([['RECURSION_LIMIT_EXCEEDED', 'root']]);
  });
});

describe('in development', () => {
  it('a value that is there and does not fit is reported once for a component and a setting, without the value', async () => {
    const lines = [{ id: 'a', amount: 'secret' }, { id: 'b', amount: 'secret' }, { amount: 1 }, null];
    const { props, set, warnings } = sheet({ count: at('/v'), size: at('/v'), tags: at('/v'), buyer: at('/v'), lines: at('/lines') }, { v: 'secret', lines });
    const read = (): unknown => [props.count, props.size, props.tags, props.buyer.name];
    read();
    set('/v', 'secret too');
    read();
    const said = await warnings();
    expect(said.every(each => each.startsWith('warning DATA_ERROR /') && !each.includes('secret'))).toBe(true);
    expect(said.map(each => each.slice('warning DATA_ERROR '.length)).sort()).toEqual([
      '/buyer Component "root": "buyer" needs an object, and got something else. The component is drawn without it.',
      '/count Component "root": "count" needs a whole number, and got something else. The component is drawn without it.',
      '/lines Component "root": "lines" needs an object in each entry, with a "id" that no other one has, and got something else. The component is drawn without it.',
      '/lines/amount Component "root": "lines.amount" needs a number, and got something else. The component is drawn without it.',
      '/size Component "root": "size" needs one of small, large, and got something else. The component is drawn without it.',
      '/tags Component "root": "tags" needs a list, and got something else. The component is drawn without it.',
    ]);
  });

  it('what is absent, or fits after the conversion of the standard, is nothing to report', async () => {
    const { props, set, warnings } = sheet({ title: at('/v'), paid: at('/v'), count: at('/n'), tags: at('/tags'), buyer: at('/buyer'), lines: at('/lines') }, { v: { a: 1 }, n: '4', lines: [null, { id: 1, amount: '2' }] });
    const read = (): unknown => [props.title, props.paid, props.count, props.tags, props.buyer.name, props.lines];
    read();
    set('/v', 'yes');
    read();
    expect(await warnings()).toEqual([]);
  });
});

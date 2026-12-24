// The caps on a surface, counted before anything is stored (AS-5). No setting moves them.
import { describe, expect, it } from 'vitest';
import { FORMA_VALIDATION, PERMISSIVE_VALIDATION, STRICT_VALIDATION, type ValidationConfig } from '../../src/engine.js';
import { MAX_COMPONENTS, MAX_NESTING, MAX_NODES, MAX_SURFACES } from '../../src/engine/limits.js';
import { checkMessage } from '../../src/engine/check.js';
import { catalogFromDocument } from '../../src/testing.js';
import { box, CATALOG, create, data, page, rowsOf, text, update, type Sent } from './support.js';

const list = (length: number, item: unknown = 0): unknown[] => Array.from({ length }, () => item);
/** Boxes inside each other: the last is `levels` below the root. */
const chain = (levels: number, prefix = 'c'): Sent[] => Array.from({ length: levels + 1 }, (_, index) => (index === levels ? text(`${prefix}${index}`) : box(index === 0 ? 'root' : `${prefix}${index}`, `${prefix}${index + 1}`)));
const ANY: [string, ValidationConfig][] = [['Forma\'s default', FORMA_VALIDATION], ['permissive settings', PERMISSIVE_VALIDATION], ['strict settings', STRICT_VALIDATION], ['a wish for more', { ...FORMA_VALIDATION, maxDepth: 1e9 }], ['no number', { ...FORMA_VALIDATION, maxDepth: NaN }]];

it('nested templates past 10,000 expanded nodes are refused before any node is built', () => {
  // Three lists of 22 rows, one in the other: 1 + 22 + 484 + 10,648 nodes from four components.
  const nested = [rowsOf('root', 'x', '/rows'), rowsOf('x', 'y', 'rows'), rowsOf('y', 'z', 'rows'), text('z')];
  const rows = (length: number) => ({ rows: list(length, { rows: list(length, { rows: list(length) }) }) });
  const { processor, errors, send } = page();
  const created: string[] = [];
  processor.onSurfaceCreated(({ id }) => created.push(id));
  const from = performance.now();
  send(create(nested, { dataModel: rows(22) }));
  expect(performance.now() - from).toBeLessThan(1_000);
  expect([errors(), created, processor.surfaceIds()]).toEqual([[['RECURSION_LIMIT_EXCEEDED', '/components', 's']], [], []]);
  // 1 + 21 + 441 + 9,261 nodes are not too many.
  send(create(nested, { dataModel: rows(21) }));
  expect([errors().length, created]).toEqual([1, ['s']]);
});

it('the 10,001st component and the 33rd surface are refused', () => {
  const { processor, errors, send } = page();
  send(create([text('root')]), update(...Array.from({ length: MAX_COMPONENTS - 1 }, (_, index) => text(`c${index}`))));
  const surface = processor.surface('s')!;
  expect([errors(), surface.componentIds().length]).toEqual([[], MAX_COMPONENTS]);
  send(update(text('one_more')));
  expect([errors(), surface.componentIds().length]).toEqual([[['INTEGRITY_ERROR', '/components', 's']], MAX_COMPONENTS]);

  const many = page();
  many.send(...Array.from({ length: MAX_SURFACES + 1 }, (_, index) => create([text('root')], {}, `s${index}`)));
  expect([many.errors(), many.processor.surfaceIds().length]).toEqual([[['INTEGRITY_ERROR', undefined, `s${MAX_SURFACES}`]], MAX_SURFACES]);
});

describe('a child that is named and never sent', () => {
  it('counts like a component', () => {
    const { processor, errors, send } = page();
    const named = (count: number, from = 0): string[] => Array.from({ length: count }, (_, index) => `n${from + index}`);
    send(create([box('root', ...named(MAX_COMPONENTS))]));
    expect([errors(), processor.surfaceIds()]).toEqual([[['INTEGRITY_ERROR', '/components', 's']], []]);
    send(create([box('root', ...named(MAX_COMPONENTS - 2))]), update(box('b', 'n0', 'n1')));
    expect(errors()).toHaveLength(1);
    // The surface is full. What was named may still come, and nothing else.
    send(update(text('n0')), update(text('other')), update(box('b', 'other')));
    expect(errors().slice(1)).toEqual([['INTEGRITY_ERROR', '/components', 's'], ['INTEGRITY_ERROR', '/components', 's']]);
    expect(processor.surface('s')!.componentIds().sort()).toEqual(['b', 'n0', 'root']);
  });
});

it('no id has half of a character, because no DOM id can be made of it', () => {
  const scope = { catalog: () => CATALOG, surface: () => ({ catalogId: CATALOG.id }) };
  /** What is refused of a surface id, a component id, a child in a list and the component of a template. */
  const refused = (id: string): string[][] => [create([text('root')], {}, id), update(text(id, 'a')), update(box('a', 'b', id)), update(rowsOf('a', id, '/rows'))]
    .map(message => checkMessage(message, scope).map(({ code, path }) => `${code} ${path}`));
  for (const id of ['s\ud800', '\udc00s']) expect(refused(id)).toEqual(['/surfaceId', '/components/0/id', '/components/0/children/1', '/components/0/children/componentId'].map(path => [`VALIDATION_FAILED ${path}`]));
  expect([refused('\u{20000}'), refused('\u{1f600}')[0]]).toEqual([[[], [], [], []], []]);
});

describe('the depth of the tree', () => {
  it.each(ANY)('is 50 with %s', (_name, validation) => {
    const { processor, errors, send } = page(validation);
    send(create(chain(MAX_NESTING)), create(chain(MAX_NESTING + 1), {}, 't'));
    expect([errors().map(([code, , id]) => [code, id]), processor.surfaceIds()]).toEqual([[['RECURSION_LIMIT_EXCEEDED', 't']], ['s']]);
  });

  it('counts a chain that arrives from its end, and forgets one that was cut', () => {
    const { errors, send } = page();
    const [root, ...rest] = chain(MAX_NESTING + 1);
    send(create(undefined), ...rest.reverse().map(component => update(component)));
    expect(errors()).toEqual([]);
    send(update(root!));
    expect(errors()).toEqual([['RECURSION_LIMIT_EXCEEDED', expect.any(String), 's']]);
    // Shorter at its end, it fits.
    send(update(text('c40')), update(root!));
    expect(errors()).toHaveLength(1);
    send(update(box('c40', 'c41')));
    expect(errors()).toHaveLength(2);
  });

  it('holds for 10,000 components in one line, without a stack overflow', () => {
    const { errors, send } = page(PERMISSIVE_VALIDATION);
    const [root, ...rest] = chain(MAX_COMPONENTS - 1);
    send(create([root!, ...rest]), create(undefined, {}, 't'));
    // The same line closed to a ring.
    send(create([...chain(MAX_COMPONENTS - 2).slice(0, -1), box(`c${MAX_COMPONENTS - 2}`, 'root')], {}, 'u'));
    expect(errors().map(([code]) => code)).toEqual(['RECURSION_LIMIT_EXCEEDED', 'RECURSION_LIMIT_EXCEEDED']);
  });

  it('may be set lower, also for one call', () => {
    const { processor, errors, send } = page({ ...FORMA_VALIDATION, maxDepth: 2 });
    send(create(chain(2)), create(chain(3), {}, 't'));
    expect(errors().map(([, , id]) => id)).toEqual(['t']);
    processor.processMessages(create(chain(3), {}, 'u'), { validationConfig: FORMA_VALIDATION });
    expect(processor.surfaceIds()).toEqual(['s', 'u']);
  });
});

describe('the nodes that a surface draws', () => {
  /** `levels` boxes, each holding the next one `times` times: `times ** levels` texts from a few components. */
  const doubling = (levels: number, times = 2): Sent[] => chain(levels).map(component => (component.component === 'Box' ? { ...component, children: list(times, (component.children as string[])[0]) } : component));

  it.each(ANY)('are capped where one component is shared again and again, with %s', (_name, validation) => {
    const { processor, errors, send } = page(validation);
    const from = performance.now();
    // 2^13 - 1 nodes fit, 2^14 - 1 do not, and 1,000^49 would never be counted one by one.
    send(create(doubling(12)), create(doubling(13), {}, 't'), create(doubling(49, 1_000), {}, 'u'));
    expect(performance.now() - from).toBeLessThan(1_000);
    expect([errors().map(([code, , id]) => [code, id]), processor.surfaceIds()]).toEqual([[['RECURSION_LIMIT_EXCEEDED', 't'], ['RECURSION_LIMIT_EXCEEDED', 'u']], ['s']]);
  });

  it('are capped when the rows come later, however they are written', () => {
    const tree = [box('root', 'l', 'm'), rowsOf('l', 'cell', '/rows'), rowsOf('m', 'cell', '/rows'), text('cell')];
    // 3 + 2 * 4,999 nodes fit, and one row more does not.
    const most = (MAX_NODES - 4) / 2;
    for (const [writes, refused] of [
      [[data('/rows', list(most))], data('/rows', list(most + 1))],
      [[data('/rows', list(most))], data(`/rows/${most}`, 1)],
      [[data('/', { rows: list(most) })], data('/', { rows: list(most + 1) })],
      [[data(`/rows/${most - 1}`, 1)], data(`/rows/${most}/deep`, 1)],
    ] as const) {
      const { processor, errors, send } = page();
      send(create(tree), ...writes);
      expect(errors()).toEqual([]);
      const before = structuredClone(processor.surface('s')!.dataModel.get('/'));
      send(refused);
      expect(errors()).toEqual([['RECURSION_LIMIT_EXCEEDED', '/value', 's']]);
      expect(processor.surface('s')!.dataModel.get('/')).toEqual(before);
      send(data('/rows', [1]), data('/other', list(5_000)), update(box('cell', 'x'), text('x')));
      expect(errors()).toHaveLength(1);
    }
  });

  it('are not the rows of a list that nothing draws', () => {
    const { errors, send } = page();
    send(create([rowsOf('root', 'cell', '/few'), box('cell', 'x', 'y'), text('x'), text('y')], { dataModel: { few: list(3), points: list(9_000), map: {} } }));
    // In an object a number is a key like any other, and an object has no rows.
    send(data('/points', list(9_999)), data('/map/9000', 1), update(rowsOf('root', 'cell', '/map')));
    expect(errors()).toEqual([]);
    send(update(rowsOf('root', 'cell', '/points')));
    expect(errors()).toEqual([['RECURSION_LIMIT_EXCEEDED', '/components', 's']]);
  });

  it('are not the rows of an object whose key is a number with zeros before it', () => {
    const { processor, errors, send } = page();
    send(create([rowsOf('root', 'cell', '/rows'), box('cell', 'x', 'y'), text('x'), text('y')]), data('/rows/09000', 1));
    expect([errors(), processor.surface('s')!.dataModel.get('/rows')]).toEqual([[], { '09000': 1 }]);
    send(data('/', {}), data('/rows/9000', 1));
    expect(errors()).toEqual([['RECURSION_LIMIT_EXCEEDED', '/value', 's']]);
  });

  it('are capped with one row in each list, also where the data has none', () => {
    const { processor, errors, send } = page();
    // Each list brings 2 + 4,000 nodes with one row, and one node without.
    const tree = (...lists: string[]) => [box('root', ...lists), ...lists.map(id => rowsOf(id, 'big', '/none')), { id: 'big', component: 'Box', children: list(4_000, 'x') } as Sent, text('x')];
    send(create(tree('a', 'b')), create(tree('a', 'b', 'c'), {}, 't'));
    expect([errors(), processor.surfaceIds()]).toEqual([[['RECURSION_LIMIT_EXCEEDED', '/components/0', 't']], ['s']]);
  });

  it('are capped in a cycle too, where only a setting lets one in', () => {
    const { processor, errors, send } = page(PERMISSIVE_VALIDATION);
    // The ring draws once and then a fallback. Its rows count like any others.
    send(create([box('root', 'a', 'l'), box('a', 'root', 'a'), rowsOf('l', 'cell', '/rows'), box('cell', 'a')], { dataModel: { rows: list(100) } }));
    expect(errors()).toEqual([]);
    send(data('/rows', list(9_000)), update(rowsOf('cell', 'a', '/rows')));
    expect(errors()).toEqual([['RECURSION_LIMIT_EXCEEDED', '/value', 's'], ['RECURSION_LIMIT_EXCEEDED', '/components', 's']]);
    // Without the ring it is an ordinary surface again.
    send(update(text('a')), update(box('a', 'b'), text('b')));
    processor.processMessages(update(text('b')), { validationConfig: STRICT_VALIDATION });
    expect(errors()).toHaveLength(2);
  });
});

describe('a place that the renderer keeps', () => {
  it('counts as a node for a child that has not arrived, as often as it is named', () => {
    const { processor, errors, send } = page();
    const pending = (count: number) => [rowsOf('root', 'p', '/rows'), { id: 'p', component: 'Box', children: list(count, 'm') } as Sent];
    // 1 + 100 * (1 + 99) nodes are one too many, whether `m` is there or not.
    send(create(pending(99), { dataModel: { rows: list(100) } }));
    expect(errors()).toEqual([['RECURSION_LIMIT_EXCEEDED', '/components', 's']]);
    send(create(pending(98), { dataModel: { rows: list(100) } }), update(text('m')), update(text('m', 'again')));
    expect([errors().length, processor.surface('s')!.component('m').property('text')]).toEqual([1, 'again']);
  });

  it('counts once, before the child arrives and after', () => {
    const { errors, send } = page();
    // 1 + 6,000 of `m`. Counted twice, that would be too many.
    send(create([box('root', ...list(6_000, 'm') as string[])]), update(text('m')), update(box('m')), update(text('m')));
    expect(errors()).toEqual([]);
    send(update(box('m', 'late')));
    expect(errors()).toEqual([['RECURSION_LIMIT_EXCEEDED', '/components', 's']]);
  });

  it('is none for the depth of the tree', () => {
    const { errors, send } = page();
    send(create([...chain(MAX_NESTING).slice(0, -1), box(`c${MAX_NESTING}`, 'late')]));
    expect(errors()).toEqual([]);
    send(update(text('late')));
    expect(errors()).toEqual([['RECURSION_LIMIT_EXCEEDED', expect.any(String), 's']]);
  });

  it('counts as a node for a list without rows', () => {
    const { errors, send } = page();
    const tree = [rowsOf('root', 'p', '/rows'), rowsOf('p', 'cell', 'none'), text('cell')];
    // The root, and two for each row.
    send(create(tree, { dataModel: { rows: list(4_999) } }));
    expect(errors()).toEqual([]);
    send(data('/rows', list(5_000)));
    expect(errors()).toEqual([['RECURSION_LIMIT_EXCEEDED', '/value', 's']]);
  });
});

describe('a message costs its size, not its size times its names', () => {
  /** In processor time, so that a busy machine does not fail it. Most of these take tens of milliseconds, and without their bound seconds or minutes. */
  const quickly = (work: () => void): void => {
    const from = process.cpuUsage();
    work();
    const { user, system } = process.cpuUsage(from);
    expect((user + system) / 1_000).toBeLessThan(3_000);
  };
  /** A long name that no other case has: JavaScript is quick with a text that was a key once, so one case must not help the next. */
  const longName = (() => {
    let next = 0;
    return (length = 400_000): string => String.fromCharCode(0xe0 + next++).repeat(length);
  })();
  /** As it comes over the wire: no text in it was ever a key. */
  const wire = <T>(message: T): T => JSON.parse(JSON.stringify(message)) as T;
  const LONG = 'k'.repeat(400_000);
  const DIGITS = '1'.repeat(400_000);
  const unknown = list(4_000, { '@call': 'nope' });

  it.each(ANY)('with unknown calls under a long name, with %s', (name, validation) => {
    const { reports, errors, send } = page(validation);
    quickly(() => send(create([{ id: 'root', component: 'Box', title: { [LONG]: unknown } }])));
    expect(reports).toHaveLength(name === 'permissive settings' ? 0 : 1);
    // What no setting lets through is found behind any number of what one does.
    if (name === 'permissive settings') quickly(() => send(update({ id: 'x', component: 'Box', title: { [LONG]: unknown } }, { id: 'y', component: 'Text' })));
    if (name === 'permissive settings') expect(errors()).toEqual([['VALIDATION_FAILED', '/components/1/text', 's']]);
  });

  it('with reserved keys, and with wrong arguments, under a long name', () => {
    const { reports, send } = page();
    const keys = Object.fromEntries(Array.from({ length: 4_000 }, (_, index) => [`@x${index}`, 0]));
    quickly(() => send(create([{ id: 'root', component: 'Box', title: { [LONG]: keys } }])));
    quickly(() => send(create([{ id: 'root', component: 'Box', title: { [LONG]: list(4_000, { '@call': 'shout', args: {} }) } }])));
    expect(reports.map(({ code }) => code)).toEqual(['INVALID_RESERVED_KEY', 'VALIDATION_FAILED']);
    // The sentence names the place that holds all problems, and the first.
    for (const { message } of reports) expect(message.length).toBeLessThan(2 * LONG.length + 500);
    // Of this many problems only the first few were written down.
    expect(checkMessage(create([{ id: 'root', component: 'Box', title: { [LONG]: keys } }]), { catalog: () => CATALOG, surface: () => undefined }).length).toBeLessThan(5);
  });

  it.each([
    ['many parts', 'a/'.repeat(400_000), {}],
    ['one long part', LONG, {}],
    // In a list the part is an index, or nearly one.
    ['one long part of digits', DIGITS, []],
    ['one long part of digits and a letter', `${DIGITS}x`, []],
  ])('with a template inside a list whose path has %s', (_name, path, row) => {
    const { errors, send } = page();
    quickly(() => send(create([rowsOf('root', 'p', '/rows'), rowsOf('p', 'x', path), text('x')], { dataModel: { rows: list(4_000, row) } })));
    for (let write = 0; write < 5; write += 1) quickly(() => send(data('/k', [write])));
    expect(errors()).toEqual([]);
    // Its rows still count.
    if (path === LONG) send(data('/rows/0', { [LONG]: list(9_000) }));
    if (path === LONG) expect(errors()).toEqual([['RECURSION_LIMIT_EXCEEDED', '/value', 's']]);
  });

  it('with a long place written, in a list that is drawn for every row of another', () => {
    const { errors, send } = page();
    send(create([rowsOf('root', 'p', '/rows'), rowsOf('p', 'x', '/l'), text('x')], { dataModel: { rows: list(4_900), other: list(4_900) } }));
    quickly(() => send(data(`/l/${DIGITS.repeat(3)}`, [1])));
    expect(errors()).toEqual([['DATA_ERROR', expect.any(String), 's']]);
  });

  it.each([['the same', 'a'], ['another by one letter', 'b']])('with a long name written, where a template inside a list reads %s', (_name, letter) => {
    const { errors, send } = page();
    const name = longName();
    const long = (letter: string): string => `/${name.repeat(9)}${letter}${name}`;
    send(create([rowsOf('root', 'p', '/rows'), rowsOf('p', 'x', long('a')), text('x')], { dataModel: { rows: list(4_900), other: list(4_900) } }));
    quickly(() => { for (let write = 0; write < 10; write += 1) send(data(long(letter), [write])); });
    expect(errors()).toEqual([]);
    // Its rows count exactly when the template reads them.
    send(data(long(letter), [1, 2, 3]));
    expect(errors()).toEqual(letter === 'a' ? [['RECURSION_LIMIT_EXCEEDED', '/value', 's']] : []);
  });

  // JavaScript hashes a text of up to 16,383 characters whole, and takes a longer one by its length.
  it.each([[16_000, 'no key like it'], [16_000, 'a key that ends in another letter'], [400_000, 'a key that ends in another letter']])('with a name of %i characters looked up in every row, and %s in the data', (length, neighbour) => {
    const { errors, send } = page();
    const name = longName(length);
    send(wire(create([rowsOf('root', 'p', '/rows'), rowsOf('p', 'x', `${name}a`), text('x')], { dataModel: { rows: list(4_900, {}), ...(neighbour !== 'no key like it' && { [`${name}b`]: 1 }) } })));
    quickly(() => { for (let write = 0; write < 100; write += 1) send(data('/k', [write])); });
    expect(errors()).toEqual([]);
    send(data(`/rows/0/${name}a`, list(5_000)));
    expect(errors()).toEqual([['RECURSION_LIMIT_EXCEEDED', '/value', 's']]);
  });

  it('with components of long ids that are drawn in every row', () => {
    const { processor, errors, send } = page();
    const id = longName();
    // The child first, so that the parent names one that is known.
    send(...[create([rowsOf(id, `${id}x`, '/none'), text(`${id}x`)], { dataModel: { rows: list(4_900) } }), update(rowsOf('root', id, '/rows'))].map(message => wire<unknown>(message)));
    quickly(() => { for (let write = 0; write < 100; write += 1) send(data('/k', [write])); });
    expect([errors(), processor.surface('s')!.component(id).type()]).toEqual([[], 'Box']);
  });

  it('with a component of a long id that is sent again and again, with other children', () => {
    const { errors, send } = page();
    const id = longName(1_500_000);
    const children = Array.from({ length: 9_000 }, (_, index) => `c${index}`);
    send(wire(create([box(id, ...children)])));
    const messages = wire(Array.from({ length: 20 }, (_, index) => update(index % 2 === 0 ? box(id) : box(id, ...children))));
    quickly(() => send(...messages));
    expect(errors()).toEqual([]);
  });

  it('with thousands of templates, or of hidden bindings, under a long name', () => {
    const listOf = (items: unknown) => ({ type: 'object', additionalProperties: { type: 'array', items } });
    const catalog = catalogFromDocument({ catalogId: CATALOG.id, protocolVersion: '1.0', components: { Map: { type: 'object', properties: { component: { const: 'Map' }, lists: listOf({ $ref: 'common_types.json#/$defs/ChildList' }), settings: listOf({ type: 'object' }) } } }, functions: {} });
    const { processor, errors, send } = page(undefined, [catalog]);
    const map = (more: Record<string, unknown>): Sent => ({ id: 'root', component: 'Map', ...more });
    const under = (item: unknown, count = 4_000) => ({ [longName()]: list(count, item) });
    // Put together as one text, each path to a template would take as much memory as the message.
    quickly(() => send(wire(create([map({ lists: under({ componentId: 'x', path: '/a' }) })]))));
    expect([errors(), processor.surfaceIds()]).toEqual([[], ['s']]);
    quickly(() => send(wire(update(map({ lists: under({ componentId: 'x', path: 'a~b' }) })))));
    quickly(() => send(wire(update(map({ settings: under({ '@path': '/a' }, 100_000) })))));
    expect(errors().map(([code]) => code)).toEqual(['VALIDATION_FAILED', 'INVALID_RESERVED_KEY']);
  });

  it('with a path of 400,000 parts written, that thousands of templates begin like', () => {
    const { errors, send } = page();
    const rows = Array.from({ length: 3_000 }, (_, index) => rowsOf(`t${index}`, 'x', '/a'.repeat(50)));
    send(create([box('root', ...rows.map(({ id }) => id)), ...rows, text('x')], { dataModel: { other: list(9_000) } }));
    quickly(() => send(data('/a'.repeat(400_000), [1])));
    expect(errors()).toEqual([['RECURSION_LIMIT_EXCEEDED', expect.any(String), 's']]);
  });

  it('with a child that never comes, named many times inside a list', () => {
    const { processor, errors, send } = page();
    quickly(() => send(create([rowsOf('root', 'p', '/rows'), { id: 'p', component: 'Box', children: list(100_000, 'm') } as Sent], { dataModel: { rows: list(1_000) } })));
    expect([errors(), processor.surfaceIds()]).toEqual([[['RECURSION_LIMIT_EXCEEDED', '/components/1', 's']], []]);
  });
});

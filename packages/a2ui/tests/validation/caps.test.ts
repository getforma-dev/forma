// The caps on a surface, counted before anything is stored (AS-5). No setting moves them.
import { describe, expect, it } from 'vitest';
import { FORMA_VALIDATION, PERMISSIVE_VALIDATION, STRICT_VALIDATION, type ValidationConfig } from '../../src/engine.js';
import { MAX_COMPONENTS, MAX_NESTING, MAX_NODES, MAX_SURFACES } from '../../src/engine/limits.js';
import { box, create, data, page, rowsOf, text, update, type Sent } from './support.js';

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
  expect([errors(), created, processor.surfaceIds()]).toEqual([[['INTEGRITY_ERROR', '/components', 's']], [], []]);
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
    expect([errors().map(([code, , id]) => [code, id]), processor.surfaceIds()]).toEqual([[['INTEGRITY_ERROR', 't'], ['INTEGRITY_ERROR', 'u']], ['s']]);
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
      expect(errors()).toEqual([['INTEGRITY_ERROR', '/value', 's']]);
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
    expect(errors()).toEqual([['INTEGRITY_ERROR', '/components', 's']]);
  });

  it('are capped in a cycle too, where only a setting lets one in', () => {
    const { processor, errors, send } = page(PERMISSIVE_VALIDATION);
    // The ring draws once and then a fallback. Its rows count like any others.
    send(create([box('root', 'a', 'l'), box('a', 'root', 'a'), rowsOf('l', 'cell', '/rows'), box('cell', 'a')], { dataModel: { rows: list(100) } }));
    expect(errors()).toEqual([]);
    send(data('/rows', list(9_000)), update(rowsOf('cell', 'a', '/rows')));
    expect(errors()).toEqual([['INTEGRITY_ERROR', '/value', 's'], ['INTEGRITY_ERROR', '/components', 's']]);
    // Without the ring it is an ordinary surface again.
    send(update(text('a')), update(box('a', 'b'), text('b')));
    processor.processMessages(update(text('b')), { validationConfig: STRICT_VALIDATION });
    expect(errors()).toHaveLength(2);
  });
});

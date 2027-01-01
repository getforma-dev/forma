// The tree is judged from what a message changes. Here a slow judge that looks at the whole surface each time gives the answer to compare with.
import { expect, it } from 'vitest';
import { worked } from '../../../ag-ui/tests/processor-time.js';
import { FORMA_VALIDATION, PERMISSIVE_VALIDATION, STRICT_VALIDATION, type ValidationConfig } from '../../src/engine.js';
import { references } from '../../src/engine/check.js';
import { MAX_NESTING, MAX_NODES } from '../../src/engine/limits.js';
import type { Component } from '../../src/generated/types.js';
import { catalogFromDocument } from '../../src/testing.js';
import { box, CATALOG, create, data, page, rowsOf, text, update, type Sent } from './support.js';

type Tree = ReadonlyMap<string, Sent>;
type Rows = Record<string, unknown>;

const refsOf = ({ children, child }: Sent): { id: string; path?: string }[] => {
  if (Array.isArray(children)) return children.map(id => ({ id: String(id) }));
  if (children) { const { componentId, path } = children as { componentId: string; path: string }; return [{ id: componentId, path }]; }
  return child === undefined ? [] : [{ id: String(child) }];
};

/** Every rule that the surface breaks as a whole, by the code it is refused with. */
function broken(tree: Tree, rows: Rows, config: ValidationConfig): Set<string> {
  const codes = new Set<string>();
  const allRefs = (id: string) => refsOf(tree.get(id)!);
  const refs = (id: string) => allRefs(id).filter(({ id }) => tree.has(id));
  const reached = new Set<string>();
  const reach = (id: string): void => { if (!reached.has(id)) { reached.add(id); refs(id).forEach(({ id }) => reach(id)); } };
  if (tree.has('root')) reach('root');

  /** The levels below a component, on its longest way without a cycle. */
  let cyclic = false;
  const height = (id: string, above: string[]): number => {
    if (above.includes(id)) { cyclic = true; return 0; }
    return Math.max(0, ...refs(id).map(({ id: child }) => 1 + height(child, [...above, id])));
  };
  const heights = [...tree.keys()].map(id => height(id, []));
  if (cyclic && !config.allowCycles) codes.add('RECURSION_LIMIT_EXCEEDED');
  if (!cyclic && Math.max(...heights) > config.maxDepth) codes.add('RECURSION_LIMIT_EXCEEDED');

  let nodes = 0;
  const draw = (id: string, scope: Rows, above: string[]): void => {
    if (nodes > MAX_NODES) return;
    nodes += 1;
    // A child that has not arrived has a place, and so has a list without rows.
    if (!tree.has(id) || above.includes(id)) return;
    if (above.length > config.maxDepth) { codes.add('RECURSION_LIMIT_EXCEEDED'); return; }
    if (typeof tree.get(id)!.text === 'object' && scope === rows) codes.add('VALIDATION_FAILED');
    for (const { id: child, path } of allRefs(id)) {
      if (nodes > MAX_NODES) return;
      if (path === undefined) { draw(child, scope, [...above, id]); continue; }
      const list = ((path.startsWith('/') ? rows : scope)[path.replace('/', '')] ?? []) as Rows[];
      if (list.length === 0) nodes += 1;
      for (const row of list) draw(child, row, [...above, id]);
    }
  };
  if (tree.has('root')) draw('root', rows, []);
  if (nodes > MAX_NODES) codes.add('RECURSION_LIMIT_EXCEEDED');

  if (!config.allowMissingRoot && !tree.has('root')) codes.add('INTEGRITY_ERROR');
  if (!config.allowDanglingReferences && [...tree.values()].some(component => refsOf(component).some(({ id }) => !tree.has(id)))) codes.add('INTEGRITY_ERROR');
  if (!config.allowOrphanComponents && !config.allowMissingRoot && tree.has('root') && reached.size < tree.size) codes.add('INTEGRITY_ERROR');

  const typeOf = (id: string): string => tree.get(id)!.component;
  for (const id of tree.keys()) for (const { id: child } of refs(id)) {
    if (typeOf(child) === 'Cell' && typeOf(id) !== 'Grid') codes.add('UNALLOWED_PARENT');
    if (typeOf(id) === 'Grid' && typeOf(child) !== 'Cell') codes.add('UNALLOWED_CHILD');
  }
  if (tree.has('root') && typeOf('root') === 'Cell') codes.add('UNALLOWED_PARENT');
  return codes;
}

/** Numbers that are the same in every run (mulberry32). */
function randomFrom(seed: number): (below: number) => number {
  return below => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

const IDS = ['root', 'a', 'b', 'c', 'd', 'e', 'f', 'g'];
const SETTINGS: ValidationConfig[] = [
  { ...FORMA_VALIDATION, maxDepth: 3 }, { ...FORMA_VALIDATION, maxDepth: 4 }, { ...PERMISSIVE_VALIDATION, maxDepth: 5 }, { ...STRICT_VALIDATION, maxDepth: 4 },
  { ...PERMISSIVE_VALIDATION, maxDepth: 4, allowOrphanComponents: false, allowMissingRoot: false }, { ...STRICT_VALIDATION, allowDanglingReferences: true, allowMissingRoot: true },
  { ...STRICT_VALIDATION, allowDanglingReferences: true },
];

it('a message gets the answer that a look at the whole surface gives', () => {
  const seen: Record<string, number> = {};
  for (let seed = 1; seed <= 120; seed += 1) {
    const random = randomFrom(seed);
    const pick = <T>(list: readonly T[]): T => list[random(list.length)]!;
    const list = (length: number): Rows[] => Array.from({ length }, () => ({ rows: Array.from({ length }, () => ({ rows: Array.from({ length: 3 }, () => ({})) })) }));
    const component = (id: string): Sent => {
      switch (random(9)) {
        case 0: return rowsOf(id, pick(IDS), '/rows');
        case 1: return rowsOf(id, pick(IDS), 'rows');
        case 2: return { id, component: 'Grid', children: [pick(IDS), pick(IDS)] };
        case 3: return { id, component: 'Cell', child: pick(IDS) };
        case 4: return text(id, { '@call': '@index' });
        case 5: case 6: return text(id);
        default: return box(id, ...Array.from({ length: random(4) }, () => pick(IDS)));
      }
    };
    const { processor, reports, send } = page(PERMISSIVE_VALIDATION);
    let tree: Tree = new Map();
    let rows: Rows = {};
    send(create(undefined));
    const surface = processor.surface('s')!;
    // Mostly one page's settings, and now and then those of a single call.
    const usual = pick(SETTINGS);
    for (let step = 0; step < 25; step += 1) {
      const config = random(5) === 0 ? pick(SETTINGS) : usual;
      const isData = random(6) === 0;
      const message = isData ? data('/rows', list(pick([0, 1, 2, 3, 40, 101]))) : update(...IDS.filter(() => random(4) === 0).concat(pick(IDS)).filter((id, index, all) => all.indexOf(id) === index).map(component));
      const next = isData ? tree : new Map([...tree, ...(message as ReturnType<typeof update>).updateComponents.components.map(component => [component.id, component] as const)]);
      const nextRows = isData ? { rows: (message as ReturnType<typeof data>).updateDataModel.value } : rows;
      // A write to the data is judged by the caps alone.
      const codes = broken(next, nextRows, isData ? { ...PERMISSIVE_VALIDATION } : config);
      if (isData) codes.delete('VALIDATION_FAILED');

      // The data is large here, so it is compared as the object it is: a write would change what is in its place.
      const contents = () => [...surface.componentIds().map(id => surface.component(id).definition()), surface.dataModel.get('/rows')];
      const before = contents();
      reports.length = 0;
      processor.processMessages(message, { validationConfig: config });
      const where = `seed ${seed}, step ${step}: ${JSON.stringify([message, config])}`;
      expect(reports.length, where).toBe(codes.size === 0 ? 0 : 1);
      if (reports[0] === undefined) {
        [tree, rows] = [next, nextRows];
        seen.accepted = (seen.accepted ?? 0) + 1;
      } else {
        expect([...codes], where).toContain(reports[0].code);
        const after = contents();
        expect(after.length === before.length && after.every((item, index) => item === before[index]), where).toBe(true);
        seen[reports[0].code] = (seen[reports[0].code] ?? 0) + 1;
      }
    }
  }
  // Each answer came up often enough to mean something.
  for (const code of ['accepted', 'RECURSION_LIMIT_EXCEEDED', 'INTEGRITY_ERROR', 'UNALLOWED_PARENT', 'UNALLOWED_CHILD', 'VALIDATION_FAILED']) expect(seen[code], code).toBeGreaterThan(30);
}, 60_000);

it('a child in a list of ids is one child, however the catalog writes the list', () => {
  const ids = { type: 'array', items: { $ref: 'common_types.json#/$defs/ComponentId' } };
  const settings = { slots: ids, children: { $ref: 'common_types.json#/$defs/ChildList' }, either: { oneOf: [ids, { $ref: 'common_types.json#/$defs/ComponentId' }] }, groups: { type: 'array', items: ids } };
  const catalog = catalogFromDocument({ catalogId: CATALOG.id, protocolVersion: '1.0', components: { Slots: { type: 'object', properties: { component: { const: 'Slots' }, ...settings } } }, functions: {} });
  const slots = (id: string, more: Record<string, unknown> = {}): Sent => ({ id, component: 'Slots', ...more });
  const named = (more: Record<string, unknown>) => references(catalog.components.Slots!.table, slots('root', more) as Component).map(({ way, componentId }) => [way.join('.'), componentId]);
  for (const name of ['slots', 'children', 'either']) expect(named({ [name]: ['a', 'b'] }), name).toEqual([[`${name}.0`, 'a'], [`${name}.1`, 'b']]);
  expect(named({ either: 'a' })).toEqual([['either', 'a']]);
  expect(named({ groups: [['a'], ['b', 'a']] })).toEqual([['groups.0.0', 'a'], ['groups.1.0', 'b'], ['groups.1.1', 'a']]);

  for (const name of ['slots', 'children', 'either']) {
    // Counted twice on each level, 14 components in a line would pass the cap on drawn nodes, and so would half of the wide list.
    const line = Array.from({ length: MAX_NESTING + 1 }, (_, index) => slots(index === 0 ? 'root' : `c${index}`, { [name]: index === MAX_NESTING ? [] : [`c${index + 1}`] }));
    const wide = [slots('root', { [name]: Array.from({ length: MAX_NODES - 1 }, () => 'x') }), slots('x')];
    for (const components of [line, wide]) {
      const { errors, processor, send } = page(STRICT_VALIDATION, [catalog]);
      send(create(components));
      expect([errors(), processor.surfaceIds()], name).toEqual([[], ['s']]);
    }
  }
});

it('a child that a setting holds alone or in a list is judged the same', () => {
  const id = { $ref: 'common_types.json#/$defs/ComponentId' };
  const either = { oneOf: [{ type: 'array', items: id }, id] };
  const catalog = catalogFromDocument({ catalogId: CATALOG.id, protocolVersion: '1.0', components: { Slot: { type: 'object', properties: { component: { const: 'Slot' }, either } } }, functions: {} });
  const answers = (either: unknown, ...others: string[]) => {
    const { processor, reports, send } = page(STRICT_VALIDATION, [catalog]);
    send(create([{ id: 'root', component: 'Slot', either }, ...others.map(id => ({ id, component: 'Slot' }))]));
    processor.complete();
    return reports.map(({ code }) => code);
  };
  for (const held of [(id: string) => id, (id: string) => [id]]) {
    expect([answers(held('a'), 'a'), answers(held('missing')), answers(held('root'))]).toEqual([[], ['INTEGRITY_ERROR'], ['RECURSION_LIMIT_EXCEEDED']]);
  }
});

it('what a component once drew is not counted for ever', () => {
  const { errors, send } = page();
  send(create([box('root', 'a', 'list'), text('a'), rowsOf('list', 'row', '/rows'), text('row')], { dataModel: { rows: [1, 2, 3] } }));
  // Each round draws less than the one before it, or more by the same. Counted wrongly, these rounds pass the cap.
  for (let round = 0; round < 24_000; round += 1) send(update(round % 2 === 0 ? box('a', 'list') : text('a')));
  expect(errors()).toEqual([]);
});

it('an update of one component costs the same on a large surface', () => {
  const wide = (count: number): Sent[] => [box('root', 'list', ...Array.from({ length: count }, (_, index) => `t${index}`)), rowsOf('list', 'row', '/rows'), text('row'), ...Array.from({ length: count }, (_, index) => text(`t${index}`))];
  const time = (count: number, validation: ValidationConfig): number => {
    const { errors, send } = page(validation, [CATALOG]);
    send(create(wide(count), { dataModel: { rows: [1, 2, 3] } }));
    const messages = Array.from({ length: 1_000 }, (_, index) => update(index % 2 === 0 ? box('t5', 'list') : text('t5', index)));
    const from = worked();
    send(...messages);
    expect(errors()).toEqual([]);
    return worked() - from;
  };
  for (const validation of [FORMA_VALIDATION, PERMISSIVE_VALIDATION, STRICT_VALIDATION]) {
    const best = [90, 9_000].map(count => Math.min(...Array.from({ length: 5 }, () => time(count, validation))));
    // A hundred times the surface. A walk over it for each message takes far more than ten times as long.
    expect(best[1]! / best[0]!).toBeLessThan(10);
  }
}, 60_000);

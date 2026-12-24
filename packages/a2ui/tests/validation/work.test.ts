// The work of one call (AS-5, FORMA-563). Each message here is small, and dear because of what is already there.
import { beforeAll, describe, expect, it } from 'vitest';
import { FORMA_VALIDATION, PERMISSIVE_VALIDATION, type ValidationConfig } from '../../src/engine.js';
import { box, create, data, page, rowsOf, text, update, type Sent } from './support.js';

const list = <T>(length: number, item: (index: number) => T): T[] => Array.from({ length }, (_, index) => item(index));
const SPENT = 'The messages of one call take too much work. This one and all after it were not applied.';

/** 50 levels, each with 190 children: 9,500 components, and `d50` is as deep as one may be. */
const deep = [
  create([...list(50, level => box(level === 0 ? 'root' : `d${level}`, `d${level + 1}`, ...list(190, index => `e${level}_${index}`))), text('d50')]),
  update(...list(9_400, index => text(`e${index % 49}_${Math.floor(index / 49)}`))),
];
/** Beside a parent that names one child 9,400 times, a branch of 40 levels that was cut: what was known of its depth is no longer there. */
const cut = [
  create([box('root', ...list(9_400, () => 'c')), text('c')]),
  update(...list(40, level => box(`a${level}`, `a${level + 1}`)), text('a40')), update(text('a1')),
];
const wide = [create([box('root', ...list(9_000, index => `c${index}`))])];
const nested = [create([rowsOf('root', 'row', '/rows'), rowsOf('row', 'cell', 'cells'), text('cell')], { dataModel: { rows: list(4_900, () => ({})) } })];
const shared = [create([box('root', ...list(4_000, index => `p${index}`)), ...list(4_000, index => box(`p${index}`, 'x')), text('x')])];
/** Every Grid would take the Cell `x`. The Box, which comes last, does not. */
const grids = [create([...list(9_000, (index): Sent => ({ id: `g${index}`, component: 'Grid', children: ['x'] })), box('b', 'x')])];
const cycle = [create([box('root', 'root'), ...list(9_900, index => text(`c${index}`))])];
/** 48 templates, one in the other, with a text in the last. */
const templates = [...list(48, level => rowsOf(`t${level}`, `t${level + 1}`, '/none')), text('t48')];
const callsIndex = (id: string) => (index: number) => update(text(id, index % 2 === 0 ? { '@call': '@index' } : id));

/** Processor time in ms. No limit here is a number of these: one machine takes three times as many as another, so work is compared with other work of the same run. */
function spentOn(work: () => void): number {
  const before = process.cpuUsage();
  work();
  const { user, system } = process.cpuUsage(before);
  return (user + system) / 1_000;
}

/** Sends `setup`, then in one call a write that is right, `count` of the messages, and a write that comes too late. The call may have settings of its own. */
function flood(setup: unknown[], count: number, message: (index: number) => unknown, validation?: ValidationConfig, validationConfig = validation) {
  const { processor, errors, reports, send } = page(validation);
  send(...setup);
  expect(errors()).toEqual([]);
  const messages = JSON.parse(JSON.stringify([data('/first', 1), ...list(count, message), data('/last', 1)])) as unknown[];
  const ms = spentOn(() => processor.processMessages(messages, { validationConfig }));
  return { ms, reports, send, model: processor.surface('s')!.dataModel };
}

/** How many times as long the same messages take on the second surface as on the first. They take turns, so that other work on the machine slows both. */
function timesAsLong(setups: [small: unknown[], large: unknown[]], count: number, message: (index: number) => Sent) {
  const messages = JSON.parse(JSON.stringify(list(count, index => update(message(index))))) as unknown[];
  const pages = setups.map(setup => {
    const surface = page();
    surface.send(...setup);
    expect(surface.errors()).toEqual([]);
    return surface;
  });
  const spent = [0, 0] as [number, number];
  for (let round = 0; round < 5; round += 1) pages.forEach(({ processor }, index) => { spent[index]! += spentOn(() => processor.processMessages(messages)); });
  return { ratio: spent[1] / spent[0], reports: pages[1]!.reports };
}

describe('one event of 1 MB', () => {
  /** What it takes here to go 600 times through a tree of 9,000. It is written out and runs none of the engine, so when the engine gets slower the limit stays. */
  let plain = 0;
  beforeAll(() => {
    const tree = new Map(list(9_000, index => [`c${index}`, { children: [`c${(index * 7) % 9_000}`, `c${(index * 13) % 9_000}`] }]));
    let found = 0;
    plain = spentOn(() => {
      for (let round = 0; round < 600; round += 1) for (const { children } of tree.values()) for (const child of children) found += tree.get(child)?.children.length ?? 0;
    });
    expect(found).toBe(600 * 9_000 * 2 * 2);
  });

  it('of updates that nest one level too deep is refused message by message, because none of them is dear', () => {
    const { ms, reports, model } = flood(deep, 7_500, () => update(box('d50', 'zz'), text('zz')));
    expect(ms).toBeLessThan(12 * plain);
    expect(new Set(reports.map(({ code, path }) => `${code} ${path}`))).toEqual(new Set(['RECURSION_LIMIT_EXCEEDED /components']));
    expect([reports.length, model.get('/')]).toEqual([7_500, { first: 1, last: 1 }]);
  });

  it.each<[string, unknown[], number, (index: number) => unknown, ValidationConfig?, ValidationConfig?]>([
    ['refused updates of a parent with 9,000 children', wide, 8_500, () => update(box('root', 'root'))],
    ['writes that bring a row, under nested lists', nested, 11_000, (index: number) => data('/k', [index])],
    ['updates whose depth is measured again, and that are refused for something else', cut, 2_000, () => update(...list(12, index => box(`y${index}`, index === 11 ? 'a0' : `y${index + 1}`)), text('c', { '@call': '@index' }))],
    ['calls of @index that the root reaches', wide, 8_000, () => update(text('c5', { '@call': '@index' }))],
    ['updates of a component that 4,000 others hold', shared, 9_000, (index: number) => update(index % 2 === 0 ? box('x', 'y') : text('x'))],
    ['components that the last of 9,001 parents refuses', grids, 8_000, () => update({ id: 'x', component: 'Cell' })],
    ['small updates while a cycle is stored', cycle, 8_000, index => update(index % 2 === 0 ? box('c5', 'c6') : text('c5')), PERMISSIVE_VALIDATION],
    ['updates that close a cycle and leave components behind', [create([text('root'), ...list(9_900, index => text(`c${index}`))])], 8_000, () => update(box('root', 'root')),
      PERMISSIVE_VALIDATION, { ...PERMISSIVE_VALIDATION, allowMissingRoot: false, allowOrphanComponents: false }],
    ['updates under a parent whose 9,000 children did not come, with settings that ask for them', wide, 8_000, () => update(text('c5')), FORMA_VALIDATION, { ...FORMA_VALIDATION, allowDanglingReferences: false }],
    ['updates below 48 templates that 9,000 others hold', [create([...templates, ...list(9_000, index => box(`p${index}`, 't0'))])], 180, callsIndex('t48')],
    ['updates of a component whose 9,000 parents also hold 48 templates', [create([...templates, text('x'), ...list(9_000, index => box(`p${index}`, 'x', 't0'))])], 180, callsIndex('x')],
  ])('of %s ends early, with one report for the rest', (_, setup, count, message, validation, forCall) => {
    const { ms, reports, send, model } = flood(setup, count, message, validation, forCall);
    // Each case takes up to about four times as long as the plain walk. More is work that is not counted, or counted for too little.
    expect(ms).toBeLessThan(12 * plain);
    expect(reports.at(-1)).toEqual({ code: 'RECURSION_LIMIT_EXCEEDED', level: 'error', origin: 'message', message: SPENT, surfaceId: 's' });
    expect(reports.filter(({ message }) => message === SPENT)).toHaveLength(1);
    // Far from all of them were looked at. What was applied stays, and the next call starts anew.
    expect(reports.length).toBeLessThan(count / 4);
    expect([model.get('/first'), model.get('/last')]).toEqual([1, undefined]);
    send(data('/next', 1));
    expect(model.get('/next')).toBe(1);
  });

  it.each([
    ['that 9,000 bindings hear of', () => '/a', (index: number) => data('/a/k', index)], ['above 9,000 bindings', (index: number) => `/a/k${index}`, (index: number) => data('/a', { x: index })],
  ])('of writes %s ends early', (_, bound, write) => {
    const { processor, reports, send } = page();
    send(create([text('root')], { dataModel: { a: {} } }));
    const { dataModel } = processor.surface('s')!;
    for (let index = 0; index < 9_000; index += 1) dataModel.subscribe(bound(index), () => {});
    send(...list(10_000, write), data('/last', 1));
    expect(reports.map(({ message }) => message)).toEqual([SPENT]);
    expect(dataModel.get('/last')).toBeUndefined();
  });
});

// On a surface of a hundredth the size a child is found as fast whatever the messages did. Here it takes up to about three times as long, with the copies of the tables and a larger memory to read. Without the copies the second and the third case take ten and five times as long.
describe('a child that thousands name is found as fast after thousands of messages', () => {
  const shared = list(40, index => `x${index}`);
  const parents = (tens: number): unknown[] => [create(undefined), ...list(10, part => update(...list(tens, index => box(`p${part * tens + index}`, ...shared))))];

  it('when they are refused and keep it', () => {
    const { ratio, reports } = timesAsLong([parents(8), parents(830)], 1_000, () => box('p5', ...shared, 'p5'));
    expect(ratio).toBeLessThan(3);
    expect(new Set(reports.map(({ message }) => message))).toEqual(new Set(["Circular reference detected. Self-reference detected: 'p5' is inside itself."]));
    expect(reports).toHaveLength(5_000);
  });

  it('when they are refused and drop it, and what they take out and put back is counted', () => {
    const { ratio } = timesAsLong([parents(8), parents(830)], 1_000, () => box('p5', 'p5'));
    expect(ratio).toBeLessThan(6);
    const { reports, model } = flood(parents(830), 9_000, () => update(box('p5', 'p5')));
    expect([reports.at(-1)?.message, model.get('/last')]).toEqual([SPENT, undefined]);
  });

  it('when they are accepted, and it is one of thousands that did not come', () => {
    const named = (count: number): unknown[] => [create([box('root', ...list(count, index => `c${index}`))])];
    const { ratio, reports } = timesAsLong([named(83), named(8_300)], 12_000, index => (index % 2 === 0 ? box('c5', 'z') : box('c5')));
    expect(ratio).toBeLessThan(3);
    expect(reports).toEqual([]);
  });
});

it('references that take the place of as many others are counted', () => {
  const [some, others] = ['a', 'b'].map(name => list(2_000, index => `${name}${index}`)) as [string[], string[]];
  const { reports, model } = flood([create([box('root', ...some, 'p'), box('p', ...others)])], 400, index => update(box('root', ...(index % 2 === 0 ? others : some), 'p')));
  expect([reports.map(({ message }) => message), model.get('/last')]).toEqual([[SPENT], undefined]);
});

it('the same call ends at the same message, however long it takes', () => {
  const ends = [0, 1].map(() => {
    const { model } = flood(nested, 2_000, index => data('/k', [index]));
    return model.get('/k');
  });
  expect(ends[0]).toEqual(ends[1]);
});

describe('200 honest messages in one call pass', () => {
  it('that each add a row to nested lists which nearly fill the surface, by paths of three parts', () => {
    const { reports, model } = flood([
      create([rowsOf('root', 'row', '/report/by/group'), rowsOf('row', 'cell', 'cells/of/kind'), text('cell')], { dataModel: { report: { by: { group: list(4_790, () => ({ cells: { of: { kind: [1] } } })) } } } }),
    ], 200, index => data(`/report/by/group/${4_790 + index}`, { cells: { of: { kind: [1] } } }));
    expect(reports).toEqual([]);
    expect([model.get('/report/by/group/4989/cells/of/kind/0'), model.get('/last')]).toEqual([1, 1]);
  });

  it('that each add a row to lists nested four deep, by paths of five parts', () => {
    const row = list(3, () => 0).reduce<unknown>(rows => ({ a: { b: { c: { d: { e: [rows] } } } } }), {});
    const { reports, model } = flood([
      create([rowsOf('root', 'l0', '/rows'), ...list(3, level => rowsOf(`l${level}`, `l${level + 1}`, 'a/b/c/d/e')), text('l3')], { dataModel: { rows: list(2_298, () => row) } }),
    ], 200, index => data(`/rows/${2_298 + index}`, row));
    expect(reports).toEqual([]);
    expect([model.get('/rows/2497'), model.get('/last')]).toEqual([row, 1]);
  });

  it('that each add a child to a parent of 6,000', () => {
    const { reports, model } = flood([create([box('root', ...list(6_000, index => `c${index}`))])], 200, index => update(box('root', ...list(6_001 + index, child => `c${child}`))));
    expect([reports, model.get('/last')]).toEqual([[], 1]);
  });
});

it('what a listener sends has a budget of its own, and counts in the call that woke it', () => {
  const { processor, reports, send } = page();
  send(...nested);
  const { dataModel } = processor.surface('s')!;
  let left = 3;
  dataModel.subscribe('/go', () => { if ((left -= 1) >= 0) processor.processMessages(list(500, index => data('/k', [index]))); });
  processor.processMessages([...list(3, index => data('/go', index)), data('/last', 1)]);
  expect(reports.map(({ message }) => message)).toEqual([SPENT]);
  expect([dataModel.get('/k'), dataModel.get('/last')]).toEqual([[499], undefined]);
});

// The work of one call (AS-5, FORMA-563). Each message here is small, and dear because of what is already there.
import { describe, expect, it } from 'vitest';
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

/** Sends `setup`, then in one call a write that is right, `count` of the messages, and a write that comes too late. */
function flood(setup: unknown[], count: number, message: (index: number) => unknown) {
  const { processor, errors, reports, send } = page();
  send(...setup);
  expect(errors()).toEqual([]);
  const messages = JSON.parse(JSON.stringify([data('/first', 1), ...list(count, message), data('/last', 1)])) as unknown[];
  const before = process.cpuUsage();
  send(...messages);
  const { user, system } = process.cpuUsage(before);
  return { ms: (user + system) / 1_000, reports, send, model: processor.surface('s')!.dataModel };
}

describe('one event of 1 MB', () => {
  it('of updates that nest one level too deep is refused message by message, because none of them is dear', () => {
    const { ms, reports, model } = flood(deep, 7_500, () => update(box('d50', 'zz'), text('zz')));
    expect(ms).toBeLessThan(3_000);
    expect(new Set(reports.map(({ code, path }) => `${code} ${path}`))).toEqual(new Set(['RECURSION_LIMIT_EXCEEDED /components']));
    expect([reports.length, model.get('/')]).toEqual([7_500, { first: 1, last: 1 }]);
  });

  it.each([
    ['refused updates of a parent with 9,000 children', wide, 8_500, () => update(box('root', 'root'))],
    ['writes that bring a row, under nested lists', nested, 11_000, (index: number) => data('/k', [index])],
    ['updates whose depth is measured again, and that are refused for something else', cut, 2_000, () => update(...list(12, index => box(`y${index}`, index === 11 ? 'a0' : `y${index + 1}`)), text('c', { '@call': '@index' }))],
    ['calls of @index that the root reaches', wide, 8_000, () => update(text('c5', { '@call': '@index' }))],
    ['updates of a component that 4,000 others hold', shared, 9_000, (index: number) => update(index % 2 === 0 ? box('x', 'y') : text('x'))],
  ])('of %s ends early, with one report for the rest', (_, setup, count, message) => {
    const { ms, reports, send, model } = flood(setup, count, message);
    expect(ms).toBeLessThan(3_000);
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

  it('that each add a child to a parent of 5,000', () => {
    const { reports, model } = flood([create([box('root', ...list(5_000, index => `c${index}`))])], 200, index => update(box('root', ...list(5_001 + index, child => `c${child}`))));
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

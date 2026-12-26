// The testing kit, as somebody uses it who wrote the example catalog in tests/fixtures/reports.
import { createComputed, createEffect, h, onError } from '@getforma/core';
import { afterEach, expect, it, vi } from 'vitest';
import { basicCatalog, createBasicCatalog } from '../../src/basic.js';
import type { Catalog, ComponentImplementation } from '../../src/index.js';
import { drawRecording, drawSurface, openScreen, type TestScreen } from '../../src/testing.js';
import { catalog as reports } from '../fixtures/reports/generated/page.js';
import { data, surface } from '../bridge/support.js';
import presses from '../fixtures/presses.json' with { type: 'json' };
import { watched } from '../inspector/support.js';

const screens: TestScreen[] = [];
const kept = (screen: TestScreen): TestScreen => { screens.push(screen); return screen; };
afterEach(() => { vi.restoreAllMocks(); for (const screen of screens.splice(0)) screen.dispose(); });

const PICKER = {
  id: 'root', component: 'PeriodPicker', label: 'Which quarters?', chosen: { '@path': '/chosen' }, tone: 'plain', mode: 'several',
  periods: [{ name: 'Q1', from: '2026-01-01' }, { name: 'Q2', from: '2026-04-01' }],
  apply: { event: { name: 'compare', context: { periods: { '@path': '/chosen' }, mode: 'several', reason: 'They differ.' } } },
};
const boxes = (screen: TestScreen): boolean[] => [...screen.element('root').querySelectorAll<HTMLInputElement>('label input')].map(({ checked }) => checked);
const text = (id: string, value: unknown) => ({ id, component: 'Text', text: value });

it('a component draws what the agent sent, follows the data, and says what a person did', async () => {
  const screen = kept(await drawSurface(reports, { components: [PICKER], dataModel: { chosen: ['Q1'] } }));
  expect([screen.element('root').querySelector('legend')?.textContent, boxes(screen)]).toEqual(['Which quarters?', [true, false]]);
  await screen.write('/chosen', ['Q2']);
  expect(boxes(screen)).toEqual([false, true]);
  screen.element('root').querySelector<HTMLInputElement>('[data-key=Q1]')!.click();
  expect(screen.data('/chosen')).toEqual(['Q2', 'Q1']);
  expect(screen.actions()).toEqual([]);
  screen.element('root').querySelector('button')!.click();
  expect(screen.actions()).toMatchObject([{ name: 'compare', surfaceId: 'surface', sourceComponentId: 'root', context: { periods: ['Q2', 'Q1'], mode: 'several', reason: 'They differ.' } }]);
});

it('a press of each button of tests/fixtures/presses.json sends what the kit of forma-a2ui sends for it', async () => {
  const { other, components, dataModel, actions } = presses;
  const screen = kept(await drawSurface([basicCatalog, { ...basicCatalog, id: other }], { components, dataModel } as Parameters<typeof drawSurface>[1]));
  for (const { sourceComponentId } of actions) screen.element(sourceComponentId).click();
  // As a server gets them.
  expect(JSON.parse(JSON.stringify(screen.actions()))).toEqual(actions.map(action => ({ ...action, timestamp: expect.any(String) })));
});

it('what is wrong with a message fails the test, with the place', async () => {
  const { chosen: _, ...without } = PICKER;
  await expect(drawSurface(reports, { components: [without] })).rejects.toThrow(/^The page reported VALIDATION_FAILED: .*\n {2}surface "surface"\n {2}component "root"\n {2}at \/components\/0\/chosen\nCall reports\(\) first if the test expects this\.$/);
  // Named by its parent, and never sent.
  await expect(drawSurface(basicCatalog, { components: [{ id: 'root', component: 'Column', children: ['a', 'b'] }, text('a', 'A')] })).rejects.toThrow(/^The page reported INTEGRITY_ERROR: .*b/);
  const screen = kept(openScreen(basicCatalog));
  await expect(screen.send({ version: '1.0', updateDataModel: { surfaceId: 'nobody', path: '/', value: 1 } })).rejects.toThrow('The page reported INTEGRITY_ERROR');
  // It was said once, and the screen goes on.
  await screen.send({ version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id, components: [text('root', 'Hello.')] } });
  expect(screen.element('root').textContent).toBe('Hello.');
});

it('an error that comes later is not lost: the next call throws it, or the end of the test, unless it was read', async () => {
  const formatNumber = { ...basicCatalog.functions.formatNumber!, execute: () => { throw new Error('the disk is full'); } };
  const broken: Catalog<ComponentImplementation> = { ...basicCatalog, functions: { ...basicCatalog.functions, formatNumber } };
  const components = [{ id: 'root', component: 'Text', text: { '@call': 'formatNumber', args: { value: 1 } } }];
  const open = (): TestScreen => openScreen(broken);
  const send = (screen: TestScreen): void => screen.processor.processMessages([{ version: '1.0', createSurface: { surfaceId: 's', catalogId: broken.id, components } }]);
  const calls: ((screen: TestScreen) => unknown)[] = [screen => screen.element('root'), screen => screen.data(), screen => screen.tree(), screen => screen.actions(), screen => screen.send(), screen => screen.write('/on', 1), screen => screen.dispose()];
  for (const call of calls) {
    const screen = open();
    send(screen);
    // The page says so a moment after it drew.
    await Promise.resolve();
    await expect((async () => call(screen))(), String(call)).rejects.toThrow(/The page reported \w+: [^]*thrown: Error: the disk is full/);
    screen.dispose();
    expect(document.body.childElementCount).toBe(0);
  }
  const screen = kept(open());
  send(screen);
  await Promise.resolve();
  expect(screen.reports().map(({ level }) => level)).toContain('error');
  expect(screen.element('root').textContent).toBeDefined();
});

it('a value of the wrong type in the data is a warning, which only reports() shows', async () => {
  const screen = kept(await drawSurface(reports, { components: [PICKER], dataModel: { chosen: 5 } }));
  expect(boxes(screen)).toEqual([false, false]);
  expect(screen.reports()).toMatchObject([{ code: 'DATA_ERROR', level: 'warning', componentId: 'root' }]);
});

it('a component that throws only when its data changes fails the test, and reports() has the error', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  /** Throws for "no", in a binding, in an effect or in a value that a binding reads. */
  const fragile = (where: string): Catalog<ComponentImplementation> => createBasicCatalog({ components: { Text: { impl: { render(context) {
    const value = context.prop('text', String);
    const said = (): string => {
      if (value() === 'no') throw new TypeError(`broken in a ${where}`);
      return value() ?? '';
    };
    if (where === 'effect') createEffect(() => { said(); });
    return h('p', null, { binding: said, computed: createComputed(said), effect: value }[where]);
  } } } } });
  const draw = async (where: string, value: string): Promise<TestScreen> => kept(await drawSurface(fragile(where), { components: [text('root', { '@path': '/t' })], dataModel: { t: value } }));

  for (const where of ['binding', 'effect', 'computed']) {
    const screen = await draw(where, 'yes');
    await expect(screen.write('/t', 'no'), where).rejects.toThrow(new RegExp(`^The page reported EXECUTION_ERROR: An error reached onError of @getforma/core \\(${where}\\)\\.\n {2}thrown: TypeError: broken in a ${where}\nCall reports`));
    // It was said once. The next one is another.
    await screen.write('/t', 'yes');
    await expect(screen.write('/t', 'no'), where).rejects.toThrow('thrown');
    // A test that expects it reads it.
    await screen.write('/t', 'yes');
    screen.processor.surface('surface')!.dataModel.set('/t', 'no');
    expect(screen.reports().map(({ code, level, detail }) => [code, level, String(detail)])).toEqual(Array(3).fill(['EXECUTION_ERROR', 'error', `TypeError: broken in a ${where}`]));
    screen.dispose();
    // At the first drawing too, whoever hears of it then.
    await expect(draw(where, 'no'), where).rejects.toThrow(`thrown: TypeError: broken in a ${where}`);
    expect(document.body.childElementCount).toBe(0);
  }
  // A screen that is gone hears nothing of the next one.
  const heard = vi.fn();
  const off = onError(heard);
  const gone = await draw('binding', 'yes');
  gone.dispose();
  const late = await draw('binding', 'yes');
  late.processor.surface('surface')!.dataModel.set('/t', 'no');
  expect([heard.mock.calls.length, late.reports().length, gone.reports().length]).toEqual([1, 1, 0]);
  off();
});

it('says which components are there when one is not, and asks which one is meant when there are more', async () => {
  const list = { id: 'root', component: 'Column', children: ['rows', 'late'] };
  const screen = kept(openScreen([basicCatalog, reports]));
  const create = (surfaceId: string, ...components: { id: string; component: string }[]) => screen.send({ version: '1.0', createSurface: { surfaceId, catalogId: basicCatalog.id, dataModel: { rows: ['one', 'two'] }, components } });
  expect(() => screen.data('/rows')).toThrow('Say which surface is meant. The page has none.');
  expect(() => screen.element('root')).toThrow('"root" is not on the page. It shows:\n  no surface');
  await create('a', list, { id: 'rows', component: 'List', children: { path: '/rows', componentId: 'row' } } as never, text('row', { '@path': '.' }));
  expect(() => screen.element('late')).toThrow('"late" is not on the page. It shows:\n  root: Column\n    rows: List\n      row: Text\n      row: Text\n    late: not sent (pending)');
  expect(() => screen.element('row')).toThrow('"row" is on the page 2 times. Say which one is meant: { index: 0 }.');
  expect([0, 1].map(index => screen.element('row', { index }).textContent)).toEqual(['one', 'two']);
  expect(() => screen.element('row', { index: 2 })).toThrow('Number 2 of "row" is not on the page.');
  await create('b', text('root', 'B'));
  expect(() => screen.element('root')).toThrow('Say which one is meant: { index: 0 }, or { surfaceId }.');
  expect(screen.element('root', { surfaceId: 'b' }).textContent).toBe('B');
  expect(() => screen.tree()).toThrow('Say which surface is meant. The page has "a", "b".');
  await expect(screen.write('/x', 1, 'c')).rejects.toThrow('There is no surface "c". The page has "a", "b".');
  await screen.write('/rows/0', 'three', 'a');
  expect([screen.data('/rows', 'a'), screen.element('row', { index: 0 }).textContent, screen.tree('b').text]).toEqual([['three', 'two'], 'three', 'B']);
});

it('draws in the place and with the settings of the page', async () => {
  const host = document.body.appendChild(document.createElement('section'));
  const screen = await drawSurface(basicCatalog, { components: [text('root', { '@call': 'formatNumber', args: { value: 1.5 } })] }, { host, label: 'Reports assistant', locale: 'de-DE' });
  expect([screen.host, screen.element('root').textContent, host.querySelector('.a2ui-surface')?.textContent?.startsWith('Reports assistant')]).toEqual([host, '1,5', true]);
  screen.dispose();
  expect(host.isConnected).toBe(false);
});

it('a recording is drawn as the page was at its end, with what a person typed', async () => {
  const set = watched();
  set.processor.processMessages([surface({ '@path': '/t' }, 's', { dataModel: { t: 'one' } }), data('/t', 'two'), { version: '1.0', updateDataModel: { surfaceId: 'gone', value: 1 } }]);
  set.processor.settle();
  set.processor.surface('s')!.dataModel.set('/t', 'typed');
  const screen = kept(await drawRecording(JSON.stringify(set.record()), basicCatalog));
  expect([screen.element('root').textContent, screen.data('/t')]).toEqual(['typed', 'typed']);
  // What the page refused is not sent again.
  expect(screen.reports()).toEqual([]);
  const early = kept(await drawRecording(JSON.stringify({ ...set.record(), steps: set.record().steps.slice(0, 1) }), [basicCatalog]));
  expect(early.element('root').textContent).toBe('one');
  // It goes on from there.
  await early.write('/t', 'three');
  expect(early.element('root').textContent).toBe('three');
  await expect(drawRecording('{}', basicCatalog)).rejects.toThrow(new TypeError('This is no recording that can be read: /format is missing.'));
  await expect(drawRecording('', basicCatalog)).rejects.toThrow(new TypeError('This is no recording: it is not JSON.'));
});

// What the inspector writes down of a run, how much of it, and what a recording of it does again.
import { describe, expect, it } from 'vitest';
import { batch, createEffect, createRoot } from '@getforma/core';
import { MAX_CHARACTERS, MAX_EVENTS, MAX_STEPS } from '../../src/inspector/log.js';
import { append, components, create, data, label, message, remove, shown, snapshot, surface } from '../bridge/support.js';
import { again, watched } from './support.js';

describe('a recording', () => {
  it('does again what the page did, all of it or one run', async () => {
    const set = watched();
    await set.run([snapshot([create('s', { sendDataModel: true, dataModel: { t: 'one' } }), components([label('root', { '@path': '/t' })])])]);
    const first = shown(set.processor);
    set.processor.surface('s')!.dataModel.set('/typed/name', 'Ada');
    const typed = shown(set.processor);
    await set.run([append([data('/t', 'two')]), snapshot([surface('b', 't')], 'b')]);
    const second = shown(set.processor);
    await set.run([snapshot([surface('again', 't')], 'b'), append([remove('s')])], {}, {});
    const last = shown(set.processor);

    expect(shown(again(set.record()))).toEqual(last);
    const runs = set.log.runs.items;
    expect(runs.map(({ status }) => status)).toEqual(['finished', 'finished', 'finished']);
    // A run ends where the next one starts, so what a person typed after it is its own.
    expect(runs.map(run => shown(again(set.record(run))))).toEqual([typed, second, last]);
    expect(runs.map(run => shown(again({ ...set.record(run), steps: [] })))).toEqual([{}, typed, second]);
    expect(typed).not.toEqual(first);
    expect(set.record(runs[1]).runs.map(({ id, events }) => [id, events.length])).toEqual([['r2', 4]]);
  });

  it('begins with the surfaces that were there before the inspector', async () => {
    const set = watched();
    set.stop();
    set.processor.processMessages([surface('early'), create('empty'), data('/list', [1, 2])]);
    const { watch } = await import('../../src/inspector/watch.js');
    const { Log } = await import('../../src/inspector/log.js');
    const { fold } = await import('./support.js');
    const { recordingOf } = await import('../../src/inspector/recording.js');
    const log = new Log(fold);
    watch(log, { processor: set.processor, client: set.client, frameOf: () => undefined });
    set.processor.processMessages([data('/list/0', 5)]);
    const recording = recordingOf(log, { catalogs: [] }, fold);
    expect(recording.steps).toHaveLength(1);
    expect(shown(again(recording))).toEqual(shown(set.processor));
  });

  it('knows which message of a call was refused, with what the page says of it, and leaves it out of a replay', () => {
    const set = watched();
    set.processor.processMessages([surface('a'), components([{ id: 'root', component: 'Text', text: 7 }]), data('/x', 1), message('updateDataModel', { surfaceId: 'nobody', value: 1 }), 'no message', { version: '0.9' }]);
    // The wrapper, one message, and what is neither.
    set.processor.processMessages({ messages: [data('/x', 2), components([{ id: 'root', component: 'Nope' }])] });
    set.processor.processMessages(data('/x', 3));
    set.processor.processMessages(undefined);
    const { items } = set.log.steps;
    expect(items.map(({ refused = false }) => refused)).toEqual([false, true, false, true, true, true, false, true, false, true]);
    expect(items.map(({ call }) => call)).toEqual([1, 1, 1, 1, 1, 1, 2, 2, 3, 4]);
    expect(set.log.reports.items.map(({ step, code, path }) => [items.findIndex(({ seq }) => seq === step), code, path])).toEqual(
      set.reports.map(({ code, path }, index) => [[1, 3, 4, 5, 7, 9][index], code, path]),
    );
    const recording = set.record();
    expect(recording.steps.filter(({ refused }) => refused)).toHaveLength(6);
    expect(shown(again(recording))).toEqual(shown(set.processor));
  });

  it('does not take an error that comes while the page draws for one of the last message', () => {
    const set = watched();
    set.processor.processMessages([create('s')]);
    const live = set.processor.surface('s')!;
    createRoot(() => createEffect(() => {
      if (live.component('root').type()) live.report({ code: 'DATA_ERROR', level: 'error', origin: 'message', message: 'A path cannot be read.', componentId: 'root' });
    }));
    set.processor.processMessages([data('/x', 1), components([label('root', 'x')])]);
    expect(set.reports.map(({ code }) => code)).toEqual(['DATA_ERROR']);
    expect(set.log.steps.items.map(({ refused = false }) => refused)).toEqual([false, false, false]);
    expect(set.log.reports.items[0]!.step).toBe(set.log.steps.items[2]!.seq);
  });

  it('puts an error that comes after several messages were read under the one that it is about', async () => {
    const set = watched();
    const steps = (): (string | undefined)[] => set.log.reports.items.map(({ step }) => set.log.steps.find(step)?.text);
    const error = (surfaceId: string, componentId?: string) => set.processor.report({ code: 'EXPRESSION_ERROR', level: 'error', origin: 'message', message: 'x', surfaceId, ...(componentId !== undefined && { componentId }) });
    const [b, more, title, other, wrong] = [surface('b', 'b'), data('/x', 1, 'b'), components([label('title', 'b')], 'b'), surface('c', 'c'), components([{ id: 'root', component: 'Text', text: 7 }], 'b')];
    set.processor.processMessages([b, more, title]);
    set.processor.processMessages([other, wrong]);
    set.processor.processMessages([data('/x', 1, 'c')]);
    set.log.reports.items = [];
    // The page draws after all of them: the message that sent the component, else the last that the surface has, and never one that was refused.
    error('b', 'root');
    error('b', 'title');
    error('b', 'never');
    error('b');
    expect(steps()).toEqual([b, title, title, title].map(each => JSON.stringify(each)));
    // Those are drawn by now. An error that comes later is one for what came later.
    await new Promise(resolve => setTimeout(resolve, 5));
    const later = data('/x', 2, 'b');
    set.processor.processMessages([later, data('/x', 3, 'c')]);
    error('b', 'root');
    error('nobody');
    expect(steps().slice(4)).toEqual([later, data('/x', 3, 'c')].map(each => JSON.stringify(each)));
    // The end of the run is about every surface.
    await new Promise(resolve => setTimeout(resolve, 5));
    set.processor.complete();
    error('b', 'root');
    expect(set.log.steps.find(set.log.reports.items.at(-1)!.step)?.end).toBe('complete');
  });

  it('has a listener that sends messages itself in the order in which they were applied', () => {
    const set = watched();
    set.processor.onSurfaceCreated(({ id }) => { if (id === 's') set.processor.processMessages([data('/from', 'the page'), surface('second', 't')]); });
    set.processor.processMessages([create('s'), data('/from', 'the agent'), components([{ id: 'root', component: 'Text', text: 7 }])]);
    expect(set.log.steps.items.map(({ refused = false, text }) => [Object.keys(JSON.parse(text!) as object)[1], refused])).toEqual([['createSurface', false], ['updateDataModel', false], ['createSurface', false], ['updateDataModel', false], ['updateComponents', true]]);
    expect(shown(again(set.record()))).toEqual(shown(set.processor));
  });

  it('counts what a person types as one step for each place', () => {
    const set = watched();
    set.processor.processMessages([create('s', { dataModel: { a: '', b: '' } })]);
    const { dataModel } = set.processor.surface('s')!;
    for (const text of ['A', 'Ad', 'Ada']) dataModel.set('/a', text);
    batch(() => dataModel.set('/b', 'x'));
    dataModel.set('/a', 'Bo');
    dataModel.set('/b', undefined);
    expect(() => dataModel.set('/a/b', 1)).toThrow('Cannot set path');
    expect(set.log.steps.items.slice(1).map(({ by, text }) => [by, (JSON.parse(text!) as { updateDataModel: { path: string; value: unknown } }).updateDataModel])).toEqual([
      ['person', { surfaceId: 's', path: '/a', value: 'Ada' }], ['person', { surfaceId: 's', path: '/b', value: 'x' }], ['person', { surfaceId: 's', path: '/a', value: 'Bo' }], ['person', { surfaceId: 's', path: '/b', value: null }],
    ]);
    expect(shown(again(set.record()))).toEqual(shown(set.processor));
  });

  it('keeps the last ten thousand of each, and still begins where the first kept one found the page', async () => {
    const set = watched();
    set.processor.processMessages([create('s', { dataModel: { n: -1 } }), surface('stays', 'old')]);
    const most = MAX_STEPS * 1.2;
    for (let n = 0; n < most; n += 1) set.processor.processMessages([data(`/${n % 3}`, n)]);
    const { items, dropped } = set.log.steps;
    expect(items.length).toBeGreaterThanOrEqual(MAX_STEPS);
    expect(items.length).toBeLessThanOrEqual(MAX_STEPS * 1.1);
    expect(items.length + dropped).toBe(most + 2);
    expect(dropped).toBeGreaterThan(0);
    const recording = set.record();
    // Not the messages that are gone, but what they came to.
    expect(recording.before).toHaveLength(4);
    expect(shown(again(recording))).toEqual(shown(set.processor));
    expect(set.log.steps.find(items[7]!.seq)).toBe(items[7]);
    expect(set.log.steps.find(items[0]!.seq - 1)).toBeUndefined();

    // And of the events, which no one response may have so many of.
    const half = Array.from({ length: MAX_EVENTS * 0.6 }, (_, value) => ({ type: 'CUSTOM', name: 'n', value }));
    for (const part of [half, half]) expect((await set.run(part)).status).toBe('finished');
    const { events } = set.log;
    expect(events.items.length).toBeGreaterThanOrEqual(MAX_EVENTS);
    expect(events.items.length).toBeLessThanOrEqual(MAX_EVENTS * 1.1);
    expect(events.items.length + events.dropped).toBe(2 * (half.length + 2));
    expect(events.items.at(-1)!.type).toBe('RUN_FINISHED');
  });

  it('holds so many characters and no more, however long one message is', () => {
    const set = watched();
    const long = 'x'.repeat(MAX_CHARACTERS / 8);
    for (let n = 0; n < 20; n += 1) set.processor.processMessages([create('s', { dataModel: { n, long } }), remove('s')]);
    const held = set.log.steps.items.reduce((all, { text = '' }) => all + text.length, 0);
    expect(held).toBeLessThanOrEqual(MAX_CHARACTERS);
    expect(held).toBeGreaterThan(MAX_CHARACTERS / 2);
    set.processor.processMessages([create('s', { dataModel: { long: 'y'.repeat(MAX_CHARACTERS + 1) } })]);
    expect(set.log.steps.items).toHaveLength(1);
    expect(MAX_EVENTS).toBe(10_000);
    // Nor does a report repeat all of an id that an agent made as long as a message, or a page the names of every surface it had.
    set.processor.processMessages([components([{ id: 'i'.repeat(100_000), component: 'Text', text: 7 }])]);
    expect(set.reports.at(-1)!.componentId).toHaveLength(100_000);
    expect(set.log.reports.items.at(-1)!.componentId).toHaveLength(4_000);
    for (let n = 0; n < 1_500; n += 1) set.log.name(`s${n}`, 'Assistant');
    expect([set.log.labels.size, set.log.labels.has('s0'), set.log.labels.has('s1499')]).toEqual([1_000, false, true]);
  });

  it('goes on when a page takes the client away in the middle of a run', async () => {
    const set = watched();
    const running = set.run([snapshot([surface('a')])]);
    await null;
    set.stop();
    expect((await running).status).toBe('finished');
    expect(Object.getOwnPropertyNames(set.processor)).toEqual([]);
    const { length } = set.log.steps.items;
    set.processor.processMessages([data('/x', 1)]);
    expect(set.log.steps.items).toHaveLength(length);
  });

  it('passes on through a function that someone put before its own, also after it is gone', () => {
    const set = watched();
    const seen: unknown[] = [];
    const ours = set.processor.processMessages.bind(set.processor);
    set.processor.processMessages = messages => { seen.push(messages); ours(messages); };
    set.processor.processMessages([surface('a')]);
    set.stop();
    set.processor.processMessages([surface('b', 't')]);
    expect([seen.length, set.processor.surfaceIds(), set.log.steps.items.length]).toEqual([2, ['s', 't'], 1]);
  });
});

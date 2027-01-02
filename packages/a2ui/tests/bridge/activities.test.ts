// Which activity a surface belongs to, what an activity shows without a surface, and what waits for the next request.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { worked } from '../../../ag-ui/tests/processor-time.js';
import { createSurfaceBridge } from '../../src/ag-ui.js';
import { MessageProcessor } from '../../src/engine.js';
import { append, BASIC, CANCELLED, components, create, data, label, page, patch, remove, shown, snapshot, status, surface, type Fields } from './support.js';

const activity = (id: string, messages: unknown[]): Fields => ({ id, role: 'activity', activityType: 'a2ui-surface', content: { a2ui_operations: messages } });
const restated = (...messages: Fields[]): Fields => ({ type: 'MESSAGES_SNAPSHOT', messages });
const textOf = (processor: MessageProcessor, id = 's'): unknown => processor.surface(id)?.component('root').property('text');

describe('one owner for a surface', () => {
  it('the activity that came last has it, and an older one draws nothing on it any more', async () => {
    const { run, processor, reports, contents, bridge, asked } = page();
    await run([snapshot([surface('First')], 'one')]);
    const live = processor.surface('s');
    await run([snapshot([surface('Second')], 'two')]);
    expect(processor.surface('s')).toBe(live);
    expect([textOf(processor), contents().length, reports]).toEqual(['Second', 2, []]);

    // The agent hears that its change was not drawn, and paints anew.
    await run([append([components([label('root', 'Late')])], 'one')]);
    expect(textOf(processor)).toBe('Second');
    expect(reports).toMatchObject([{ code: 'INTEGRITY_ERROR', surfaceId: 's' }]);
    expect(bridge.trusted()).toBe(false);
    await run([append([components([label('root', 'Mine')])], 'two')]);
    expect(textOf(processor)).toBe('Mine');
    expect(asked().forma.a2ui.messages).toMatchObject([{ error: { code: 'INTEGRITY_ERROR' } }]);
    // A full paint of the older one is the last to come, so it has the surface again.
    await run([snapshot([surface('Third')], 'one')]);
    await run([append([components([label('root', 'Fourth')])], 'one')]);
    expect(textOf(processor)).toBe('Fourth');
  });

  it('a paint that only says its activity again takes back what another one drew since, with its own data and not with theirs', async () => {
    const { run, processor } = page();
    const typed = (surfaceId: string, name: string): unknown => processor.surface(surfaceId)!.dataModel.set('/name', name);
    const both = [surface('Form', 'form', { dataModel: { name: '' } }), surface('List', 'list', { dataModel: { name: 'mine' } })];
    await run([snapshot(both)]);
    typed('form', 'Ada');
    await run([snapshot([surface('Their list', 'list', { dataModel: { name: 'theirs' } })], 'b')]);
    typed('list', 'typed into theirs');
    await run([snapshot(both, 'a', { metadata: { forma: { restated: { version: 1 } } } })]);
    // The form was this activity's all the time, so what a person typed there stays.
    const loaded = new MessageProcessor({ catalogs: [BASIC] });
    loaded.processMessages([surface('Form', 'form', { dataModel: { name: 'Ada' } }), both[1]]);
    expect(shown(processor)).toEqual(shown(loaded));
  });

  it('a change that makes a surface of another activity takes it over, whole', async () => {
    const { run, processor, reports, bridge } = page();
    await run([snapshot([surface('One')], 'one'), snapshot([surface('Other', 'other')], 'two')]);
    await run([append([create('s'), components([label('root', 'Two')])], 'two')]);
    expect([textOf(processor), textOf(processor, 'other'), reports]).toEqual(['Two', 'Other', []]);
    expect(bridge.trusted()).toBe(true);
  });

  it('an activity draws on its own surfaces and on no other', async () => {
    const { run, processor, errors } = page();
    await run([snapshot([surface('One')], 'one')]);
    await run([snapshot([surface('Other', 'other'), components([label('root', 'Intruder')]), remove()], 'two')]);
    expect([textOf(processor), textOf(processor, 'other')]).toEqual(['One', 'Other']);
    expect(errors()).toEqual([['INTEGRITY_ERROR', 's'], ['INTEGRITY_ERROR', 's']]);
  });

  it('a member that a newer agent puts on a message does not hide whose surface it is about', async () => {
    const { run, processor, errors } = page();
    const newer = (message: Fields, surfaceId: string): Fields => ({ trace: { surfaceId }, ...message });
    await run([snapshot([surface('One')], 'one'), snapshot([surface('Other', 'other')], 'two')]);
    const live = processor.surface('s');
    await run([snapshot([newer(surface('Again'), 'other')], 'one')]);
    expect([processor.surface('s') === live, textOf(processor), errors()]).toEqual([true, 'Again', []]);
    await run([append([newer(components([label('root', 'Intruder')]), 'other')], 'two')]);
    expect([textOf(processor), errors()]).toEqual(['Again', [['INTEGRITY_ERROR', 's']]]);
  });

  it('what an activity does not draw any more goes, and what the application made itself stays', async () => {
    const { run, processor } = page();
    processor.processMessages(surface('Mine', 'mine'));
    await run([snapshot([surface('One'), surface('Two', 't')])]);
    await run([snapshot([surface('Two', 't')])]);
    expect(processor.surfaceIds()).toEqual(['mine', 't']);
    await run([append([remove('t')])]);
    expect(processor.surfaceIds()).toEqual(['mine']);
  });

  it('a surface that is gone belongs to no activity, so one of that name that the application makes is its own', async () => {
    const { run, processor, errors } = page();
    await run([snapshot([surface('One')])]);
    processor.processMessages([remove(), surface('Mine')]);
    await run([append([components([label('root', 'Intruder')])])]);
    expect([textOf(processor), errors()]).toEqual(['Mine', [['INTEGRITY_ERROR', 's']]]);
  });

  it('other activities are not looked at, also when one becomes a surface or stops being one', async () => {
    const { run, processor, bridge } = page();
    const search = { ...snapshot([surface('No')], 'x'), activityType: 'search' };
    await run([search]);
    expect([processor.surfaceIds(), bridge.trusted()]).toEqual([[], false]);
    await run([snapshot([surface('Yes')], 'x')]);
    expect(textOf(processor)).toBe('Yes');
    await run([search]);
    expect(processor.surfaceIds()).toEqual([]);
  });

  it('a snapshot that says not to replace changes nothing', async () => {
    const { run, processor, bridge } = page();
    await run([{ ...snapshot([surface('One')]), replace: false }]);
    const live = processor.surface('s')!;
    live.dataModel.set('/typed', 'x');
    await run([{ ...snapshot([surface('Two')]), replace: false }]);
    expect(processor.surface('s')).toBe(live);
    expect([textOf(processor), live.dataModel.get('/typed'), bridge.trusted()]).toEqual(['One', 'x', true]);
    await run([{ type: 'ACTIVITY_SNAPSHOT', messageId: 'a', activityType: 'a2ui-surface', content: { a2ui_operations: [surface('Three')] } }]);
    expect(textOf(processor)).toBe('Three');
  });
});

describe('a conversation that is restated', () => {
  it('draws a new activity, leaves one it kept alone, and drops what it leaves out', async () => {
    const { run, processor, bridge, reports } = page();
    await run([snapshot([surface('One')], 'one'), snapshot([surface('Two', 't')], 'two')]);
    const one = processor.surface('s')!;
    one.dataModel.set('/typed', 'x');
    // Word for word, but not the same object.
    await run([restated(activity('one', [surface('One')]), activity('three', [surface('Three', 'u')]))]);
    expect(processor.surface('s')).toBe(one);
    expect(one.dataModel.get('/typed')).toBe('x');
    expect([processor.surface('t'), textOf(processor, 'u')]).toEqual([undefined, 'Three']);
    // It says nothing about activities, so they stay.
    await run([restated({ id: 'm', role: 'user', content: 'Hi' })]);
    expect(processor.surfaceIds()).toEqual(['s', 'u']);
    // Another content is a full paint. Without metadata it was the same.
    await run([restated({ ...activity('one', [surface('One')]), metadata: { a: 1 } }, activity('three', [surface('More', 'u')]))]);
    expect([one.dataModel.get('/typed'), textOf(processor, 'u'), reports, bridge.trusted()]).toEqual(['x', 'More', [], true]);
  });

  it('of two activities with one surface the later one has it', async () => {
    const { run, processor, reports } = page();
    await run([restated(activity('one', [surface('One')]), activity('two', [surface('Two')]))]);
    expect([textOf(processor), reports]).toEqual(['Two', []]);
    // The agent went back to a time before the later one, so the page does too.
    await run([restated(activity('one', [surface('One')]))]);
    expect([textOf(processor), reports]).toEqual(['One', []]);
    await run([append([components([label('root', 'One more')])], 'one')]);
    expect([textOf(processor), reports]).toEqual(['One more', []]);
  });

  it('a change of the older of two activities leaves the surface with the later one, and what a person typed in it', async () => {
    const { run, processor, reports, bridge } = page();
    const later = activity('two', [surface('Two')]);
    await run([restated(activity('one', [surface('One'), surface('Own', 'own')]), later)]);
    const live = processor.surface('s')!;
    live.dataModel.set('/typed', 'x');
    await run([restated(activity('one', [surface('One changed'), surface('Own changed', 'own')]), later)]);
    expect(processor.surface('s')).toBe(live);
    expect([textOf(processor), live.dataModel.get('/typed'), textOf(processor, 'own')]).toEqual(['Two', 'x', 'Own changed']);
    expect([reports, bridge.trusted()]).toEqual([[], true]);
  });

  it('what an activity gets back is that surface and no other of its own', async () => {
    const { run, processor } = page();
    const first = activity('one', [surface('One'), surface('Own', 'own')]);
    await run([restated(first, activity('two', [surface('Two')]))]);
    const own = processor.surface('own')!;
    own.dataModel.set('/typed', 'x');
    await run([restated(first, activity('two', [surface('Other', 'other')]))]);
    expect(processor.surface('own')).toBe(own);
    expect([textOf(processor), own.dataModel.get('/typed'), textOf(processor, 'other')]).toEqual(['One', 'x', 'Other']);
  });

  it('however it is restated, the page has what a page that is loaded with it has', async () => {
    const counts = { shared: 0, back: 0 };
    for (let seed = 1; seed <= 150; seed += 1) {
      let state = seed;
      const pick = (below: number): number => { state = (state * 48_271) % 2_147_483_647; return state % below; };
      const live = page();
      const contents = new Map<string, Fields[]>();
      for (let turn = 0; turn < 6; turn += 1) {
        for (const id of ['one', 'two', 'three']) {
          const what = pick(5);
          if (what === 0) contents.delete(id);
          else if (what < 4) contents.set(id, ['s', 't', 'u'].filter(() => pick(2)).flatMap(each => [surface(`${id} ${pick(3)}`, each), ...(pick(5) ? [] : [remove(each)])]));
        }
        // With none at all the snapshot would say nothing about activities.
        contents.set('last', [surface('Last', 'last')]);
        const had = live.processor.surfaceIds().length;
        const held = new Set(live.client.store.conversation().map(({ id }) => id));
        // The store keeps the place of an activity that it has, so the loaded page gets that order.
        const order = [...[...held].filter(id => contents.has(id)), ...[...contents.keys()].filter(id => !held.has(id))];
        await live.run([restated(...[...contents].map(([id, messages]) => activity(id, messages)))]);
        const loaded = page();
        await loaded.run([restated(...order.map(id => activity(id, contents.get(id)!)))]);
        expect(shown(live.processor), `seed ${seed}, turn ${turn}`).toEqual(shown(loaded.processor));
        expect(live.reports).toEqual([]);
        const made = [...contents.values()].flat().filter(message => 'createSurface' in message).length;
        if (made > live.processor.surfaceIds().length) counts.shared += 1;
        if (had > 0 && live.processor.surfaceIds().length > had) counts.back += 1;
      }
    }
    for (const count of Object.values(counts)) expect(count, JSON.stringify(counts)).toBeGreaterThan(100);
  }, 60_000);

  it('makes room before it draws: a page holds 32 surfaces', async () => {
    const { run, processor, reports } = page();
    const screens = (from: string): Fields[] => Array.from({ length: 32 }, (_, index) => activity(`${from}${index}`, [surface(from, `${from}-${index}`)]));
    await run([restated(...screens('old'))]);
    await run([restated(...screens('new'))]);
    expect([processor.surfaceIds().length, textOf(processor, 'new-31'), reports]).toEqual([32, 'new', []]);
  });
});

it('a flood of activities does not hang the page: each costs one look at the conversation', async () => {
  const { bridge, client, processor, run } = page();
  const flood = (count: number): Fields[] => Array.from({ length: count }, (_, index) => status({ status: 'failed' }, `f${index}`));
  const start = worked();
  await run(flood(4_000));
  expect(bridge.statuses()).toHaveLength(4_000);
  expect([client.store.status(), processor.surfaceIds()]).toEqual(['finished', []]);
  expect(worked() - start).toBeLessThan(10_000);
}, 30_000);

describe('a status', () => {
  it('replaces a surface, is replaced by one, and is listed in the order of its activities', async () => {
    const { run, bridge, processor } = page();
    await run([status({ status: 'building' }, 'one'), status({ status: 'failed', error: 'x' }, 'two'), snapshot([surface('Three')], 'three')]);
    expect(bridge.statuses()).toEqual([{ messageId: 'one', status: 'failed' }, { messageId: 'two', status: 'failed' }]);
    await run([snapshot([surface('One', 'o')], 'one'), status({ status: 'failed', error: 'x' }, 'three')]);
    expect(bridge.statuses()).toEqual([{ messageId: 'two', status: 'failed' }, { messageId: 'three', status: 'failed' }]);
    expect(processor.surfaceIds()).toEqual(['o']);
    await run([restated(activity('one', [surface('One', 'o')]))]);
    expect(bridge.statuses()).toEqual([]);
  });

  it('says so while the run is open, and is closed however the run ends', async () => {
    for (const end of [{ type: 'RUN_FINISHED' }, CANCELLED, { type: 'RUN_ERROR', message: 'x' }, null]) {
      const { run, bridge, client } = page();
      const seen = new Set<string>();
      client.store.subscribe(() => bridge.statuses().forEach(({ status }) => seen.add(status)));
      // The bridge hears of an event after the store's subscribers, so the next event shows it.
      await run({ events: [status({ status: 'building', progressTokens: 1 }), status({ status: 'retrying', attempt: 2 }), { type: 'STATE_SNAPSHOT', snapshot: {} }], end });
      expect([...seen]).toEqual(['building', 'retrying']);
      expect(bridge.statuses()).toEqual([{ messageId: 'a', status: 'failed' }]);
    }
  });

  it('is tracked, and keeps an entry that did not change the same object', async () => {
    const { createEffect, createRoot } = await import('@getforma/core');
    const { run, bridge } = page();
    const seen: unknown[] = [];
    createRoot(() => createEffect(() => { seen.push(bridge.statuses()); }));
    await run([status({ status: 'failed' }, 'one')]);
    const [first] = bridge.statuses();
    await run([status({ status: 'failed', error: 'other words' }, 'one'), status({ status: 'failed' }, 'two')]);
    expect(seen).toHaveLength(3);
    expect(bridge.statuses()[0]).toBe(first);
  });

  it('is a new entry when it failed after something else, and the old one when it only failed again', async () => {
    const [building, failed, bad] = [status({ status: 'building' }), status({ status: 'failed' }), create('s', { components: [{ id: 'root', component: 'Nope' }] })];
    const isNew = async (first: unknown[], second: unknown[]): Promise<boolean> => {
      const { run, bridge } = page();
      await run(first);
      const earlier = bridge.statuses();
      await run(second);
      expect(bridge.statuses()).toEqual([{ messageId: 'a', status: 'failed' }]);
      return !earlier.includes(bridge.statuses()[0]!);
    };
    expect([await isNew([failed], [building, failed]), await isNew([failed], [building]), await isNew([snapshot([bad])], [snapshot([bad])])]).toEqual([true, true, true]);
    // The page for work by hand says so of the filter that goes by it.
    expect([await isNew([failed], [failed]), await isNew([snapshot([bad])], [append([bad])])]).toEqual([false, false]);
  });

  it('all that are open when a run ends are closed in one step', async () => {
    const { createEffect, createRoot } = await import('@getforma/core');
    const { run, bridge } = page();
    const seen: string[] = [];
    createRoot(() => createEffect(() => { seen.push(bridge.statuses().map(({ status }) => status).join()); }));
    await run([status({ status: 'building' }, 'one'), status({ status: 'failed' }, 'two'), status({ status: 'retrying' }, 'three')]);
    expect(seen).toEqual(['', 'building', 'building,failed', 'building,failed,retrying', 'failed,failed,failed']);
    await run([]);
    expect(seen).toHaveLength(5);
  });

  it('is failed after a run whose surface the page refused, until there is one', async () => {
    const { run, bridge, processor } = page();
    const bad = create('s', { components: [{ id: 'root', component: 'Nope' }] });
    const failed = [{ messageId: 'a', status: 'failed' }];
    await run([snapshot([bad]), { type: 'STATE_SNAPSHOT', snapshot: {} }]);
    expect([processor.surfaceIds(), bridge.statuses()]).toEqual([[], failed]);
    await run([append([surface('Well')])]);
    expect([processor.surfaceIds(), bridge.statuses()]).toEqual([['s'], []]);
    // One that is mended in the same run was never lost.
    const mended = page();
    const seen: number[] = [];
    mended.client.store.subscribe(() => seen.push(mended.bridge.statuses().length));
    await mended.run([snapshot([bad]), append([surface('Well')])]);
    expect([Math.max(...seen), mended.bridge.statuses()]).toEqual([0, []]);
    // A surface that is there with a part refused has a frame, and one that was to go has nothing to show.
    await run([snapshot([surface('One', 'one'), components([{ id: 'root', component: 'Nope' }], 'one')], 'b'), snapshot([create('s', { components: 7 }), remove('s')], 'a')]);
    expect(bridge.statuses()).toEqual([]);
  });

  it('is failed no longer when another activity makes the surface that was refused, whatever becomes of it then', async () => {
    const bad = create('s', { components: [{ id: 'root', component: 'Nope' }] });
    const failed = (messageId: string): Fields => ({ messageId, status: 'failed' });
    for (const messages of [[surface('Good')], [surface('Good'), remove()]]) {
      const { run, bridge } = page();
      await run([snapshot([bad], 'one'), snapshot([bad], 'two')]);
      expect(bridge.statuses()).toEqual([failed('one'), failed('two')]);
      const seen: string[] = [];
      const { createEffect, createRoot } = await import('@getforma/core');
      createRoot(() => createEffect(() => { seen.push(bridge.statuses().map(({ messageId, status }) => `${messageId} ${status}`).join()); }));
      await run([status({ status: 'building' }, 'three'), snapshot(messages, 'three')]);
      expect(bridge.statuses()).toEqual([]);
      // Not for a moment did it say again that the old one failed.
      expect(seen.slice(0, 2)).toEqual(['one failed,two failed', 'one failed,two failed,three building']);
      expect(seen.slice(1)).not.toContain('one failed,two failed');
    }
  });

  it('is not the word for a surface that was there with a part refused, and that another activity took away', async () => {
    const { run, bridge, processor } = page();
    const torn = [surface('One'), components([{ id: 'root', component: 'Nope' }])];
    await run([snapshot(torn, 'one')]);
    await run([snapshot([create(), remove()], 'two')]);
    expect([processor.surfaceIds(), bridge.statuses()]).toEqual([[], []]);
    await run([snapshot(torn, 'one'), snapshot([create(), remove()], 'two')]);
    expect([processor.surfaceIds(), bridge.statuses()]).toEqual([[], []]);
  });

  it('is failed while one of several surfaces is missing, and a paint that takes a good one away for a refused one has failed', async () => {
    const { run, bridge, processor } = page();
    const bad = (id: string): Fields => create(id, { components: [{ id: 'root', component: 'Nope' }] });
    const failed = [{ messageId: 'a', status: 'failed' }];
    await run([snapshot([surface('One', 'one'), bad('two'), bad('three')])]);
    expect([processor.surfaceIds(), bridge.statuses()]).toEqual([['one'], failed]);
    await run([append([surface('Two', 'two')])]);
    expect(bridge.statuses()).toEqual(failed);
    await run([append([remove('three')])]);
    expect([processor.surfaceIds(), bridge.statuses()]).toEqual([['one', 'two'], []]);
    await run([append([remove('two'), bad('two')])]);
    expect([processor.surfaceIds(), bridge.statuses()]).toEqual([['one'], failed]);
    await run([snapshot([surface('One', 'one')])]);
    expect(bridge.statuses()).toEqual([]);
  });

  it('is not the word for a surface of which a part is missing: that is marked, however the run ends', async () => {
    for (const end of [{ type: 'RUN_FINISHED' }, CANCELLED, { type: 'RUN_ERROR', message: 'x' }, null]) {
      const { run, bridge, processor, errors } = page();
      await run({ events: [snapshot([create('s', { components: [{ id: 'root', component: 'Card', child: 'late' }] })])], end });
      expect([processor.surface('s')!.isUnresolved('late'), bridge.statuses()]).toEqual([true, []]);
      // The agent hears of it only when it came to its end.
      expect(errors()).toEqual(end?.type === 'RUN_FINISHED' && !('outcome' in end) ? [['INTEGRITY_ERROR', 's']] : []);
    }
  });

  it('that nobody knows, or content that is no list, draws nothing and warns the developer', async () => {
    for (const content of [{ status: 'pondering' }, {}, { a2ui_operations: { 0: surface('x') } }, { messages: [surface('x')] }, { a2ui_operations: JSON.stringify([surface('x')]) }]) {
      const { run, bridge, processor, reports } = page();
      await run([snapshot([surface('One')])]);
      await run([status(content)]);
      expect([processor.surfaceIds(), bridge.statuses()]).toEqual([[], []]);
      expect(reports.map(({ level }) => level)).toEqual(['warning']);
      // Nothing is on the page, so the agent paints in full.
      await run([]);
      expect(bridge.trusted()).toBe(false);
    }
  });
});

describe('what the next request says', () => {
  it('names a surface with up to 200 messages in its activity, and after that asks for a new start', async () => {
    const { run, bridge, asked } = page();
    await run([snapshot([create(), ...Array.from({ length: 198 }, (_, index) => data('/n', index))])]);
    await run([append([components([label('root', 'x')])])]);
    expect(bridge.trusted()).toBe(true);
    await run([append([data('/n', 0)])]);
    expect(asked().forma.surface).toEqual({ version: 1, surfaceId: 's' });
    expect(bridge.trusted()).toBe(false);
    await run([snapshot([surface('Anew')])]);
    expect(asked().forma).not.toHaveProperty('surface');
    expect(bridge.trusted()).toBe(true);
  });

  it('names a surface with up to 50,000 values in its activity, so that a change of as many still fits', async () => {
    const { run, bridge, processor, contents } = page();
    // The content, its list, the creation with its version and its ids, the data and the list in it are 9 values. A text
    // is one more for every 16 characters, and the id of the catalog is that long.
    const zeros = (count: number) => Array.from({ length: count }, () => 0);
    const others = 9 + Math.floor(BASIC.id.length / 16);
    const holding = (values: number) => snapshot([create('s', { dataModel: { rows: zeros(values - others) } })]);
    await run([holding(50_001)]);
    expect(bridge.trusted()).toBe(false);
    await run([holding(50_000)]);
    expect(bridge.trusted()).toBe(true);
    // The largest change that a server sends to it: the message, its version, its body, two texts in it and the list are 6.
    expect((await run([append([data('/rows', zeros(49_994))])])).status).toBe('finished');
    expect(processor.surface('s')!.dataModel.get('/rows')).toHaveLength(49_994);
    // The reader takes 100,000 values, and there is no room for one more.
    expect(bridge.trusted()).toBe(false);
    expect(await run([patch([{ op: 'add', path: '/more', value: 0 }])])).toMatchObject({ status: 'rejected', failure: { limit: 'maxPatchedValues' } });
    expect(contents()).toHaveLength(1);
  });

  it('counts a long text as many values, as the reader and the server do', async () => {
    const { run, bridge } = page();
    const others = 9 + Math.floor(BASIC.id.length / 16);
    const holding = (values: number) => snapshot([create('s', { dataModel: { note: 'x'.repeat((values - others) * 16) } })]);
    await run([holding(50_001)]);
    expect(bridge.trusted()).toBe(false);
    await run([holding(50_000)]);
    expect(bridge.trusted()).toBe(true);
    // The message is 6 values with the text itself. This is the largest that a server sends as a change.
    expect((await run([append([data('/note', 'x'.repeat(49_994 * 16))])])).status).toBe('finished');
    expect(await run([patch([{ op: 'add', path: '/more', value: 0 }])])).toMatchObject({ status: 'rejected', failure: { limit: 'maxPatchedValues' } });
  });

  it.each([[200, 100], [9_000, 3]])('no run fails when each writes a table of %i rows anew, %i times', async (rows, times) => {
    const { run, bridge, processor } = page();
    const table = (time: number) => Array.from({ length: rows }, () => Array.from({ length: 12 }, () => time));
    let paints = 0;
    for (let time = 0; time < times; time += 1) {
      const isChange = bridge.trusted();
      paints += Number(!isChange);
      const { status } = await run([isChange ? append([data('/rows', table(time))]) : snapshot([create('s', { dataModel: { rows: table(time) } })])]);
      expect([time, status, processor.surface('s')!.dataModel.get('/rows/0/0')]).toEqual([time, 'finished', time]);
    }
    // One paint for each 50,000 values of the small table. The large one is over that from the start.
    expect(paints).toBe(rows === 200 ? 5 : times);
  });

  it('of several surfaces it names the one the person used, else the last that was painted', async () => {
    const { run, asked, processor, bridge } = page();
    await run([snapshot([surface('One', 'one')], 'a'), snapshot([surface('Two', 'two')], 'b')]);
    const press = (surfaceId: string) => ({ name: 'go', surfaceId, sourceComponentId: 'root', timestamp: '2026-12-23T10:00:00Z', context: {} });
    await run([], { action: press('one') });
    expect(asked()).toMatchObject({ a2uiAction: { userAction: press('one') }, forma: { surface: { surfaceId: 'one' } } });
    await run([]);
    expect(asked().forma.surface).toMatchObject({ surfaceId: 'two' });
    await run([], { action: press('gone') });
    expect(asked().forma.surface).toMatchObject({ surfaceId: 'two' });
    await run([snapshot([surface('One again', 'one')], 'a')]);
    await run([]);
    expect(asked().forma.surface).toMatchObject({ surfaceId: 'one' });
    processor.processMessages([remove('one'), remove('two')]);
    expect(bridge.trusted()).toBe(false);
  });

  it('names every other surface that it is sure of beside the first, each once, and the last that was painted first', async () => {
    const { run, asked, processor } = page();
    processor.processMessages([surface('Of the application', 'own')]);
    await run([snapshot([surface('One', 'one')], 'a'), snapshot([surface('Two', 'two'), surface('Three', 'three')], 'b')]);
    await run();
    expect(asked().forma.surface).toEqual({ version: 1, surfaceId: 'three', others: ['two', 'one'] });
    const action = { name: 'go', surfaceId: 'two', sourceComponentId: 'root', timestamp: '2026-12-23T10:00:00Z', context: {} };
    await run([append([data('/n', 1, 'one')], 'a')], { action, shows: { n: 0 } });
    expect(asked().forma.surface).toEqual({ version: 1, surfaceId: 'two', shows: { n: 0 }, others: ['three', 'one'] });
    processor.processMessages([remove('three')]);
    await run([], { action: { ...action, surfaceId: 'one' } });
    expect(asked().forma.surface).toEqual({ version: 1, surfaceId: 'one', others: ['two'] });
    processor.processMessages([remove('two')]);
    await run();
    expect(asked().forma.surface).toEqual({ version: 1, surfaceId: 'one' });
  });

  it('a surface that is in doubt is not named, and the others are: what the page could not apply of one says nothing of them', async () => {
    const bad = components([{ id: 'root', component: 'Marquee' }], 'two');
    for (const order of [['one', 'two'], ['two', 'one']]) {
      const { run, asked, bridge, processor } = page();
      const paint = (surfaceId: string) => snapshot([surface(surfaceId, surfaceId)], surfaceId);
      await run(order.map(paint));
      await run([append([bad], 'two')]);
      // The application hears that something is wrong, and asks for what is missing.
      expect(bridge.trusted()).toBe(false);
      await run([paint('two')]);
      expect(asked().forma.surface).toEqual({ version: 1, surfaceId: 'one' });
      expect(bridge.trusted()).toBe(true);
      await run();
      expect(asked().forma.surface).toEqual({ version: 1, surfaceId: 'two', others: ['one'] });
      // What names no surface can be about any of them, and so can a change that does not apply.
      await run([append([7], 'two')]);
      await run(order.map(paint));
      expect(asked().forma.surface).toBe(undefined);
      await run([patch([{ op: 'remove', path: '/nothing' }], 'two')]);
      await run();
      expect(asked().forma.surface).toBe(undefined);
      expect(processor.surfaceIds().sort()).toEqual(['one', 'two']);
    }
  });

  it.each<[string, Fields, Fields[]]>([
    ['is about one that the page does not have', components([label('root', 'x')], 'nowhere'), []],
    ['is about one that the agent then takes away', components([{ id: 'root', component: 'Marquee' }], 'two'), [append([remove('two')], 'two')]],
    ['is about a new one that the agent then takes away', create('three', { catalogId: 'nobody-has-it' }), [append([remove('three')], 'two')]],
  ])('an error does not leave the page in doubt for good: it %s', async (_name, wrong, after) => {
    const { run, bridge, errors } = page();
    await run([snapshot([surface('One', 'one')], 'one'), snapshot([surface('Two', 'two')], 'two')]);
    await run([append([wrong], 'two')]);
    expect(errors()).toHaveLength(1);
    // While something is in doubt or missing the page says so, and no run without a full paint changes that.
    if (after.length > 0) {
      await run();
      expect(bridge.trusted()).toBe(false);
      await run(after);
    }
    expect([errors().length, bridge.trusted()]).toEqual([1, true]);
  });

  it('a surface that leaves takes only its own doubt with it', async () => {
    const { run, asked, bridge } = page();
    const ids = ['one', 'two', 'three'];
    await run(ids.map(id => snapshot([surface(id, id)], id)));
    await run(['two', 'three'].map(id => append([components([{ id: 'root', component: 'Marquee' }], id)], id)));
    await run([append([remove('two')], 'two')]);
    expect(bridge.trusted()).toBe(false);
    await run([snapshot([surface('Three', 'three')], 'three')]);
    expect(asked().forma.surface).toEqual({ version: 1, surfaceId: 'one' });
    expect(bridge.trusted()).toBe(true);
  });

  it('names the surfaces in the order in which the test page of the crate names them', async () => {
    const file = JSON.parse(readFileSync(resolve(import.meta.dirname, '../fixtures/named-surfaces.json'), 'utf8')) as { steps: { what: string; events: Fields[]; names: Fields }[] };
    expect(file.steps).toHaveLength(6);
    const { run, asked, reports } = page();
    for (const [at, { events }] of file.steps.entries()) {
      await run(events);
      if (at > 0) expect(asked().forma.surface, file.steps[at - 1]!.what).toEqual(file.steps[at - 1]!.names);
    }
    await run();
    expect(asked().forma.surface).toEqual(file.steps.at(-1)!.names);
    expect(reports).toEqual([]);
  });

  it.each([
    ['sixteen names beside the first, and no more', Array.from({ length: 20 }, (_, index) => `s${index}`), 16],
    ['as many as 1,024 bytes hold', Array.from({ length: 12 }, (_, index) => `${index + 10}${'x'.repeat(198)}`), 5],
    ['bytes, and not characters', Array.from({ length: 12 }, (_, index) => `${index + 10}${'é'.repeat(99)}`), 5],
    ['a name that fits to the byte', ['last', 'x'.repeat(1_024)].reverse(), 1],
    ['none that is a byte too long', ['last', 'x'.repeat(1_025)].reverse(), 0],
  ])('names other surfaces within bounds: %s', async (_name, ids, count) => {
    const { run, asked } = page();
    await run(ids.map(id => snapshot([surface(id, id)], `of ${id}`)));
    await run();
    const [first, ...others] = [...ids].reverse();
    const named = others.slice(0, count);
    expect(asked().forma.surface).toEqual({ version: 1, surfaceId: first, ...(count > 0 && { others: named }) });
  });

  it('a surface whose activity is due for a new start is not named beside another one either', async () => {
    const { run, asked } = page();
    await run([snapshot([surface('Long', 'long'), ...Array.from({ length: 200 }, (_, n) => data('/n', n, 'long'))], 'a'), snapshot([surface('Short', 'short')], 'b')]);
    await run();
    expect(asked().forma.surface).toEqual({ version: 1, surfaceId: 'short' });
  });

  it('a report waits until a run that carried it has started, and starts none by itself', async () => {
    const { run, requests, asked, processor, bridge } = page();
    await run([snapshot([surface('One')])]);
    const component = processor.surface('s')!;
    component.report({ code: 'EXECUTION_ERROR', level: 'error', origin: 'renderer', message: 'A component or a function threw.', componentId: 'root', detail: 'a secret' });
    component.report({ code: 'VALIDATION_FAILED', level: 'warning', origin: 'message', message: 'only a warning' });
    component.report({ code: 'EXECUTION_ERROR', level: 'error', origin: 'host', message: 'A callback of the application threw.' });
    expect([requests.length, bridge.trusted()]).toEqual([1, false]);
    const report = { version: '1.0', error: { code: 'EXECUTION_ERROR', message: 'A component or a function threw.', surfaceId: 's' } };
    await run({ response: () => Promise.reject(new TypeError('offline')) });
    await run({ response: () => new Response('{}', { status: 500 }) });
    // What comes up while the request is on its way belongs to the one after it.
    await run([snapshot([surface('Two'), components([label('root', 'x')], 'nowhere')])]);
    expect(asked().forma.a2ui.messages).toEqual([report]);
    await run([]);
    expect(asked().forma.a2ui.messages).toMatchObject([{ error: { code: 'INTEGRITY_ERROR', surfaceId: 'nowhere' } }]);
    await run([]);
    expect(asked().forma.a2ui).not.toHaveProperty('messages');
  });

  it('a report waits on when the response has only an earlier run', async () => {
    const { run, asked, client } = page();
    await run([data('/', 1, 'nowhere')].map(message => snapshot([message])));
    const events = [{ type: 'RUN_STARTED', threadId: 't', runId: 'old' }, { type: 'RUN_FINISHED', threadId: 't', runId: 'old' }];
    await run({ response: () => new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: {"type"', { headers: { 'Content-Type': 'text/event-stream' } }) });
    expect(client.store.status()).toBe('truncated');
    const first = asked().forma.a2ui.messages;
    await run([]);
    expect(asked().forma.a2ui.messages).toEqual(first);
    expect(first).toHaveLength(1);
  });

  it('keeps the first 32 reports, and none that would grow every request', async () => {
    const { run, asked } = page();
    const bad = (surfaceId: string): Fields => data('/', 1, surfaceId);
    await run([snapshot([bad('x'.repeat(5_000)), ...Array.from({ length: 40 }, (_, index) => bad(`s${index}`))])]);
    await run([]);
    const sent = asked().forma.a2ui.messages as { error: { surfaceId: string } }[];
    expect(sent.map(({ error }) => error.surfaceId)).toEqual(Array.from({ length: 32 }, (_, index) => `s${index}`));
  });

  it('carries the data of the surfaces that return it, and of no other', async () => {
    const { run, asked, processor } = page();
    await run([snapshot([create('form', { sendDataModel: true, dataModel: { note: '' } }), create('report', { dataModel: { secret: 1 } })])]);
    expect(asked().forma.a2ui).not.toHaveProperty('a2uiRendererDataModel');
    processor.surface('form')!.dataModel.set('/note', 'typed');
    await run([]);
    expect(asked().forma.a2ui.a2uiRendererDataModel).toEqual({ version: '1.0', surfaces: { form: { note: 'typed' } } });
    // More than a server takes. With it no request would get through until the person deletes the text.
    processor.surface('form')!.dataModel.set('/note', 'é'.repeat(600_000));
    await run([]);
    expect(asked().forma.a2ui).not.toHaveProperty('a2uiRendererDataModel');
    expect(asked().forma).toHaveProperty('surface');
  });

  it('leaves the data out while it holds more than 50,000 values, however few its bytes', async () => {
    const { run, asked, processor } = page();
    await run([snapshot([create('form', { sendDataModel: true, dataModel: { note: '' } })])]);
    const { dataModel } = processor.surface('form')!;
    const sends = async (values: unknown): Promise<boolean> => {
      dataModel.set('/', values);
      await run([]);
      return 'a2uiRendererDataModel' in asked().forma.a2ui;
    };
    // `{"version":"1.0","surfaces":{"form":{"rows":[0,0]}}}` is 7 by the count of a server: 1, four braces and brackets, and two commas.
    const rows = (values: number): Fields => ({ rows: Array.from({ length: values - 5 }, () => 0) });
    const weight = (value: unknown): number => 1 + (JSON.stringify({ version: '1.0', surfaces: { form: value } }).match(/[,{[]/g) ?? []).length;
    expect([weight(rows(50_000)), weight(rows(50_001))]).toEqual([50_000, 50_001]);
    expect(await sends(rows(50_000))).toBe(true);
    expect(await sends(rows(50_001))).toBe(false);
    // What stands in a text is no value.
    expect(await sends({ note: `"${',[{'.repeat(40_000)}\\"` })).toBe(true);
    expect(await sends({ [`"${'\\",['.repeat(20_000)}`]: 1 })).toBe(true);
  });

  it('counts the press and the data together, and the press goes first', async () => {
    const { run, bridge, processor } = page();
    await run([snapshot([create('form', { sendDataModel: true, dataModel: { note: '' } })])]);
    const { dataModel } = processor.surface('form')!;
    const pressed = async (context: Fields): Promise<{ action: unknown; hasData: boolean }> => {
      const { forwardedProps } = await bridge.input({ action: { name: 'go', surfaceId: 'form', sourceComponentId: 'root', timestamp: '2026-12-23T10:00:00Z', context } });
      const { a2uiAction, forma } = forwardedProps as { a2uiAction: { userAction: { context: unknown } }; forma: { a2ui: Fields } };
      return { action: a2uiAction.userAction.context, hasData: 'a2uiRendererDataModel' in forma.a2ui };
    };
    // Each fits alone. A server refuses a request with more than 100,000 values or 2,097,152 bytes.
    for (const half of [Array.from({ length: 30_000 }, () => 0), 'x'.repeat(600_000)]) {
      dataModel.set('/', { half } as never);
      expect(await pressed({ small: 1 })).toEqual({ action: { small: 1 }, hasData: true });
      expect(await pressed({ half })).toEqual({ action: { half }, hasData: false });
      dataModel.set('/', { note: 'typed' });
      expect(await pressed({ half })).toEqual({ action: { half }, hasData: true });
    }
  });

  it('describes the page in both ways, and its catalogs only when the author says so', async () => {
    const document = vi.fn(() => Promise.resolve({ catalogId: 'urn:own', protocolVersion: '1.0', components: { Text: { type: 'object' } } }));
    const catalogs = [{ ...BASIC, id: 'urn:own', components: { Text: BASIC.components.Text! }, document }, BASIC];
    for (const inlineCatalogs of [undefined, true]) {
      const bridge = createSurfaceBridge(new MessageProcessor({ catalogs }), inlineCatalogs === undefined ? {} : { inlineCatalogs });
      expect(document).not.toHaveBeenCalled();
      const { forwardedProps, context } = await bridge.input();
      const { a2uiRendererCapabilities: declared } = (forwardedProps as { forma: { a2ui: { a2uiRendererCapabilities: { '1.0': Fields } } } }).forma.a2ui;
      expect(declared['1.0'].supportedCatalogIds).toEqual(['urn:own', BASIC.id]);
      expect('inlineCatalogs' in declared['1.0']).toBe(inlineCatalogs === true);
      // Upstream reads the first entry only, and writes A2UI 0.9 without the version.
      expect(context).toHaveLength(1);
      expect(JSON.parse(context![0]!.value)).toEqual({ catalogId: 'urn:own', protocolVersion: '1.0', components: { Text: inlineCatalogs ? { type: 'object' } : {} } });
    }
    const none = await createSurfaceBridge(new MessageProcessor({ catalogs: [] })).input();
    expect(none.context).toEqual([]);
  });

  it('claims nothing when nobody said how the last run ended', async () => {
    const { run, bridge, client, asked } = page();
    await run([snapshot([surface('One')])]);
    expect(bridge.trusted()).toBe(true);
    const hooks = bridge.hooks(client.store);
    hooks.onRequest({ threadId: 't', runId: 'lost', messages: [] });
    expect(bridge.trusted()).toBe(false);
    await run([]);
    expect(asked().forma).not.toHaveProperty('surface');
    expect(bridge.trusted()).toBe(false);
  });
});

it('a surface that is not complete when its run ends is reported, unless the run was cancelled', async () => {
  const half = [create(), components([{ id: 'root', component: 'Column', children: ['late'] }])];
  const { run, bridge, errors } = page();
  await run([snapshot(half)]);
  expect(errors()).toEqual([['INTEGRITY_ERROR', 's']]);
  expect(bridge.trusted()).toBe(false);
  const stopped = page();
  await stopped.run({ events: [snapshot(half)], end: CANCELLED });
  expect(stopped.errors()).toEqual([]);
  expect(stopped.bridge.trusted()).toBe(false);
});

it('after dispose it follows nothing, and the surfaces are still there', async () => {
  const { run, bridge, processor, asked } = page();
  await run([snapshot([surface('One')])]);
  bridge.dispose();
  await run([snapshot([surface('Two')]), patch([{ op: 'remove', path: '/a2ui_operations/0' }])]);
  expect(textOf(processor)).toBe('One');
  processor.processMessages(data('/', 1, 'nowhere'));
  await run([]);
  expect(asked().forma.a2ui).not.toHaveProperty('messages');
  expect(Object.keys(shown(processor))).toEqual(['s']);
});

describe('a page that asks for its thread again', () => {
  const restate = (content: Fields) => ({ type: 'MESSAGES_SNAPSHOT', messages: [{ id: 'q', role: 'user', content: 'One?' }, { id: 'a', role: 'activity', activityType: 'a2ui-surface', content }] });
  const log = { a2ui_operations: [surface('One'), components([label('root', 'Two')])] };

  it('says so with the member of its own, and with no other request', async () => {
    const { run, asked } = page();
    await run([], { replay: true });
    expect((asked().forma as Fields).replay).toEqual({ version: 1 });
    await run([], {});
    expect(asked().forma).not.toHaveProperty('replay');
  });

  it('draws the surface of a snapshot, is sure of it once the run ended, and asks for changes from then on', async () => {
    const { run, bridge, processor, asked, reports, client } = page();
    let during: boolean | undefined;
    client.store.subscribe(() => { if (processor.surface('s')) during ??= bridge.trusted(); });
    await run([restate(log), { type: 'STATE_SNAPSHOT', snapshot: { n: 1 } }], { replay: true });
    expect([during, bridge.trusted(), processor.surface('s')?.component('root').definition()]).toEqual([false, true, label('root', 'Two')]);
    await run([append([components([label('root', 'Three')])])]);
    expect(asked().forma.surface).toEqual({ version: 1, surfaceId: 's' });
    expect(processor.surface('s')?.component('root').definition()).toEqual(label('root', 'Three'));
    expect(reports).toEqual([]);
  });

  it('is not sure of it when the run before it was cut, which the end of the answer says', async () => {
    for (const answer of [{ events: [restate(log)], end: CANCELLED }, { events: [restate(log)], end: null }]) {
      const { run, bridge, processor, asked } = page();
      await run(answer, { replay: true });
      expect([processor.surfaceIds(), bridge.trusted()]).toEqual([['s'], false]);
      await run([snapshot([surface('Anew')])], { paint: true });
      expect(asked().forma).not.toHaveProperty('surface');
      expect(bridge.trusted()).toBe(true);
    }
  });

  it('leaves out the state its surface was drawn from when a request has no room for it, and is painted in full', async () => {
    const { run, asked } = page();
    await run([snapshot([create('s', { sendDataModel: true, components: [label('root', 'x')], dataModel: { rows: Array.from({ length: 30_000 }, () => 0) } })])]);
    const shows = (length: number) => ({ paint: true, shows: Array.from({ length }, () => 0) });
    await run([], shows(19_000));
    expect(asked().forma.surface).toMatchObject({ surfaceId: 's' });
    await run([], shows(21_000));
    expect(asked().forma).not.toHaveProperty('surface');
    expect(asked().forma.a2ui).toHaveProperty('a2uiRendererDataModel');
  });

  it('gives the room to the press first, then to the data, then to that state', async () => {
    const { run, bridge } = page();
    await run([snapshot([create('s', { sendDataModel: true, components: [label('root', 'x')], dataModel: { rows: [] } })])]);
    const zeros = (length: number): number[] => Array.from({ length }, () => 0);
    const sent = async (press: number, state: number): Promise<unknown[]> => {
      const action = { name: 'go', surfaceId: 's', sourceComponentId: 'root', timestamp: '2026-12-23T10:00:00Z', context: { rows: zeros(press) } };
      const { forwardedProps } = await bridge.input({ action, shows: zeros(state) });
      const { a2uiAction, forma } = forwardedProps as { a2uiAction: { userAction: unknown }; forma: { surface?: unknown; a2ui: Fields } };
      expect(a2uiAction.userAction).toEqual(action);
      return ['a2uiRendererDataModel' in forma.a2ui, forma.surface !== undefined];
    };
    expect(await sent(20_000, 20_000)).toEqual([true, true]);
    expect(await sent(30_000, 30_000)).toEqual([true, false]);
    expect(await sent(49_998, 1)).toEqual([false, false]);
  });
});

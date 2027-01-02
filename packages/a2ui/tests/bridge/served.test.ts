// A surface that came in the document, drawn by a server: what the bridge makes of the paint that the page hands over
// (docs/design/agent-ui/BRIDGE.md 2.3 and 2.7, SSR.md 4.4).
import { describe, expect, it } from 'vitest';
import { append, components, create, data, FAILED, label, page, shown, snapshot, surface } from './support.js';

/** What the server painted, as its block names it. */
const PAINT = [create('s', { components: [label('root', { '@path': '/title' })], dataModel: { title: 'Orders' } })];
const ACTIVITY = 'a2ui-surface-s';

/** A page that took the surface over: the engine has applied the paint, and the bridge is told or not. */
function served(told = true) {
  const set = page();
  set.processor.processMessages(PAINT);
  const live = set.processor.surface('s');
  if (told) set.bridge.served({ messageId: ACTIVITY, messages: PAINT });
  return { ...set, live };
}

describe('a surface that came in the document', () => {
  it('is kept as it is by the full paint of the first run, with what a person typed since', async () => {
    const { run, processor, live, reports, bridge } = served();
    live!.dataModel.set('/note', 'typed');
    await run([snapshot([create('s', { components: [{ id: 'root', component: 'Column', children: ['title'] }, label('title', { '@path': '/title' })], dataModel: { title: 'Orders today' } })], ACTIVITY)]);
    expect(processor.surface('s')).toBe(live);
    expect(shown(processor).s).toMatchObject({ data: { title: 'Orders today' } });
    expect(reports).toEqual([]);
    expect(bridge.trusted()).toBe(true);
  });

  it('is made anew by the same paint when nobody told the bridge of it', async () => {
    const { run, processor, live } = served(false);
    await run([snapshot(PAINT, ACTIVITY)]);
    expect(processor.surface('s')).toBeDefined();
    expect(processor.surface('s')).not.toBe(live);
  });

  it('is named by no request before the store has its activity: the first run paints in full, and the second gets a change', async () => {
    const { run, asked, bridge, processor, live, contents } = served();
    // No store holds the activity yet, and nothing can put it there but an event. A change to it could not be applied.
    expect(bridge.trusted()).toBe(false);
    await run([snapshot(PAINT, ACTIVITY)]);
    expect(asked().forma.surface).toBeUndefined();
    expect(bridge.trusted()).toBe(true);
    await run([append([data('/title', 'Orders today')], ACTIVITY)]);
    expect(asked().forma.surface).toEqual({ version: 1, surfaceId: 's' });
    expect(processor.surface('s')).toBe(live);
    expect(shown(processor).s).toMatchObject({ data: { title: 'Orders today' } });
    expect(contents()).toHaveLength(1);
  });

  it('stays on the page when a server sends a change in the first run all the same, and is painted in full after that', async () => {
    const { run, asked, bridge, processor, live, client } = served();
    await run([append([data('/title', 'Lost')], ACTIVITY)]);
    // The store has no such activity, so nothing was applied: the surface is in doubt, and not gone.
    expect(client.store.warnings()).toEqual([`not-an-activity:${ACTIVITY}`]);
    expect([processor.surface('s') === live, shown(processor).s, bridge.trusted()]).toMatchObject([true, { data: { title: 'Orders' } }, false]);
    await run([snapshot(PAINT, ACTIVITY)]);
    expect(asked().forma.surface).toBeUndefined();
    expect(bridge.trusted()).toBe(true);
  });

  it('is in doubt like any other after a run that failed', async () => {
    const { run, bridge, processor, live } = served();
    await run({ events: [snapshot(PAINT, ACTIVITY)], end: FAILED });
    expect(bridge.trusted()).toBe(false);
    // And then a full paint does not keep it.
    await run([snapshot(PAINT, ACTIVITY)]);
    expect(processor.surface('s')).not.toBe(live);
  });

  it('belongs to the activity that the server named: an older one draws nothing on it', async () => {
    const { run, errors, processor } = served();
    await run([snapshot([create('other', { components: [label('root', 'Other')] })], 'a2ui-surface-other'), append([components([label('root', 'Taken')], 's')], 'a2ui-surface-other')]);
    expect(errors()).toEqual([['INTEGRITY_ERROR', 's']]);
    expect(shown(processor).s).toMatchObject({ components: [{ id: 'root', component: 'Text', text: { '@path': '/title' } }] });
  });

  it('returns its data as that of the document until a run has brought it, whatever else has come, so that an empty field is no word of the person', async () => {
    const paint = [create('s', { components: [label('root', 'Orders')], sendDataModel: true, dataModel: { note: '' } })];
    const { processor, bridge, run, asked } = page();
    processor.processMessages(paint);
    bridge.served({ messageId: ACTIVITY, messages: paint });
    const returned = (note: string, more: object = {}) => ({ a2uiRendererDataModel: { version: '1.0', surfaces: { s: { note } } }, ...more });
    // A run that failed or brought no surface has changed nothing of that.
    for (const answer of [{ events: [], end: FAILED }, { events: [snapshot([create('other', { components: [label('root', 'Other')], sendDataModel: true, dataModel: { text: '' } })], 'a2ui-surface-other')], end: FAILED }]) {
      await run(answer);
      expect(asked().forma.a2ui).toMatchObject(returned('', { fromDocument: ['s'] }));
    }
    await run([snapshot(paint, ACTIVITY)]);
    // The other surface has come, so what stands there is the person's.
    expect(asked().forma.a2ui).toMatchObject({ a2uiRendererDataModel: { surfaces: { s: { note: '' }, other: { text: '' } } }, fromDocument: ['s'] });
    processor.surface('s')!.dataModel.set('/note', 'typed');
    await run({ events: [], end: FAILED });
    await run();
    expect(asked().forma.a2ui).toMatchObject(returned('typed'));
    expect(asked().forma.a2ui).not.toHaveProperty('fromDocument');
  });

  it('that is gone when the paint is handed over counts as one that the page refused', async () => {
    const set = page();
    set.bridge.served({ messageId: ACTIVITY, messages: [surface('Never applied')] });
    await set.run();
    expect(set.bridge.statuses()).toEqual([{ messageId: ACTIVITY, status: 'failed' }]);
    expect(set.bridge.trusted()).toBe(false);
  });
});

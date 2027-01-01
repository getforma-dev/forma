import { createEffect, createRoot } from '@getforma/core';
import { describe, expect, it } from 'vitest';
import { MessageProcessor, resolveDynamic, type Catalog, type SurfaceModel } from '../../src/engine.js';
import { catalogFromDocument } from '../../src/testing.js';
import { readExamples } from '../../../../scripts/agent-ui-codegen/a2ui-corpus.mjs';
import { readUpstreamJson } from '../conformance/suites.js';
import { CATALOG, components, create, data, evaluationOf, remove, start, startSurface } from './support.js';

const text = (id: string, value = id): Record<string, unknown> => ({ id, component: 'Text', text: value });

describe('a message', () => {
  it('is reported and passed over when it is not one, and the rest of the call runs', () => {
    const { processor, reports } = start();
    processor.processMessages([
      null, 'text', [create('nested')], { version: '1.0' }, { version: '0.9', createSurface: { surfaceId: 'old' } }, { createSurface: { surfaceId: 'bare' } }, { version: { toString: 1 }, createSurface: { surfaceId: 'odd' } },
      { version: '1.0', createSurface: { surfaceId: 'two' }, deleteSurface: { surfaceId: 'ok' } }, { version: '1.0', createSurface: { surfaceId: 7 } },
      { version: '1.0', createSurface: 'text' }, { version: '1.0', repaint: { surfaceId: 'ok' } }, create('ok'),
    ]);
    expect(reports.map(({ code, path, surfaceId }) => [code, path, surfaceId])).toEqual([
      ['VALIDATION_FAILED', '', ''], ['VALIDATION_FAILED', '', ''], ['VALIDATION_FAILED', '', ''], ['VALIDATION_FAILED', undefined, ''],
      ['VALIDATION_FAILED', '/version', 'old'], ['VALIDATION_FAILED', '/version', 'bare'], ['VALIDATION_FAILED', '/version', 'odd'], ['VALIDATION_FAILED', undefined, ''],
      ['VALIDATION_FAILED', '/surfaceId', ''], ['VALIDATION_FAILED', '', ''], ['VALIDATION_FAILED', undefined, 'ok'],
    ]);
    expect(processor.surfaceIds()).toEqual(['ok']);
  });

  it('may come alone, and a property it should not have is passed over, with a warning for each', () => {
    const { processor, reports } = start();
    processor.processMessages({ ...create('s', { newer: true }), also: 1 });
    expect(processor.surfaceIds()).toEqual(['s']);
    expect(reports.map(({ code, level, path, surfaceId }) => [code, level, path, surfaceId])).toEqual([['VALIDATION_FAILED', 'warning', '/newer', 's'], ['VALIDATION_FAILED', 'warning', '/also', 's']]);
  });

  it('of a function call is passed over with one warning', () => {
    const { processor, reports } = startSurface();
    const call = { version: '1.0', callRendererFunction: { surfaceId: 's', functionCallId: '1', callFunction: { '@call': 'f', catalogId: 'c' } } };
    processor.processMessages([call, call]);
    expect(reports).toEqual([{ code: 'VALIDATION_FAILED', level: 'warning', origin: 'message', message: expect.stringContaining('not supported'), surfaceId: 's' }]);
  });
});

describe('the wrapper of a list', () => {
  it('is read as its list, and may hold none', () => {
    const { processor, reports } = start();
    processor.processMessages({ messages: [create('one'), create('two')] });
    processor.processMessages({ messages: [] });
    expect([processor.surfaceIds(), reports]).toEqual([['one', 'two'], []]);
  });

  it('holds nothing but a list, and is no message of one', () => {
    const { processor, reports } = start();
    const inner = create('never');
    for (const sent of [{ messages: inner }, { messages: [inner], version: '1.0' }, { messages: null }, [{ messages: [inner] }], { messages: { messages: [inner] } }]) processor.processMessages(sent);
    expect(reports.map(({ code, level }) => [code, level])).toEqual(Array(5).fill(['VALIDATION_FAILED', 'error']));
    expect(processor.surfaceIds()).toEqual([]);
  });

  it('may throw when it is read, and that is reported', () => {
    const { processor, codes } = start();
    expect(() => processor.processMessages({ get messages() { throw new Error('boom'); } })).not.toThrow();
    expect(codes()).toEqual([['EXECUTION_ERROR', '']]);
  });
});

it('a catalog for another version of the protocol is not one of the page, whoever names it', () => {
  const old = { ...CATALOG, id: 'urn:test:old', protocolVersion: '0.9' } as unknown as Catalog;
  const { processor, reports } = start({ catalogs: [old, CATALOG, { ...old, id: CATALOG.id }] });
  processor.processMessages([create('a', { catalogId: old.id }), create('s'), components({ id: 'x', component: 'Text', '@catalogId': old.id }), components({ id: 'x', component: 'Text', text: { '@call': 'f', catalogId: old.id } }), components(text('ok'))]);
  expect(reports.map(({ code, path, message }) => [code, path, message.includes(old.id)])).toEqual([['CATALOG_NOT_FOUND', '/catalogId', true], ['CATALOG_NOT_FOUND', '/components/0', true], ['CATALOG_NOT_FOUND', '/components/0/text', true]]);
  expect([processor.surfaceIds(), processor.surface('s')!.componentIds(), processor.surface('s')!.resolveCatalog()]).toEqual([['s'], ['ok'], CATALOG]);
});

describe('a message that the caller still holds', () => {
  it('is copied: what the caller changes afterwards reaches nothing', () => {
    const { processor } = start();
    const sent = { version: '1.0', createSurface: {
      surfaceId: 's', catalogId: CATALOG.id, metadata: { extensions: { com_example: 1 } }, dataModel: { rows: [{ n: 1 }] }, components: [{ id: 'a', component: 'Text', style: { color: 'red' } }],
    } };
    processor.processMessages(sent);
    const { metadata, dataModel, components: [first] } = sent.createSurface;
    metadata.extensions.com_example = dataModel.rows[0]!.n = 2;
    first!.style.color = 'blue';
    const surface = processor.surface('s')!;
    expect([surface.metadata(), surface.dataModel.get('/'), surface.component('a').property('style')]).toEqual([{ extensions: { com_example: 1 } }, { rows: [{ n: 1 }] }, { color: 'red' }]);
  });

  it('is read once after it is measured, so what was checked is what is stored', () => {
    // Whichever read turns, the id that is stored is one that the check saw.
    for (let turn = 1; turn <= 8; turn += 1) {
      const { processor, surface, codes } = startSurface();
      let reads = 0;
      processor.processMessages(components({ component: 'Text', get id() { reads += 1; return reads < turn ? 'ok' : '__proto__'; } }));
      expect(reads).toBe(2);
      expect([surface.componentIds(), codes().length], `turn ${turn}`).toEqual(turn > 2 ? [['ok'], 0] : [[], 1]);
    }
  });

  it('may throw when it is read, and the rest of the call runs', () => {
    const { processor, reports } = start();
    const boom = (): never => { throw new Error('boom'); };
    const list: unknown[] = [{ version: '1.0', get createSurface() { return boom(); } }, null, create('after')];
    Object.defineProperty(list, 1, { get: boom });
    expect(() => processor.processMessages(list)).not.toThrow();
    expect(reports.map(({ code, surfaceId }) => [code, surfaceId])).toEqual([['EXECUTION_ERROR', ''], ['EXECUTION_ERROR', '']]);
    expect(processor.surfaceIds()).toEqual(['after']);
  });
});

describe('a message is applied whole or not at all', () => {
  it('stores no component of a message with a bad one, and keeps what was there', () => {
    const { processor, surface, reports } = startSurface({ components: [text('root', 'first')] });
    processor.processMessages([
      components(text('root', 'second'), { id: 'b' }, text('c')),
      components(text('root', 'third'), { ...text('d'), '@catalogId': 'urn:none' }),
      components(text('e')),
    ]);
    expect(reports.map(({ code, path }) => [code, path])).toEqual([['VALIDATION_FAILED', '/components/1/component'], ['CATALOG_NOT_FOUND', '/components/1']]);
    expect(surface.componentIds()).toEqual(['root', 'e']);
    expect(surface.component('root').property('text')).toBe('first');
  });

  it.each([
    ['a component', { dataModel: { a: 1 }, components: [text('root'), { ...text('b'), '@catalogId': 'urn:none' }] }, 'CATALOG_NOT_FOUND'],
    ['its data', { dataModel: { constructor: 1 }, components: [text('root')] }, 'DATA_ERROR'],
    ['its catalog', { catalogId: 'urn:none' }, 'CATALOG_NOT_FOUND'],
  ])('makes no surface when %s is bad, and refuses what follows', (_name, body, code) => {
    const { processor, codes } = start();
    const created: string[] = [];
    processor.onSurfaceCreated(({ id }) => created.push(id));
    processor.processMessages([create('s', body), components(text('root'))]);
    expect(codes()).toEqual([[code, 's'], ['INTEGRITY_ERROR', 's']]);
    expect([processor.surfaceIds(), created]).toEqual([[], []]);
  });

  it('has the data of createSurface in place before its components, and both before the listeners', () => {
    const { processor } = start();
    const seen: unknown[] = [];
    processor.onSurfaceCreated(surface => seen.push(surface.componentIds(), resolveDynamic(surface.component('root').property('text'), evaluationOf(surface))));
    processor.processMessages(create('s', { dataModel: { title: 'Hello' }, components: [{ id: 'root', component: 'Text', text: { '@path': '/title' } }] }));
    expect(seen).toEqual([['root'], 'Hello']);
  });

  it('shows an effect no state between two messages of a call', () => {
    const { processor, surface, model } = startSurface({ dataModel: { n: 0 } });
    const seen: unknown[] = [];
    createRoot(() => createEffect(() => { seen.push([surface.component('a').property('text'), model.get('/n')]); }));
    processor.processMessages([components(text('a', '1')), data('/n', 1), components(text('a', '2')), data('/n', 2)]);
    expect(seen).toEqual([[undefined, 0], ['2', 2]]);
  });
});

it('an effect that sends messages does not run again for what the listeners read', () => {
  const { processor } = start();
  processor.onSurfaceCreated(surface => { surface.component('a').property('text'); });
  let runs = 0;
  createRoot(() => createEffect(() => {
    runs += 1;
    processor.processMessages(create('s', { components: [text('a', 'first')] }));
  }));
  processor.processMessages(components(text('a', 'second')));
  expect([runs, processor.surface('s')!.component('a').property('text')]).toEqual([1, 'second']);
});

describe('a surface', () => {
  it('has one life: made once, gone once, and its id may be used again', () => {
    const { processor, codes } = start();
    const deleted: string[] = [];
    processor.onSurfaceDeleted(id => deleted.push(id));
    processor.processMessages([create('s', { dataModel: { a: 1 } }), create('s', { dataModel: { a: 2 } })]);
    expect(codes()).toEqual([['INTEGRITY_ERROR', 's']]);
    const first = processor.surface('s')!;
    expect(first.dataModel.get('/a')).toBe(1);
    let ended = 0;
    first.onDisposed(() => { ended += 1; });
    first.onDisposed(() => { ended += 10; })();
    processor.processMessages([remove(), remove(), create('s', { catalogId: undefined })]);
    expect([ended, deleted, codes().length]).toEqual([1, ['s'], 1]);
    expect(processor.surface('s')).not.toBe(first);
    first.onDisposed(() => { ended += 1; });
    processor.processMessages(remove());
    expect(ended).toBe(1);
  });

  it('gives what createSurface said', () => {
    const metadata = { extensions: { com_example: 1 } };
    const { surface } = startSurface({ sendDataModel: true, metadata });
    expect([surface.id, surface.rootId, surface.catalogId, surface.sendDataModel, surface.metadata()]).toEqual(['s', 'root', CATALOG.id, true, metadata]);
    expect(startSurface().surface.sendDataModel).toBe(false);
  });

  it('draws a component from the catalog it names, else from its default, and from no other', () => {
    const other: Catalog = { ...CATALOG, id: 'urn:test:other' };
    const { processor, codes } = start({ catalogs: [CATALOG, other] });
    processor.processMessages([
      create('s', { components: [text('a'), { ...text('b'), '@catalogId': other.id }] }),
      create('bare', { catalogId: undefined, components: [{ ...text('b'), '@catalogId': other.id }] }),
      { version: '1.0', updateComponents: { surfaceId: 'bare', components: [text('a')] } },
    ]);
    const [s, bare] = [processor.surface('s')!, processor.surface('bare')!];
    expect([s.component('a').catalog(), s.component('b').catalog(), bare.component('b').catalog()]).toEqual([CATALOG, other, other]);
    expect([s.resolveCatalog(), s.resolveCatalog(other.id), s.resolveCatalog('urn:none'), bare.resolveCatalog()]).toEqual([CATALOG, other, undefined, undefined]);
    expect(codes()).toEqual([['CATALOG_NOT_FOUND', 'bare']]);
    // The same component from another catalog is another component.
    const seen: unknown[] = [];
    createRoot(() => createEffect(() => { seen.push(s.component('a').catalog()?.id); }));
    processor.processMessages(components({ ...text('a'), '@catalogId': other.id }));
    expect(seen).toEqual([CATALOG.id, other.id]);
  });

  it('sends no action once it is gone', () => {
    const { processor, surface, actions } = startSurface();
    const action = { name: 'go', surfaceId: 's', sourceComponentId: 'b', timestamp: '', context: {} };
    surface.dispatch(action);
    processor.processMessages(remove());
    surface.dispatch(action);
    expect(actions).toEqual([action]);
  });
});

describe('the processor', () => {
  // The proof's minor: a processor that was disposed still made surfaces.
  it('reports and applies nothing after dispose', () => {
    const { processor, surface, reports } = startSurface({ dataModel: { a: 1 } });
    const seen: string[] = [];
    processor.onSurfaceDeleted(id => seen.push(`deleted ${id}`));
    processor.onSurfaceCreated(({ id }) => seen.push(`created ${id}`));
    surface.onDisposed(() => seen.push('ended'));
    processor.dispose();
    expect(seen.splice(0)).toEqual(['ended', 'deleted s']);
    processor.onReport(report => reports.push(report));
    processor.processMessages([create('late'), 'nonsense', components(text('a'))]);
    expect([processor.surfaceIds(), reports, seen]).toEqual([[], [], []]);
    processor.dispose();
    expect(seen).toEqual([]);
  });

  it('stops in the middle of a call when a listener disposes it', () => {
    const { processor, reports } = start();
    processor.onSurfaceCreated(() => processor.dispose());
    processor.processMessages([create('a'), create('b'), 'nonsense']);
    expect([processor.surfaceIds(), reports]).toEqual([[], []]);
  });

  it('lets a listener go', () => {
    const { processor } = start();
    const seen: string[] = [];
    const listener = (surface: SurfaceModel): void => { seen.push(surface.id); };
    const stop = processor.onSurfaceCreated(listener);
    processor.onSurfaceCreated(listener);
    stop();
    stop();
    processor.processMessages(create('a'));
    expect(seen).toEqual(['a']);
  });

  it('gives every surface one environment, with the language of the document unless it is told another', () => {
    document.documentElement.lang = 'de-CH';
    try {
      const { processor, surface } = startSurface();
      processor.processMessages(create('t'));
      expect(surface.environment).toBe(processor.surface('t')!.environment);
      expect([surface.environment.locale, surface.environment.timeZone]).toEqual(['de-CH', undefined]);
      const [before, now, after] = [Date.now(), surface.environment.now().getTime(), Date.now()];
      expect(before <= now && now <= after).toBe(true);
    } finally {
      document.documentElement.removeAttribute('lang');
    }
    expect(startSurface().surface.environment.locale).toMatch(/^[a-z]{2}/);
    const now = new Date(0);
    const { environment } = startSurface({}, { locale: 'fr', timeZone: 'Europe/Paris', now: () => now, onOpenUrl: () => false }).surface;
    expect([environment.locale, environment.timeZone, environment.now(), environment.onOpenUrl?.('x')]).toEqual(['fr', 'Europe/Paris', now, false]);
  });

  it('takes the first of two catalogs with one id', () => {
    const second: Catalog = { ...CATALOG };
    expect(startSurface({}, { catalogs: [CATALOG, second] }).surface.resolveCatalog()).toBe(CATALOG);
  });

  it('keeps two processors apart', () => {
    const [first, second] = [startSurface({ dataModel: { a: 1 } }), startSurface({ dataModel: { a: 2 } })];
    first.processor.processMessages([data('/a', 3), remove()]);
    expect([second.model.get('/a'), second.reports, new MessageProcessor({ catalogs: [] }).surfaceIds()]).toEqual([2, [], []]);
  });
});

// The proof's minor: `null` at the root reached further than the data.
it('a null at the root of one surface leaves its components, its subscriptions and every other surface as they were', () => {
  const { processor, surface, model, reports } = startSurface({ dataModel: { a: 1 }, components: [text('root')] });
  processor.processMessages(create('t', { dataModel: { a: 1 } }));
  const told: unknown[] = [];
  model.subscribe('/a', value => told.push(value));
  for (const message of [data('/', null), { version: '1.0', updateDataModel: { surfaceId: 's', value: null } }]) {
    processor.processMessages([data('/a', 5), message]);
    expect(model.get('/')).toEqual({});
  }
  expect([surface.componentIds(), processor.surface('t')!.dataModel.get('/'), model.activeSubscriptions, reports]).toEqual([['root'], { a: 1 }, 1, []]);
  processor.processMessages(data('/a', 2));
  expect(told).toEqual([5, undefined, 5, undefined, 2]);
});

it('takes every example of the Basic Catalog, and holds what they sent', () => {
  const catalog = catalogFromDocument(readUpstreamJson('catalogs/basic/v1/catalog.json'));
  const examples = readExamples();
  expect(examples.length).toBeGreaterThan(40);
  for (const { file, messages } of examples) {
    const { processor, reports } = start({ catalogs: [catalog] });
    processor.processMessages(messages);
    expect(reports, file).toEqual([]);
    const sent = messages.flatMap(message => (message.createSurface ?? message.updateComponents)?.components ?? []) as { id: string }[];
    const held = processor.surfaceIds().flatMap(id => processor.surface(id)!.componentIds().map(component => processor.surface(id)!.component(component).definition()));
    expect(held, file).toEqual(expect.arrayContaining([...new Map(sent.map(component => [component.id, component])).values()]));
    expect(held.length, file).toBeGreaterThan(0);
    processor.dispose();
  }
});

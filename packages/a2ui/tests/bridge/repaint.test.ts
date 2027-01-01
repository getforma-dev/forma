// A full paint over a surface that is on the page: it stays where it can, and it always ends as a fresh page would have it.
import { describe, expect, it } from 'vitest';
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, renderSurfaces } from '../../src/index.js';
import { append, BASIC, components, create, data, label, message, page, patch, remove, shown, snapshot, surface, type Fields } from './support.js';

/** The page that never had anything else. */
function fresh(...messages: unknown[]): Fields {
  const processor = new MessageProcessor({ catalogs: [BASIC], locale: 'en-US' });
  processor.processMessages(messages);
  return shown(processor);
}
const column = (...children: string[]): Fields => ({ id: 'root', component: 'Column', children });
const FORM = [create('s', { sendDataModel: true, metadata: { extensions: { a: 1 } } }), components([column('note', 'total'), { id: 'note', component: 'TextField', label: 'Note', value: { '@path': '/note' } }, label('total', { '@path': '/total' })]), data('/', { note: '', total: 1 })];

describe('a full paint of a live surface', () => {
  const kept: [string, unknown[]][] = [
    ['the same content', FORM],
    ['other data', [...FORM.slice(0, 2), data('/', { note: 'x', total: 2 })]],
    ['no data', FORM.slice(0, 2)],
    ['one message', [create('s', { sendDataModel: true, metadata: { extensions: { a: 1 } }, components: (FORM[1] as { updateComponents: { components: unknown } }).updateComponents.components, dataModel: { total: 3 } })]],
    ['one component more', [...FORM, components([column('note', 'total', 'more'), label('more', 'More')])]],
    ['another component under an id', [...FORM, components([{ id: 'note', component: 'Divider' }])]],
    ['a tree turned around, in two messages', [FORM[0], components([column('total'), { id: 'total', component: 'Card', child: 'note' }]), components([label('note', 'x')])]],
    ['a creation that says the default out loud', [create('s', { sendDataModel: true, metadata: { extensions: { a: 1 } }, dataModel: {} }), FORM[1]]],
  ];
  it.each(kept)('keeps the surface for %s', async (_name, next) => {
    const { run, processor, reports } = page();
    await run([snapshot(FORM)]);
    const live = processor.surface('s');
    live!.dataModel.set('/note', 'typed');
    await run([snapshot(next)]);
    expect(processor.surface('s')).toBe(live);
    expect(shown(processor)).toEqual(fresh(...next));
    expect(reports).toEqual([]);
  });

  it('leaves what a person typed when the thread only says the surface again, also after a run that broke off', async () => {
    const restated = { metadata: { forma: { restated: { version: 1 } } } };
    for (const [more, next, note] of [
      [restated, FORM, 'typed'],
      // What stands beside the messages is no other message.
      [{ ...restated, content: { a2ui_operations: FORM, 'forma.leftBehind': true } }, FORM, 'typed'],
      // Another version of the mark, no mark, and content that this page has never drawn: as the thread has it.
      [{ metadata: { forma: { restated: { version: 2 } } } }, FORM, ''],
      [{}, FORM, ''],
      [restated, [...FORM.slice(0, 2), data('/', { note: 'x', total: 2 })], 'x'],
    ] as const) {
      const { run, processor, reports, bridge } = page();
      await run([snapshot(FORM)]);
      const live = processor.surface('s')!;
      live.dataModel.set('/note', 'typed');
      await run({ end: null });
      expect(bridge.trusted()).toBe(false);
      await run([snapshot(next, 'a', more)]);
      expect(processor.surface('s')!.dataModel.get('/note')).toBe(note);
      expect(processor.surface('s') === live).toBe(note === 'typed');
      // It is as good as a full paint: the page may ask for changes from here on.
      expect(bridge.trusted()).toBe(true);
      expect(reports).toEqual([]);
    }
  });

  const rebuilt: [string, unknown[]][] = [
    ['another catalog setting', [message('createSurface', { surfaceId: 's', sendDataModel: true, metadata: { extensions: { a: 1 } } })]],
    ['data that is not to be returned', [create('s', { metadata: { extensions: { a: 1 } } }), ...FORM.slice(1)]],
    ['other metadata', [create('s', { sendDataModel: true, metadata: { extensions: { a: 2 } } }), ...FORM.slice(1)]],
    ['a component that is gone', [FORM[0], components([column('total'), label('total', 'x')])]],
    ['a surface that is deleted and made again', [...FORM, remove(), surface('Again')]],
  ];
  it.each(rebuilt)('makes it anew for %s', async (_name, next) => {
    const { run, processor, reports } = page();
    await run([snapshot(FORM)]);
    const live = processor.surface('s');
    await run([snapshot(next)]);
    expect(processor.surface('s')).toBeDefined();
    expect(processor.surface('s')).not.toBe(live);
    expect(shown(processor)).toEqual(fresh(...next));
    expect(reports).toEqual([]);
  });

  it('makes it anew after anything that puts it in doubt', async () => {
    const { run, processor } = page();
    await run([snapshot(FORM)]);
    const live = processor.surface('s');
    await run({ events: [], end: null });
    await run([snapshot(FORM)]);
    expect(processor.surface('s')).not.toBe(live);
    expect(shown(processor)).toEqual(fresh(...FORM));
  });

  it('leaves the focus where it is, and takes it only with a surface that is made anew', async () => {
    const host = document.body.appendChild(document.createElement('main'));
    const { run, processor } = page({ options: { catalogs: [basicCatalog] } });
    const views = renderSurfaces(processor as MessageProcessor<never>, host, { label: 'Agent' });
    const screen = (words: string): Fields => create('s', { components: [column('go', 'words'), { id: 'go', component: 'Button', child: 'go_label', action: { event: { name: 'go' } } }, label('go_label', 'Go'), label('words', words)] });
    const button = (): HTMLButtonElement => host.querySelector('button')!;
    await run([snapshot([screen('One')])]);
    const first = button();
    first.focus();
    await run([snapshot([screen('Two')])]);
    expect([host.textContent!.includes('Two'), button() === first, document.activeElement === first]).toEqual([true, true, true]);
    // After a run that did not finish nobody knows what is there.
    await run({ end: null });
    await run([snapshot([screen('Three')])]);
    expect([host.textContent!.includes('Three'), button() === first, document.activeElement === first]).toEqual([true, false, false]);
    views.dispose();
    host.remove();
  });

  it('makes it anew for another catalog, with the same components', async () => {
    const twin = { ...BASIC, id: 'urn:twin' };
    const { run, processor, reports } = page({ options: { catalogs: [BASIC, twin] } });
    const under = (catalogId: string): unknown[] => [create('s', { catalogId }), ...FORM.slice(1)];
    await run([snapshot(under(BASIC.id))]);
    await run([snapshot(under(twin.id))]);
    expect([processor.surface('s')!.catalogId, reports]).toEqual([twin.id, []]);
  });

  it('keeps one surface of an activity and makes the other anew, when only that one is in doubt', async () => {
    const both = (words: string): unknown[] => [surface(words, 's'), surface(words, 't')];
    const { run, processor } = page();
    await run([snapshot(both('One'))]);
    await run({ end: null });
    await run([snapshot([surface('Alone')], 'b')]);
    const [s, t] = [processor.surface('s'), processor.surface('t')];
    await run([snapshot(both('Two'))]);
    expect([processor.surface('s') === s, processor.surface('t') === t]).toEqual([true, false]);
    expect(shown(processor)).toEqual(fresh(...both('Two')));
  });

  it('makes it anew when the way to the new one would pass a cap that neither of them does', async () => {
    const rows = (count: number): Fields[] => Array.from({ length: count }, () => ({ name: 'x' }));
    // Two nodes for a row, so 6,000 rows are too many. The new surface has them and draws the other list.
    const list = (path: string, more: Fields): unknown[] => [create(), components([{ id: 'root', component: 'List', children: { componentId: 'row', path } }, { id: 'row', component: 'Card', child: 'name' }, label('name', { '@path': 'name' })]), data('/', more)];
    const next = list('/b', { a: rows(6_000), b: rows(1) });
    const { run, processor, bridge } = page();
    await run([snapshot(list('/a', { a: rows(1), b: rows(1) }))]);
    await run([snapshot(next)]);
    expect(shown(processor)).toEqual(fresh(...next));
    expect(bridge.trusted()).toBe(true);
  });

  it('draws nothing in between, whichever way it goes', async () => {
    for (const [, next] of [...kept, ...rebuilt]) {
      const { run, processor } = page();
      await run([snapshot(FORM)]);
      const seen: unknown[] = [];
      processor.surface('s')!.dataModel.subscribe('/total', value => seen.push(value));
      const deletions: number[] = [];
      processor.onSurfaceDeleted(() => deletions.push(processor.surfaceIds().length));
      await run([snapshot(next)]);
      expect(seen.length).toBeLessThanOrEqual(1);
      expect(deletions.length).toBeLessThanOrEqual(2);
    }
  });

  it('a growing paint, as a middleware sends while a model writes, keeps one surface from its first picture on', async () => {
    const { run, processor, bridge } = page();
    const made: string[] = [];
    processor.onSurfaceCreated(({ id }) => made.push(id));
    const rows = ['a', 'b', 'c', 'd'].map(name => ({ name }));
    await run(rows.map((_, index) => snapshot([...FORM.slice(0, 2), data('/', { note: '', total: index, rows: rows.slice(0, index + 1) })])));
    expect(made).toEqual(['s']);
    expect(processor.surface('s')!.dataModel.get('/rows')).toEqual(rows);
    expect(bridge.trusted()).toBe(true);
  });
});

describe('a component that an update left behind', () => {
  const whole = (...more: Fields[]): Fields => create('s', { components: [column('a'), label('a', 'x'), label('left', 'y'), ...more] });
  /** As a server of ours paints it. */
  const marked = (...messages: unknown[]): Fields => snapshot(messages, 'a', { content: { a2ui_operations: messages, 'forma.leftBehind': true } });
  const LOST = [['INTEGRITY_ERROR', 's']];

  it('is no mistake in a full paint whose server says so: the agent hears nothing, and the surface stays from run to run', async () => {
    const { run, processor, reports, bridge, asked } = page();
    await run([marked(whole())]);
    const live = processor.surface('s');
    for (let runs = 0; runs < 2; runs += 1) {
      await run([marked(whole())]);
      expect(asked().forma).toMatchObject({ surface: { surfaceId: 's' } });
      expect(asked().forma.a2ui.messages).toBeUndefined();
      expect(processor.surface('s')).toBe(live);
    }
    expect([reports, bridge.trusted()]).toEqual([[], true]);
    // It is there for an update that names it again.
    await run([append([components([column('left')])])]);
    expect([reports, processor.surface('s')?.componentIds().includes('left')]).toEqual([[], true]);
  });

  it('is one in a paint that says nothing of it, and so is anything else that is wrong in a paint that does', async () => {
    const plain = page();
    await plain.run([snapshot([whole()])]);
    expect(plain.errors()).toEqual(LOST);
    // A child that never came, and a component that came after the paint and that nothing names.
    const missing = page();
    await missing.run([marked(create('s', { components: [column('gone'), label('left', 'y')] }))]);
    expect(missing.reports.map(({ componentId }) => componentId)).toEqual(['root']);
    const later = page();
    await later.run([marked(whole()), append([components([label('new', 'z')])])]);
    expect(later.reports.map(({ componentId }) => componentId)).toEqual(['new']);
  });

  it('is none either when a surface that stays is brought to a log in which the update stands', async () => {
    const log = [whole(), components([{ id: 'a', component: 'Card', child: 'left' }]), components([label('a', 'x')])];
    const { run, processor, reports, errors } = page();
    await run([snapshot(log)]);
    const live = processor.surface('s');
    await run([snapshot(log)]);
    expect(processor.surface('s')).toBe(live);
    expect(reports).toEqual([]);
    // What nothing ever named in it is still a mistake.
    await run([snapshot([...log, components([label('new', 'z')])])]);
    expect(processor.surface('s')).toBe(live);
    expect(errors()).toContainEqual(LOST[0]);
  });
});

describe('content that is not right', () => {
  const wrong: [string, unknown[], string[]][] = [
    ['one bad component among others', [FORM[0], components([column('total'), { id: 'total', component: 'Text' }]), data('/', { total: 5 })], ['VALIDATION_FAILED']],
    ['an unknown component', [FORM[0], components([{ id: 'root', component: 'Marquee' }])], ['VALIDATION_FAILED']],
    ['a creation of another version', [{ version: 'v0.9', createSurface: { surfaceId: 's', catalogId: BASIC.id } }], ['VALIDATION_FAILED']],
    ['a second creation', [...FORM, FORM[0]], ['INTEGRITY_ERROR']],
    ['a cycle that a later message mends', [FORM[0], components([column('a'), { id: 'a', component: 'Card', child: 'root' }]), components([label('a', 'x')])], ['RECURSION_LIMIT_EXCEEDED']],
    ['the same id twice in one message', [FORM[0], components([label('root', 'a'), label('root', 'b')])], ['INTEGRITY_ERROR']],
    ['entries that are no messages', [...FORM, 7, null, 'x', []], ['VALIDATION_FAILED', 'VALIDATION_FAILED', 'VALIDATION_FAILED', 'VALIDATION_FAILED']],
    ['data that is no object', [create('s', { dataModel: 'x' })], ['VALIDATION_FAILED']],
  ];
  it.each(wrong)('leaves what a fresh page has of %s, and says so once', async (_name, next, codes) => {
    for (const first of [FORM, [surface('Other', 'other')]]) {
      const { run, processor, reports, bridge } = page();
      await run([snapshot(first, first === FORM ? 'a' : 'b')]);
      await run([snapshot(next)]);
      const { other, ...rest } = shown(processor);
      expect(rest).toEqual(fresh(...next));
      expect(other === undefined).toBe(first === FORM);
      expect(reports.filter(({ level }) => level === 'error').slice(0, codes.length).map(({ code }) => code)).toEqual(codes);
      expect(bridge.trusted()).toBe(false);
    }
  });
});

/** The generator of Steele, Lea and Flood, for contents that nobody thought of. */
function random(seed: number): (below: number) => number {
  let state = BigInt(seed);
  return below => {
    state = BigInt.asUintN(64, state + 0x9E3779B97F4A7C15n);
    let mixed = BigInt.asUintN(64, (state ^ (state >> 30n)) * 0xBF58476D1CE4E5B9n);
    mixed = BigInt.asUintN(64, (mixed ^ (mixed >> 27n)) * 0x94D049BB133111EBn);
    return Number((mixed ^ (mixed >> 31n)) % BigInt(below));
  };
}

/** Some messages about one surface, all of them right, or about two and wrong here and there. */
function anything(pick: (below: number) => number, isRight: boolean): unknown[] {
  const ids = ['root', 'a', 'b', 'c'];
  const component = (index: number): Fields => {
    const id = ids[index]!;
    // A later one cannot hold an earlier one, so there is no cycle.
    const child = (): string => ids[isRight ? Math.min(3, index + 1 + pick(3)) : pick(4)]!;
    const kinds = [label(id, `t${pick(3)}`), label(id, { '@path': `/n${pick(3)}` }), { id, component: 'Column', children: [child()] }, { id, component: 'Card', child: child() }, { id, component: 'Text' }];
    return index === 3 && isRight ? kinds[pick(2)]! : kinds[!isRight && pick(12) === 0 ? 4 : pick(4)]!;
  };
  const list = (): Fields[] => Array.from({ length: 1 + pick(4) }, (_, index) => component(index));
  return Array.from({ length: 1 + pick(5) }).flatMap((_, index) => {
    const id = isRight || pick(5) ? 's' : 't';
    const creation = create(id, { ...(pick(2) && { components: list() }), ...(pick(2) && { dataModel: { n0: pick(9) } }), ...(pick(6) === 0 && { sendDataModel: true }) });
    if (index === 0) return [creation];
    return [[components(list(), id)], [components(list(), id)], [data(`/n${pick(3)}`, pick(9), id)], [data('/', { n1: pick(9) }, id)], [remove(id)], [creation]][pick(isRight ? 4 : 6)]!;
  });
}

it('whatever a page had, a full paint leaves what a fresh page has of it, and so do changes that follow', async () => {
  const counts = { kept: 0, anew: 0, refused: 0, changes: 0 };
  for (let seed = 0; seed < 900; seed += 1) {
    const pick = random(seed);
    const { run, processor, reports, bridge } = page();
    let content: unknown[] = [];
    for (let turn = 0; turn < 6; turn += 1) {
      const live = processor.surface('s');
      const isKnown = bridge.trusted();
      const isRight = seed % 3 > 0;
      const isChange = turn > 0 && pick(3) === 0;
      const added = isChange && isRight ? anything(pick, true).slice(1) : anything(pick, isRight);
      content = isChange ? [...content, ...added] : added;
      await run([isChange ? append(added) : snapshot(content)]);
      const where = `seed ${seed}, turn ${turn}: ${JSON.stringify(content)}`;
      expect(shown(processor), where).toEqual(fresh(...content));
      if (isChange) counts.changes += 1;
      else if (live && isKnown && processor.surface('s')) counts[processor.surface('s') === live ? 'kept' : 'anew'] += 1;
    }
    counts.refused += reports.filter(({ level }) => level === 'error').length;
  }
  for (const count of Object.values(counts)) expect(count, JSON.stringify(counts)).toBeGreaterThan(100);
}, 60_000);

describe('a patch', () => {
  it('that does anything but add at the end is a full paint of what the activity then holds', async () => {
    const changes: [string, unknown[]][] = [
      ['replace', [{ op: 'replace', path: '/a2ui_operations/2/updateDataModel/value/total', value: 9 }]],
      ['add in the middle', [{ op: 'add', path: '/a2ui_operations/2', value: data('/', { total: 0, extra: 1 }) }]],
      ['add and replace', [{ op: 'add', path: '/a2ui_operations/-', value: data('/total', 7) }, { op: 'replace', path: '/a2ui_operations/2/updateDataModel/value/note', value: 'n' }]],
      ['the whole list', [{ op: 'replace', path: '/a2ui_operations', value: [surface('New')] }]],
    ];
    for (const [name, operations] of changes) {
      const { run, processor, contents, bridge, reports } = page();
      await run([snapshot(FORM)]);
      processor.surface('s')!.dataModel.set('/note', 'typed');
      await run([patch(operations)]);
      expect(shown(processor), name).toEqual(fresh(...contents()[0]!.a2ui_operations as unknown[]));
      expect(bridge.trusted(), name).toBe(true);
      expect(reports).toEqual([]);
    }
  });

  it('that adds at the end keeps what a person typed elsewhere', async () => {
    const { run, processor } = page();
    await run([snapshot(FORM)]);
    processor.surface('s')!.dataModel.set('/note', 'typed');
    await run([append([data('/total', 2), components([label('total', 'x')])])]);
    expect(processor.surface('s')!.dataModel.get('/')).toEqual({ note: 'typed', total: 2 });
  });

  it('that does not apply, or is for an activity that is not there, draws nothing and asks for a full paint', async () => {
    for (const event of [patch([{ op: 'replace', path: '/nothing/here', value: 1 }]), append([data('/total', 2)], 'unknown'), patch([{ op: 'test', path: '/a2ui_operations/0', value: 1 }])]) {
      const { run, processor, bridge, client } = page();
      await run([snapshot(FORM)]);
      const before = shown(processor);
      await run([event]);
      expect(shown(processor)).toEqual(before);
      expect(client.store.warnings()).toHaveLength(1);
      expect(bridge.trusted()).toBe(false);
    }
  });

  it('of the state that does not apply puts the surface in doubt: the page would name a state it was not drawn from', async () => {
    const { run, bridge, client } = page();
    await run([{ type: 'STATE_SNAPSHOT', snapshot: { n: 1 } }, snapshot(FORM)]);
    await run([{ type: 'STATE_DELTA', delta: [{ op: 'replace', path: '/n', value: 2 }] }]);
    expect(bridge.trusted()).toBe(true);
    await run([{ type: 'STATE_DELTA', delta: [{ op: 'replace', path: '/gone', value: 3 }] }, snapshot([surface('Three')])]);
    expect(client.store.warnings()).toHaveLength(1);
    expect(bridge.trusted()).toBe(false);
    await run([snapshot([surface('Again')])]);
    expect(bridge.trusted()).toBe(true);
  });

  it('of the state that does not apply is noticed also when the page has a hundred other warnings', async () => {
    const { run, bridge, client } = page();
    await run([{ type: 'STATE_SNAPSHOT', snapshot: { n: 1 } }, snapshot(FORM)]);
    const others = Array.from({ length: 100 }, (_, index) => ({ ...patch([], `x${index}`), activityType: 'search' }));
    await run(others);
    expect([client.store.warnings().length, bridge.trusted()]).toEqual([100, true]);
    await run([...others, { type: 'STATE_DELTA', delta: [{ op: 'replace', path: '/gone', value: 3 }] }, snapshot(FORM)]);
    expect(bridge.trusted()).toBe(false);
  });

  it('that is refused in part leaves the rest', async () => {
    const { run, processor, bridge, errors } = page();
    await run([snapshot(FORM)]);
    await run([append([data('/total', 2), components([{ id: 'root', component: 'Marquee' }]), data('/note', 'n')])]);
    expect(processor.surface('s')!.dataModel.get('/')).toEqual({ note: 'n', total: 2 });
    expect(errors()).toEqual([['VALIDATION_FAILED', 's']]);
    expect(bridge.trusted()).toBe(false);
  });
});

it('a request that never went out puts nothing in doubt, so the next change is still a small one', async () => {
  const { run, processor, bridge, client, requests, asked } = page();
  const press = { name: 'go', surfaceId: 's', sourceComponentId: 'root', timestamp: '2026-12-23T10:00:00Z', context: {} };
  await run({ events: [snapshot(FORM)], end: { type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: [{ id: 'i', reason: 'approval' }] } } });
  const live = processor.surface('s');
  live!.dataModel.set('/note', 'typed');
  // A press, an undo and Back, while a question is open. The client sends none of them.
  for (const request of [{ action: press }, { paint: true }, { paint: true, shows: { a: 1 } }]) {
    const result = await client.run({ threadId: 't', runId: 'never', messages: [], ...await bridge.input(request) }, bridge.hooks(client.store));
    bridge.settled(result);
    expect(result.status).toBe('rejected');
    expect([requests.length, bridge.trusted()]).toEqual([1, true]);
  }
  await run([append([data('/total', 3)])], {}, { resume: [{ interruptId: 'i', status: 'cancelled' }] });
  expect(asked().forma.surface).toMatchObject({ surfaceId: 's' });
  expect([processor.surface('s') === live, live!.dataModel.get('/')]).toEqual([true, expect.objectContaining({ note: 'typed', total: 3 })]);
  // The thread as the server has it may be asked for at any time.
  await run({ end: { type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: [{ id: 'j', reason: 'approval' }] } } });
  expect((await run([], { replay: true })).status).toBe('finished');
  // One that went out and was refused is another matter.
  await run({ response: () => new Response('{}', { status: 500 }) });
  expect(bridge.trusted()).toBe(false);
});

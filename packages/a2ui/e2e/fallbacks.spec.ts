// What stands in for a component that is not drawn, and the words that the package says itself.
import type { Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;


test("an application's fallback draws at the root, in a nested container and in a list, and gives way in place", async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { basicCatalog, core, describeView, draw, messages, outline } = rig;
    const asked: unknown[] = [];
    let living = 0;
    const stand = (kind: string) => (info: { componentId: string }) => {
      asked.push([kind, info]);
      // It may live like any other view.
      core.createEffect(() => { living += 1; return () => { living -= 1; }; });
      return core.h('mark', null, `${kind} ${info.componentId}`) as HTMLElement;
    };
    const set = draw({ catalogId: basicCatalog.id }, { fallbacks: { pending: stand('pending'), error: stand('error') } });
    const shows = (): string => set.view.element.querySelector('.a2ui-surface-content')!.textContent;
    const steps: unknown[] = [shows()];
    const send = (...components: Record<string, unknown>[]): void => { set.send(messages.components(components)); steps.push(shows()); };
    send({ id: 'root', component: 'Column', children: ['a', 'card', 'list', 'z'], '@metadata': { extensions: { dev_getforma_placeholder: { version: 1, lines: { a: 2 } } } } }, { id: 'a', component: 'Text', text: 'A' });
    const [root, first] = [set.find('[data-a2ui-id=root]'), set.find('[data-a2ui-id=a]')];
    send({ id: 'card', component: 'Card', child: 'deep' }, { id: 'list', component: 'List', children: { path: '/rows', componentId: 'row' } });
    set.send(messages.data('/rows', [1, 2])); steps.push(shows());
    // One that cannot be drawn, and one that is inside itself.
    send({ id: 'z', component: 'Chart' }, { id: 'deep', component: 'Card', child: 'card' });
    const tree = outline(describeView(set.view));
    const before = asked.length;
    send({ id: 'row', component: 'Text', text: 'r' }, { id: 'z', component: 'Text', text: 'Z' }, { id: 'deep', component: 'Text', text: 'D' });
    const isSame = root === set.find('[data-a2ui-id=root]') && first === set.find('[data-a2ui-id=a]');
    set.view.dispose();
    return { steps, asked, isSame, askedAgain: asked.length - before, marks: set.findAll('mark').length, living, tree, drawnAt: [root.children.length, set.view.element.querySelectorAll('mark').length] };
  });
  expect(seen.steps).toEqual([
    'pending root', 'Apending cardpending listpending z', 'Apending deeppending z', 'Apending deeppending rowpending rowpending z',
    'Aerror cardpending rowpending rowerror z', 'ADrrZ',
  ]);
  expect(seen.asked).toEqual(expect.arrayContaining([
    ['pending', { componentId: 'root' }], ['pending', { componentId: 'card', parentComponentType: 'Column' }], ['pending', { componentId: 'row', parentComponentType: 'List' }],
    ['error', { componentId: 'z', parentComponentType: 'Column', error: { type: 'unknown-type', componentType: 'Chart' } }], ['error', { componentId: 'card', parentComponentType: 'Card', error: { type: 'cyclic' } }],
  ]));
  expect(seen).toMatchObject({ isSame: true, askedAgain: 0, marks: 0, living: 0, drawnAt: [4, 0] });
  expect(seen.tree).toMatchObject({ id: 'root', state: 'resolved', children: [{ id: 'a', state: 'resolved' }, { id: 'card', children: [{ id: 'deep', children: [{ id: 'card', state: 'cyclic' }] }] }, { id: 'list', children: [{ state: 'pending' }, { state: 'pending' }] }, { id: 'z', state: 'unknown-type' }] });
});

test('a fallback that returns null takes no space', async ({ page }) => {
  const heights = await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('.a2ui-column { display: flex; flex-direction: column; gap: 10px }');
    document.adoptedStyleSheets = [sheet];
    const { basicCatalog, draw } = rig;
    const height = (children: string[], options?: object): number[] => {
      const { find } = draw({ catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Column', children }, { id: 'a', component: 'Text', text: 'a' }, { id: 'b', component: 'Text', text: 'b' }, { id: 'x', component: 'Chart' }] }, options);
      return [find('.a2ui-column').offsetHeight, find('.a2ui-column').childElementCount];
    };
    const nothing = { fallbacks: { pending: () => null, error: () => undefined } };
    return [height(['a', 'b']), height(['a', 'x', 'late', 'b']), height(['a', 'x', 'late', 'b'], nothing), height(['a', 'x', 'late', 'b'], { fallbacks: { error: () => document.createElement('hr') } })];
  });
  expect(heights[1]).toEqual(heights[0]);
  expect(heights[2]).toEqual(heights[0]);
  expect(heights[3]![1]).toBe(3);
});

test('a component that throws leaves its place to the fallback, which gives way when it is mended', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { draw, messages } = rig;
    const bad = { id: 'x', component: 'ThrowsInBody', text: 'bad' };
    const components = [{ id: 'root', component: 'Column', children: ['x', 'y'] }, bad, { id: 'y', component: 'Text', text: 'y' }];
    const infos: unknown[] = [];
    const set = draw({ components }, { fallbacks: { error: info => { infos.push(info); return Object.assign(document.createElement('b'), { textContent: 'Sorry. ' }); } } });
    const plain = draw({ components });
    await null;
    const shows = (): string[] => [set, plain].map(({ view }) => view.element.textContent);
    const steps = [shows()];
    for (const { send } of [set, plain]) send(messages.components([{ ...bad, text: 'good ' }]));
    await null;
    steps.push(shows());
    return { steps, infos, codes: set.codes() };
  });
  expect(seen.steps).toEqual([['AssistantSorry. y', 'AssistantyPart of this could not be shown.'], ['Assistantgood y', 'Assistantgood y']]);
  expect(seen.infos).toEqual([{ componentId: 'x', parentComponentType: 'Column', error: { type: 'failed' } }]);
  expect(seen.codes).toEqual(['EXECUTION_ERROR x']);
});

test('a fallback that throws, or gives something that is no element, takes nothing with it, and the person is still told', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { basicCatalog, draw } = rig;
    const throws = (): never => { throw new Error('secret detail'); };
    const both = [{ pending: throws, error: throws }, { pending: () => 'text' as unknown as Element, error: () => document.createDocumentFragment() as unknown as Element }];
    const results: unknown[] = [];
    for (const fallbacks of both) {
      const { view, reports } = draw({ catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Column', children: ['late', 'x', 'y'] }, { id: 'x', component: 'Chart' }, { id: 'y', component: 'Text', text: 'y' }] }, { fallbacks });
      await null;
      results.push([view.element.textContent, reports.filter(({ origin }) => origin === 'host').map(({ code, level, message }) => [code, level, message])]);
    }
    return results;
  });
  const reported = ['late', 'x'].map(id => ['EXECUTION_ERROR', 'error', `A fallback of the application threw, for component "${id}".`]);
  expect(seen).toEqual(Array(2).fill(['AssistantyPart of this could not be shown.', reported]));
});

test('an element that a fallback gives twice stands in once, and what comes later is drawn', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { basicCatalog, draw, messages } = rig;
    const shared = Object.assign(document.createElement('i'), { textContent: '(soon)' });
    const set = draw({ catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Column', children: ['a', 'b', 'c'] }, { id: 'c', component: 'Text', text: 'C' }] }, { fallbacks: { pending: () => shared } });
    const other = draw({ catalogId: basicCatalog.id }, { fallbacks: { pending: () => shared } });
    const steps = [set.view.element.textContent];
    for (const id of ['b', 'a']) { set.send(messages.components([{ id, component: 'Text', text: id.toUpperCase() }])); steps.push(set.view.element.textContent); }
    await null;
    const reports = [set, other].map(({ reports }) => reports.map(({ origin, message, detail }) => [origin, message, String(detail)]));
    return { steps, reports, errors: rig.errors };
  });
  const twice = (id: string): string[] => ['host', `A fallback of the application threw, for component "${id}".`, 'TypeError: A fallback must return one new element, or null.'];
  // The first of them has it, and another surface cannot take it away.
  expect(seen).toEqual({ steps: ['Assistant(soon)C', 'Assistant(soon)BC', 'AssistantABC'], reports: [[twice('b')], [twice('root')]], errors: [] });
});

test('what stands in counts towards the cap on what is drawn, and is asked once whatever it reads', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { basicCatalog, core, draw, messages } = rig;
    const [word, setWord] = core.createSignal('one');
    let asked = 0;
    const pending = (): Element => { asked += 1; word(); return document.createElement('i'); };
    const list = (id: string): Record<string, unknown> => ({ id, component: 'List', children: { path: '/rows', componentId: 'late' } });
    const set = draw({ catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Column', children: ['one', 'two'] }, list('one'), list('two')] }, { fallbacks: { pending } });
    // A page writes here what an agent could not send: the engine would refuse it.
    set.surface.dataModel.set('/rows', Array(6_000).fill(0));
    const counts = [asked, set.findAll('i').length];
    setWord('two');
    counts.push(asked);
    // Those that leave make room for others.
    set.send(messages.components([list('three'), { id: 'root', component: 'Column', children: ['two', 'three'] }]));
    return { counts, left: set.findAll('i').length };
  });
  // The Column and the two Lists count too.
  expect(seen).toEqual({ counts: [9_997, 9_997, 9_997], left: 9_997 });
});

test('every word that the package says can be the application\'s, and none of the English ones is left', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { basicCatalog, draw, renderStatuses } = rig;
    const messages = Object.fromEntries(['label', 'building', 'failed', 'incomplete', 'video', 'audio', 'close', 'dialog', 'email', 'unchecked'].map(key => [key, `«${key}»`]));
    const components = [
      { id: 'root', component: 'Column', children: ['film', 'sound', 'modal', 'nameless', 'mail', 'broken', 'own', 'x'] },
      { id: 'film', component: 'Video', url: 'https://elsewhere.example/a.mp4' }, { id: 'sound', component: 'AudioPlayer', url: 'https://elsewhere.example/a.mp3' }, { id: 'x', component: 'Chart' },
      { id: 'modal', component: 'Modal', trigger: 'icon', content: 'empty' }, { id: 'icon', component: 'Button', child: 'cart', action: { event: { name: 'go' } } }, { id: 'cart', component: 'Icon', name: 'shoppingCart' }, { id: 'empty', component: 'Divider' },
      { id: 'nameless', component: 'Modal', trigger: 'line', content: 'empty' }, { id: 'line', component: 'Divider' },
      { id: 'mail', component: 'TextField', label: '1', value: 'no address', '@checks': [{ condition: { '@call': 'email', args: { value: 'no address' } } }] },
      { id: 'broken', component: 'TextField', label: '2', value: '3', '@checks': [{ condition: { '@call': 'regex', args: { value: '3', pattern: '(' } } }] },
      { id: 'own', component: 'TextField', label: '4', value: '5', '@checks': [{ condition: { '@call': 'regex', args: { value: '5', pattern: '(' } }, message: '6' }] },
    ];
    const visit = async (options: object): Promise<string[]> => {
      const set = draw({ catalogId: basicCatalog.id, components }, options);
      const end = renderStatuses(() => [{ messageId: 'a', status: 'building' }], set.host, (options as { messages?: object }).messages);
      const end2 = renderStatuses(() => [{ messageId: 'a', status: 'failed' }], set.host, (options as { messages?: object }).messages);
      await new Promise(resolve => setTimeout(resolve, 50));
      const said = (): string[] => [...set.host.querySelectorAll('*')].flatMap(each => {
        const own = [...each.childNodes].filter(node => node instanceof Text).map(node => node.data);
        return [...own, each.getAttribute('aria-label') ?? '', each.getAttribute('title') ?? ''].filter(Boolean).map(words => `${words} ${each.closest('[lang]:not(html)')?.getAttribute('lang') ?? ''}`.trim());
      });
      const words = said();
      set.find('.a2ui-modal-trigger button').click();
      set.find('[data-a2ui-id=line]').click();
      words.push(...said());
      end(); end2(); set.view.dispose();
      return [...new Set(words)].sort();
    };
    const all = await visit({ messages: { ...messages, lang: 'xx', icons: { shoppingCart: '«cart»' } } });
    const none = await visit({});
    return { all, none };
  });
  expect(seen.all.filter(words => !/^(?:\d|«.+»(?: xx)?)$/.test(words))).toEqual([]);
  // Each of them was there to be read.
  expect([...new Set(seen.all.map(words => words.replace(' xx', '')))].filter(words => words.startsWith('«')).sort()).toEqual(['«audio»', '«building»', '«cart»', '«close»', '«dialog»', '«email»', '«failed»', '«incomplete»', '«label»', '«unchecked»', '«video»']);
  expect(seen.none).toEqual(expect.arrayContaining(['Close en', 'This video is not available. en', 'This audio is not available. en', 'Part of this could not be shown. en', 'shopping cart en', 'This could not be checked.', 'Please enter a valid email address (e.g. user@example.com).']));
});

test('what stands in for a part of a button is nothing to press', async ({ page }) => {
  const roles = await page.evaluate(async () => {
    const { basicCatalog, draw, messages } = rig;
    const set = draw({ catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Modal', trigger: 'late', content: 'late' }] }, { fallbacks: { pending: () => document.createElement('i') } });
    const trigger = set.find('.a2ui-modal-trigger');
    const role = async (): Promise<unknown> => { await null; return [trigger.children.length, trigger.getAttribute('role')]; };
    const before = await role();
    set.send(messages.components([{ id: 'late', component: 'Text', text: 'Open' }]));
    return [before, await role()];
  });
  expect(roles).toEqual([[1, null], [1, 'button']]);
});

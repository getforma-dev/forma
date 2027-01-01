// What a person sees while a surface arrives: in any number of pieces, in any order, from a slow server.
import type { Page } from '@playwright/test';
import { expect, test as plain } from './support/engine.js';
import type { Conversation, Seen, Slowly } from './pages/conversation.js';
import type { Rig } from './pages/rig.js';
import { open, test } from './support/page.js';
declare const rig: Rig;
declare const conversation: Conversation;

type Body = Record<string, unknown>;

/** The same numbers for the same seed, below `limit`. */
function randomOf(seed: number): (limit: number) => number {
  let state = seed;
  return limit => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * limit);
  };
}
function shuffled<T>(all: readonly T[], next: (limit: number) => number): T[] {
  const list = [...all];
  for (let last = list.length - 1; last > 0; last -= 1) { const at = next(last + 1); [list[last], list[at]] = [list[at]!, list[last]!]; }
  return list;
}
/** Cuts a list at random places into so many parts, none of them empty. */
function cut<T>(all: readonly T[], parts: number, next: (limit: number) => number): T[][] {
  const places = [0, ...shuffled(all.slice(1).map((_, index) => index + 1), next).slice(0, parts - 1).sort((a, b) => a - b), all.length];
  return places.slice(1).map((end, index) => all.slice(places[index], end));
}

const at = (path: string): Body => ({ '@path': path });
const text = (id: string, value: unknown = id): Body => ({ id, component: 'Text', text: value });

/** A surface with every component of the catalog, in sections one below the other. `parts` holds components and, as `[path, value]`, data. */
function report(sections: number): (Body | [string, unknown])[] {
  const parts: (Body | [string, unknown])[] = [{ id: 'root', component: 'Column', children: Array.from({ length: sections }, (_, index) => `s${index}`) }];
  for (let index = 0; index < sections; index += 1) {
    const [s, inside] = [`s${index}`, (name: string) => `s${index}_${name}`];
    const kinds: (() => (Body | [string, unknown])[])[] = [
      () => [{ id: s, component: 'Card', child: inside('row') }, { id: inside('row'), component: 'Row', children: [inside('icon'), inside('name'), inside('line')] }, { id: inside('icon'), component: 'Icon', name: 'star' }, text(inside('name'), at(`/${s}/name`)), { id: inside('line'), component: 'Divider' }, [`/${s}/name`, `Section ${index}`]],
      () => [{ id: s, component: 'List', children: { path: `/${s}/rows`, componentId: inside('item') } }, { id: inside('item'), component: 'Row', children: [inside('what'), inside('much')] }, text(inside('what'), at('what')), text(inside('much'), at('much')), [`/${s}/rows`, [{ what: 'a', much: 1 }, { what: 'b', much: 2 }, { what: 'c', much: 3 }]]],
      () => [{ id: s, component: 'Tabs', tabs: [{ title: 'One', child: inside('one') }, { title: 'Two', child: inside('two') }] }, text(inside('one')), text(inside('two'))],
      () => [{ id: s, component: 'Column', children: ['field', 'when', 'box', 'pick', 'slide', 'send'].map(inside) }, { id: inside('field'), component: 'TextField', label: 'Name', value: at(`/${s}/typed`) }, { id: inside('when'), component: 'DateTimeInput', label: 'Day', enableDate: true, value: at(`/${s}/day`) }, { id: inside('box'), component: 'CheckBox', label: 'Yes', value: at(`/${s}/yes`) },
        { id: inside('pick'), component: 'ChoicePicker', label: 'Which', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }], value: at(`/${s}/which`) }, { id: inside('slide'), component: 'Slider', label: 'Much', min: 0, max: 10, value: at(`/${s}/much`) }, { id: inside('send'), component: 'Button', child: inside('word'), action: { event: { name: 'send' } } }, text(inside('word')),
        [`/${s}/typed`, 'typed'], [`/${s}/day`, '2026-01-31'], [`/${s}/yes`, true], [`/${s}/which`, ['b']], [`/${s}/much`, 4]],
      () => [{ id: s, component: 'Column', children: ['film', 'sound', 'picture', 'more'].map(inside) }, { id: inside('film'), component: 'Video', url: at(`/${s}/film`) }, { id: inside('sound'), component: 'AudioPlayer', url: at(`/${s}/sound`), description: 'Sound' }, { id: inside('picture'), component: 'Image', url: 'https://elsewhere.example/a.png', description: 'Picture' }, { id: inside('more'), component: 'Modal', trigger: inside('open'), content: inside('body') }, text(inside('open')), text(inside('body')),
        // The page refuses both, so a player has something to say, and only when its address is there.
        [`/${s}/film`, 'https://elsewhere.example/a.mp4'], [`/${s}/sound`, 'https://elsewhere.example/a.mp3']],
    ];
    parts.push(...kinds[index % kinds.length]!());
  }
  return parts;
}

for (const slices of [20, 200]) test(`a surface in ${slices} slices never throws and no drawn component is rebuilt`, async ({ page }) => {
  const parts = report(40);
  expect(parts.length).toBeGreaterThan(slices);
  const orders = [1, 2, 3].map(seed => { const next = randomOf(seed * 7_919); return cut(seed === 1 ? parts : shuffled(parts, next), slices, next); });
  const seen = await page.evaluate(async orders => {
    const { basicCatalog, errors, messages, stage, mountSurface } = rig;
    const send = (set: ReturnType<typeof stage>, slice: (Body | [string, unknown])[]): void => {
      const components = slice.filter((part): part is Body => !Array.isArray(part));
      set.send(...(components.length > 0 ? [messages.components(components)] : []), ...slice.flatMap(part => (Array.isArray(part) ? [messages.data(part[0] as string, part[1])] : [])));
    };
    const drawn = (set: ReturnType<typeof stage>) => {
      set.send(messages.create({ catalogId: basicCatalog.id }));
      return mountSurface(set.processor.surface('s')!, set.host);
    };
    const whole = stage();
    const wanted = drawn(whole).element;
    send(whole, orders[0]!.flat());
    const results: unknown[] = [];
    for (const slices of orders) {
      const set = stage();
      const { element } = drawn(set);
      let [rebuilt, moved, removed, early] = [0, 0, 0, 0];
      const addresses = new Set<string>();
      const said = (): string[] => [...element.querySelectorAll('.a2ui-media-notice > span:not([hidden])')].map(each => `/${each.closest('[data-a2ui-id]')!.getAttribute('data-a2ui-id')!.replace('_', '/')}`);
      set.count();
      let before: Element[] = [];
      for (const slice of slices) {
        send(set, slice);
        await null;
        for (const part of slice) if (Array.isArray(part)) addresses.add(part[0]);
        early += said().filter(path => !addresses.has(path)).length;
        // Whatever is on the page stays the element that it is, where it is.
        rebuilt += before.filter(each => !element.contains(each)).length;
        before = [...element.querySelectorAll('[data-a2ui-id]')];
        const counts = set.count();
        moved += counts.moved;
        removed += counts.removed;
      }
      // The icons are a file of their own.
      for (let tries = 0; tries < 100 && element.outerHTML !== wanted.outerHTML; tries += 1) await new Promise(resolve => setTimeout(resolve, 20));
      results.push({ rebuilt, moved, isWhole: element.outerHTML === wanted.outerHTML, early, said: said().length, drawn: before.length, reports: set.codes(), removed });
    }
    return { results, errors };
  }, orders);
  expect(seen.errors).toEqual([]);
  // All that ever leaves is the empty place for a sentence that nobody had to say.
  for (const result of seen.results) expect(result).toMatchObject({ rebuilt: 0, moved: 0, isWhole: true, early: 0, said: 16, reports: [], removed: 1 });
  expect((seen.results as { drawn: number }[])[0]!.drawn).toBeGreaterThan(200);
});

/** How far everything that is on the page was pushed while the parts came one after another, in lines of text. */
const pushed = (page: Page, order: string[], lines?: Record<string, number>): Promise<number> => page.evaluate(([order, lines]) => {
  const sheet = new CSSStyleSheet();
  // A Column as a stylesheet makes it, with a gap that an empty place must not have.
  sheet.replaceSync('.a2ui-column { display: flex; flex-direction: column; gap: 8px } main { font: 16px/20px sans-serif }');
  document.adoptedStyleSheets = [sheet];
  const { basicCatalog, messages, stage, mountSurface } = rig;
  const set = stage();
  const children = [...order].sort();
  const hint = lines && { '@metadata': { extensions: { dev_getforma_placeholder: { version: 1, lines } } } };
  set.send(messages.create({ catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Column', children, ...hint }] }));
  const { element } = mountSurface(set.processor.surface('s')!, set.host);
  const places = (): Map<string, number> => new Map([...element.querySelectorAll('.a2ui-text')].map(each => [each.getAttribute('data-a2ui-id')!, each.getBoundingClientRect().top]));
  let [sum, before] = [0, places()];
  for (const id of order) {
    set.send(messages.components([{ id, component: 'Text', text: id }]));
    const now = places();
    for (const [each, top] of before) sum += Math.abs(now.get(each)! - top);
    before = now;
  }
  if (before.size !== order.length || element.querySelector('.a2ui-placeholder')) throw new Error('not all of it came');
  set.host.remove();
  return sum / 20;
}, [order, lines] as const);

test('what comes in the order of the page pushes nothing, and in any order nothing is pushed where the agent kept the room', async ({ page }) => {
  const ids = Array.from({ length: 30 }, (_, index) => `t${String(index).padStart(2, '0')}`);
  const mixed = shuffled(ids, randomOf(5));
  const kept = Object.fromEntries(ids.map(id => [id, 1]));
  expect(await pushed(page, ids)).toBe(0);
  const without = await pushed(page, mixed);
  expect(await pushed(page, mixed, kept)).toBe(0);
  // Too much room for half of them is still better than none: each corrects itself once, by a line.
  const rough = await pushed(page, mixed, Object.fromEntries(ids.map((id, index) => [id, 1 + index % 2])));
  expect(rough).toBeGreaterThan(0);
  expect(rough).toBeLessThan(without);
  console.log(`A surface of 30 parts in a mixed order pushes what is there by ${without} lines, with a rough hint by ${rough}, with a right one by 0`);
});

test('the room that is kept leaves with the run, and a hint that makes no sense keeps none', async ({ page }) => {
  const heights = await page.evaluate(() => {
    const { basicCatalog, messages, draw } = rig;
    const hint = (extension: unknown): Body => ({ '@metadata': { extensions: { dev_getforma_placeholder: extension } } });
    const boxes = (extension: unknown): string[] => {
      const { host } = draw({ catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Column', children: ['a', 'constructor', 'b'], ...hint(extension) }] });
      return [...host.querySelectorAll<HTMLElement>('.a2ui-placeholder')].map(({ style }) => style.minBlockSize);
    };
    const odd = [{ version: 2, lines: { a: 3 } }, { version: 1 }, { version: 1, lines: 4 }, { version: 1, lines: { a: '3', b: -1 } }, { version: 1, lines: { a: 0, b: null } }, 'x'].map(boxes);
    const set = draw({ catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Column', children: ['a', 'b'], ...hint({ version: 1, lines: { a: 3, b: 1e9 } }) }] });
    const kept = [...set.host.querySelectorAll<HTMLElement>('.a2ui-placeholder')].map(({ style }) => style.minBlockSize);
    set.processor.complete();
    return { odd, kept, after: set.host.querySelectorAll('.a2ui-placeholder').length };
  });
  expect(heights).toEqual({ odd: Array(6).fill([]), kept: ['3lh', '40lh'], after: 0 });
});

test('a player says nothing of an address that may still come, and says that there is none when the run is over', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { basicCatalog, draw, messages } = rig;
    const at = (path: string): Body => ({ '@path': path });
    return ['Video', 'AudioPlayer'].map(component => ['complete', 'settle'].map(end => {
      const set = draw({ catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Column', children: ['p', 'refused'] }, { id: 'p', component, url: at('/a') }, { id: 'refused', component, url: 'javascript:alert(1)' }] });
      const says = (id = 'p'): boolean => set.find(`[data-a2ui-id=${id}] .a2ui-media-notice > span`).checkVisibility();
      const steps = [says(), says('refused')];
      set.send(messages.data('/a', null)); steps.push(says());
      set.processor[end as 'complete' | 'settle'](); steps.push(says());
      // It stays so until the address is there, also while another run is open.
      set.send(messages.data('/b', 1)); steps.push(says());
      set.send(messages.data('/a', 'here')); steps.push(says());
      // The agent binds it to something else, which it has yet to send.
      set.send(messages.components([{ id: 'p', component, url: at('/c') }])); steps.push(says());
      set.processor.settle(); steps.push(says());
      // Whoever draws the surface after the run hears of it too.
      const late = rig.mountSurface(set.surface, set.host, { idPrefix: 'late' });
      steps.push(late.element.querySelector('[data-a2ui-id=p] .a2ui-media-notice > span')!.checkVisibility());
      return steps;
    }));
  });
  expect(seen).toEqual(Array(2).fill(Array(2).fill([false, true, false, true, true, false, false, true, true])));
});

// ---- a whole conversation

const snapshot = (content: Body, messageId = 'a'): Body => ({ type: 'ACTIVITY_SNAPSHOT', messageId, activityType: 'a2ui-surface', replace: true, content });
const append = (...messages: Body[]): Body => ({ type: 'ACTIVITY_DELTA', messageId: 'a', activityType: 'a2ui-surface', patch: messages.map(value => ({ op: 'add', path: '/a2ui_operations/-', value })) });
const BUILDING = 'This is being prepared.', FAILED = 'This could not be shown.', INCOMPLETE = 'Part of this could not be shown.';

plain.describe('a whole conversation with a slow server', () => {
  const problems: string[] = [];
  let create: (components: Body[]) => Body;
  const update = (...components: Body[]): Body => ({ version: '1.0', updateComponents: { surfaceId: 's', components } });
  const root = { id: 'root', component: 'Column', children: ['a', 'b', 'c'], '@metadata': { extensions: { dev_getforma_placeholder: { version: 1, lines: { a: 1, b: 2, c: 1 } } } } };
  plain.beforeEach(async ({ page }) => {
    problems.length = 0;
    await open(page, 'conversation.ts', problems, 'production', "'self'");
    const catalogId = await page.evaluate(() => { conversation.current = conversation.start(); return conversation.basic; });
    create = components => ({ version: '1.0', createSurface: { surfaceId: 's', catalogId, components } });
  });
  plain.afterEach(async ({ page }) => { expect([problems, await page.evaluate(() => conversation.current!.errors)]).toEqual([[], []]); });
  const run = (page: Page, events: Body[], more: Partial<Slowly> = {}): Promise<Seen[]> => page.evaluate(next => conversation.current!.run(next), { events, pause: 12, bytes: 64, ...more });
  /** What each part of the page said, one after the other, without repeats. */
  const story = (seen: Seen[], part: keyof Seen): unknown[] => seen.map(each => each[part]).filter((each, index, all) => each !== all[index - 1]);

  plain('is told in true sentences, one at a time, and ends with a whole surface and no word', async ({ page }) => {
    const seen = await run(page, [snapshot({ status: 'building', progressTokens: 1 }), snapshot({ status: 'building', progressTokens: 20 }), snapshot({ status: 'retrying', attempt: 2 }), snapshot({ a2ui_operations: [create([root])] }), append(update(text('c'))), append(update(text('a'))), append(update(text('b')))]);
    expect(story(seen, 'status')).toEqual(['', BUILDING, '']);
    expect(story(seen, 'text')).toEqual(['', 'c', 'ac', 'abc']);
    expect(story(seen, 'parts')).toEqual([0, 3, 2, 1, 0]);
    expect(story(seen, 'notice')).toEqual(['']);
    // The room for the whole gives way to the surface in one step.
    expect(seen.filter(({ room, parts }) => room > 0 && parts > 0)).toEqual([]);
    expect(seen.at(-1)).toEqual({ status: '', room: 0, parts: 0, notice: '', text: 'abc' });
  });

  plain('says once that a part is missing, whether the run ends or breaks off, and the next paint takes it back', async ({ page }) => {
    for (const isCut of [false, true]) {
      const seen = await run(page, [snapshot({ a2ui_operations: [create([root, text('a')])] }), append(update(text('c')))], { isCut });
      expect(story(seen, 'notice').at(-1)).toBe(INCOMPLETE);
      expect(story(seen, 'status')).toEqual(['']);
      expect(seen.at(-1)).toEqual({ status: '', room: 0, parts: 0, notice: INCOMPLETE, text: 'ac' });
      const next = await run(page, [snapshot({ a2ui_operations: [create([root, text('a'), text('b'), text('c')])] })]);
      expect(story(next, 'notice')).toEqual([INCOMPLETE, '']);
      expect(next.at(-1)).toEqual({ status: '', room: 0, parts: 0, notice: '', text: 'abc' });
    }
  });

  plain('says that a surface failed when it was given up, cut off or refused, and nothing else', async ({ page }) => {
    const failed = { status: FAILED, room: 0, parts: 0, notice: '', text: '' };
    const given = await run(page, [snapshot({ status: 'building' }), snapshot({ status: 'failed', error: 'secret detail of the agent' })]);
    expect(story(given, 'status')).toEqual(['', BUILDING, FAILED]);
    expect(given.at(-1)).toEqual(failed);
    const off = await run(page, [snapshot({ status: 'building' })], { isCut: true });
    expect(story(off, 'status')).toEqual([FAILED, BUILDING, FAILED]);
    const refused = await run(page, [snapshot({ a2ui_operations: [create([{ id: 'root', component: 'Unheard' }])] })]);
    expect(refused.at(-1)).toEqual(failed);
    expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/secret|Unheard/);
  });

  plain('takes back that a surface failed when the next run brings it, under whatever message', async ({ page }) => {
    const bad = snapshot({ a2ui_operations: [create([{ id: 'root', component: 'Unheard' }])] });
    const good = { status: '', room: 0, parts: 0, notice: '', text: 'Good' };
    expect((await run(page, [bad])).at(-1)).toMatchObject({ status: FAILED });
    const next = await run(page, [snapshot({ status: 'building' }, 'b'), snapshot({ a2ui_operations: [create([text('root', 'Good')])] }, 'b')]);
    expect(story(next, 'status')).toEqual([FAILED, BUILDING, '']);
    expect(next.at(-1)).toEqual(good);
    expect(await run(page, [])).toEqual([good]);
  });

  plain('has one line for the last question where the page asks for that, as the page for work by hand says', async ({ page }) => {
    await run(page, [snapshot({ status: 'failed' })]);
    const next = await run(page, [snapshot({ a2ui_operations: [create([text('root', 'Good')])] }, 'b')], { isQuestion: true });
    expect(story(next, 'status')).toEqual([FAILED, '']);
    expect(next.at(-1)).toMatchObject({ status: '', text: 'Good' });
    const again = await run(page, [snapshot({ status: 'building' }), snapshot({ status: 'failed' })], { isQuestion: true });
    expect(again.at(-1)).toMatchObject({ status: FAILED, text: 'Good' });
  });

  plain('a player that is sent again waits for its address again, in every run', async ({ page }) => {
    // It never comes, so the player is loading for as long as it has an address.
    await page.route('**/film', () => {});
    const data = (path: string, value: unknown): Body => ({ version: '1.0', updateDataModel: { surfaceId: 's', path, value } });
    const film = create([{ id: 'root', component: 'Column', children: ['film', 'words'] }, { id: 'film', component: 'Video', url: at('/film') }, text('words', at('/words'))]);
    const [words, address] = [data('/words', 'A film.'), data('/film', '/film')];
    const told = async (events: Body[]): Promise<string[]> => { await run(page, events); return page.evaluate(() => conversation.current!.players); };
    const grown = (messageId: string): Body[] => [[film], [film, words], [film, words, address]].map(messages => snapshot({ a2ui_operations: messages }, messageId));
    const [MISSING, once] = ['absent This video is not available.', ['absent', 'loading']];
    expect(await told(grown('a'))).toEqual(['', ...once]);
    // The surface stays on the page, and each run empties it and fills it again.
    expect(await told(grown('a'))).toEqual(['loading', ...once]);
    expect(await told(grown('b'))).toEqual(['loading', ...once]);
    expect(await told([snapshot({ a2ui_operations: [film] }), append(words), append(address)])).toEqual(['loading', ...once]);
    // A run that does not bring the address says so when it is over, and then it stands until there is one.
    expect(await told([snapshot({ a2ui_operations: [film] }), append(words)])).toEqual(['loading', 'absent', MISSING]);
    expect(await told(grown('a'))).toEqual([MISSING, 'loading']);
  });
});

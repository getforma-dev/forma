// Gate G5: the same surface from the server and from the browser. The HTML is what `forma-a2ui` writes, with the views
// that a build compiles for it, and three things are compared for each surface, node by node:
//
// 1. the HTML as the browser parses it, with what the page describes at the moment that it takes over;
// 2. what taking it over does: no surface is refused, no node goes or moves, and each write has a rule that explains it;
// 3. the page a moment later with a page that only mounted: the DOM, where each element stands and how large it is, and
//    what a screen reader is told.
//
// e2e/support/parity/rules.ts has all that a server leaves out by decision. docs/design/agent-ui/CONFORMANCE.md has the
// counts. The random surfaces are the first 240 in each run, and `FORMA_PARITY=1000` makes it a thousand, or any number.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import type { Surface, Taken } from './pages/parity.js';
import { htmlOf, type Plain } from './pages/plain.js';
import type { Rig } from './pages/rig.js';
import { readings } from './support/accessibility.js';
import { isChromium } from './support/engine.js';
import { HERE, expect, test } from './support/page.js';
import { componentsOf, differences, type Compared } from './support/parity/compare.js';
import { judge, shrink, spoiled, withEachAttribute, wrongInHtml, wrongInTakeover } from './support/parity/faults.js';
import { random } from './support/parity/random.js';
import { EMPTY_TEXT, RULES, SPACE_BESIDE_A_MARK, ruleFor } from './support/parity/rules.js';
import { SETTINGS, answer, compare, go, unlike } from './support/parity/run.js';
import { BASIC, startServer } from './support/parity/server.js';
import { asked, cases, dataGallery, examples, found, gallery, marked, ownCatalogs, sentences, surface } from './support/parity/surfaces.js';
declare const rig: Rig;

const IN_EACH_RUN = 240;
/** `row` is what the table of CONFORMANCE.md calls it. */
const GROUPS: readonly { readonly name: string; readonly row: string; surfaces(): Surface[] }[] = [
  { name: 'every entry of the gallery', row: 'The gallery', surfaces: gallery },
  { name: "every example of upstream's", row: "Upstream's examples", surfaces: examples },
  { name: "every surface of upstream's cases for a renderer", row: "Upstream's cases for a renderer, after each step", surfaces: cases },
  { name: "every surface of an application's own catalogs", row: "The catalogs of an application", surfaces: ownCatalogs },
  { name: 'every entry of the gallery of Forma Data', row: 'The gallery of Forma Data', surfaces: dataGallery },
  { name: 'every text of the corpus that is read as Markdown', row: 'Texts with Markdown, in a Column and in a Button', surfaces: marked },
  { name: 'every field that a rule asks something of', row: 'Fields that a rule asks something of', surfaces: asked },
  { name: 'every surface that once was not the same', row: 'What random surfaces found, made small', surfaces: found },
  { name: 'every random surface', row: 'Random surfaces', surfaces: () => Array.from({ length: Number(process.env.FORMA_PARITY ?? IN_EACH_RUN) }, (_, seed) => random(seed)) },
];

test.use({ media: HERE });
// In one worker and in this order, because each group is run once and three tests read what came of it.
test.describe.configure({ mode: 'default' });
test.setTimeout(600_000);

let server: ReturnType<typeof startServer>;
test.beforeAll(() => {
  // It may have to build the crate first.
  test.setTimeout(600_000);
  server = startServer();
});
test.afterAll(() => { server?.stop(); });
test.beforeEach(async ({ page }) => { await answer(page); });
// Media that is missing on purpose.
test.afterEach(({ problems }) => { expect(problems.splice(0).filter(problem => !/status of 404/.test(problem))).toEqual([]); });

const run = (page: Page, surfaces: readonly Surface[]): Promise<Compared[]> => compare(page, surfaces, server.draw(surfaces));
const done = new Map<string, Compared[]>();
async function resultsOf({ name, surfaces }: (typeof GROUPS)[number], page: Page): Promise<Compared[]> {
  const all = done.get(name) ?? await run(page, surfaces());
  done.set(name, all);
  return all;
}

/** The surfaces with something that no rule explains, each with the smallest one that still has it. A few, because each takes a while. */
async function told(page: Page, all: readonly Compared[], part: 'html' | 'taken' | 'after'): Promise<string[]> {
  const wrong = all.filter(each => judge(each)[part].length > 0);
  const lines: string[] = [];
  for (const [at, each] of wrong.entries()) {
    const small = at >= 3 ? undefined : await shrink(each.surface, async candidates => {
      for (let from = 0; from < candidates.length; from += 32) {
        const first = (await run(page, candidates.slice(from, from + 32))).filter(each => judge(each)[part].length > 0);
        const least = candidates.find(({ id }) => first.some(({ surface }) => surface.id === id));
        if (least) return least;
      }
      return undefined;
    });
    lines.push(`${each.surface.id}: ${judge(each)[part].slice(0, 5).join('; ')}${small ? `\n  as in ${JSON.stringify(small.messages)}` : ''}`);
  }
  return lines;
}

for (const group of GROUPS) {
  test(`${group.name} gives the same DOM on both sides`, async ({ page }) => {
    const all = await resultsOf(group, page);
    expect(all.length).toBeGreaterThan(4);
    expect(await told(page, all, 'html')).toEqual([]);
  });
  test(`${group.name} is taken over, and each write has a rule that explains it`, async ({ page }) => {
    expect(await told(page, await resultsOf(group, page), 'taken')).toEqual([]);
  });
  test(`${group.name} is the same after the takeover as on a page that only mounted`, async ({ page }) => {
    expect(await told(page, await resultsOf(group, page), 'after')).toEqual([]);
  });
}

test('a surface that no parser keeps as it is written is drawn by the page', async ({ page, problems }) => {
  // A parser takes a button out of a button (SSR.md section 2). The agent arranged it, so no check at startup can see it.
  const nested = surface('nested', BASIC, [
    { id: 'root', component: 'Button', child: 'inner', action: { event: { name: 'outer' } } }, { id: 'inner', component: 'Button', child: 'text', action: { event: { name: 'inner' } } }, { id: 'text', component: 'Text', text: 'Press' },
  ]);
  const [compared] = await run(page, [nested]);
  expect(compared?.taken.refusal).toBe('html');
  expect(compared && judge(compared).after).toEqual([]);
  // Core says it in development and in production.
  expect(problems.splice(0)).toEqual(['console: [forma] FORMA_E_HYDRATE_MARKER']);
});

/** What an agent says for a screen reader, all of it at once, on a component of each kind. */
const SAID = surface('said', BASIC, [
  { id: 'root', component: 'Column', children: ['words', 'field', 'picture', 'press', 'card'], '@accessibility': { label: 'Your order', live: 'polite' } },
  { id: 'words', component: 'Text', text: 'Three', '@accessibility': { label: 'Three orders', description: ' Since Monday. ', hidden: true } },
  { id: 'field', component: 'TextField', label: 'Name', value: { '@path': '/name' }, '@accessibility': { label: 'Your name', description: 'As on your card.' } },
  { id: 'picture', component: 'Image', url: '/media/picture-96x96-150.svg', '@accessibility': { label: 'A hill', description: 'In the evening' } },
  { id: 'press', component: 'Button', child: 'send', action: { event: { name: 'send' } }, '@accessibility': { label: 'Send the order', description: 'It costs nothing.' } }, { id: 'send', component: 'Text', text: 'Send' },
  { id: 'card', component: 'Card', child: 'inside', '@accessibility': { description: 'Not for a reader', hidden: true } }, { id: 'inside', component: 'Text', text: 'Größe', '@accessibility': { label: 'Größe', description: 'in cm' } },
]);

test('the first comparison finds each attribute that is wrong, also one that the page would put right', async ({ page }) => {
  // Core does not compare what the page does not describe, and the page writes over it. So no other comparison tells.
  const missed: string[] = [];
  let count = 0;
  const all = await run(page, [SAID]);
  for (const group of GROUPS.slice(0, 5)) all.push(...await resultsOf(group, page));
  for (const { surface, tree } of all) {
    expect(wrongInHtml(surface, differences(tree, tree))).toEqual([]);
    withEachAttribute(tree, (kind, other) => {
      count += 1;
      if (wrongInHtml(surface, differences(other, tree)).length === 0) missed.push(`${kind} in ${surface.id}`);
    });
  }
  console.log(`G5: ${count} attributes less, other or more, in ${all.length} surfaces`);
  expect(missed).toEqual([]);
  expect(count).toBeGreaterThan(10_000);
});

test('a picture without an address is as large as Chrome makes it, which hangs on how it came to be', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'holds Chrome to its own way with such a picture: Firefox and WebKit draw it the same however it came to be');
  // The comparisons give such a picture a size. If this fails, they need not any more.
  const some = found().filter(({ id }) => ['found-picture-of-words', 'found-picture-that-opens', 'found-photo-of-late-words', 'found-picture-in-a-row'].includes(id));
  expect(some).toHaveLength(4);
  const drawn = server.draw(some);
  for (const { surface: { id }, after } of await compare(page, some, drawn, false)) {
    expect(after.filter(({ tag }) => tag === 'img').map(({ name }) => name), id).toEqual(['.place']);
    expect(after.filter(({ name }) => name !== '.place'), id).toEqual([]);
  }
  for (const { surface: { id }, after } of await compare(page, some, drawn)) expect(after, id).toEqual([]);
});

test('the comparisons do not hang on how fast the machine is', async ({ page }) => {
  await run(page, [SAID]);
  // The page that mounted stands there now. A second later it says that something new is there.
  const now = async (): Promise<unknown> => [await page.evaluate(() => rig.g5.shown()), isChromium(page) ? await readings(page, 'Assistant') : []];
  const before = await now();
  await expect(page.locator('.a2ui-surface-news')).toHaveText(/new content/);
  expect(await now()).toEqual(before);
});

test('random surfaces are valid, and most of them say something', () => {
  const all = Array.from({ length: 3_000 }, (_, seed) => random(seed));
  const drawn = server.draw(all);
  expect(all.flatMap(({ id }) => drawn.get(id)?.refused ?? [])).toEqual([]);
  expect(all.filter(each => componentsOf(each).size === 1).length).toBeLessThan(all.length / 5);
  // Two options where one can be chosen, by what the server marked.
  const isTwice = (html = ''): boolean => html.split('<fieldset').some(picker => (picker.match(/<input type="radio"[^>]* checked/g) ?? []).length > 1);
  expect(all.filter(({ id }) => isTwice(drawn.get(id)?.html)).length).toBeGreaterThan(10);
});

test('each of the three comparisons finds every fault that is put in', async ({ page, problems }) => {
  const names = ['tabs-default', 'list-template', 'form-default', 'text-field-invalid', 'row-wide', 'image-default', 'button-disabled', 'choice-picker-default'];
  // Not the one that only a browser draws: all of it is new.
  const some = [...gallery().filter(({ id }) => names.includes(id)), ...ownCatalogs().filter(({ id }) => id !== 'own-trend'), SAID];
  const ids = some.map(({ id }) => id);
  const byId = new Map(some.map(each => [each.id, each]));
  const drawn = server.draw(some);
  const whole = some.map(({ id }) => drawn.get(id)?.html).join('');
  // Each comparison judges as it does for the gate.
  const isExplained = (id: string, taken: Taken = { nodes: 0, writes: [] }): boolean => wrongInTakeover(byId.get(id) as Surface, taken).length === 0;
  const found = { html: 0, takeover: 0, after: 0 };
  const missed: string[] = [];

  await go(page, whole);
  const trees = new Map(await page.evaluate(() => rig.g5.arrived()));
  const right = new Map(await page.evaluate(async settings => { rig.g5.take(settings); await rig.g5.settled(); return rig.g5.shown(); }, SETTINGS));
  const isAnother = (id: string, after: ReadonlyMap<string, Plain[]>): boolean => differences(after.get(id) ?? [], right.get(id) ?? []).length > 0;

  // 1. In the HTML, against the page's tree: that is the one that arrived, as the tests above say.
  const [OPEN, CLOSE] = ['overflow-clip-margin: 4px;">', '</div><script type="application/json">'];
  const queues = some.map(({ id }) => {
    const tree = trees.get(id)?.tree ?? [];
    const [before = '', after = ''] = (drawn.get(id)?.html ?? '').split(OPEN).map((part, at) => (at === 0 ? part + OPEN : CLOSE + part.split(CLOSE)[1]));
    return spoiled(tree, 3).map(({ kind, tree: other }) => {
      if (wrongInHtml(byId.get(id) as Surface, differences(other, tree)).length === 0) missed.push(`1: ${kind} in ${id}`);
      else found.html += 1;
      return { id, kind, html: before + htmlOf(other) + after };
    });
  });
  // 2 and 3. The page takes the same HTML. One fault of each surface in a document, because a page has one surface of an id.
  // Core keeps three kinds by its contract: an attribute that the page does not describe, rows that stand in another order
  // than their keys, and rows without a key. The page looks otherwise then, and that is for the third comparison. A row
  // without its key looks the same, and only the first one tells.
  const KEPT = ['an attribute more', 'another order', 'no key'];
  for (let turn = 0; queues.some(all => all.length > turn); turn += 1) {
    const now = queues.flatMap(all => all.slice(turn, turn + 1));
    await go(page, now.map(({ html }) => html).join(''));
    const taken = new Map(await page.evaluate(settings => rig.g5.take(settings), SETTINGS) as (readonly [string, Taken])[]);
    await page.evaluate(() => rig.g5.settled());
    const after = new Map(await page.evaluate(() => rig.g5.shown()));
    for (const { id, kind } of now) {
      if (!isExplained(id, taken.get(id))) found.takeover += 1;
      else if (!KEPT.includes(kind)) missed.push(`2: ${kind} in ${id}`);
      else if (isAnother(id, after)) found.after += 1;
      else if (kind !== 'no key') missed.push(`3: ${kind} in ${id}`);
    }
  }
  // Each refusal is one that core said.
  expect(problems.splice(0).filter(problem => !/FORMA_E_HYDRATE|status of 404/.test(problem))).toEqual([]);

  // 2 and 3 once more, with a fault in the page itself: while it takes over, and when it has.
  for (const kind of await page.evaluate(() => rig.g5.kinds)) {
    await go(page, whole);
    const [during, spoiledIds] = await page.evaluate(([settings, ids, kind]) => {
      let has: string[] = [];
      const taken = rig.g5.take(settings, undefined, () => { has = ids.filter(id => rig.g5.spoil(id, kind, 1)); });
      return [taken, has] as const;
    }, [SETTINGS, ids, kind] as const);
    await page.evaluate(() => rig.g5.settled());
    const after = new Map(await page.evaluate(() => rig.g5.shown()));
    expect(spoiledIds.length, kind).toBeGreaterThan(2);
    for (const [id, taken] of during) if (spoiledIds.includes(id)) {
      // What stands in a field is no write to the page, and a node like the one before it looks the same.
      if (!isExplained(id, taken as Taken)) found.takeover += 1;
      else if (kind !== 'another value in a field') missed.push(`2: ${kind}, meanwhile, in ${id}`);
      if (isAnother(id, after)) found.after += 1;
      else if (kind !== 'another node in its place') missed.push(`3: ${kind}, meanwhile, in ${id}`);
    }
  }
  // And what a reader is told: another name for the first thing in each surface that has one. Only Chrome says that to a test.
  if (isChromium(page)) {
    await go(page, whole);
    await page.evaluate(settings => { rig.g5.take(settings); }, SETTINGS);
    const before = await readings(page, 'Assistant');
    await page.evaluate(() => { for (const frame of document.querySelectorAll('main > section')) (frame.children[1]?.querySelector('button, input, table, fieldset, img') ?? frame.children[0])?.setAttribute('aria-label', 'Another name'); });
    for (const [at, lines] of (await readings(page, 'Assistant')).entries()) if (unlike(before[at] ?? [], lines).length === 0) missed.push(`3: another name for a reader in ${ids[at]}`);
  }
  console.log(`G5: faults put in and found: ${found.html} by the first comparison, ${found.takeover} by the second, ${found.after} by the third`);
  expect(missed).toEqual([]);
  expect(Math.min(...Object.values(found))).toBeGreaterThan(100);
});

test('a surface with a fault is made as small as it goes', async () => {
  // The fault here is a Slider on a surface that has a Card.
  const holds = ({ messages }: Surface): boolean => /"component":"Slider"/.test(JSON.stringify(messages)) && /"component":"Card"/.test(JSON.stringify(messages));
  const large = Array.from({ length: 1_000 }, (_, seed) => random(seed)).find(each => holds(each) && componentsOf(each).size > 15) as Surface;
  const small = await shrink(large, candidates => {
    const drawn = server.draw(candidates);
    return Promise.resolve(candidates.find(each => drawn.get(each.id)?.html !== undefined && holds(each)));
  });
  expect([...componentsOf(small).values()].map(({ component }) => component).sort()).toEqual(['Card', 'Slider']);
});

/** The texts of a surface that a person sees now, one for each element that has some, by the component that it is in. */
const seen = (page: Page): Promise<(readonly [id: string, size: number, words: string])[]> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main > section')].map(frame => {
  const { width, height } = (frame.children[1]?.firstElementChild ?? frame).getBoundingClientRect();
  return [frame.dataset.a2uiSurface ?? '', width * height, (frame.children[1] as HTMLElement).innerText.replace(/[\s\u200b]+/g, ' ').trim()] as const;
}));

test('with scripts off the screen is there, but for what comes late', async ({ browser, page }) => {
  const some = [...gallery(), ...examples()];
  const drawn = server.draw(some);
  const served = some.filter(({ id }) => drawn.get(id)?.html !== undefined);
  const context = await browser.newContext({ javaScriptEnabled: false });
  const still = await context.newPage();
  await answer(still);
  /** What was not there, by the surface: words that came later. */
  const less: string[] = [];
  for (let from = 0; from < served.length; from += 32) {
    const part = served.slice(from, from + 32);
    await go(still, part.map(({ id }) => drawn.get(id)?.html).join(''), false);
    const before = await seen(still);
    await go(page, '');
    await page.evaluate(([part, settings]) => rig.g5.mount(part, settings), [part, SETTINGS] as const);
    await page.evaluate(() => rig.g5.settled());
    const mounted = new Map((await seen(page)).map(([id, size, words]) => [id, { size, words }]));
    expect(before.map(([id]) => id)).toEqual(part.map(({ id }) => id));
    for (const [id, size, words] of before) {
      // A surface that is hidden from everybody or empty is so in both.
      if ((mounted.get(id)?.size ?? 0) > 0) expect(size, id).toBeGreaterThan(0);
      if (words !== mounted.get(id)?.words) less.push(id);
    }
  }
  await context.close();
  // Words come late only where a function or a sentence of the package does.
  const written = new Map([...await resultsOf(GROUPS[0]!, page), ...await resultsOf(GROUPS[1]!, page)].map(({ surface: { id }, taken }) => [id, taken.writes.some(({ kind, name }) => kind === 'text' || kind === 'made' || name === 'hidden')]));
  console.log(`G5: of ${served.length} screens, ${served.length - less.length} have all their words with scripts off`);
  expect(less.filter(id => !written.get(id))).toEqual([]);
  expect(served.length - less.length).toBeGreaterThan(150);
});

/** The lines under each field: what is read out as it comes, and the one that is only seen. */
const lines = (page: Page): Promise<(readonly [id: string, lines: string[][]])[]> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main > section')].map(frame => [
  frame.dataset.a2uiSurface ?? '', [...frame.querySelectorAll('.a2ui-notes')].map(notes => [...notes.children].map(({ textContent }) => textContent ?? '')),
] as const));

test('with scripts off an empty field says what it asks for, no field is marked, and the page that takes over finds its own sentence', async ({ browser, page }) => {
  const some = asked();
  const drawn = server.draw(some);
  const context = await browser.newContext({ javaScriptEnabled: false });
  const still = await context.newPage();
  await answer(still);
  await go(still, some.map(({ id }) => drawn.get(id)?.html).join(''), false);
  const first = new Map(await lines(still));
  expect([...sentences].map(([id, says]) => [id, says.map(sentence => ['', '', sentence])])).toEqual([...sentences.keys()].map(id => [id, first.get(id)]));
  expect(await still.locator('[aria-invalid=true]').count()).toBe(0);
  // It is read with the field, as on a page that runs.
  await expect(still.locator('[data-a2ui-surface=asked-text] input')).toHaveAccessibleDescription('Fill this in.');
  await expect(still.locator('[data-a2ui-surface=asked-own-0] .needs')).toHaveText('Say who.');
  await expect(still.locator('[data-a2ui-surface=asked-own-1] .needs')).toHaveText('');
  await expect(still.locator('[data-a2ui-surface=asked-own-late] .needs')).toHaveText('A code first.');
  await context.close();

  // Where the sentence was there, the page writes none: not that one again, and nothing in a line that is read out.
  const group = GROUPS.find(({ surfaces }) => surfaces === asked)!;
  const texts = new Map((await resultsOf(group, page)).map(({ surface: { id }, taken }) => [id, taken.writes.filter(({ name, to }) => name === '#text' && to !== '').map(({ to }) => to)]));
  const late = ['asked-second-after-a-late-one', 'asked-a-late-value', 'asked-rows-beside-an-empty-one'];
  for (const [id, says] of sentences) if (says.some(sentence => sentence !== '') && !late.includes(id)) expect(texts.get(id)?.filter(words => words !== '9' && words !== '\u2013'), id).toEqual([]);
  expect(texts.get('asked-own-0')).toEqual([]);
  // And what is left to the page comes with it, so the two kinds are told apart here.
  expect(['a-late-rule', 'second-after-a-late-one', 'a-late-value', 'a-warning', 'filled-beside-an-empty-one', 'rows-beside-an-empty-one'].map(id => texts.get(`asked-${id}`)))
    .toEqual([['Two it is.'], ['Two it is.'], ['A code first.'], ['Nobody knows.'], ['The other one too.'], ['Where?']]);
  // A late value fills the field, so the line of an empty one is empty then.
  const emptied = (await resultsOf(group, page)).flatMap(({ surface: { id }, taken }) => taken.writes.filter(({ from, to }) => from === 'A code first.' && to === '').map(() => id));
  expect(emptied).toEqual(['asked-a-late-value', 'asked-own-late']);
});

test('nothing moves when the page takes over, but where a late value comes', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium keeps the count of what moves on a page (the layout shift) that this reads');
  const some = [...gallery(), ...examples()];
  const drawn = server.draw(some);
  const served = some.filter(({ id }) => drawn.get(id)?.html !== undefined);
  const moved: { id: string; by: number }[] = [];
  for (let from = 0; from < served.length; from += 32) {
    const part = served.slice(from, from + 32);
    // Each in a place of its own, and one of them on the page at a time.
    await go(page, `</main>${part.map(({ id }) => `<main hidden>${drawn.get(id)?.html}</main>`).join('')}<main hidden>`);
    moved.push(...await page.evaluate(async settings => {
      const found: { id: string; by: number }[] = [];
      for (const host of [...document.querySelectorAll('main')].filter(main => main.childElementCount > 0)) {
        host.hidden = false;
        found.push({ id: host.querySelector('section')?.dataset.a2uiSurface ?? '', by: await rig.g5.shift(host, settings) });
        host.remove();
      }
      return found;
    }, SETTINGS));
  }
  expect(moved.map(({ id }) => id)).toEqual(served.map(({ id }) => id));
  const writes = new Map([...await resultsOf(GROUPS[0]!, page), ...await resultsOf(GROUPS[1]!, page)].map(({ surface, taken }) => [surface.id, new Set(taken.writes
    .map(write => ruleFor(write, componentsOf(surface).get(write.component ?? ''), taken.writes)?.name ?? 'no rule'))]));
  const over = moved.filter(({ by }) => by > 0).sort((one, other) => other.by - one.by);
  console.log([`G5: nothing moves in ${moved.length - over.length} of ${moved.length} screens when the page takes over`, ...over.map(({ id, by }) => `  ${id}: ${by.toFixed(4)} (${[...writes.get(id) ?? []].join('; ')})`)].join('\n'));
  expect(over.filter(({ id }) => (writes.get(id)?.size ?? 0) === 0)).toEqual([]);
});

test('the gate: the counts are those of the document, and each thing that a server leaves out is left out somewhere', async ({ page }) => {
  const document = readFileSync(resolve(import.meta.dirname, '../../../docs/design/agent-ui/CONFORMANCE.md'), 'utf8');
  const used = new Map([...RULES, SPACE_BESIDE_A_MARK].map(({ name }) => [name, 0]));
  /** For each component of the surfaces that somebody wrote: how many there are, those that the page wrote nothing in, and what it wrote in the others. */
  const late = new Map<string, { all: number; quiet: number; names: Set<string> }>();
  const sum = [0, 0, 0, 0, 0];
  const lines: string[] = [];
  const isEachRun = process.env.FORMA_PARITY === undefined;
  for (const group of GROUPS) {
    const all = await resultsOf(group, page);
    const written = all.filter(({ refused }) => refused === undefined);
    // A server draws only what is whole, and what its catalogs have.
    for (const { surface: { id }, refused = '' } of all) if (!written.some(({ surface }) => surface.id === id)) expect(refused, id).toMatch(/^A page would refuse the surface\. (?:Dangling reference|Missing root component|Component '.*' is not reachable)|is not a property of it|which its catalog does not have/);
    const counts = [all.length, written.length, ...(['html', 'taken', 'after'] as const).map(part => written.filter(each => judge(each)[part].length === 0).length)];
    lines.push(`| ${group.row} | ${counts.join(' | ')} |`);
    for (const [at, count] of counts.entries()) sum[at] = (sum[at] ?? 0) + count;
    for (const { surface, spaced, taken: { writes } } of written) {
      if (spaced) used.set(SPACE_BESIDE_A_MARK.name, (used.get(SPACE_BESIDE_A_MARK.name) ?? 0) + 1);
      const components = componentsOf(surface);
      for (const write of writes) {
        const name = ruleFor(write, components.get(write.component ?? ''), writes)?.name;
        if (name !== undefined) used.set(name, (used.get(name) ?? 0) + 1);
      }
      if (group.row === 'Random surfaces') continue;
      for (const [id, { component }] of components) {
        const entry = late.get(String(component)) ?? { all: 0, quiet: 0, names: new Set() };
        // Nobody sees the place of an empty text.
        const own = writes.filter(write => write.component === id && !EMPTY_TEXT.explains(write, undefined, writes));
        entry.all += 1;
        entry.quiet += Number(own.length === 0);
        for (const { name, kind } of own) entry.names.add(kind === 'attribute' ? `\`${name}\`` : kind === 'text' || name === '#text' ? 'a text' : 'an element');
        late.set(String(component), entry);
      }
    }
  }
  lines.push(`| All | ${sum.join(' | ')} |`);
  const rows = [...late].sort(([one], [other]) => (one < other ? -1 : 1)).map(([name, { all, quiet, names }]) => `| ${name} | ${all} | ${quiet} | ${[...names].sort().join(', ') || 'Nothing'} |`);
  console.log(['A2UI on the server and in the page (G5, FORMA-513): surfaces, written by the server, the same HTML, taken over, the same afterwards', ...lines,
    'What the page wrote when it took over: component, how many, without a write, what', ...rows, 'What the server left out, and how often', ...[...used].map(([name, times]) => `  ${times} ${name}`)].join('\n'));
  // The space beside a mark is a matter of what a reader is told, which only Chrome says to a test.
  expect([...used].filter(([name, times]) => times === 0 && (isChromium(page) || name !== SPACE_BESIDE_A_MARK.name))).toEqual([]);
  // Another number of random surfaces is for a longer look, and the document has the counts of each run.
  for (const line of isEachRun ? [...lines, ...rows] : rows) expect(document).toContain(`${line}\n`);
});

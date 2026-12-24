// What a person hears of an agent that goes on working: enough to know of it, and not every small step.
import type { Page } from '@playwright/test';
import type { Rig } from './pages/rig.js';
import { toldOf } from './support/accessibility.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;
type Stage = ReturnType<Rig['stage']>;
declare global { var set: Stage; var heard: string[]; var drawn: ReturnType<Rig['renderSurfaces']> }

type Body = Record<string, unknown>;
const at = (path: string): Body => ({ '@path': path });
const text = (id: string, value: unknown, more: Body = {}): Body => ({ id, component: 'Text', text: value, ...more });
const live = (how: string): Body => ({ '@accessibility': { live: how } });

/** Draws every surface of a processor, with the clock in the hand of the test. `heard` gets each text that comes into a region that is live at that moment. */
async function draw(page: Page, components: Body[], dataModel: Body = {}): Promise<void> {
  await page.clock.install();
  await page.evaluate(body => {
    globalThis.set = rig.stage();
    globalThis.heard = [];
    globalThis.drawn = rig.renderSurfaces(globalThis.set.processor, globalThis.set.host, { label: 'Helper' });
    globalThis.set.send(rig.messages.create({ catalogId: rig.basicCatalog.id, ...body }));
    const said = new Map<Element, string>();
    const listen = (): void => {
      for (const region of globalThis.set.host.querySelectorAll('[role=status], [aria-live]')) {
        const now = region.textContent;
        if (said.get(region) === now) continue;
        // What stands there when it comes is not read out.
        if (said.has(region) && now !== '' && region.getAttribute('aria-live') !== 'off') globalThis.heard.push(now);
        said.set(region, now);
      }
    };
    listen();
    new MutationObserver(listen).observe(globalThis.set.host, { subtree: true, childList: true, characterData: true, attributes: true });
  }, { components, dataModel });
}
const send = (page: Page, ...messages: Body[]): Promise<void> => page.evaluate(messages => globalThis.set.send(...messages), messages);
const data = (path: string, value: unknown): Body => ({ version: '1.0', updateDataModel: { surfaceId: 's', path, value } });
const update = (...components: Body[]): Body => ({ version: '1.0', updateComponents: { surfaceId: 's', components } });
const heard = (page: Page): Promise<string[]> => page.evaluate(() => globalThis.heard.splice(0));
const column = (id: string, ...children: string[]): Body => ({ id, component: 'Column', children });
const NEWS = 'Helper: new content';

for (const how of ['polite', 'assertive']) test(`fifty small updates of a live text are two announcements, and one alone is heard at once: ${how}`, async ({ page }) => {
  await draw(page, [text('root', at('/t'), live(how))], { t: 'start' });
  await page.clock.runFor(10_000);
  await heard(page);
  for (let step = 1; step <= 50; step += 1) {
    await send(page, data('/t', `step ${step}`));
    await page.clock.runFor(100);
  }
  expect(await heard(page)).toEqual(['step 1']);
  // The surface shows each of them at once.
  await expect(page.locator('.a2ui-text')).toHaveText('step 50');
  await page.clock.runFor(1_100);
  expect(await heard(page)).toEqual(['step 50']);
  // The page says it, in the way that the agent asked for, and the region is live again.
  expect([(await toldOf(page, '.a2ui-surface-news')).states.live, (await toldOf(page, '.a2ui-text')).states.live]).toEqual([how, how]);
  await page.clock.runFor(10_000);
  await send(page, data('/t', 'alone'));
  await page.clock.runFor(0);
  expect(await heard(page)).toEqual(['alone']);
});

test('an agent that never stops is heard a few times in a minute, however many regions it has', async ({ page }) => {
  const ids = ['a', 'b', 'c', 'd'];
  await draw(page, [column('root', ...ids), ...ids.map(id => text(id, at(`/${id}`), live('assertive')))], {});
  await page.clock.runFor(10_000);
  await heard(page);
  let count = 0;
  for (let step = 0; step < 240; step += 1) {
    await send(page, data(`/${ids[step % 4]}`, `${step}`));
    await page.clock.runFor(250);
    count += (await heard(page)).length;
  }
  expect(count).toBeGreaterThan(1);
  expect(count).toBeLessThan(15);
});

test('an agent that changes something a little slower is heard twice in five seconds at the most', async ({ page }) => {
  await draw(page, [text('root', at('/t'), live('assertive'))], { t: '' });
  for (const pause of [1_200, 3_000]) {
    await page.clock.runFor(10_000);
    await heard(page);
    let count = 0;
    for (let time = 0; time < 60_000; time += pause) {
      await send(page, data('/t', `${pause}: ${time}`));
      await page.clock.runFor(pause);
      count += (await heard(page)).length;
    }
    expect(count, String(pause)).toBeGreaterThan(5);
    expect(count, String(pause)).toBeLessThanOrEqual(24);
  }
});

const RULES: Record<string, Body> = {
  CheckBox: { label: 'l', value: at('/v') }, TextField: { label: 'l', value: at('/v') }, Slider: { label: 'l', max: 9, value: at('/v') },
  ChoicePicker: { label: 'l', options: [{ label: 'a', value: 'a' }], value: at('/v') }, DateTimeInput: { label: 'l', enableDate: true, value: at('/v') },
};
const VALUES: Record<string, unknown> = { CheckBox: true, TextField: 'x', Slider: 3, ChoicePicker: ['a'], DateTimeInput: '2026-12-24' };
for (const [component, settings] of Object.entries(RULES)) test(`fifty messages of a rule that nobody asked for are two announcements: ${component}`, async ({ page }) => {
  for (const severity of ['error', 'warning']) for (const more of [{}, { '@accessibility': { label: 'Name', live: 'polite' } }]) {
    await page.evaluate(() => { globalThis.set?.host.remove(); });
    await draw(page, [{ id: 'root', component, ...settings, '@checks': [{ condition: at('/ok') }], ...more }], { v: VALUES[component], ok: { valid: true } });
    await page.clock.runFor(10_000);
    await heard(page);
    for (let step = 1; step <= 50; step += 1) {
      await send(page, data('/ok', { valid: false, severity, message: `Shout ${step}` }));
      await page.clock.runFor(100);
    }
    await expect(page.locator(severity === 'error' ? '.a2ui-error' : '.a2ui-hint').first()).toHaveText('Shout 50');
    await page.clock.runFor(1_200);
    // A line in a region that is live too is in both for this listener. A browser tells of the nearest one.
    const said = (await heard(page)).flatMap(each => /Shout \d+/.exec(each) ?? []);
    expect([...new Set(said)], severity).toEqual(['Shout 1', 'Shout 50']);
  }
});

test('a person hears at once what is wrong with a field that they leave, however much the agent shouts', async ({ page }) => {
  const fields = ['a', 'b', 'c'];
  await draw(page, [column('root', 'noise', ...fields), text('noise', at('/t'), live('polite')), ...fields.map(id => ({ id, component: 'TextField', label: id, value: at(`/${id}`), '@checks': [{ condition: { '@call': 'required', args: { value: at(`/${id}`) } }, message: `Enter ${id}.` }] }))], { a: '', b: '', c: '' });
  await page.clock.runFor(10_000);
  await heard(page);
  let step = 0;
  const shout = async (times: number): Promise<void> => {
    for (let time = 0; time < times; time += 1) {
      await send(page, data('/t', `noise ${step += 1}`));
      await page.clock.runFor(100);
    }
  };
  await page.getByLabel('a').click();
  await shout(10);
  await heard(page);
  for (const id of fields) {
    await page.keyboard.type('x'); await page.keyboard.press('Backspace');
    await page.keyboard.press('Tab');
    await shout(2);
    expect(await heard(page)).toEqual([`Enter ${id}.`]);
  }
  // And not a second time when it is quiet.
  await page.clock.runFor(10_000);
  expect(await heard(page)).toEqual([`noise ${step}`]);
});

const checked = (more: Body = {}): Body => ({ id: 'f', component: 'TextField', label: 'f', value: at('/v'), '@checks': [{ condition: at('/ok') }], ...more });
for (const [change, message] of Object.entries<(step: number) => Body>({
  'whose row moves': step => update(column('root', ...(step % 2 ? ['x', 'f'] : ['f', 'x']))),
  'that becomes another kind of field': step => update(checked({ variant: step % 2 ? 'longText' : 'shortText' })),
})) test(`an agent cannot shout from a field that a person is in, and ${change} each time`, async ({ page }) => {
  await draw(page, [column('root', 'f', 'x'), checked(), text('x', 'x')], { v: 'x', ok: { valid: true } });
  await page.getByLabel('f').click();
  await page.clock.runFor(10_000);
  await heard(page);
  for (let step = 1; step <= 50; step += 1) {
    await send(page, message(step), data('/ok', { valid: false, severity: 'error', message: `Shout ${step}` }));
    await page.clock.runFor(100);
  }
  await expect(page.getByLabel('f')).toBeFocused();
  await page.clock.runFor(1_200);
  expect(await heard(page)).toEqual(['Shout 1', 'Shout 50']);
});

/** A field that must be filled in, beside a text that an agent changes. */
const needed = (message: string): Body => ({ id: 'f', component: 'TextField', label: 'f', value: at('/v'), '@checks': [{ condition: { '@call': 'required', args: { value: at('/v') } }, message }] });
const NEED: Body[] = [column('root', 'noise', 'f'), text('noise', at('/t'), live('polite')), needed('Need.')];
async function empty(page: Page): Promise<void> {
  await page.getByLabel('f').click();
  await page.keyboard.type('x'); await page.keyboard.press('Backspace');
  await page.clock.runFor(10_000);
  await heard(page);
}

for (const by of ['mouse', 'finger']) test(`a person who leaves a field for something outside the surface hears at once what is wrong with it: ${by}`, async ({ page }) => {
  await draw(page, NEED, { v: '', t: '' });
  await page.evaluate(() => { document.body.append(Object.assign(document.createElement('p'), { id: 'outside', textContent: 'Outside' })); });
  await empty(page);
  for (let step = 0; step < 3; step += 1) {
    await send(page, data('/t', `noise ${step}`));
    await page.clock.runFor(100);
  }
  await heard(page);
  if (by === 'mouse') await page.locator('#outside').click();
  // The focus goes when the finger is lifted. That is long after it came down, and the browser then sends this one.
  else await page.evaluate(() => {
    document.querySelector('#outside')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    (document.activeElement as HTMLElement).blur();
  });
  await page.clock.runFor(200);
  expect(await heard(page)).toEqual(['Need.']);
});

test('sixty live texts that change at once are one announcement, and quick steps are two', async ({ page }) => {
  const ids = Array.from({ length: 60 }, (_, index) => `t${index}`);
  await draw(page, [column('root', ...ids), ...ids.map(id => text(id, at(`/${id}`), live('assertive')))], {});
  await page.clock.runFor(10_000);
  await heard(page);
  await send(page, ...ids.map((id, index) => data(`/${id}`, `word ${index}`)));
  await page.clock.runFor(200);
  expect(await heard(page)).toEqual([ids.map((_, index) => `word ${index}`).join('. ')]);
  await page.clock.runFor(10_000);
  expect(await heard(page)).toEqual([]);

  // A reader may not have come to the first one yet, so that is said again.
  await send(page, data('/t0', 'one'));
  await page.clock.runFor(20);
  await send(page, data('/t1', 'two'));
  await page.clock.runFor(1_200);
  expect(await heard(page)).toEqual(['one', 'one. two']);

  await page.clock.runFor(10_000);
  let count = 0;
  for (let round = 0; round < 12; round += 1) {
    for (let step = 0; step < 14; step += 1) {
      await send(page, data('/t0', `${round}: ${step}`));
      await page.clock.runFor(10);
    }
    await page.clock.runFor(5_000 - 140);
    count += (await heard(page)).length;
  }
  expect(count).toBeGreaterThan(11);
  expect(count).toBeLessThanOrEqual(24);
});

test('one announcement has a thousand characters at the most, and what is wrong with the field that a person leaves comes first', async ({ page }) => {
  await draw(page, NEED, { v: '', t: '' });
  await empty(page);
  await send(page, data('/t', 'x'.repeat(50_000)));
  await page.clock.runFor(200);
  expect(await heard(page)).toEqual(['x'.repeat(1_000)]);
  await page.clock.runFor(10_000);

  // Both within the moment that the line of the page waits.
  await send(page, data('/t', 'y'.repeat(50_000)));
  await page.keyboard.press('Tab');
  await page.clock.runFor(200);
  expect(await heard(page)).toEqual([`Need. ${'y'.repeat(994)}`]);

  // The words of a rule are the agent's too.
  await send(page, update(needed('z'.repeat(50_000))));
  await empty(page);
  await page.keyboard.press('Tab');
  await page.clock.runFor(200);
  expect(await heard(page)).toEqual(['z'.repeat(1_000)]);
  // And the regions are live again after it.
  await page.clock.runFor(10_000);
  await send(page, data('/t', 'alone'));
  await page.clock.runFor(0);
  expect(await heard(page)).toEqual(['alone']);
});

test('a text in many live regions is said once, only a part of a long one, and none of what is hidden', async ({ page }) => {
  const ids = Array.from({ length: 21 }, (_, index) => `c${index}`);
  await draw(page, [
    column('root', 'c0', 'long', 'more', 'secret'), ...ids.map((id, index) => ({ ...column(id, ...(index < 20 ? [ids[index + 1]!] : ['t', 'also'])), ...live('polite') })), text('t', at('/t')), text('also', at('/t'), live('polite')),
    text('long', at('/long'), live('polite')), text('more', at('/long'), live('polite')), text('secret', at('/secret'), { '@accessibility': { live: 'assertive', hidden: true } }),
  ], {});
  await page.clock.runFor(10_000);
  const news = (): Promise<string | null> => page.locator('.a2ui-surface-news').textContent();
  for (let step = 0; step < 20; step += 1) {
    await send(page, data('/t', `step ${step}`), data('/secret', `secret ${step}`));
    await page.clock.runFor(100);
  }
  await page.clock.runFor(1_200);
  expect(await news()).toBe('step 19. step 19');
  expect((await toldOf(page, '.a2ui-surface-news')).states.live).toBe('polite');
  await page.clock.runFor(10_000);
  for (let step = 0; step < 5; step += 1) {
    await send(page, data('/long', `${step}${'x'.repeat(900)}`));
    await page.clock.runFor(100);
  }
  await page.clock.runFor(1_200);
  expect((await news())!.slice(0, 5)).toBe('4xxxx');
  expect((await news())!.length).toBe(1_000);
});

test('in a long conversation a person hears the new messages, and never the beginning again', async ({ page }) => {
  const long = (index: number): string => `Message ${index}: ${'lorem ipsum '.repeat(8)}end.`;
  const ids = Array.from({ length: 15 }, (_, index) => `m${index}`);
  const talk = (): Body => ({ ...column('root', ...ids), ...live('polite') });
  const add = (words: string): Promise<void> => {
    ids.push(`m${ids.length}`);
    return send(page, update(talk(), text(ids.at(-1)!, words)));
  };
  await draw(page, [talk(), ...ids.map((id, index) => text(id, long(index)))]);
  await page.clock.runFor(10_000);
  await heard(page);

  // One alone: the region is live when it comes, so the browser reads it. The page says nothing more, not even that there is something new.
  for (const words of ['The first.', 'The second.']) {
    await add(words);
    await page.clock.runFor(0);
    const [said = '', ...more] = await heard(page);
    expect([said.endsWith(words), more]).toEqual([true, []]);
    await page.clock.runFor(10_000);
    expect(await heard(page)).toEqual([]);
  }
  // Quick ones: the page says them, and nothing that stood there.
  for (const words of ['A third.', 'A fourth.', 'A fifth.']) {
    await add(words);
    await page.clock.runFor(200);
  }
  await heard(page);
  await page.clock.runFor(10_000);
  expect(await heard(page)).toEqual(['A fourth. A fifth.']);
  // A long one alone is cut, and its own beginning is what is heard.
  await add(`Long: ${'x'.repeat(5_000)}`);
  await page.clock.runFor(200);
  expect(await heard(page)).toEqual([`Long: ${'x'.repeat(994)}`]);
});

test('of a long text that goes on a person hears what was added, and a short one as a whole', async ({ page }) => {
  const start = 'An answer that is written while a person waits for it. '.repeat(30);
  await draw(page, [text('root', at('/t'), live('polite'))], { t: `${start}It sto` });
  await page.clock.runFor(10_000);
  await heard(page);
  let now = `${start}It sto`;
  for (const more of ['pped in a word, ', 'went on, ', 'and went on ag']) {
    now += more;
    await send(page, data('/t', now));
    await page.clock.runFor(100);
  }
  await page.clock.runFor(1_300);
  // It is long, so not even the first change is left to the browser.
  expect(await heard(page)).toEqual(['stopped in a word,', 'went on, and went on ag']);
  await page.clock.runFor(10_000);
  await send(page, data('/t', `${now}ain.`));
  await page.clock.runFor(200);
  expect(await heard(page)).toEqual(['again.']);
  await page.clock.runFor(10_000);
  await send(page, data('/t', `${now}ain. Then it ended.`));
  await page.clock.runFor(200);
  expect(await heard(page)).toEqual(['Then it ended.']);

  await page.clock.runFor(10_000);
  for (const words of ['step 1', 'step 10', 'step 100']) {
    await send(page, data('/t', words));
    await page.clock.runFor(140);
  }
  await page.clock.runFor(10_000);
  expect(await heard(page)).toEqual(['step 1', 'step 100']);
});

test('a live setting that an agent changes with each text is held back too', async ({ page }) => {
  await draw(page, [text('root', at('/t'), live('polite'))], { t: '' });
  await page.clock.runFor(10_000);
  await heard(page);
  for (let step = 1; step <= 50; step += 1) {
    await send(page, update(text('root', at('/t'), live(step % 2 ? 'assertive' : 'polite'))), data('/t', `step ${step}`));
    await page.clock.runFor(100);
  }
  expect(await heard(page)).toEqual(['step 1']);
  // The last word counts, also when it comes meanwhile.
  await send(page, update(text('root', at('/t'), live('assertive'))));
  await page.clock.runFor(1_200);
  expect(await heard(page)).toEqual(['step 50']);
  expect((await toldOf(page, '.a2ui-text')).states.live).toBe('assertive');
  await page.clock.runFor(10_000);
  await send(page, data('/t', 'a'));
  await page.clock.runFor(200);
  await send(page, data('/t', 'b'), update(text('root', at('/t'), live('off'))));
  await page.clock.runFor(10_000);
  expect(await heard(page)).toEqual(['a']);
  expect(await page.locator('.a2ui-text').getAttribute('aria-live')).toBe('off');
});

test('an agent that changes the options under a filter is heard a few times in a minute', async ({ page }) => {
  const picker = (count: number): Body => ({ id: 'root', component: 'ChoicePicker', label: 'l', filterable: true, options: Array.from({ length: count }, (_, index) => ({ label: 'a', value: String(index) })), value: at('/v') });
  await draw(page, [picker(1)], { v: [] });
  await page.getByRole('searchbox').fill('a');
  await page.clock.runFor(750);
  expect(await heard(page)).toEqual(['1 of 1']);
  let count = 0;
  for (let step = 2; step < 62; step += 1) {
    await send(page, update(picker(step)));
    await page.clock.runFor(1_000);
    count += (await heard(page)).length;
  }
  expect(count).toBeGreaterThan(5);
  expect(count).toBeLessThan(15);
  // What a person asks is answered as soon as they stop typing.
  await page.getByRole('searchbox').fill('b');
  await page.clock.runFor(750);
  expect(await heard(page)).toEqual(['0 of 61']);
});

test('the rule of a field is read out also while a live text of the agent is silent', async ({ page }) => {
  await draw(page, [column('root', 'f', 'e'), { id: 'f', component: 'CheckBox', label: 'yes', value: at('/yes'), '@checks': [{ condition: at('/yes'), message: 'Agree first.' }] }, text('e', at('/t'), live('polite'))], { yes: true, t: '' });
  await page.clock.runFor(10_000);
  await heard(page);
  await send(page, data('/t', 'one'), data('/t', 'two'));
  await page.getByText('yes').click();
  // What a person did themselves does not wait for the agent.
  await expect.poll(() => heard(page)).toEqual(expect.arrayContaining(['Agree first.']));
});

test('fifty components that arrive one after the other are one sentence, when it is quiet', async ({ page }) => {
  await draw(page, [column('root')]);
  for (let step = 1; step <= 50; step += 1) {
    await send(page, update(text(`t${step}`, `${step}`), column('root', ...Array.from({ length: step }, (_, index) => `t${index + 1}`))));
    await page.clock.runFor(100);
  }
  expect(await heard(page)).toEqual([]);
  await page.clock.runFor(1_200);
  expect(await heard(page)).toEqual([NEWS]);
  const line = await toldOf(page, '.a2ui-surface-news');
  expect([line.role, line.states.live]).toEqual(['status', 'polite']);
  // It is heard and not seen, and is no part of what an agent can draw.
  expect(await page.evaluate(() => { const { offsetWidth, offsetHeight } = globalThis.set.host.querySelector<HTMLElement>('.a2ui-surface-news')!; return [offsetWidth, offsetHeight, globalThis.set.host.querySelector('.a2ui-surface-content .a2ui-surface-news')]; })).toEqual([1, 1, null]);
  // Again, but not at once.
  await send(page, update(column('root', 'late'), text('late', 'late')));
  await page.clock.runFor(1_200);
  expect(await heard(page)).toEqual([]);
  await page.clock.runFor(4_000);
  expect(await heard(page)).toEqual([NEWS]);
});

test('new text in what is there, a component that only moves, and what a person opens are no news', async ({ page }) => {
  await draw(page, [column('root', 'a', 'tabs', 'more'), text('a', at('/a')), { id: 'tabs', component: 'Tabs', tabs: [{ title: 'One', child: 'x' }, { title: 'Two', child: 'y' }] }, text('x', 'x'), text('y', 'y'), { id: 'more', component: 'Modal', trigger: 'open', content: 'z' }, text('open', 'Open'), text('z', 'z')], { a: 'a' });
  await page.clock.runFor(10_000);
  await heard(page);
  await send(page, data('/a', 'b'), update(column('root', 'more', 'a', 'tabs')));
  await page.getByRole('tab', { name: 'Two' }).click();
  await page.getByRole('button', { name: 'Open' }).click();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.clock.runFor(10_000);
  expect(await heard(page)).toEqual([]);
});

test('ten surfaces that arrive together are one sentence, a page that opens with some says nothing, and nothing is left', async ({ page }) => {
  await draw(page, [text('root', 'x')]);
  await page.evaluate(() => {
    const { messages, basicCatalog } = rig;
    for (let index = 0; index < 10; index += 1) globalThis.set.send(messages.create({ catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Text', text: `${index}` }] }, `s${index}`));
  });
  await page.clock.runFor(10_000);
  expect(await heard(page)).toEqual([NEWS]);
  await page.evaluate(() => {
    globalThis.drawn.dispose();
    globalThis.drawn = rig.renderSurfaces(globalThis.set.processor, globalThis.set.host, { label: 'Helper' });
  });
  await page.clock.runFor(10_000);
  expect([await heard(page), await page.locator('.a2ui-surface').count(), await page.locator('.a2ui-surface-news').count()]).toEqual([[], 11, 0]);
  // The one that is gone took its line with it, and the next one is heard all the same.
  await send(page, update(text('root', 'x')), { version: '1.0', updateComponents: { surfaceId: 's3', components: [column('root', 'n'), text('n', 'n')] } });
  await page.evaluate(() => { globalThis.set.send(rig.messages.remove('s3')); });
  await page.clock.runFor(10_000);
  expect(await page.locator('.a2ui-surface-news').count()).toBe(0);
});

// What a person enters into a surface while the agent still answers, or while the page waits for its screen: it comes
// back whole in each of the five fields of the Basic Catalog, whatever the answer paints, with the mark that stood there
// and no other (FORMA-661, FORMA-672). The page is one that an application builds, with the published files, and the test
// is its agent.
import { resolve } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import type { Conversation } from '@getforma/a2ui/conversation';
import { build } from 'esbuild';
import { assertBuilt, at, expect, HERE, test, text, type Body } from './support/page.js';
import { SERVER_POLICY } from './support/served.js';

declare const app: { told: string[]; heard: string[]; changes: number; talk: Conversation };

const SCRIPT = `
  import { basicCatalog } from '@getforma/a2ui/basic';
  import { conversation, showTalk, tellPerson } from '@getforma/a2ui/conversation';
  const main = document.querySelector('main');
  const app = globalThis.app = { told: [], heard: [], changes: 0 };
  const say = tellPerson(main.querySelector('#notice'));
  const talk = app.talk = conversation({ url: '/agent', catalogs: [basicCatalog], place: main.querySelector('[data-forma-place]'), tell(outcome) { app.told.push(outcome.kind); say(outcome); } });
  main.addEventListener('change', () => { app.changes += 1; });
  showTalk(talk, { form: main.querySelector('form') });
  new MutationObserver(records => { for (const { target } of records) {
    const line = (target.nodeType === 1 ? target : target.parentElement)?.closest('.a2ui-notes [aria-live]');
    if (line?.textContent) app.heard.push(line.textContent);
  } }).observe(main, { subtree: true, childList: true, characterData: true });
  talk.opened.then(({ kind }) => { document.body.dataset.opened = kind; });`;
const DOCUMENT = '<!doctype html><html lang="en"><meta charset="utf-8"><title>Trip</title><body><main><div data-forma-place="trip"><template data-forma-thread="trip.1f" data-more></template></div><form><input id="words" aria-label="Say it in words"><button>Say</button></form><p id="notice" role="status"></p><button id="after">Elsewhere</button></main><script type="module" src="/app/main.js"></script>';

const rule = (condition: unknown, message: string): Body => ({ '@checks': [{ condition, message }] });
const call = (name: string, args: Body): Body => ({ '@call': name, args });
const FIELDS: readonly Body[] = [
  { id: 'name', component: 'TextField', label: 'Name', value: at('/name'), ...rule(call('required', { value: at('/name') }), 'Say who comes.') },
  { id: 'day', component: 'DateTimeInput', label: 'Day', enableDate: true, value: at('/day'), ...rule(call('required', { value: at('/day') }), 'Pick a day.') },
  { id: 'way', component: 'ChoicePicker', label: 'Way', options: [{ label: 'Train', value: 'train' }, { label: 'Bus', value: 'bus' }], value: at('/way'), ...rule(call('regex', { value: at('/way/0'), pattern: '^train$' }), 'Take the train.') },
  { id: 'terms', component: 'CheckBox', label: 'Terms', value: at('/terms'), ...rule(at('/terms'), 'Accept the terms.') },
  { id: 'bags', component: 'Slider', label: 'Bags', min: 0, max: 10, steps: 10, value: at('/bags'), ...rule(call('numeric', { value: at('/bags'), min: 3 }), 'Three bags at least.') },
];
const EMPTY: Body = { name: '', day: '', way: [], terms: false };
const THEIRS: Body = { name: 'Zed', day: '2027-05-05', way: ['train'], terms: false, bags: 8 };

let files: Promise<Map<string, string>> | undefined;
/** As an application's bundler builds it. */
const built = (): Promise<Map<string, string>> => files ??= build({
  stdin: { contents: SCRIPT, resolveDir: resolve(import.meta.dirname, '..') }, bundle: true, splitting: true, write: false, outdir: '/app', entryNames: 'main', format: 'esm', target: 'es2022',
  conditions: ['production'], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent',
}).then(({ outputFiles }) => new Map(outputFiles.map(({ path, text }) => [path.slice(path.lastIndexOf('/') + 1), text])));

/** An answer: what it paints, if anything, with which fields if not those of the page, and how it ends: `breaks` comes in place of the end. */
interface Answer { paints?: Body; fields?: readonly Body[]; code?: string; status?: number; breaks?: string }
interface Agent {
  /** What each request was for, and the data of the surface that came with it. */
  asked: { what: string; data: unknown }[];
  /** Waits for the next request that is for this, and gives what answers it. */
  next(what: string): Promise<(answer?: Answer) => Promise<void>>;
}

/** Goes to the page. Each request waits for the test, which is the agent. */
async function visit(page: Page, fields: readonly Body[] = FIELDS): Promise<Agent> {
  const own = await built();
  const drawn = (fields: readonly Body[]): Body[] => [{ id: 'root', component: 'Column', children: [...fields.map(({ id }) => id), 'send'] }, ...fields, { id: 'send', component: 'Button', child: 'word', action: { event: { name: 'send' } } }, text('word', 'Send')];
  const waiting: { what: string; answer(answer?: Answer): Promise<void> }[] = [];
  const asked: Agent['asked'] = [];
  await page.route(`${HERE}/agent`, route => {
    const { threadId, runId, forwardedProps: { forma, a2uiAction } } = route.request().postDataJSON() as { threadId: string; runId: string; forwardedProps: { forma: { replay?: unknown; paint?: unknown; a2ui?: { a2uiRendererDataModel?: { surfaces?: Body } } }; a2uiAction?: unknown } };
    const what = forma.replay ? 'thread' : forma.paint ? 'screen' : a2uiAction ? 'press' : 'words';
    asked.push({ what, data: forma.a2ui?.a2uiRendererDataModel?.surfaces?.trip });
    waiting.push({ what, async answer({ paints, fields: others = fields, code, status, breaks } = {}) {
      if (status !== undefined) return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: 'No.', code }) });
      const surface = { version: '1.0', createSurface: { surfaceId: 'trip', catalogId: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json', sendDataModel: true, dataModel: paints, components: drawn(others) } };
      const isAgain = what === 'thread' || what === 'screen';
      const events = [
        { type: 'RUN_STARTED', threadId, runId },
        ...(paints ? [{ type: 'ACTIVITY_SNAPSHOT', messageId: 'a2ui-surface-trip', activityType: 'a2ui-surface', replace: true, content: { a2ui_operations: [surface] }, ...(isAgain && { metadata: { forma: { restated: { version: 1 } } } }) }] : []),
        ...(breaks === undefined ? [code === undefined ? { type: 'RUN_FINISHED', threadId, runId } : { type: 'RUN_ERROR', message: 'The agent failed.', code }] : []),
      ].map(event => JSON.stringify(event));
      return route.fulfill({ contentType: 'text/event-stream', body: [...events, ...(breaks === undefined ? [] : [breaks])].map(event => `data: ${event}\n\n`).join('') });
    } });
  });
  await page.route(`${HERE}/app/**`, route => {
    const name = new URL(route.request().url()).pathname.replace('/app/', '');
    return name === ''
      ? route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': `${SERVER_POLICY}; connect-src 'self'` }, body: DOCUMENT })
      : route.fulfill({ contentType: 'text/javascript', body: own.get(name) ?? '' });
  });
  await page.goto(`${HERE}/app/`);
  return {
    asked,
    async next(what) {
      await expect.poll(() => waiting[0]?.what).toBe(what);
      return waiting.shift()!.answer;
    },
  };
}
/** A page that has opened, with the form as the agent painted it. */
async function opened(page: Page, paints = EMPTY, fields: readonly Body[] = FIELDS): Promise<Agent> {
  const agent = await visit(page, fields);
  await (await agent.next('thread'))({ paints });
  await (await agent.next('screen'))({ paints });
  await expect(page.locator('body')).toHaveAttribute('data-opened', 'done');
  return agent;
}
/** How often the page was told what became of something, `sent` left out. */
const outcomes = (page: Page): Promise<string[]> => page.evaluate(() => app.told.filter(kind => kind !== 'sent'));
/** Answers, and waits until the page has made of it what it makes. */
async function settle(page: Page, answer: (answer?: Answer) => Promise<void>, how?: Answer): Promise<void> {
  const before = (await outcomes(page)).length;
  await answer(how);
  await expect.poll(async () => (await outcomes(page)).length).toBe(before + 1);
}

const first = (page: Page, id: string): Locator => page.locator(`[data-a2ui-id=${id}] input`).first();
const way = (page: Page, name: string): Locator => page.getByRole('radio', { name });
const press = (page: Page): Promise<void> => page.getByRole('button', { name: 'Send' }).click();
const elsewhere = (page: Page): Promise<void> => page.locator('#after').focus();

/** Of each field: what stands in it, and the sentence with which it is marked as wrong, which is read out. */
const shown = (page: Page): Promise<Record<string, [value: unknown, marked: string | null]>> => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-a2ui-id]')].filter(field => field.querySelector('.a2ui-notes') && !field.querySelector('[data-a2ui-id]')).map(field => {
  const inputs = [...field.querySelectorAll('input')];
  const isMarked = field.matches('[aria-invalid=true]') || field.querySelector('[aria-invalid=true]') !== null;
  const value = inputs[0]!.type === 'radio' ? inputs.filter(({ checked }) => checked).map(input => input.dataset.key).join() : inputs[0]!.type === 'checkbox' ? inputs.map(({ checked }) => checked).join() : inputs[0]!.value;
  return [field.getAttribute('data-a2ui-id')!, [value, isMarked ? field.querySelector('.a2ui-error')!.textContent!.replaceAll('\u200b', '') : null]];
})));
const data = (page: Page): Promise<unknown> => page.evaluate(() => app.talk.processor.surface('trip')?.dataModel.get('/'));
const heard = (page: Page): Promise<string[]> => page.evaluate(() => app.heard.splice(0));

/** A person fills in the form and leaves it: each field wrong, but the two that cannot be, or each right. */
async function fill(page: Page, isWrong: boolean): Promise<void> {
  await first(page, 'name').click();
  await page.keyboard.type('Bo');
  if (isWrong) for (const _ of 'Bo') await page.keyboard.press('Backspace');
  await first(page, 'day').fill('2027-02-03');
  for (const name of isWrong ? ['Train', 'Bus'] : ['Bus', 'Train']) await way(page, name).click();
  await first(page, 'terms').click();
  if (isWrong) await first(page, 'terms').click();
  await first(page, 'bags').focus();
  await page.keyboard.press(isWrong ? 'Home' : 'End');
  await elsewhere(page);
}
const WRONG = { name: ['', 'Say who comes.'], day: ['2027-02-03', null], way: ['bus', 'Take the train.'], terms: ['false', 'Accept the terms.'], bags: ['0', 'Three bags at least.'] };
const RIGHT = { name: ['Bo', null], day: ['2027-02-03', null], way: ['train', null], terms: ['true', null], bags: ['10', null] };
const DATA = { wrong: { name: '', day: '2027-02-03', way: ['bus'], terms: false, bags: 0 }, right: { name: 'Bo', day: '2027-02-03', way: ['train'], terms: true, bags: 10 } };

test.beforeAll(assertBuilt);
// A browser writes each refusal of the agent into its console.
test.afterEach(({ problems }) => { problems.splice(0, problems.length, ...problems.filter(line => !/the server responded with a status of 4(?:09|29)/.test(line))); });

for (const how of ['wrong', 'right'] as const) {
  const expected = how === 'wrong' ? WRONG : RIGHT;

  test(`a form that is filled in ${how} while the agent answers comes back whole, whatever the answer paints and however it ends`, async ({ page }) => {
    for (const [title, paints, answer, kind] of [
      ['other values', { ...THEIRS, terms: how === 'wrong' }, {}, 'done'], ['nothing in any field', EMPTY, {}, 'done'],
      ['no screen, and a refusal', undefined, { status: 409, code: 'THREAD_BUSY' }, 'busy'], ['other values, and then it fails', THEIRS, { code: 'AGENT_FAILED' }, 'failed'],
      ['nothing in any field, and then what is not JSON', EMPTY, { breaks: '{oops' }, 'failed'], ['other values, and then an event of a wrong shape', THEIRS, { breaks: '{"type":"TEXT_MESSAGE_START"}' }, 'failed'],
    ] as const) await test.step(title, async () => {
      const agent = await opened(page);
      await press(page);
      const reply = await agent.next('press');
      await fill(page, how === 'wrong');
      expect(await shown(page)).toEqual(expected);
      await settle(page, reply, { ...(paints && { paints }), ...answer });
      expect([await outcomes(page), await shown(page), await data(page)]).toEqual([['done', kind], expected, DATA[how]]);
      // So the next press has what the page shows.
      await press(page);
      const again = await agent.next('press');
      expect(agent.asked.at(-1)!.data).toEqual(DATA[how]);
      // And what went with a press is the agent's to empty. Where the person left the field empty, that is no other value,
      // and the mark stays, but where a run that failed or was refused has the next paint make the fields anew.
      await settle(page, again, { paints: EMPTY });
      const left = how === 'wrong' && kind === 'done' ? { name: WRONG.name, terms: WRONG.terms } : { name: ['', null], terms: ['false', null] };
      expect(await shown(page)).toEqual({ ...left, day: ['', null], way: ['', null], bags: ['5', null] });
      await page.unrouteAll();
    });
  });

  test(`a form that is filled in ${how} while the page waits for its screen stays whole, is not read out at each try, and stands when another screen comes`, async ({ page }) => {
    const agent = await visit(page);
    await (await agent.next('thread'))({ paints: EMPTY });
    await first(page, 'name').waitFor();
    const reply = await agent.next('screen');
    await fill(page, how === 'wrong');
    await expect.poll(() => heard(page)).toEqual(how === 'wrong' ? ['Say who comes.', 'Take the train.', 'Accept the terms.', 'Three bags at least.'] : expect.anything());
    // No server took the try, so an application that saves at a `change` has nothing new to save.
    const changes = await page.evaluate(() => app.changes);
    await settle(page, reply, { status: 409, code: 'THREAD_BUSY' });
    const last = await agent.next('screen');
    expect([await shown(page), await heard(page), await page.evaluate(() => app.changes)]).toEqual([expected, [], changes]);
    await settle(page, last, { paints: { ...THEIRS, terms: how === 'wrong' } });
    await expect(page.locator('body')).toHaveAttribute('data-opened', 'done');
    expect([await shown(page), await data(page)]).toEqual([expected, DATA[how]]);
    expect(agent.asked.map(({ what }) => what)).toEqual(['thread', 'screen', 'screen']);
  });
}

test('who chose Bus, Train and Bus again has Bus, also when a press went between them, and of several options each tick and each that was taken back', async ({ page }) => {
  const agent = await opened(page);
  await press(page);
  let reply = await agent.next('press');
  for (const name of ['Bus', 'Train', 'Bus']) await way(page, name).click();
  await settle(page, reply, { paints: THEIRS });
  expect([(await shown(page)).way, (await data(page) as Body).way]).toEqual([['bus', 'Take the train.'], ['bus']]);
  // The agent takes what went with a press, but not what was chosen again since, also when that is the same.
  await press(page);
  reply = await agent.next('press');
  for (const name of ['Train', 'Bus']) await way(page, name).click();
  await settle(page, reply, { paints: { ...THEIRS, way: [] } });
  expect([(await shown(page)).way, (await data(page) as Body).way]).toEqual([['bus', 'Take the train.'], ['bus']]);
  // The press takes Train along, the agent fails, and meanwhile it is Bus once more.
  await way(page, 'Train').click();
  await press(page);
  reply = await agent.next('press');
  await way(page, 'Bus').click();
  await settle(page, reply, { paints: THEIRS, code: 'AGENT_FAILED' });
  expect([(await shown(page)).way, (await data(page) as Body).way]).toEqual([['bus', 'Take the train.'], ['bus']]);
  // The answer has no Train any more, and nothing chosen. Bus was taken back, so it is nobody's choice.
  await settle(page, await press(page).then(() => agent.next('press')), { paints: EMPTY });
  await press(page);
  reply = await agent.next('press');
  for (const name of ['Bus', 'Train']) await way(page, name).click();
  const options = [{ label: 'Bus', value: 'bus' }, { label: 'Tram', value: 'tram' }];
  await settle(page, reply, { paints: EMPTY, fields: FIELDS.map(field => (field.id === 'way' ? { ...field, options } : field)) });
  await expect(way(page, 'Tram')).toBeVisible();
  expect([(await shown(page)).way, (await data(page) as Body).way]).toEqual([['', null], []]);
  await page.unrouteAll();

  const several = await opened(page, { with: ['cat'] }, [{ id: 'with', component: 'ChoicePicker', label: 'With', variant: 'multipleSelection', options: ['dog', 'cat', 'bird'].map(value => ({ label: value, value })), value: at('/with') }]);
  await press(page);
  reply = await several.next('press');
  for (const name of ['bird', 'cat', 'dog']) await page.getByRole('checkbox', { name }).click();
  await settle(page, reply, { paints: { with: ['cat'] } });
  expect([(await shown(page)).with, await data(page)]).toEqual([['true,false,true', null], { with: ['bird', 'dog'] }]);
});

test('the field that the person is in goes on as it was: words that are half typed, a tick, and a slider that is held or was moved by a key', async ({ page }) => {
  const agent = await opened(page);
  await press(page);
  let reply = await agent.next('press');
  await first(page, 'name').click();
  await page.keyboard.type('B');
  await page.keyboard.press('Backspace');
  await settle(page, reply, { paints: THEIRS });
  await expect(first(page, 'name')).toBeFocused();
  expect((await shown(page)).name).toEqual(['', null]);
  await page.keyboard.type('Bo');
  expect((await shown(page)).name).toEqual(['Bo', null]);

  await press(page);
  reply = await agent.next('press');
  await first(page, 'terms').click();
  await settle(page, reply, { paints: EMPTY });
  expect((await shown(page)).terms).toEqual(['true', null]);

  // A hand that holds it has not decided yet, in Safari too, where a press gives a slider no focus.
  await press(page);
  reply = await agent.next('press');
  const { x, y, width, height } = (await first(page, 'bags').boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 2, y + height / 2, { steps: 3 });
  await settle(page, reply, { paints: THEIRS });
  expect((await shown(page)).bags).toEqual(['0', null]);
  await page.mouse.up();
  expect((await shown(page)).bags).toEqual(['0', 'Three bags at least.']);
  await elsewhere(page);

  // A key is a whole step, so the mark stands while the person is still on the slider, and after the answer too.
  await press(page);
  reply = await agent.next('press');
  await first(page, 'bags').focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Home');
  await settle(page, reply, { paints: THEIRS });
  await expect(first(page, 'bags')).toBeFocused();
  expect((await shown(page)).bags).toEqual(['0', 'Three bags at least.']);
});

test('a slider under a finger is not judged before the finger lifts, whatever the answer paints', async ({ page }) => {
  const agent = await opened(page);
  await press(page);
  const reply = await agent.next('press');
  // What a finger gives: no focus and, once it moves, no `:active`. Playwright holds no touch, so its events are sent here.
  const finger = (type: string, value?: string): Promise<void> => first(page, 'bags').evaluate((field: HTMLInputElement, [type, value]) => {
    if (value !== undefined) field.value = value;
    field.dispatchEvent(type === 'input' ? new Event(type, { bubbles: true }) : new PointerEvent(type!, { bubbles: true, pointerType: 'touch' }));
  }, [type, value] as const);
  await finger('pointerdown');
  await finger('input', '0');
  await settle(page, reply, { paints: THEIRS });
  expect([(await shown(page)).bags, (await data(page) as Body).bags]).toEqual([['0', null], 0]);
  await finger('pointerup');
  expect((await shown(page)).bags).toEqual(['0', 'Three bags at least.']);
  // Let go, it is whole.
  await press(page);
  const last = await agent.next('press');
  await finger('pointerdown');
  await finger('input', '1');
  await finger('pointercancel');
  await settle(page, last, { paints: THEIRS });
  expect((await shown(page)).bags).toEqual(['1', 'Three bags at least.']);
  // A mouse lets go of it wherever it is by then.
  const { x, y, width, height } = (await first(page, 'bags').boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await expect(first(page, 'bags')).toHaveAttribute('data-held');
  await page.mouse.move(x + width + 40, y + height + 60, { steps: 3 });
  await page.mouse.up();
  await expect(first(page, 'bags')).not.toHaveAttribute('data-held');
});

test('a slider of which the page never heard that the hand let go is judged after a key, and once the person has left it', async ({ page }) => {
  const agent = await opened(page, { ...EMPTY, bags: 8 });
  // As where the press opens a menu of the system, which takes the release.
  const lose = (): Promise<void> => first(page, 'bags').dispatchEvent('pointerdown', { button: 2 });
  await press(page);
  let reply = await agent.next('press');
  await first(page, 'bags').focus();
  await lose();
  await expect(first(page, 'bags')).toHaveAttribute('data-held');
  await page.keyboard.press('Home');
  await settle(page, reply, { paints: THEIRS });
  await expect(first(page, 'bags')).toBeFocused();
  expect((await shown(page)).bags).toEqual(['0', 'Three bags at least.']);

  await press(page);
  reply = await agent.next('press');
  await first(page, 'bags').focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Home');
  await lose();
  await page.getByLabel('Say it in words').click();
  await settle(page, reply, { paints: THEIRS });
  expect((await shown(page)).bags).toEqual(['0', 'Three bags at least.']);
});

test('a field that the answer makes another kind of field has what the agent gave it, and what fits is still the person’s', async ({ page }) => {
  const agent = await opened(page);
  await press(page);
  const reply = await agent.next('press');
  await fill(page, false);
  const others: Record<string, Body> = {
    name: { label: 'How many', variant: 'number' }, day: { label: 'Hour', enableDate: false, enableTime: true }, bags: { max: 4, steps: 4 },
  };
  const paints = { name: '7', day: '09:30:00', way: [], terms: false, bags: 2 };
  await settle(page, reply, { paints, fields: FIELDS.map(field => ({ ...field, ...others[field.id as string] })) });
  const agents = { ...paints, way: ['train'], terms: true };
  const { day, ...rest } = await shown(page);
  expect([rest, await data(page)]).toEqual([{ name: ['7', null], way: ['train', null], terms: ['true', null], bags: ['2', 'Three bags at least.'] }, agents]);
  // The field is one for times before it is given the time. Chromium would say of a value that came too early that it
  // does not conform, which is a problem of this test.
  expect(day).toEqual([expect.stringMatching(/^09:30/), null]);
  await press(page);
  await agent.next('press');
  expect(agent.asked.at(-1)!.data).toEqual(agents);
});

test('a field shows what the data has after each change of its kind, also where nobody was in it', async ({ page, problems }) => {
  const date = { enableDate: true, enableTime: false };
  const time = { enableDate: false, enableTime: true };
  const both = { enableDate: true, enableTime: true };
  const field = (more: Body): Body => ({ id: 'it', component: 'DateTimeInput', label: 'When', value: at('/it'), ...more });
  const words = (variant: string): Body => ({ id: 'it', component: 'TextField', label: 'What', variant, value: at('/it') });
  const pick = (variant: string): Body => ({ id: 'it', component: 'ChoicePicker', label: 'With', variant, options: ['dog', 'cat'].map(value => ({ label: value, value })), value: at('/it') });
  const agent = await opened(page, { it: '2027-02-03' }, [field(date)]);
  for (const [name, next, it, stands] of [
    ['a date, a time', field(time), '09:30:00', /^09:30/], ['a time, a date', field(date), '2027-03-04', /^2027-03-04$/],
    ['a date, both', field(both), '2027-03-04T09:30:00', /^2027-03-04T09:30/], ['both, a time', field(time), '10:45:00', /^10:45/],
    ['a time, both', field(both), '2027-05-06T07:08:00', /^2027-05-06T07:08/], ['both, a date', field(date), '2027-06-07', /^2027-06-07$/],
    ['another component', words('shortText'), 'Seven', /^Seven$/], ['a text, a number', words('number'), '7', /^7$/], ['a number, a password', words('obscured'), 'secret', /^secret$/],
    ['a password, a long text', words('longText'), 'Many words', /^Many words$/], ['a long text, a text', words('shortText'), 'Few', /^Few$/],
  ] as const) await test.step(name, async () => {
    await press(page);
    await settle(page, await agent.next('press'), { paints: { it }, fields: [next] });
    const control = page.locator('[data-a2ui-id=it] :is(input, textarea)');
    await expect.poll(() => control.inputValue()).toMatch(stands);
    expect(await data(page)).toEqual({ it });
  });
  // Chromium says of the value that stood there that the new kind does not take it. Of none that came.
  const stood = ['2027-02-03', '09:30:00', '2027-03-04', '2027-03-04T09:30:00', '10:45:00', '2027-05-06T07:08:00'];
  const values = problems.splice(0).map(line => /^console: The specified value "(.*?)" does not conform/.exec(line)?.[1] ?? line);
  expect(values.filter((value, at) => !stood.includes(value) || values.indexOf(value) !== at)).toEqual([]);
  for (const [variant, it] of [['multipleSelection', ['dog', 'cat']], ['mutuallyExclusive', ['cat']], ['multipleSelection', ['dog']]] as const) await test.step(variant, async () => {
    await press(page);
    await settle(page, await agent.next('press'), { paints: { it }, fields: [pick(variant)] });
    await expect.poll(() => page.locator('[data-a2ui-id=it] input:checked').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).dataset.key))).toEqual(it);
  });
});

test('a line that is read out is left alone where it stands before an answer and after it, whatever the answer paints, and another field’s rule that reads the entry too', async ({ page }) => {
  // A second field is wrong by what stands in the first one.
  const needs = { id: 'note', component: 'TextField', label: 'Note', value: at('/note'), ...rule(call('required', { value: at('/name') }), 'Nobody to write to.') };
  const agent = await opened(page, { ...EMPTY, note: 'Hi' }, [...FIELDS, needs]);
  await page.getByLabel('Note').click();
  await elsewhere(page);
  await press(page);
  const reply = await agent.next('press');
  await fill(page, true);
  const wrong = { ...WRONG, note: ['Hi', 'Nobody to write to.'] };
  await expect.poll(() => shown(page)).toEqual(wrong);
  await expect.poll(() => heard(page)).toContain('Three bags at least.');
  /** Every change of such a line, also one that empties it, and every change of what the page itself says to a reader. */
  await page.evaluate(() => {
    const lines = (globalThis as unknown as { lines: string[] }).lines = [];
    new MutationObserver(records => { for (const { target } of records) {
      const line = (target.nodeType === 1 ? target as Element : target.parentElement)?.closest('.a2ui-notes [aria-live]');
      if (line) (lines as string[]).push(`${line.closest('[data-a2ui-id]')!.getAttribute('data-a2ui-id')}: ${line.textContent}`);
    } }).observe(document.querySelector('main')!, { subtree: true, childList: true, characterData: true });
  });
  const written = (): Promise<string[]> => page.evaluate(() => (globalThis as unknown as { lines: string[] }).lines);
  await settle(page, reply, { paints: { ...THEIRS, terms: true, note: 'Hi' } });
  expect([await shown(page), await written(), await heard(page)]).toEqual([wrong, [], []]);
  // What a person puts right is said at once, and what the agent empties is not theirs any more.
  await first(page, 'name').fill('Bo');
  await elsewhere(page);
  await expect.poll(written).toEqual(['name: ', 'note: ']);
  await press(page);
  await settle(page, await agent.next('press'), { paints: { ...THEIRS, note: 'Hi' } });
  // That the box is not ticked, the agent says too, so its mark stays.
  await expect.poll(async () => (await written()).slice(2).sort()).toEqual(['bags: ', 'way: ']);
  // Nothing is held back after the drawing, also when nothing came after it.
  await press(page);
  await settle(page, await agent.next('press'), { paints: { ...THEIRS, name: '', note: 'Hi' }, breaks: '{oops' });
  await first(page, 'name').click();
  await page.keyboard.type('x');
  await page.keyboard.press('Backspace');
  await elsewhere(page);
  await expect.poll(written).toContain('name: Say who comes.');
});

test('an answer in words alone leaves every field as it is: no mark is read out again, and a date of which a part is missing keeps the others', async ({ page }) => {
  const agent = await opened(page, { ...EMPTY, day: '2027-02-03' });
  await press(page);
  const reply = await agent.next('press');
  await fill(page, true);
  // Without its first part the date has no value. In an engine that gives a date no parts, the key does nothing.
  await first(page, 'day').focus();
  await page.keyboard.press('Backspace');
  await elsewhere(page);
  const look = (): Promise<unknown> => first(page, 'day').evaluate((field: HTMLInputElement) => [field.value, field.validity.badInput]);
  const [before, day] = [await shown(page), await look()];
  expect(before).toEqual({ ...WRONG, day: expect.anything() });
  await expect.poll(() => heard(page)).toContain('Three bags at least.');
  await settle(page, reply);
  expect([await shown(page), await look(), await heard(page)]).toEqual([before, day, []]);
});

test('a slider that the page moves by itself comes back too: by an arrow key without steps, and by a press where it stands without a number', async ({ page }) => {
  const agent = await opened(page, {}, [{ ...FIELDS[4]!, steps: undefined }]);
  await press(page);
  let reply = await agent.next('press');
  // The browser's own key, and then two of the page's.
  await first(page, 'bags').focus();
  for (const key of ['Home', 'ArrowRight', 'ArrowRight']) await page.keyboard.press(key);
  expect((await shown(page)).bags).toEqual(['0.2', 'Three bags at least.']);
  await settle(page, reply, { paints: { bags: 8 } });
  expect([(await shown(page)).bags, await data(page)]).toEqual([['0.2', 'Three bags at least.'], { bags: 0.2 }]);
  await settle(page, await press(page).then(() => agent.next('press')), { paints: {} });
  await press(page);
  reply = await agent.next('press');
  await first(page, 'bags').click();
  await settle(page, reply, { paints: { bags: 8 } });
  expect([(await shown(page)).bags, await data(page)]).toEqual([['5', null], { bags: 5 }]);
});

test('a press and a sentence while the page opens are not sent, and the person reads that it is not ready and keeps their words', async ({ page }) => {
  const agent = await visit(page);
  await (await agent.next('thread'))({ paints: EMPTY });
  await first(page, 'name').waitFor();
  const reply = await agent.next('screen');
  await settle(page, reply, { status: 429, code: 'TOO_MANY_REQUESTS' });
  await expect(page.locator('#notice')).toHaveText('One moment. This page is not ready yet.');
  const last = await agent.next('screen');
  await press(page);
  await page.getByLabel('Say it in words').fill('Two seats');
  await page.keyboard.press('Enter');
  await expect.poll(() => outcomes(page)).toEqual(['waiting', 'waiting', 'waiting']);
  await expect(page.locator('#notice')).toHaveText('One moment. This page is not ready yet.');
  await settle(page, last, { paints: EMPTY });
  await expect(page.locator('#notice')).toHaveText('');
  await expect(page.getByLabel('Say it in words')).toHaveValue('Two seats');
  expect(agent.asked.map(({ what }) => what)).toEqual(['thread', 'screen', 'screen']);
});

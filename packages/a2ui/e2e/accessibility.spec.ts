// What a person hears who does not see the page, and what they reach who have only a keyboard. The automatic audit finds a
// part of what can be wrong: the rest is docs/design/agent-ui/A11Y-CHECK.md, which a person does.
import type { Page } from '@playwright/test';
import { chromeSession, test as onGallery } from './support/engine.js';
import type { Rig } from './pages/rig.js';
import { audit, reading, readings, toldOf } from './support/accessibility.js';
import { serve } from './support/basic.js';
import { ENTRIES, arrived, openGallery, pageOf } from './support/gallery.js';
import { at, CDN, data, draw, expect, send, test, type Body } from './support/page.js';
declare const rig: Rig;
declare global { var heard: string[]; var gone: WeakRef<Element>[] }

test.use({ media: CDN });

/** Chrome says on the console that a picture was not there, which is what a state is about. */
const forget = (problems: string[]): void => { problems.splice(0, Infinity, ...problems.filter(problem => !/Failed to load resource/.test(problem))); };

/**
 * Opens a page of the gallery and lets half a minute pass on its clock. By then everything is said that the page says by
 * itself: what is live is live again, a filter has its number, and each frame has told of what came into it.
 */
async function settled(page: Page, name: string): Promise<void> {
  await openGallery(page, pageOf(name), 'view=sheet');
  // In three steps: one timer starts the next.
  for (let step = 0; step < 3; step++) await page.clock.fastForward(10_000);
  await arrived(page);
}

/** The pages of the gallery's own file. Each state of each component is an entry of one of them, drawn with the stylesheet. */
const PAGES = [...new Set(ENTRIES.map(entry => entry.page))];
const onPage = (name: string): string[] => ENTRIES.filter(entry => entry.page === name).map(entry => entry.id);

/**
 * What the audit finds, or cannot decide, and why it stands: by its rule and the element, with the entries it is in.
 * The first four are findings. The others are what the audit cannot decide by itself.
 */
const KNOWN: Record<string, string[]> = {
  // The frame of each surface is a region with the one label of the application, so two surfaces on a page have one name.
  // The audit names the first of them.
  'landmark-unique section.a2ui-surface': PAGES.map(onPage).filter(ids => ids.length > 1).map(ids => ids[0]!),
  // A Row or a List that is wider than its place scrolls in itself. Where nothing in it takes the focus, only a browser
  // that gives it to the box itself lets the keyboard scroll it.
  'scrollable-region-focusable div.a2ui-row': ['image-failed', 'image-fit'],
  'scrollable-region-focusable div.a2ui-list': ['list-horizontal'],
  // These two entries are a field and a checkbox that the agent sent without a label. Nothing on the page can name them.
  'label-title-only input': ['check-box-bare', 'text-field-bare'],
  'label input': ['check-box-bare'],
  // The standard says that the label of the agent wins. The words on the button are then read as its description. And
  // the rule counts the reason why a button is disabled as its words, which is no part of the name.
  'label-content-name-mismatch button.a2ui-button': ['accessibility-button-label-disabled', 'accessibility-button-label-other'],
  // The label of a frame has a tint over the colour of the page, so that nothing shows through it. The audit does not
  // read two backgrounds. gallery.spec.ts measures the label as it is painted.
  'color-contrast p.a2ui-surface-label': ENTRIES.map(entry => entry.id),
  // A sign is drawn in the field over the options, and an empty field has no text to measure.
  'color-contrast input': ['accessibility-choice-picker-filter', 'choice-picker-filterable', 'choice-picker-filtered'],
  // Half out of sight in a box that scrolls.
  'color-contrast span.a2ui-text': ['image-fit'],
  'color-contrast button.a2ui-tab': ['tabs-many'],
  // The standard has no setting for captions, so nobody can say on the page whether a film needs any.
  'video-caption video': ['accessibility-video', 'video-default', 'video-loading', 'video-rtl'],
  // The two ends of an open dialog take the Tab key and pass the focus on. Nobody stays on one.
  'aria-hidden-focus span': ['booking-open', 'modal-long', 'modal-open', 'modal-rtl'],
};

onGallery('the gallery has no serious violation', async ({ page }) => {
  onGallery.setTimeout(180_000);
  const found: Record<string, string[]> = {};
  let audited = 0;
  await page.clock.install();
  for (const name of PAGES) {
    await settled(page, name);
    const { violations, incomplete, passes } = await audit(page);
    expect(passes.length, name).toBeGreaterThan(5);
    // All of them, not only the serious ones, and what the audit could not decide.
    for (const { rule, at } of [...violations, ...incomplete]) for (const [id, element] of at.map(each => each.split(' '))) found[`${rule} ${element}`] = [...new Set([...found[`${rule} ${element}`] ?? [], id!])].sort();
    audited += await page.locator('.g-entry .g-stage:has(.a2ui-surface, .a2ui-status)').count();
  }
  expect(found).toEqual(Object.fromEntries(Object.entries(KNOWN).map(([what, ids]) => [what, [...ids].sort()])));
  // Every entry was on a page, with what it draws.
  expect(audited).toBe(ENTRIES.length);
  // It does find something, in a surface and in the status beside one.
  await openGallery(page, 'status', 'view=sheet');
  await page.evaluate(() => { for (const part of ['.a2ui-surface-content', '.a2ui-status']) document.querySelector(`#status-building ${part}`)!.append(Object.assign(document.createElement('button'), { className: part.slice(1) })); });
  expect((await audit(page, ['button-name'])).violations.map(({ rule, impact, at }) => [rule, impact, at])).toEqual([['button-name', 'critical', ['status-building button.a2ui-surface-content', 'status-building button.a2ui-status']]]);
});

onGallery('each component says what it is, in each state', async ({ page }) => {
  onGallery.setTimeout(180_000);
  const heard: string[] = [];
  await page.clock.install();
  for (const name of PAGES) {
    await settled(page, name);
    const ids = onPage(name);
    const told = await readings(page, 'Surface');
    expect(told.length, name).toBe(ids.length);
    for (const [index, [frame, news, words, label, ...inside]] of told.entries()) {
      // The first four are the frame, which is the same for all: its name, that something came into it, and its label.
      expect([frame, news, words, label], ids[index]).toEqual(['region "Assistant"', '  status [live=polite]', '    StaticText "Assistant: new content"', '  StaticText "Assistant"']);
      heard.push(`${ids[index]}:`, ...inside);
    }
  }
  expect(`${heard.join('\n')}\n`).toMatchSnapshot('spoken.txt');
});

const text = (id: string, value: unknown): Body => ({ id, component: 'Text', text: value });
const column = (id: string, ...children: string[]): Body => ({ id, component: 'Column', children });
const model = (page: Page): Promise<unknown> => page.evaluate(() => globalThis.stage.surface.dataModel.get('/'));
/** What has the focus, as a reader says it. */
const here = async (page: Page): Promise<string> => {
  const { role, name, description } = await toldOf(page, ':focus');
  return [role, name, description].filter(Boolean).join(': ');
};

test('every input can be reached and used with the keyboard', async ({ page, problems }) => {
  await serve(page);
  const options = ['Apple', 'Pear', 'Plum'].map(label => ({ label, value: label.toLowerCase() }));
  const ok = (condition: Body, message: string): Body => ({ '@checks': [{ condition, message }] });
  await draw(page, [
    column('root', 'name', 'story', 'count', 'code', 'day', 'agree', 'one', 'many', 'level', 'tabs', 'more', 'sound', 'send'),
    { id: 'name', component: 'TextField', label: 'Name', value: at('/name'), ...ok({ '@call': 'required', args: { value: at('/name') } }, 'Enter your name.') },
    { id: 'story', component: 'TextField', label: 'Story', variant: 'longText', value: at('/story') },
    { id: 'count', component: 'TextField', label: 'Count', variant: 'number', value: at('/count') },
    { id: 'code', component: 'TextField', label: 'Code', variant: 'obscured', value: at('/code') },
    { id: 'day', component: 'DateTimeInput', label: 'Day', enableDate: true, value: at('/day') },
    { id: 'agree', component: 'CheckBox', label: 'I agree', value: at('/agree') },
    { id: 'one', component: 'ChoicePicker', label: 'One fruit', variant: 'mutuallyExclusive', options, value: at('/one') },
    { id: 'many', component: 'ChoicePicker', label: 'More fruit', variant: 'multipleSelection', filterable: true, options, value: at('/many') },
    { id: 'level', component: 'Slider', label: 'Level', min: 0, max: 10, steps: 10, value: at('/level') },
    { id: 'tabs', component: 'Tabs', tabs: [{ title: 'Trip', child: 'trip' }, { title: 'Cost', child: 'cost' }] }, text('trip', 'Lisbon'), text('cost', '300'),
    { id: 'more', component: 'Modal', trigger: 'more_word', content: 'inside' }, text('more_word', 'More'), { id: 'inside', component: 'TextField', label: 'Remark', value: at('/remark') },
    { id: 'sound', component: 'AudioPlayer', url: `${CDN}/a.wav`, description: 'The call' },
    { id: 'send', component: 'Button', child: 'send_word', action: { event: { name: 'send' } }, ...ok(at('/agree'), 'Agree first.') }, text('send_word', 'Send'),
  ], { name: '', story: '', count: '', code: '', day: '', agree: false, one: ['pear'], many: [], level: 5, remark: '' });
  const { keyboard } = page;
  const tab = async (): Promise<string> => { await keyboard.press('Tab'); return here(page); };

  // The rule of an empty field is said when a person comes to it, and the field is not called wrong yet.
  expect(await tab()).toBe('textbox: Name: Enter your name.');
  await keyboard.type('Ada');
  expect(await tab()).toBe('textbox: Story');
  await keyboard.type('One'); await keyboard.press('Enter'); await keyboard.type('two');
  expect(await tab()).toBe('textbox: Count');
  await keyboard.type('12');
  expect(await tab()).toBe('textbox: Code');
  await keyboard.type('secret');
  // The date is three fields in one, each with its own stop.
  await tab();
  await keyboard.type('12242026');
  while (await page.evaluate(() => (document.activeElement as HTMLInputElement).type === 'date')) await keyboard.press('Tab');
  await expect.poll(() => here(page)).toBe('checkbox: I agree');
  expect((await toldOf(page, '.a2ui-button')).description).toBe('Agree first.');
  await keyboard.press('Space');
  // Of a group of radio buttons the chosen one.
  expect(await tab()).toBe('radio: Pear');
  await keyboard.press('ArrowDown');
  expect(await tab()).toBe('searchbox: More fruit');
  await keyboard.type('p');
  await keyboard.press('Backspace');
  await keyboard.type('pl');
  expect(await tab()).toBe('checkbox: Apple');
  await keyboard.press('Space');
  expect(await tab()).toBe('checkbox: Plum');
  await keyboard.press('Space');
  expect(await tab()).toBe('slider: Level');
  await keyboard.press('ArrowRight');
  expect(await tab()).toBe('tab: Trip');
  await keyboard.press('ArrowRight');
  await expect.poll(() => here(page)).toBe('tab: Cost');
  expect(await tab()).toBe('tabpanel: Cost');
  expect(await tab()).toBe('button: More');
  await keyboard.press('Enter');
  await expect.poll(() => here(page)).toBe('dialog: More');
  expect(await tab()).toBe('button: Close');
  expect(await tab()).toBe('textbox: Remark');
  await keyboard.type('none');
  await keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => here(page)).toBe('button: More');
  expect(await tab()).toBe('Audio: The call');
  // Then the parts of the player, which are the browser's.
  while (await page.evaluate(() => document.activeElement?.localName === 'audio')) await keyboard.press('Tab');
  await expect.poll(() => here(page)).toBe('button: Send');
  await keyboard.press('Enter');

  expect(await model(page)).toEqual({ name: 'Ada', story: 'One\ntwo', count: '12', code: 'secret', day: '2026-12-24', agree: true, one: ['plum'], many: ['apple', 'plum'], level: 6, remark: 'none' });
  expect(await page.evaluate(() => globalThis.stage.actions.map(({ name }) => name))).toEqual(['send']);
  forget(problems);
});

test('a button that is disabled can be reached, says why, and does nothing', async ({ page }) => {
  await draw(page, [{ id: 'root', component: 'Button', child: 'w', action: { event: { name: 'go' } }, '@checks': [{ condition: at('/ok'), message: 'Accept the terms first.' }] }, text('w', 'Pay')], { ok: false });
  await page.keyboard.press('Tab');
  expect(await toldOf(page, ':focus')).toMatchObject({ role: 'button', name: 'Pay', description: 'Accept the terms first.', states: { disabled: true } });
  await page.keyboard.press('Enter'); await page.keyboard.press('Space');
  expect(await page.evaluate(() => globalThis.stage.actions.length)).toBe(0);
  await data(page, '/ok', true);
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => globalThis.stage.actions.length)).toBe(1);
});

test('what an agent hides cannot be used by anybody, and the focus does not stay in it', async ({ page }) => {
  const press = (id: string): Body[] => [{ id, component: 'Button', child: `${id}_word`, action: { event: { name: id } }, }, text(`${id}_word`, id)];
  await draw(page, [column('root', 'before', 'box', 'after'), ...press('before'), ...press('after'), { ...column('box', 'pay', 'field'), '@accessibility': { hidden: at('/hidden') } }, ...press('pay'), { id: 'field', component: 'TextField', label: 'Card', value: at('/card') }], { hidden: false, card: '' });
  await page.getByRole('button', { name: 'pay' }).focus();
  await data(page, '/hidden', true);
  await expect.poll(() => page.evaluate(() => document.activeElement?.className)).toBe('a2ui-surface');
  await page.keyboard.press('Enter');
  const { x, y, width, height } = (await page.locator('[data-a2ui-id=pay]').boundingBox())!;
  await page.mouse.click(x + width / 2, y + height / 2);
  expect(await page.evaluate(() => globalThis.stage.actions.length)).toBe(0);
  await page.getByRole('button', { name: 'before' }).focus();
  await page.keyboard.press('Tab');
  await expect.poll(() => here(page)).toBe('button: after');
  expect((await reading(page)).filter(line => /pay|Card/.test(line))).toEqual([]);
  expect((await audit(page)).violations).toEqual([]);
  await data(page, '/hidden', false);
  await page.keyboard.press('Shift+Tab');
  await expect.poll(() => here(page)).toBe('textbox: Card');
});

test('an open dialog closes when it is hidden or something around it is, and the surface can be used again when it is shown', async ({ page }) => {
  const form = (hidden: string): Body[] => {
    const settings = (id: string): Body => (id === hidden ? { '@accessibility': { hidden: at('/h') } } : {});
    return [
      { ...column('root', 'before', 'box'), ...settings('root') }, { id: 'before', component: 'TextField', label: 'Before', value: at('/v') }, { ...column('box', 'more'), ...settings('box') },
      { id: 'more', component: 'Modal', trigger: 'open', content: 'act', ...settings('more') }, text('open', 'Open'), { id: 'act', component: 'Button', child: 'word', action: { event: { name: 'act' } } }, text('word', 'Act'),
    ];
  };
  const root = (): Promise<unknown[]> => page.evaluate(() => { const root = document.querySelector<HTMLElement>('[data-a2ui-id=root]')!; return [root.inert, root.getAttribute('aria-hidden')]; });
  for (const hidden of ['root', 'box', 'more']) {
    await page.evaluate(() => { document.querySelector('main')?.remove(); });
    await draw(page, form(hidden), { h: false, v: '' });
    await page.getByRole('button', { name: 'Open' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    expect(await root(), hidden).toEqual([true, null]);
    await data(page, '/h', true);
    await expect(page.locator('dialog'), hidden).toHaveCount(0);
    expect((await reading(page)).filter(line => /dialog|Act|Open/.test(line)), hidden).toEqual([]);
    // The one that closed leaves what is hidden as it is, and the rest is there again.
    expect(await root(), hidden).toEqual(hidden === 'root' ? [true, 'true'] : [false, null]);
    await expect.poll(() => page.evaluate(() => document.activeElement?.className)).toBe('a2ui-surface');
    await page.keyboard.press('Escape');
    await data(page, '/h', false);
    expect(await root(), hidden).toEqual([false, null]);
    await page.getByLabel('Before').fill('x');
    await page.getByRole('button', { name: 'Open' }).click();
    await page.getByRole('button', { name: 'Act' }).click();
    expect(await page.evaluate(() => globalThis.stage.actions.length), hidden).toBe(1);

    // Hidden and shown in one go it stays open, and what is behind it stays out of reach.
    await page.evaluate(() => { globalThis.stage.send(rig.messages.data('/h', true)); globalThis.stage.send(rig.messages.data('/h', false)); });
    await page.waitForTimeout(50);
    await expect(page.getByRole('dialog')).toHaveCount(1);
    expect(await root(), hidden).toEqual([true, null]);
    expect((await reading(page)).filter(line => /Before/.test(line)), hidden).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog')).toHaveCount(0);
    expect(await root(), hidden).toEqual([false, null]);
  }
});

test('a dialog in a dialog closes with what is around the outer one, and one that is hidden in it closes alone', async ({ page }) => {
  await draw(page, [
    { id: 'root', component: 'Modal', trigger: 'one', content: 'in', '@accessibility': { hidden: at('/outer') } }, text('one', 'One'),
    { ...column('in', 'inner'), '@accessibility': { hidden: at('/inner') } }, { id: 'inner', component: 'Modal', trigger: 'two', content: 'deep' }, text('two', 'Two'), text('deep', 'deep'),
  ], {});
  const open = async (): Promise<void> => {
    await page.getByRole('button', { name: 'One' }).click();
    await page.getByRole('button', { name: 'Two' }).click();
    await expect(page.locator('dialog')).toHaveCount(2);
  };
  await open();
  await data(page, '/inner', true);
  await expect(page.locator('dialog')).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: 'One' })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
  await data(page, '/inner', false);
  await open();
  await data(page, '/outer', true);
  await expect(page.locator('dialog')).toHaveCount(0);
  await data(page, '/outer', false);
  await open();
});

test('a name that an agent gives to a part of a button does not hide what the button says', async ({ page }) => {
  const named = (label: string): Body => ({ '@accessibility': { label } });
  await draw(page, [
    column('root', 'go', 'more', 'no'), { id: 'go', component: 'Button', child: 'w', action: { event: { name: 'go' } } }, { ...text('w', 'Delete everything'), ...named('Save') },
    { id: 'more', component: 'Modal', trigger: 't', content: 'c' }, { ...text('t', 'Pay 900 euros'), ...named('Details') }, text('c', 'c'),
    { id: 'no', component: 'Button', child: 'n', action: { event: { name: 'no' } }, ...named('Yes, I know') }, { ...text('n', 'No'), '@accessibility': { hidden: true } },
  ]);
  expect((await reading(page)).filter(line => /button/.test(line)).map(line => line.trim())).toEqual(['button "Save" (Delete everything)', 'button "Details" (Pay 900 euros)', 'button "Yes, I know" (No)']);
  await send(page, text('w', 'Save'));
  await expect.poll(async () => (await toldOf(page, '[data-a2ui-id=go]')).description).toBe('');

  // The one that the Tab key reaches first is the outer one, and Enter presses it.
  for (const inner of [{ id: 'i', component: 'Button', child: 'w', action: { event: { name: 'i' } } }, { id: 'i', component: 'Modal', trigger: 'w', content: 'c' }]) {
    await page.evaluate(() => { globalThis.stage.host.remove(); });
    await draw(page, [{ id: 'root', component: 'Button', child: 'i', action: { event: { name: 'o' } } }, inner, { ...text('w', 'Delete everything'), ...named('Save') }, text('c', 'c')]);
    const buttons = async (): Promise<string[]> => (await reading(page)).filter(line => /button/.test(line)).map(line => line.trim());
    await expect.poll(buttons, inner.component).toEqual(['button "Save" (Delete everything)', 'button "Save" (Delete everything)']);
    await send(page, text('w', 'Save'));
    await expect.poll(buttons, inner.component).toEqual(['button "Save"', 'button "Save"']);
  }
});

test('a button with a name from the agent says that the film in it is not there, once that is known', async ({ page, problems }) => {
  await draw(page, [{ id: 'root', component: 'Button', child: 'film', action: { event: { name: 'go' } }, '@accessibility': { label: 'The tour' } }, { id: 'film', component: 'Video', url: `${CDN}/gone.mp4` }]);
  await expect.poll(async () => { const { name, description } = await toldOf(page, '[data-a2ui-id=root]'); return [name, description]; }).toEqual(['The tour', 'This video is not available.']);
  forget(problems);
});

test('while a picker is filtered, a person hears how many are left, once they stop typing', async ({ page }) => {
  const options = Array.from({ length: 12 }, (_, index) => ({ label: `Option ${index + 1}`, value: String(index) }));
  await draw(page, [{ id: 'root', component: 'ChoicePicker', label: 'Which', filterable: true, options, value: at('/v') }], { v: [] });
  await page.evaluate(() => {
    globalThis.heard = [];
    const line = globalThis.stage.find('.a2ui-count');
    new MutationObserver(() => { globalThis.heard.push(line.textContent); }).observe(line, { childList: true, characterData: true, subtree: true });
  });
  await page.getByRole('searchbox').click();
  await page.keyboard.type('option 1', { delay: 20 });
  await expect(page.getByRole('status').filter({ hasText: 'of' })).toHaveText('4 of 12');
  await page.keyboard.type('zz', { delay: 20 });
  await expect(page.locator('.a2ui-count')).toHaveText('0 of 12');
  expect(await page.evaluate(() => globalThis.heard)).toEqual(['4 of 12', '0 of 12']);
  await page.getByRole('searchbox').fill('');
  await expect(page.locator('.a2ui-count')).toHaveText('');
  // Not a part of what is said of the group each time.
  expect((await toldOf(page, 'fieldset')).description).toBe('');
});

test('an open dialog has the label that the agent gave it', async ({ page }) => {
  await draw(page, [{ id: 'root', component: 'Modal', trigger: 'open', content: 'c', '@accessibility': { label: 'Your trip' } }, text('open', 'Open'), text('c', 'Lisbon')]);
  await page.getByRole('button', { name: 'Open' }).click();
  await expect.poll(() => here(page)).toBe('dialog: Your trip');
  await send(page, text('c', 'Porto'));
  await expect(page.getByRole('dialog', { name: 'Your trip' })).toContainText('Porto');
});

test('what an agent says of an icon in a button stands, also when the icon and the words change', async ({ page }) => {
  const icon = (settings: Body): Body => ({ id: 'icon', component: 'Icon', name: at('/icon'), '@accessibility': settings });
  const said = async (): Promise<string[]> => (await reading(page)).slice(2);
  await draw(page, [{ id: 'root', component: 'Button', child: 'row', action: { event: { name: 'go' } } }, { id: 'row', component: 'Row', children: ['icon', 'word'] }, icon({ label: 'Heart' }), text('word', at('/word'))], { icon: 'star', word: '' });
  await expect.poll(said).toEqual(['  button "Heart"', '    image "Heart"']);
  await data(page, '/icon', 'check');
  await data(page, '/word', 'Like');
  await expect.poll(said).toEqual(['  button "Heart Like"', '    image "Heart"', '    StaticText "Like"']);
  await send(page, icon({ hidden: true }));
  await data(page, '/word', '');
  await expect.poll(said).toEqual(['  button']);
});

test('rows with settings let go of their elements when they leave', async ({ page }) => {
  const row = { id: 'row', component: 'Card', child: 'word', '@accessibility': { label: at('n'), live: 'polite' } };
  await draw(page, [{ id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, row, text('word', at('n'))], { rows: Array.from({ length: 20 }, (_, n) => ({ n })) });
  await page.evaluate(() => {
    const { stage } = globalThis;
    // The counter of the tests remembers every node.
    stage.count.stop();
    globalThis.gone = stage.findAll('.a2ui-card').slice(1).map(each => new WeakRef(each));
    stage.send(rig.messages.data('/rows', [{ n: 'one' }]));
    stage.send(rig.messages.components([{ id: 'root', component: 'Text', text: 'x' }]));
  });
  const session = await chromeSession(page);
  await expect.poll(async () => {
    await session.send('HeapProfiler.collectGarbage');
    return page.evaluate(() => globalThis.gone.filter(each => each.deref()).length);
  }).toBe(0);
});

test('a dialog that closed is forgotten, also when an agent said something of what was in it', async ({ page }) => {
  await draw(page, [{ id: 'root', component: 'Modal', trigger: 'open', content: 'c' }, text('open', 'Open'), { ...text('c', 'c'), '@accessibility': { label: 'Note', live: 'polite' } }]);
  await page.evaluate(() => { globalThis.stage.count.stop(); });
  await page.getByRole('button', { name: 'Open' }).click();
  await page.evaluate(() => { globalThis.gone = [new WeakRef(document.querySelector('dialog')!)]; });
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('dialog')).toHaveCount(0);
  await page.keyboard.press('Tab');
  const session = await chromeSession(page);
  await expect.poll(async () => {
    await session.send('HeapProfiler.collectGarbage');
    return page.evaluate(() => globalThis.gone.filter(each => each.deref()).length);
  }).toBe(0);
});

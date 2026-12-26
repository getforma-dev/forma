// Where a person is after an agent has painted the surface again, taken their field away, or both one after the other.
import type { Page } from '@playwright/test';
import type { Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;
type Stage = ReturnType<Rig['stage']> & { drawn: ReturnType<Rig['renderSurfaces']> };
declare global { var painted: Stage; var gone: WeakRef<Element>[] }

type Body = Record<string, unknown>;
const at = (path: string): Body => ({ '@path': path });
const text = (id: string, value: unknown): Body => ({ id, component: 'Text', text: value });
const column = (id: string, ...children: string[]): Body => ({ id, component: 'Column', children });
const field = (id: string, more: Body = {}): Body => ({ id, component: 'TextField', label: id, value: at(`/${id}`), ...more });
const button = (id: string): Body[] => [{ id, component: 'Button', child: `${id}_word`, action: { event: { name: id } } }, text(`${id}_word`, id)];

/** A page that draws every surface, with a field of its own before and after. */
async function paint(page: Page, components: Body[], dataModel: Body = {}): Promise<void> {
  await page.evaluate(body => {
    if (globalThis.painted === undefined) {
      const set = rig.stage();
      set.host.before(Object.assign(document.createElement('input'), { id: 'above' }));
      set.host.after(Object.assign(document.createElement('input'), { id: 'below' }));
      globalThis.painted = { ...set, drawn: rig.renderSurfaces(set.processor, set.host) };
    }
    const create = rig.messages.create({ catalogId: rig.basicCatalog.id, ...body });
    globalThis.painted.send(...(globalThis.painted.processor.surface('s') ? [rig.messages.remove(), create] : [create]));
  }, { components, dataModel });
}
const update = (page: Page, ...components: Body[]): Promise<void> => page.evaluate(components => globalThis.painted.send(rig.messages.components(components)), components);
/** The component that has the focus, its tag, and where the cursor is. */
const here = (page: Page): Promise<unknown[]> => page.evaluate(() => {
  const now = document.activeElement as HTMLInputElement;
  return [now.closest('[data-a2ui-id]')?.getAttribute('data-a2ui-id') ?? (now.id || now.className || now.localName), now.localName, now.selectionStart ?? null, now.selectionEnd ?? null];
});
const FRAME = ['a2ui-surface', 'section', null, null];

const options = ['a', 'b', 'c'].map(value => ({ label: value, value }));
const FORM = [
  column('root', 'short', 'long', 'secret', 'day', 'agree', 'one', 'many', 'level', 'tabs', 'open', 'go', 'sound'),
  field('short'), field('long', { variant: 'longText' }), field('secret', { variant: 'obscured' }), { id: 'day', component: 'DateTimeInput', label: 'day', enableDate: true, value: at('/day') },
  { id: 'agree', component: 'CheckBox', label: 'agree', value: at('/agree') }, { id: 'one', component: 'ChoicePicker', options, value: at('/one'), variant: 'mutuallyExclusive', filterable: true }, { id: 'many', component: 'ChoicePicker', options, value: at('/many'), variant: 'multipleSelection' },
  { id: 'level', component: 'Slider', label: 'level', max: 9, value: at('/level') }, { id: 'tabs', component: 'Tabs', tabs: [{ title: 'x', child: 'x' }, { title: 'y', child: 'y' }] }, text('x', 'x'), text('y', 'y'),
  { id: 'open', component: 'Modal', trigger: 'word', content: 'x' }, text('word', 'word'), ...button('go'), { id: 'sound', component: 'AudioPlayer', url: 'https://elsewhere.example/a.wav', description: 'sound' },
];
const DATA = { short: 'abcdef', long: 'abcdef', secret: 'abcdef', day: '2026-12-24', agree: true, one: ['b'], many: ['a'], level: 3 };

test('a full paint that brings the same component again leaves a person in it, whatever kind of control it is', async ({ page }) => {
  await paint(page, FORM, DATA);
  const controls = await page.locator('main :is(input, textarea, button, audio, [tabindex="0"])').evaluateAll(all => all.length);
  expect(controls).toBe(19);
  for (let index = 0; index < controls; index += 1) {
    const before = await page.evaluate(index => {
      const control = [...document.querySelectorAll<HTMLInputElement>('main :is(input, textarea, button, audio, [tabindex="0"])')][index]!;
      control.focus();
      if (typeof control.selectionStart === 'number') control.setSelectionRange(2, 4, 'backward');
      globalThis.gone = [new WeakRef(control)];
      return [control.closest('[data-a2ui-id]')!.getAttribute('data-a2ui-id'), control.localName, control.getAttribute('type'), control.getAttribute('data-key'), control.selectionStart, control.selectionDirection];
    }, index);
    await paint(page, FORM, DATA);
    const after = await page.evaluate(() => {
      const control = document.activeElement as HTMLInputElement;
      return [control.closest('[data-a2ui-id]')?.getAttribute('data-a2ui-id'), control.localName, control.getAttribute('type'), control.getAttribute('data-key'), control.selectionStart, control.selectionDirection];
    });
    expect(after).toEqual(before);
    expect(await page.evaluate(() => globalThis.gone[0]!.deref() === document.activeElement)).toBe(false);
  }
});

test('a person goes on typing across a full paint, in the row that they were in', async ({ page }) => {
  const LIST = [{ id: 'root', component: 'Column', children: { componentId: 'row', path: '/rows' }, '@metadata': { extensions: { dev_getforma_key: { version: 1, path: 'id' } } } }, { id: 'row', component: 'TextField', label: at('id'), value: at('note') }];
  await paint(page, LIST, { rows: [{ id: 'a', note: '' }, { id: 'b', note: 'one three' }] });
  await page.getByLabel('b').click();
  await page.evaluate(() => (document.activeElement as HTMLInputElement).setSelectionRange(4, 4));
  await page.keyboard.type('tw');
  // The agent has the rows in another order, and one more.
  await paint(page, LIST, { rows: [{ id: 'b', note: 'one twthree' }, { id: 'new', note: '' }, { id: 'a', note: '' }] });
  await page.keyboard.type('o ');
  await expect(page.getByLabel('b')).toHaveValue('one two three');
  expect(await page.evaluate(() => globalThis.painted.processor.surface('s')!.dataModel.get('/rows/0/note'))).toBe('one two three');
});

test('a box, a text and the page stay scrolled across a full paint, and when a row moves', async ({ page, browserName }) => {
  const lines = Array.from({ length: 80 }, (_, index) => `line ${index}`).join('\n');
  const BOX = [column('root', 'top', 'box', 'end'), text('top', lines), { id: 'box', component: 'List', children: Array.from({ length: 60 }, (_, index) => `t${index}`) }, ...Array.from({ length: 60 }, (_, index) => text(`t${index}`, `row ${index}`)), field('end', { variant: 'longText' })];
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('.a2ui-list { height: 100px; overflow: auto; } .a2ui-text { display: block; white-space: pre } .a2ui-surface { min-height: 3000px }');
    document.adoptedStyleSheets = [sheet];
  });
  await paint(page, BOX, { end: lines });
  // Without the scroll that a browser adds to a focus, which WebKit does a moment later.
  await page.locator('textarea').evaluate(area => area.focus({ preventScroll: true }));
  await page.evaluate(() => { document.querySelector('.a2ui-list')!.scrollTop = 333; document.querySelector('textarea')!.scrollTop = 222; scrollTo(0, 555); });
  // Firefox brings a caret into view in a later step than the one that set it, and sometimes only with the next frame.
  // So each look is two frames later, and waits for what is expected if even that was too early.
  const scrolled = (): Promise<number[]> => page.evaluate(async () => {
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    return [document.querySelector('.a2ui-list')!.scrollTop, document.querySelector('textarea')!.scrollTop, scrollY];
  });
  await expect.poll(scrolled).toEqual([333, 222, 555]);
  await paint(page, BOX, { end: lines });
  // The person is in the text area, with the caret at its start. When the page gives the new one its selection, Firefox
  // brings the caret into view, so there the text is back at its top. Chromium and WebKit leave it scrolled.
  const inText = browserName === 'firefox' ? 2 : 222;
  await expect.poll(scrolled).toEqual([333, inText, 555]);
  expect((await here(page)).slice(0, 2)).toEqual(['end', 'textarea']);
  for (const order of [['box', 'top', 'end'], ['end', 'box', 'top'], ['top', 'box', 'end']]) {
    await update(page, column('root', ...order));
    await expect.poll(async () => (await scrolled()).slice(0, 2)).toEqual([333, inText]);
  }
});

test('a component that is built again in its place, or becomes another kind of field, keeps the person', async ({ page }) => {
  await paint(page, [column('root', 'box', 'after'), column('box', 'name'), field('name'), text('after', 'x')], { name: 'abcdef' });
  await page.getByLabel('name').click();
  await page.evaluate(() => (document.activeElement as HTMLInputElement).setSelectionRange(3, 3));
  // What is around it is another component now.
  await update(page, { id: 'box', component: 'Card', child: 'name' });
  expect(await here(page)).toEqual(['name', 'input', 3, 3]);
  // It stands somewhere else.
  await update(page, column('root', 'name', 'after'));
  expect(await here(page)).toEqual(['name', 'input', 3, 3]);
  for (const [variant, tag] of [['longText', 'textarea'], ['obscured', 'input'], ['shortText', 'input']] as const) {
    await update(page, field('name', { variant }));
    expect(await here(page), variant).toEqual(['name', tag, 3, 3]);
  }
});

test('a fallback that gives way leaves the focus on what was around it, and not on the control of the next fallback', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { basicCatalog, draw, messages } = rig;
    const pending = ({ componentId: id }: { componentId: string }): Element => {
      const box = document.createElement('p');
      box.append(Object.assign(document.createElement('button'), { id: `skip-${id}`, textContent: 'Skip' }));
      // One is the button itself, and one has it inside.
      return id === 'b' ? box.firstElementChild! : box;
    };
    const set = draw({ catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Column', children: ['box'] }, { id: 'box', component: 'Column', children: ['a', 'b', 'c', 'd'] }] }, { fallbacks: { pending } });
    const steps: unknown[] = [];
    for (const id of ['a', 'b', 'c']) {
      set.find(`#skip-${id}`).focus();
      set.send(messages.components([{ id, component: 'Text', text: id }]));
      await new Promise(done => setTimeout(done));
      steps.push(document.activeElement?.id || document.activeElement?.getAttribute('data-a2ui-id'));
    }
    return steps;
  });
  expect(seen).toEqual(['box', 'box', 'box']);
});

test('what does not come again leaves the focus on what was around it, and never on another control', async ({ page }) => {
  const FORM = [column('root', 'box', 'other'), column('box', 'inner', 'more'), { id: 'inner', component: 'Card', child: 'name' }, field('name'), ...button('more'), field('other')];
  await paint(page, FORM);
  await page.getByLabel('name').click();
  await update(page, { id: 'inner', component: 'Card', child: 'nobody' });
  expect(await here(page)).toEqual(['inner', 'div', null, null]);
  // From there the Tab key goes on in the place where the person was.
  await page.keyboard.type(' x'); await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  expect((await here(page)).slice(0, 2)).toEqual(['more', 'button']);
  expect(await page.locator('[tabindex="-1"]').count()).toBe(0);
  expect(await page.evaluate(() => [globalThis.painted.actions.length, globalThis.painted.processor.surface('s')!.dataModel.get('/')])).toEqual([0, {}]);

  await paint(page, FORM);
  await page.getByLabel('name').click();
  await paint(page, [column('root', 'other', 'box'), column('box', 'more'), ...button('more'), field('other')]);
  expect(await here(page)).toEqual(['box', 'div', null, null]);
  await page.getByRole('button', { name: 'more' }).focus();
  await paint(page, [column('root', 'other'), field('other')]);
  expect(await here(page)).toEqual(FRAME);
  // The frame has the name of the application, and the next stop is the first in the surface.
  await page.keyboard.press('Tab');
  expect((await here(page)).slice(0, 2)).toEqual(['other', 'input']);
  // The same id with another type is another thing.
  await update(page, { id: 'other', component: 'CheckBox', label: 'other', value: at('/yes') });
  expect(await here(page)).toEqual(['other', 'div', null, null]);
  // And one that is a button now would be pressed by the next key.
  await paint(page, FORM);
  await page.getByLabel('name').click();
  await update(page, ...button('name'));
  expect(await here(page)).toEqual(['inner', 'div', null, null]);
});

test('a component that comes back a little later gets its person back, unless they have gone on', async ({ page }) => {
  await paint(page, [column('root', 'name', 'other'), field('name'), field('other')], { name: 'abcdef' });
  const lose = async (): Promise<void> => {
    await page.getByLabel('name').click();
    await page.evaluate(() => (document.activeElement as HTMLInputElement).setSelectionRange(1, 5));
    // A paint that arrives in parts.
    await paint(page, [column('root', 'name', 'other'), field('other')], { name: 'abcdef' });
    expect(await here(page)).toEqual(FRAME);
  };
  await lose();
  await update(page, field('name'));
  expect(await here(page)).toEqual(['name', 'input', 1, 5]);
  await lose();
  await page.getByLabel('other').click();
  await update(page, field('name'));
  expect((await here(page)).slice(0, 2)).toEqual(['other', 'input']);
  // Much later nobody waits for it.
  await lose();
  await page.evaluate(() => { const { now } = performance; performance.now = () => now.call(performance) + 6_000; });
  await update(page, field('name'));
  expect(await here(page)).toEqual(FRAME);
});

test('a person on one of several options is on the same one when they come in another order, and on none when it is gone', async ({ page }) => {
  const picker = (...values: string[]): Body[] => [column('root', 'pick', 'other'), { id: 'pick', component: 'ChoicePicker', label: 'pick', options: values.map(value => ({ label: value, value })), value: at('/v'), variant: 'multipleSelection' }, field('other')];
  const option = (): Promise<unknown> => page.evaluate(() => document.activeElement?.getAttribute('data-key'));
  await paint(page, picker('a', 'b', 'c'), { v: [] });
  await page.getByLabel('b', { exact: true }).focus();
  await paint(page, picker('c', 'a', 'b'), { v: [] });
  expect(await option()).toBe('b');
  await paint(page, picker('b', 'c', 'a'), { v: [] });
  expect(await option()).toBe('b');
  await paint(page, picker('c', 'a'), { v: [] });
  expect([await option(), ...await here(page)]).toEqual([null, 'pick', 'fieldset', null, null]);
  await page.keyboard.press('Space');
  expect(await page.evaluate(() => globalThis.painted.processor.surface('s')!.dataModel.get('/v'))).toEqual([]);
});

test('a field of another type with the same id is not the one that a person was in', async ({ page }) => {
  await paint(page, [column('root', 'name'), field('name')]);
  await page.getByLabel('name').click();
  await update(page, { id: 'name', component: 'DateTimeInput', label: 'name', enableDate: true, value: at('/day') });
  expect(await here(page)).toEqual(['name', 'div', null, null]);
});

test('the focus is not taken from the page, and a person who left the surface stays away', async ({ page, browserName }) => {
  const FORM = [column('root', 'name'), field('name')];
  await paint(page, FORM);
  await page.getByLabel('name').click();
  await page.locator('#below').click();
  await paint(page, FORM);
  expect((await here(page)).slice(0, 2)).toEqual(['below', 'input']);
  await page.getByLabel('name').click();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await paint(page, FORM);
  expect((await here(page)).slice(0, 2)).toEqual(['body', 'body']);
  // The page moves the focus itself when it hears of the loss.
  await page.getByLabel('name').click();
  await page.evaluate(() => document.addEventListener('focusout', () => document.getElementById('above')!.focus(), { once: true }));
  await paint(page, FORM);
  // Only Chromium tells a page that a field with the focus was taken off it. In Firefox and WebKit the page hears of
  // no loss, moves nothing, and the person is in the field that came again.
  expect((await here(page)).slice(0, 2)).toEqual([browserName === 'chromium' ? 'above' : 'name', 'input']);
  // A surface that goes for good takes nobody anywhere.
  await page.getByLabel('name').click();
  await page.evaluate(() => globalThis.painted.send(rig.messages.remove()));
  expect((await here(page)).slice(0, 2)).toEqual(['body', 'body']);
});

test('a surface that is drawn in another place of the page takes the person along', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { messages, renderSurfaces, stage } = rig;
    const set = stage();
    const other = document.body.appendChild(document.createElement('aside'));
    let host: Element = set.host;
    renderSurfaces(set.processor, () => host);
    const create = messages.create({ catalogId: rig.basicCatalog.id, dataModel: { v: 'abc' }, components: [{ id: 'root', component: 'TextField', label: 'l', value: { '@path': '/v' } }] });
    set.send(create);
    set.host.querySelector('input')!.focus();
    set.host.querySelector('input')!.setSelectionRange(2, 2);
    // As the bridge does when another activity draws the surface.
    host = other;
    set.send(messages.remove(), create);
    await new Promise(done => setTimeout(done));
    return [document.activeElement === other.querySelector('input'), (document.activeElement as HTMLInputElement).selectionStart, set.host.childNodes.length];
  });
  expect(seen).toEqual([true, 2, 0]);
});

test('a person in an open dialog is back at what opened it after a full paint, and stays in the dialog after an update', async ({ page }) => {
  const FORM = [column('root', 'open', 'after'), { id: 'open', component: 'Modal', trigger: 'go', content: 'form' }, ...button('go'), column('form', 'name', 'note'), field('name'), text('note', 'n'), field('after')];
  await paint(page, FORM, { name: 'abc' });
  await page.getByRole('button', { name: 'go' }).click();
  await page.getByLabel('name').click();
  await update(page, { ...column('form', 'note', 'name'), component: 'List' });
  expect((await here(page)).slice(0, 2)).toEqual(['name', 'input']);
  await update(page, column('form', 'note'));
  expect(await here(page)).toEqual(['form', 'div', null, null]);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
  expect((await here(page)).slice(0, 2)).toEqual(['go', 'button']);
  await paint(page, FORM, { name: 'abc' });
  await page.getByRole('button', { name: 'go' }).click();
  await page.getByLabel('name').click();
  await paint(page, FORM, { name: 'abc' });
  expect(await here(page)).toEqual(['open', 'div', null, null]);
  await page.keyboard.press('Tab');
  expect((await here(page)).slice(0, 2)).toEqual(['go', 'button']);
  // Also when they are at what belongs to the dialog itself.
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Close' }).focus();
  await paint(page, FORM, { name: 'abc' });
  expect(await here(page)).toEqual(['open', 'div', null, null]);
});

/** Small and always the same. */
function dice(seed: number): (sides: number) => number {
  let state = seed;
  return sides => {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0;
    return ((state ^ (state >>> 13)) >>> 0) % sides;
  };
}
type Tree = Map<string, { type: string; way: string[] }>;

for (const seed of [1, 2, 3, 14, 22]) test(`whatever an agent does next, a person is where a plain model says: ${seed}`, async ({ page }) => {
  const roll = dice(seed);
  /** A form of boxes and controls. Each has its place by chance, may be missing, and now and then has another type. */
  const make = (): { components: Body[]; tree: Tree } => {
    const boxes: Record<string, string[]> = { root: [] };
    const tree: Tree = new Map([['root', { type: 'Column', way: [] }]]);
    const put = (id: string, type: string): void => {
      const around = Object.keys(boxes)[roll(Object.keys(boxes).length)]!;
      boxes[around]!.splice(roll(boxes[around]!.length + 1), 0, id);
      tree.set(id, { type, way: [around, ...tree.get(around)!.way] });
    };
    for (const id of ['x', 'y', 'z']) if (roll(4) > 0) {
      put(id, roll(3) > 0 ? 'Column' : 'List');
      boxes[id] = [];
    }
    for (const id of ['f1', 'f2', 'f3', 'f4']) if (roll(4) > 0) put(id, roll(8) > 0 ? 'TextField' : 'CheckBox');
    if (roll(4) > 0) put('b', 'Button');
    const components = [...tree].flatMap(([id, { type }]): Body[] => id in boxes ? [{ id, component: type, children: boxes[id] }] : type === 'Button' ? button(id) : [{ id, component: type, label: id, value: at(type === 'CheckBox' ? '/yes' : `/${id}`) }]);
    return { components, tree };
  };
  const data = { f1: 'abcdefgh', f2: 'abcdefgh', f3: 'abcdefgh', f4: 'abcdefgh', yes: false };
  let { components, tree } = make();
  await paint(page, components, data);
  /** Where the person was last, the ones around it then, and the cursor. */
  let person: { id: string; type: string; way: string[]; from: number | null; to: number | null; /** What stands in for the control while it is away. */ rests?: string | undefined } | undefined;
  let kept = 0, lost = 0;
  for (let step = 0; step < 90; step += 1) {
    const controls = [...tree].filter(([, { type }]) => !['Column', 'List'].includes(type));
    if (step % 3 === 0 && controls.length > 0) {
      const [id, { type, way }] = controls[roll(controls.length)]!;
      const [from, to] = type === 'TextField' ? [roll(5), 5 + roll(3)] : [null, null];
      person = { id, type, way, from, to };
      await page.evaluate(([id, from, to]) => {
        const element = document.querySelector<HTMLElement>(`[data-a2ui-id=${id}]`)!;
        const control = (element.querySelector('[data-control]') ?? element) as HTMLInputElement;
        control.focus();
        if (from !== null) control.setSelectionRange(from, to);
      }, [id, from, to] as const);
    }
    const [before, isPaint] = [tree, roll(2) === 0];
    ({ components, tree } = make());
    if (isPaint) await paint(page, components, data);
    else await update(page, ...components);
    if (person === undefined) continue;
    const now = tree.get(person.id);
    if (now?.type === person.type) {
      Object.assign(person, { way: now.way, rests: undefined });
      kept += 1;
      expect(await here(page), `step ${step}`).toEqual([person.id, now.type === 'Button' ? 'button' : 'input', person.from, person.to]);
    } else {
      lost += 1;
      // A box stays while nothing around it is another one, and an update never takes the frame.
      const chain = (of: Tree, id: string): string => [id, ...of.get(id)?.way ?? []].map(id => `${id} ${of.get(id)?.type}`).join();
      const stays = !isPaint && person.rests !== undefined && (person.rests === 'root' || chain(before, person.rests) === chain(tree, person.rests));
      // One that is another type now is around the place too, unless a person could press it.
      if (!stays) person.rests = [person.id, ...person.way].find(id => id === 'root' || (tree.has(id) && tree.get(id)!.type !== 'Button'))!;
      expect(await here(page), `step ${step}`).toEqual(person.rests === 'root' ? FRAME : [person.rests, 'div', null, null]);
    }
  }
  expect(Math.min(kept, lost)).toBeGreaterThan(10);
});

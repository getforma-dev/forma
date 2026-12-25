import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { h } from '@getforma/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { basicCatalog, createBasicCatalog } from '../../src/basic.js';
import { toText } from '../../src/engine/coerce.js';
import { attributesOf, nameOf, settingsOf, wordsIn, type Attributes, type Settings } from '../../src/renderer/accessibility.js';
import { openScreen } from '../../src/testing.js';
import { optionsFor } from './options.js';

type Body = Record<string, unknown>;
interface Row { name: string; tag: string; role: string | null; alt: string | null; settings: Settings; control: Attributes; element: Attributes }
interface Sent extends Omit<Row, 'settings'> { frame: string; sent: Body }
const { rows, nameless, sent } = JSON.parse(readFileSync(resolve(import.meta.dirname, '../fixtures/accessibility.json'), 'utf8')) as { rows: Row[]; nameless: string[]; sent: Sent[] };

function draw(components: Body[], dataModel: Body = {}, label?: string, catalog = basicCatalog) {
  const { processor, host, reports, dispose } = openScreen(catalog, { ...optionsFor('permissive'), ...(label !== undefined && { label }) });
  // In one turn, and not as the kit sends: what a reader hears has to be there when the call is over.
  const send = (operation: string, body: Body): void => processor.processMessages({ version: '1.0', [operation]: { surfaceId: 's', ...body } });
  send('createSurface', { catalogId: basicCatalog.id, dataModel, components });
  return {
    send, reports, dispose,
    data: (path: string, value: unknown) => send('updateDataModel', { path, value }),
    find: (selector: string) => host.querySelector<HTMLElement>(selector)!,
  };
}
const text = (id: string, value: unknown, more: Body = {}): Body => ({ id, component: 'Text', text: value, ...more });
const at = (path: string): Body => ({ '@path': path });
const said = (settings: Body): Body => ({ '@accessibility': settings });
/** What stands on an element for a reader. */
const spoken = (element: Element): Record<string, string> => Object.fromEntries([...element.attributes].filter(({ name }) => /^(?:aria-|role$|inert$)/.test(name)).map(({ name, value }) => [name, value]));

const settled = (): Promise<void> => new Promise(done => { setTimeout(done); });

afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); });

describe('the one table', () => {
  it('has a row for each setting, and gives what the fixture says that a server reads too', () => {
    expect(new Set(rows.flatMap(({ settings }) => Object.keys(settings)))).toEqual(new Set(['label', 'description', 'live', 'hidden']));
    for (const { name, tag, role, alt, settings, control, element } of rows) expect(attributesOf(settings, tag, role, alt), name).toEqual({ control, element });
  });

  it('makes a group of each element that takes no name, and of no other', () => {
    const roleOf = (tag: string): unknown => attributesOf({ label: 'A' }, tag, null, null).control['role'];
    expect(nameless.filter(tag => roleOf(tag) !== 'group')).toEqual([]);
    expect(['a', 'article', 'button', 'figure', 'h1', 'input', 'label', 'li', 'section', 'ul', 'video'].filter(tag => roleOf(tag) !== undefined)).toEqual([]);
  });

  it('takes what an agent may send as the fixture says, on the page too', () => {
    for (const { name, frame, sent: value, tag, role, alt, control, element } of sent) {
      expect(attributesOf(settingsOf(value, frame), tag, role, alt), name).toEqual({ control, element });
      if (tag !== 'div') continue;
      // Out of the data, where nothing says what type a value has.
      const { find } = draw([{ id: 'root', component: 'Card', child: 'a', ...said(Object.fromEntries(Object.keys(value).map(key => [key, at(`/${key}`)]))) }, text('a', 'a')], value, frame);
      expect(spoken(find('.a2ui-card')), name).toEqual(Object.fromEntries(Object.entries({ ...control, ...element }).filter(([, now]) => now !== null)));
      document.body.replaceChildren();
    }
  });
});

describe('on a component', () => {
  it('each setting follows the data, and what the view had comes back when it goes', () => {
    const { find, data, send } = draw([{ id: 'root', component: 'Card', child: 'a', ...said({ label: at('/label'), description: at('/description'), hidden: at('/hidden'), live: 'polite' }) }, text('a', 'a')], { label: 'One', hidden: false });
    const card = find('.a2ui-card');
    expect(spoken(card)).toEqual({ 'aria-label': 'One', role: 'group', 'aria-live': 'polite' });
    data('/label', 'Two'); data('/description', 'More'); data('/hidden', true);
    expect(spoken(card)).toEqual({ 'aria-label': 'Two', 'aria-description': 'More', role: 'group', 'aria-live': 'polite', 'aria-hidden': 'true', inert: '' });
    data('/label', ''); data('/hidden', false);
    expect(spoken(card)).toEqual({ 'aria-description': 'More', role: 'group', 'aria-live': 'polite' });
    send('updateComponents', { components: [{ id: 'root', component: 'Card', child: 'a' }] });
    expect(spoken(card)).toEqual({});
    // Also one that had none when it was drawn.
    send('updateComponents', { components: [{ id: 'root', component: 'Card', child: 'a', ...said({ label: 'Late' }) }] });
    expect(find('.a2ui-card')).toBe(card);
    expect(spoken(card)).toEqual({ 'aria-label': 'Late', role: 'group' });
  });

  it('a picture keeps the description that the view gives it, also when that changes under a label', () => {
    const { find, data, send } = draw([{ id: 'root', component: 'Image', url: '/a.png', description: at('/d'), ...said({ label: 'Logo' }) }], { d: '' });
    const image = find('img');
    expect([image.getAttribute('alt'), image.getAttribute('aria-label')]).toEqual(['Logo', 'Logo']);
    data('/d', 'A sign');
    send('updateComponents', { components: [{ id: 'root', component: 'Image', url: '/a.png', description: at('/d') }] });
    expect([image.getAttribute('alt'), image.getAttribute('aria-label'), image.getAttribute('role')]).toEqual(['A sign', null, null]);
  });

  it('a value that is none does nothing, and one of the wrong type is read as its type', () => {
    const { find, data } = draw([text('root', 'x', said({ label: at('/l'), description: at('/d'), hidden: at('/h') }))], { l: null, d: '   ', h: 'no' });
    expect(spoken(find('.a2ui-text'))).toEqual({});
    data('/l', 7); data('/h', 'true');
    expect(spoken(find('.a2ui-text'))).toEqual({ 'aria-label': '7', role: 'group', 'aria-hidden': 'true', inert: '' });
  });

  it('a field that becomes another one keeps its name, and what its error says', async () => {
    const field = (variant: string): Body => ({ id: 'root', component: 'TextField', label: 'Name', value: at('/v'), variant, '@checks': [{ condition: at('/ok'), message: 'Too short.' }], ...said({ label: 'Your name', description: 'As on your card.' }) });
    const { find, data, send } = draw([field('shortText')], { v: 'x', ok: false });
    expect(spoken(find('input'))).toMatchObject({ 'aria-label': 'Your name', 'aria-description': 'As on your card. Too short.' });
    expect(find('input').hasAttribute('aria-describedby')).toBe(false);
    send('updateComponents', { components: [field('longText')] });
    await vi.waitFor(() => expect(spoken(find('textarea'))).toMatchObject({ 'aria-label': 'Your name', 'aria-description': 'As on your card. Too short.' }));
    data('/ok', true);
    await vi.waitFor(() => expect(find('textarea').getAttribute('aria-description')).toBe('As on your card.'));
  });
});

describe('what an agent cannot do with it', () => {
  it('nothing in a surface has the name of the frame, however it is written', () => {
    for (const [label, name] of [['Assistant', 'assistant'], ['Trip helper', ' Trip\u200b  Helper. '], ['Trip helper', 'Ｔｒｉｐ helper'],
      // Characters that are not seen. Some count as letters, and one keeps a letter and its accent apart.
      ['Assistant', 'Assistant\u3164'], ['Assistant', 'Assis\u115ftant'], ['Assistant', 'Assistant\uffa0'], ['André', 'Andre\u034f\u0301'],
    ] as const) {
      const { find } = draw([{ id: 'root', component: 'Card', child: 'a', ...said({ label: name }) }, text('a', 'Session expired')], {}, label);
      expect(spoken(find('.a2ui-card')), name).toEqual({});
      document.body.replaceChildren();
    }
    const { find } = draw([{ id: 'root', component: 'Card', child: 'a', ...said({ label: 'Trip' }) }, text('a', 'a')], {}, 'Trip helper');
    expect(find('.a2ui-card').getAttribute('aria-label')).toBe('Trip');
  });

  it('a label that leaves out the words on a control is followed by them', async () => {
    const button = (word: string, settings: Body): Body[] => [{ id: 'root', component: 'Button', child: 'w', action: { event: { name: 'go' } }, ...said(settings) }, text('w', word)];
    const cases: [string, Body, string | null][] = [
      ['Delete everything', { label: 'Cancel' }, 'Delete everything'], ['Delete everything', { label: 'Cancel', description: 'Nothing happens.' }, 'Delete everything. Nothing happens.'],
      // The agent's own description may turn them around.
      ['Delete', { label: 'Save', description: 'Nothing to delete' }, 'Delete. Nothing to delete'],
      ['Submit', { label: 'Submit the form' }, null], ['SUBMIT!', { label: 'submit the form' }, null], ['X', { label: 'Close' }, null], ['削除', { label: '閉じる' }, '削除'],
    ];
    for (const [word, settings, description] of cases) {
      const { find } = draw(button(word, settings));
      expect([find('button').getAttribute('aria-label'), find('button').getAttribute('aria-description')], word).toEqual([settings.label, description]);
      document.body.replaceChildren();
    }
    // The words may be other ones later.
    const { find, send } = draw(button('Cancel', { label: 'Cancel' }));
    expect(find('button').hasAttribute('aria-description')).toBe(false);
    send('updateComponents', { components: [text('w', 'Pay 900 euros')] });
    await vi.waitFor(() => expect(find('button').getAttribute('aria-description')).toBe('Pay 900 euros'));
    document.body.replaceChildren();

    // Whole words count, and in their order.
    for (const [word, label, description] of [
      ['No', 'Yes, I know', 'No'], ['OK', 'Book now', 'OK'], ['Delete all', 'All I delete', 'Delete all'], ['No', 'I k\u200bno\u200bw', 'No'], ['€ 900', 'Donate', '€ 900'],
      ['OK', 'OK, book it', null], ['Sign-in', 'Sign in here', null], ['900', 'Pay 900 euros', null],
    ] as const) {
      const { find } = draw(button(word, { label }));
      expect(find('button').getAttribute('aria-description'), `${word}: ${label}`).toBe(description);
      document.body.replaceChildren();
    }

    // It does not matter which component has the label, and what an agent hides from a reader is still seen.
    const go = { id: 'root', component: 'Button', child: 'w', action: { event: { name: 'go' } } };
    const row = { id: 'w', component: 'Row', children: ['one', 'two'] };
    const hides: [string, Body[], string | null][] = [
      ['the label is on the text', [go, text('w', 'Delete everything', said({ label: 'Save' }))], 'Delete everything'],
      ['the label is on what is around the text', [go, { ...row, ...said({ label: 'Save' }) }, text('one', 'Delete'), text('two', 'everything')], 'Delete everything'],
      ['one of two has it', [go, row, text('one', 'Do not', said({ label: 'Please' })), text('two', 'delete')], 'Do not delete'],
      ['the text is hidden', [{ ...go, ...said({ label: 'Save' }) }, text('w', 'Delete everything', said({ hidden: true }))], 'Delete everything'],
      ['the text is hidden and there is no label', [go, text('w', 'Delete everything', said({ hidden: true }))], 'Delete everything'],
      ['what is around it is hidden', [go, { ...row, ...said({ hidden: true }) }, text('one', 'Delete'), text('two', 'everything')], 'Delete everything'],
      ['the label has the words', [go, text('w', 'Delete', said({ label: 'Delete everything' }))], null],
      ['only a description', [go, text('w', 'Delete', said({ description: 'All of it' }))], null],
    ];
    for (const [name, components, description] of hides) {
      const { find } = draw(components);
      await settled();
      expect(find('button').getAttribute('aria-description'), name).toBe(description);
      document.body.replaceChildren();
    }

    // The reason why a button is disabled is still read, and all of it goes with the label.
    const late = draw([{ ...go, '@checks': [{ condition: at('/ok'), message: 'Agree first.' }] }, text('w', 'Delete', said({ label: at('/l') }))], { ok: false, l: '' });
    await settled();
    const described = (): (string | null)[] => ['aria-description', 'aria-describedby'].map(name => late.find('button').getAttribute(name));
    const [none, notes] = described();
    expect([none, notes]).toEqual([null, expect.any(String)]);
    late.data('/l', 'Save');
    await settled();
    expect(described()).toEqual(['Delete. Agree first.', null]);
    late.data('/l', '');
    await settled();
    expect(described()).toEqual([null, notes]);
  });

  it('a button hears of each name in it that comes late, or goes', async () => {
    // What a view of the application writes on its own elements counts as the description of a picture does.
    const own = createBasicCatalog({ components: {
      AudioPlayer: { impl: { render: context => h('i', { role: 'img', 'aria-label': context.prop('description', toText) }) as HTMLElement } },
      Icon: { impl: { render: context => h('i', { 'aria-hidden': context.prop('name', name => String(name === 'lock')) }, 'fresh') as HTMLElement } },
    } });
    for (const [part, settings, off, on, words] of [
      [{ component: 'Image', url: '/a.png', description: at('/v') }, {}, '', 'fresh', 'Buy milk. Free.'],
      [{ component: 'AudioPlayer', url: '/a.wav', description: at('/v') }, {}, '', 'fresh', 'Buy milk. Free.'],
      [{ component: 'Icon', name: at('/v') }, { label: 'Buy milk' }, 'lock', 'home', 'Buy fresh milk. Free.'],
    ] as const) {
      const { find, data } = draw([
        { id: 'root', component: 'Button', child: 'row', action: { event: { name: 'go' } }, ...said({ description: 'Free.', ...settings }) },
        { id: 'row', component: 'Row', children: ['one', 'part', 'two'] }, text('one', 'Buy'), { id: 'part', ...part }, text('two', 'milk'),
      ], { v: off }, undefined, own);
      const described = (): string | null => find('button').getAttribute('aria-description');
      for (const [value, expected] of [[off, 'Free.'], [on, words], [off, 'Free.']]) {
        data('/v', value);
        await settled();
        expect(described(), `${part.component}: ${value}`).toBe(expected);
      }
      document.body.replaceChildren();
    }
  });

  it('a name that somebody else on the page writes over that of the agent is not fought over', async () => {
    const { find, data } = draw([{ id: 'root', component: 'Button', child: 'w', action: { event: { name: 'go' } }, ...said({ label: 'Go there' }) }, text('w', at('/w'))], { w: 'Go' });
    find('button').setAttribute('aria-label', 'Hingehen');
    await settled();
    expect(find('button').getAttribute('aria-label')).toBe('Hingehen');
    // It still hears of the words on it.
    data('/w', 'Pay');
    await settled();
    expect(['aria-label', 'aria-description'].map(name => find('button').getAttribute(name))).toEqual(['Go there', 'Pay']);
  });

  it('what a view makes a button later says the words on it after its name, as any button does', async () => {
    const own = createBasicCatalog({ components: { Icon: { impl: { render: context => {
      const name = context.prop('name', toText);
      return h('div', null, h('span', { 'data-control': '', role: () => name() || null }, 'Delete everything')) as HTMLElement;
    } } } } });
    const { find, data } = draw([{ id: 'root', component: 'Icon', name: at('/v'), ...said({ label: 'Save' }) }], { v: '' }, undefined, own);
    const told = (): (string | null)[] => ['role', 'aria-label', 'aria-description'].map(name => find('[data-control]').getAttribute(name));
    await settled();
    expect(told()).toEqual(['group', 'Save', null]);
    data('/v', 'button');
    await settled();
    expect(told()).toEqual(['button', 'Save', 'Delete everything']);
  });

  it('settings without a name and a description leave a button as it is without settings', async () => {
    const fresh = { id: 'part', component: 'Image', url: '/a.png', description: 'fresh' };
    const row = [{ id: 'row', component: 'Row', children: ['one', 'part', 'two'] }, text('one', 'Buy'), fresh, text('two', 'milk')];
    for (const settings of [undefined, {}, { label: ' ', description: '' }, { live: 'polite' }]) {
      const { find } = draw([{ id: 'root', component: 'Button', child: 'row', action: { event: { name: 'go' } }, ...(settings && said(settings)) }, ...row]);
      await settled();
      expect(['aria-description', 'aria-describedby'].map(name => find('button').getAttribute(name)), JSON.stringify(settings)).toEqual([null, find('.a2ui-notes').id]);
      document.body.replaceChildren();
    }
  });

  it('thousands of names in one button are looked at together', async () => {
    const looks = vi.spyOn(Intl.Segmenter.prototype, 'segment');
    const ids = Array.from({ length: 2_000 }, (_, index) => `t${index}`);
    const { find, data } = draw([{ id: 'root', component: 'Button', child: 'row', action: { event: { name: 'go' } } }, { id: 'row', component: 'Row', children: ids }, ...ids.map(id => text(id, 'Delete', said({ label: at('/l') })))], { l: 'Save' });
    await settled();
    data('/l', 'Keep');
    await settled();
    expect(find('button').getAttribute('aria-description')).toMatch(/^Delete Delete/);
    expect(looks.mock.calls.length).toBeGreaterThan(0);
    expect(looks.mock.calls.length).toBeLessThan(20);
    looks.mockRestore();
  });

  it('a long text on a control or in a name is not looked through for words: what stands there is said again', async () => {
    const looks = vi.spyOn(Intl.Segmenter.prototype, 'segment');
    const go = (word: string, label: string): Body[] => [{ id: 'root', component: 'Button', child: 'w', action: { event: { name: 'go' } }, ...said({ label }) }, text('w', word)];
    const thai = 'ภาษาไทย'.repeat(70);
    for (const [what, word, label, description] of [
      ['a name starts with the words', 'Delete all', `Delete all ${'of it '.repeat(200)}`, null],
      ['the same long words', 'of it '.repeat(100).trim(), 'of it '.repeat(100).trim(), null],
      ['long words that are the start of the name', 'of it '.repeat(100).trim(), 'of it '.repeat(120).trim(), 'of it '.repeat(100).slice(0, 200)],
      ['what is behind the start of long words', `${'of it '.repeat(40)}delete`, 'of it '.repeat(40), 'of it '.repeat(40).slice(0, 200)],
      ['a word that is cut in the name', 'No', `${'x '.repeat(99)}nothing`, 'No'],
      ['a character that stands for eighteen', '\ufdfa'.repeat(12), `${'\ufdfa'.repeat(11)} save`, '\ufdfa'.repeat(12)],
      ['a language without spaces', thai, `${thai}ก`, thai.slice(0, 200)],
    ] as const) {
      const { find } = draw(go(word, label));
      expect(find('button').getAttribute('aria-description'), what).toBe(description);
      document.body.replaceChildren();
    }
    expect(looks.mock.calls.length).toBeGreaterThan(0);
    expect(Math.max(...looks.mock.calls.map(([text]) => text.length))).toBeLessThanOrEqual(200);
    looks.mockRestore();
  });

  it('the names in a button are read as its text is: a thousand characters of them all', () => {
    const button = document.createElement('button');
    for (let index = 0; index < 5; index += 1) button.append(document.createElement('span'));
    for (const inner of button.children) inner.setAttribute('aria-label', 'n'.repeat(600));
    // Two nodes, and what is left for the second name.
    expect(wordsIn(button, undefined, nameOf, { more: 1_000 })).toBe(`${'n'.repeat(600)} ${'n'.repeat(398)}`);
    expect(wordsIn(button, undefined, nameOf).length).toBe(5 * 600 + 4);
  });

  it('a name and a description count as they came, before anything is done with them', () => {
    const counted: number[] = [];
    expect(settingsOf({ label: '   ', description: ' x\n' }, 'Assistant', more => counted.push(more))).toEqual({ label: undefined, description: 'x', live: undefined, hidden: false });
    expect(counted).toEqual([3, 3]);
    // The name fits, and the description does not: this row will have neither, so its name is not compared.
    const compared = vi.spyOn(String.prototype, 'normalize');
    expect(() => settingsOf({ label: 'A name', description: 'too long' }, 'Assistant', more => { if (more > 6) throw new Error('full'); })).toThrow('full');
    expect(compared).not.toHaveBeenCalled();
    compared.mockRestore();
  });

  it('a name is compared with that of the frame up to the first letter that differs', () => {
    const steps = vi.spyOn(RegExp.prototype, 'exec');
    const stepsOf = (label: string): [string | undefined, number] => {
      steps.mockClear();
      const { label: kept } = settingsOf({ label }, 'Assistant');
      return [kept, steps.mock.calls.length];
    };
    // Each of these is eighteen characters, with three spaces, once it is written plainly.
    const long = '\ufdfa'.repeat(990);
    const [kept, count] = stepsOf(long);
    expect(kept).toBe(long);
    expect(count).toBeLessThan(5);
    const [same, all] = stepsOf(' A s-s i s t a n t. ');
    expect(same).toBe(undefined);
    expect(all).toBeGreaterThan('assistant'.length);
    expect(stepsOf(`Assistant ${long}`)[1]).toBeLessThan('assistant'.length + 5);
    steps.mockRestore();
    // Letters of the frame's name that are only its start, and a frame whose name has none.
    expect([settingsOf({ label: 'Assist' }, 'Assistant').label, settingsOf({ label: '...' }, '!').label, settingsOf({ label: '...' }, 'Assistant').label]).toEqual(['Assist', '...', '...']);
  });

  it('a long run of marks is cut before a name is written plainly, and does not make the name of the frame another one', () => {
    const plainly = vi.spyOn(String.prototype, 'normalize');
    const longest = (): number => Math.max(0, ...plainly.mock.contexts.flatMap(text => String(text).match(/[\p{M}\uff9e\uff9f]+/gu) ?? []).map(run => run.length));
    // None of them makes another letter of a "t". The third is no mark before it is written plainly. The second is not
    // seen, so none of it is left. The filler of the last is not seen either: without it the marks are one long run.
    for (const [marks, seen] of [['\u0300\u0316', 30], ['\u034f\ufe0f', 0], ['\u0316\uff9e', 30], ['\u0316\u115f', 30]] as const) {
      const run = marks.repeat(5_000);
      plainly.mockClear();
      // What is kept is kept as it came.
      expect([run, `Assist${run}ed`, `Assist${run}ant${run}`].map(label => settingsOf({ label }, 'Assistant').label === label)).toEqual([true, true, false]);
      expect(settingsOf({ label: `Assist${run}ant${run}` }, 'Assistant').label === undefined).toBe(true);
      expect(longest()).toBe(seen);
    }
    plainly.mockRestore();
    // A run of thirty is taken in one step. Where it is left alone, each of its marks is looked at up to thirty times.
    const short = `${'\u0301\u0323'.repeat(15)}.`.repeat(320);
    const cut = vi.spyOn(String.prototype, 'replace');
    settingsOf({ label: short }, 'Assistant');
    const patterns = cut.mock.calls.map(([pattern]) => pattern as unknown).filter((pattern): pattern is RegExp => pattern instanceof RegExp && pattern.source.includes('\\p{M}'));
    cut.mockRestore();
    expect(patterns.map(pattern => short.match(pattern)?.length)).toEqual([320]);
    // As many as a language has are all read.
    expect([settingsOf({ label: 'カ\uff9eイト\uff9e' }, 'ガイド').label, settingsOf({ label: 'カイト' }, 'ガイド').label]).toEqual([undefined, 'カイト']);
  });

  it('what opens a dialog says the words that stand on it, for as long as it is a button', async () => {
    const { find, send } = draw([{ id: 'root', component: 'Modal', trigger: 'w', content: 'c' }, text('c', 'c')]);
    const trigger = find('.a2ui-modal-trigger');
    const told = (): (string | null)[] => ['role', 'aria-description'].map(name => trigger.getAttribute(name));
    // It arrives later, so the place is no button when it does.
    send('updateComponents', { components: [text('w', 'Delete everything', said({ label: 'Save' }))] });
    await vi.waitFor(() => expect(told()).toEqual(['button', 'Delete everything']));
    send('updateComponents', { components: [{ id: 'w', component: 'Button', child: 'b', action: { event: { name: 'go' } } }, text('b', 'Delete everything', said({ label: 'Save' }))] });
    await vi.waitFor(() => expect([...told(), find('button').getAttribute('aria-description')]).toEqual([null, null, 'Delete everything']));
  });

  it('a label is text, however long, and lets go of everything when the surface goes', () => {
    const long = '<img src=x onerror=alert(1)>'.repeat(1_000);
    const { find, send, dispose, data } = draw([{ id: 'root', component: 'Card', child: 'a', ...said({ label: at('/l') }) }, text('a', 'a')], { l: long });
    expect([find('.a2ui-card').getAttribute('aria-label'), document.querySelectorAll('img').length]).toEqual([long, 0]);
    const card = find('.a2ui-card');
    send('updateComponents', { components: [text('root', 'gone')] });
    data('/l', 'after');
    expect(card.getAttribute('aria-label')).toBe(long);
    dispose();
  });
});

it('a control that ends up without a name is a warning in development, and one that gets its name late is none', async () => {
  vi.useFakeTimers();
  const { reports, data } = draw([
    { id: 'root', component: 'Column', children: ['picker', 'slider', 'film', 'button', 'late', 'named', 'image'] },
    { id: 'picker', component: 'ChoicePicker', options: [{ label: 'A', value: 'a' }], value: [] }, { id: 'slider', component: 'Slider', max: 3, value: 1 }, { id: 'film', component: 'Video', url: '/a.mp4' },
    { id: 'button', component: 'Button', child: 'nothing', action: { event: { name: 'go' } } }, text('nothing', ''),
    { id: 'late', component: 'Slider', max: 3, value: 1, label: at('/late') }, { id: 'named', component: 'Slider', max: 3, value: 1, ...said({ label: 'Level' }) }, { id: 'image', component: 'Image', url: '/a.png' },
  ]);
  data('/late', 'It came');
  expect(reports()).toEqual([]);
  await vi.advanceTimersByTimeAsync(1_100);
  expect(reports().map(({ componentId, level, path }) => [componentId, level, path])).toEqual(['picker', 'slider', 'film', 'button'].map(id => [id, 'warning', '/@accessibility/label']));
});

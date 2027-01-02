// The surfaces of gate G5 that somebody wrote: ours of the gallery, upstream's, and those of an application's catalogs.
// Random ones are in random.ts.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readExamples } from '../../../../../scripts/agent-ui-codegen/a2ui-corpus.mjs';
import { suitesFor } from '../../../../../scripts/agent-ui-profile.mjs';
import { isFields, parseSuite, readUpstream, type Fields } from '../../../tests/conformance/suites.js';
import type { Surface } from '../../pages/parity.js';
import { HERE } from '../page.js';
import { BASIC, CATALOGS, CONTROLS, REPORTS } from './server.js';

const version = '1.0';
export type Component = Fields & { id: string; component: string };

/** One surface as an application writes it: whole, in one message. */
export const surface = (id: string, catalogId: string, components: readonly Component[], dataModel: Fields = {}): Surface => ({ id, messages: [{ version, createSurface: { surfaceId: id, catalogId, components, dataModel } }] });

/**
 * What messages have made of each surface when all of them were read: a component that came twice is there once. What
 * only the application may decide, and what a server cannot keep, is left out of the first message.
 */
export function madeBy(messages: readonly unknown[]): Map<string, Fields[]> {
  const live = new Map<string, { create: Fields; components: Map<unknown, Fields>; data: Fields[] }>();
  for (const message of messages) {
    if (!isFields(message)) continue;
    const { createSurface: create, updateComponents: components, updateDataModel: data, deleteSurface: gone } = message;
    const take = (id: unknown, list: unknown): void => { for (const each of Array.isArray(list) ? list : []) if (isFields(each)) live.get(String(id))?.components.set(each.id, each); };
    if (isFields(create)) {
      const { components: first, sendDataModel: _, metadata: __, ...rest } = create;
      live.set(String(create.surfaceId), { create: { version, createSurface: rest }, components: new Map(), data: [] });
      take(create.surfaceId, first);
    }
    if (isFields(components)) take(components.surfaceId, components.components);
    if (isFields(data)) live.get(String(data.surfaceId))?.data.push(message);
    if (isFields(gone)) live.delete(String(gone.surfaceId));
  }
  return new Map([...live].map(([surfaceId, { create, components, data }]) => [surfaceId, [create, { version, updateComponents: { surfaceId, components: [...components.values()] } }, ...data]]));
}

/** The same surface under another id, because a page has many of them at once. */
const named = (id: string, messages: readonly Fields[]): Surface => ({
  id, messages: messages.map(message => Object.fromEntries(Object.entries(message).map(([name, body]) => [name, isFields(body) ? { ...body, surfaceId: id } : body]))),
});
const known = new Set(CATALOGS.map(({ catalogId }) => catalogId));
/** Whether a server here has the catalog that the surface names. */
const isOurs = ({ messages }: Surface): boolean => messages.every(({ createSurface }) => !isFields(createSurface) || known.has(String(createSurface.catalogId)));

/** Every entry of the gallery: each of the 18 components in each of its states, the examples, and what an agent says for a screen reader. */
export const gallery = (): Surface[] =>
  (JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../gallery/gallery.json'), 'utf8')) as { entries: { id: string; messages?: Fields[] }[] }).entries
    .flatMap(({ id, messages = [] }) => [...madeBy(messages).values()].map(made => named(id, made)));

/** Every entry of the gallery of `@getforma/a2ui-data`: a figure and a table in each of their states, alone and beside the Basic Catalog's components. */
export const dataGallery = (): Surface[] =>
  (JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../../a2ui-data/gallery/gallery.json'), 'utf8')) as { entries: { id: string; messages: Fields[] }[] }).entries
    .flatMap(({ id, messages }) => [...madeBy(messages).values()].map(made => named(`data-${id}`, made)));

/** The examples of the Basic Catalog, as upstream wrote them. */
export const examples = (): Surface[] => readExamples().flatMap(({ file, messages }) => [...madeBy(messages).values()].map((made, at) => named(`example-${file.replace('.json', '')}${at > 0 ? `-${at}` : ''}`, made)));

/** What stands on the page after each step of upstream's cases for a renderer, one of each. The cases for catalogs of their own are not here: nobody has a view for those. */
export function cases(): Surface[] {
  const found = new Map<string, Surface>();
  const messagesIn = (value: unknown): Fields[] => (Array.isArray(value) ? value.flatMap(messagesIn) : !isFields(value) ? []
    : value.version === version && Object.keys(value).some(key => /^(?:createSurface|update|deleteSurface)/.test(key)) ? [value] : Object.values(value).flatMap(messagesIn));
  for (const { path } of suitesFor('renderer')) for (const testCase of parseSuite(path, readUpstream(path)).cases) {
    let sent: Fields[] = [];
    for (const [at, step] of [testCase.steps ?? testCase.turns ?? []].flat().entries()) {
      const more = messagesIn(step);
      if (more.length === 0) continue;
      sent = sent.concat(more);
      for (const made of madeBy(sent).values()) {
        const one = named(`case-${testCase.name}-${at}`, made);
        if (isOurs(one)) found.set(JSON.stringify(named('', made).messages), one);
      }
    }
  }
  return [...found.values()];
}

const at = (path: string) => ({ '@path': path });
const text = (id: string, words: unknown): Component => ({ id, component: 'Text', '@catalogId': BASIC, text: words });
const late = { '@call': 'formatNumber', catalogId: BASIC, args: { value: at('/number') } };

/** An application's own components: lists in lists, states, `keyIn`, `when`, child positions in rows, one that only a browser can draw, and Basic's beside them. */
export function ownCatalogs(): Surface[] {
  const required = (path: string) => [{ condition: { '@call': 'required', catalogId: BASIC, args: { value: at(path) } }, message: 'Fill this in.' }];
  const lines = [
    { id: 'a', text: 'Milk', amount: 2, tone: 'good', sent: true, by: { name: 'Ada', tone: 'bad' }, seal: 'sealed', marks: [1, 2.5], steps: [{ text: 'Packed' }, { text: 'Sent <b>on</b>' }] },
    { id: 'b', amount: 0.1 }, { id: 'c', text: 'x'.repeat(90), amount: -3, tone: 'bad', steps: [] },
  ];
  return [
    surface('own-entry', CONTROLS, [{ id: 'root', component: 'Entry', label: 'Your name', value: at('/name'), '@checks': required('/name') }]),
    surface('own-entry-secret', CONTROLS, [{ id: 'root', component: 'Entry', label: at('/label'), value: at('/name'), secret: true }], { label: 'PIN', name: '12 < 34' }),
    surface('own-amount', CONTROLS, [{ id: 'root', component: 'Amount', label: 'How much', value: at('/number') }], { number: 1.5 }),
    surface('own-amount-none', CONTROLS, [{ id: 'root', component: 'Amount', label: 'How much', value: at('/number') }]),
    surface('own-level', CONTROLS, [{ id: 'root', component: 'Level', label: 'Heat', value: at('/number'), min: 1, max: 9, steps: 4 }], { number: 5 }),
    surface('own-reference', CONTROLS, [{ id: 'root', component: 'Reference', name: at('/name'), link: at('/link'), named: at('/named'), copy: at('/copy') }], { name: ' Paper ', link: `${HERE}/media/picture-96x96-150.svg`, named: true, copy: 'Paper' }),
    surface('own-player', CONTROLS, [{ id: 'root', component: 'Player', film: '/media/tone.wav', still: '/media/picture-300x300-30.svg', sound: '/media/missing-note.wav', skipped: true }]),
    surface('own-sections', CONTROLS, [{ id: 'root', component: 'Sections', sections: [{ title: 'One', child: 'one' }, { title: at('/two'), child: 'two' }] }, text('one', 'The first'), text('two', 'The second')], { two: '2 & more' }),
    surface('own-panels', CONTROLS, [
      { id: 'root', component: 'Panels', panels: [{ id: 'p1', title: 'One', body: 'one', notes: { componentId: 'note', path: '/notes' } }, { id: 'p2', title: 'Two', body: 'two', notes: ['three', 'three'] }], footer: ['four'] },
      text('one', 'The first'), text('two', late), text('three', 'Twice'), text('note', at('text')), text('four', 'Under all'),
    ], { notes: [{ text: 'a' }, { text: 'b' }], number: 1234.5 }),
    surface('own-popup', CONTROLS, [{ id: 'root', component: 'Popup', title: 'Open', content: 'inside' }, text('inside', 'Not on the page yet')]),
    surface('own-photo', CONTROLS, [{ id: 'root', component: 'Photo', source: '/media/picture-600x400-210.svg', words: 'A hill', others: at('/others') }], { others: [{ id: '1', source: '/media/picture-96x96-150.svg' }, { id: '2', source: 'https://elsewhere.example/a.png' }] }),
    surface('own-sheet', CONTROLS, [{ id: 'root', component: 'Sheet', title: 'Order 7', count: at('/count'), price: at('/number'), size: at('/size'), paid: at('/paid'), tags: ['a', 'c'], buyer: at('/buyer'), lines: at('/lines') }], { count: 3, number: 9.99, size: 'large', paid: true, buyer: { name: 'Zoë', age: 41 }, lines }),
    surface('own-sheet-closed', CONTROLS, [{ id: 'root', component: 'Sheet', title: 'Order 8', open: false, lines: at('/lines') }], { lines }),
    surface('own-table', REPORTS, [{ id: 'root', component: 'SummaryTable', title: 'Sales', rows: at('/rows'), asOf: '2026-12-24T10:00:00Z', selected: at('/chosen'), select: { event: { name: 'select_row' } } }],
      { chosen: 'n', rows: [{ id: 'n', label: 'North', total: 12.5, tone: 'good', change: { percent: 3, direction: 'up' } }, { id: 's', label: 'South', total: 0 }, { id: 's', label: 'The same key', total: 1 }] }),
    surface('own-periods', REPORTS, [{ id: 'root', component: 'PeriodPicker', label: 'Which months?', mode: 'several', periods: [{ name: 'May', from: '2026-05-01', to: '2026-05-31' }, { name: 'June', from: '2026-06-01' }], chosen: at('/chosen'), tone: 'good', '@checks': required('/chosen'), apply: { event: { name: 'compare' } } }], { chosen: ['June'] }),
    surface('own-trend', REPORTS, [{ id: 'root', component: 'Card', '@catalogId': BASIC, child: 'trend' }, { id: 'trend', component: 'Trend', points: at('/points'), tone: 'plain', '@accessibility': { label: 'Sales over the year' } }], { points: [1, 2, 3] }),
  ];
}

/** What the package says of an address where the agent gave no sentence. */
const EMAIL = (JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../messages.json'), 'utf8')) as { readonly email: string }).email;
/** Fields that a rule asks something of, each with the sentence that the first HTML has under it, or "" where there is none or it is left to the page. */
const ASKED: Readonly<Record<string, readonly [says: string | readonly string[], components: readonly Component[], data?: Fields]>> = (() => {
  const called = (name: string, args: Fields, message: string) => ({ condition: { '@call': name, args }, message });
  const required = (path: string, message: string) => called('required', { value: at(path) }, message);
  const field = (component: string, checks: readonly Fields[], more: Fields = {}): Component[] => [{ id: 'root', component, label: 'The field', value: at('/value'), '@checks': checks, ...more }];
  const asks = [required('/value', 'Fill this in.')];
  const late = called('regex', { value: { '@call': 'formatNumber', args: { value: 1 } }, pattern: '^2' }, 'Two it is.');
  const options = ['a', 'b'].map(value => ({ label: value.toUpperCase(), value }));
  return {
    text: ['Fill this in.', field('TextField', asks)],
    'text-empty': ['Fill this in.', field('TextField', asks), { value: '' }],
    'text-long': ['Fill this in.', field('TextField', asks, { variant: 'longText' })],
    'text-secret': ['Fill this in.', field('TextField', asks, { variant: 'obscured' })],
    'text-number': ['Fill this in.', field('TextField', asks, { variant: 'number' })],
    // The state has the value already, as on a page that is loaded again.
    'text-filled': ['', field('TextField', asks), { value: 'Ada' }],
    date: ['Fill this in.', field('DateTimeInput', asks, { enableDate: true })],
    slider: ['Fill this in.', field('Slider', asks, { max: 9 })],
    'slider-zero': ['', field('Slider', asks, { max: 9 }), { value: 0 }],
    // The rule fails, and 0 is a number: the page says that it is wrong.
    'slider-zero-that-fails': ['', field('Slider', [{ condition: at('/value'), message: 'One at least.' }], { max: 9 }), { value: 0 }],
    choice: ['Fill this in.', field('ChoicePicker', asks, { options }), { value: [] }],
    'choice-several': ['Fill this in.', field('ChoicePicker', asks, { options, variant: 'multipleSelection', filterable: true }), { value: [] }],
    'choice-chosen': ['', field('ChoicePicker', asks, { options, variant: 'multipleSelection' }), { value: ['a', 'b'] }],
    box: ['Fill this in.', field('CheckBox', asks)],
    // For the standard `false` is a value, so `required` holds. That a box must be ticked is said by its own path.
    'box-false': ['', field('CheckBox', asks), { value: false }],
    'box-to-tick': ['Tick it.', field('CheckBox', [{ condition: at('/value'), message: 'Tick it.' }]), { value: false }],
    'box-ticked': ['', field('CheckBox', [{ condition: at('/value'), message: 'Tick it.' }]), { value: true }],
    // The sentence of the first rule that fails, whatever it looks at.
    'second-after-one-that-holds': ['Fill this in.', field('TextField', [called('length', { value: at('/value'), max: 9 }, 'Nine at most.'), ...asks])],
    'second-after-one-that-fails': ['Two at least.', field('TextField', [called('length', { value: at('/value'), min: 2 }, 'Two at least.'), ...asks])],
    'first-before-one-that-fails': ['Fill this in.', field('TextField', [...asks, called('length', { value: at('/value'), min: 2 }, 'Two at least.')])],
    'a-pattern': ['Begin with a.', field('TextField', [called('regex', { value: at('/value'), pattern: '^a' }, 'Begin with a.')])],
    // A function without a sentence of the agent's has one of the package's, which both sides have.
    'an-address': [EMAIL, field('TextField', [{ condition: { '@call': 'email', args: { value: at('/value') } } }])],
    'one-of-two': ['One of the two.', field('TextField', [called('or', { values: [at('/value'), at('/other')] }, 'One of the two.')])],
    // What only a browser works out is not known yet, so it says nothing, and a later rule that fails does.
    'a-late-rule': ['', field('TextField', [late])],
    'second-after-a-late-one': ['Fill this in.', field('TextField', [late, ...asks])],
    // The field counts as empty until the page has the value. Then the sentence is said as of a value.
    'a-late-value': ['A code first.', field('TextField', [required('/code', 'A code first.')], { value: { '@call': 'formatCurrency', args: { value: 3, currency: 'USD' } } })],
    'another-path': ['Closed today.', field('CheckBox', [{ condition: at('/open'), message: 'Closed today.' }]), { value: false, open: false }],
    'without-words': ['', field('TextField', [{ condition: { '@call': 'required', args: { value: at('/value') } } }])],
    'a-warning': ['', field('TextField', [{ condition: at('/found') }]), { found: { valid: false, severity: 'warning', message: 'Nobody knows.' } }],
    // Two fields that have to be there together. This one holds something, so what is wrong is said as of a value.
    'filled-beside-an-empty-one': ['', field('TextField', [required('/other', 'The other one too.')]), { value: 'Ada' }],
    'another-language': ['יש למלא <b>שם</b> & "עוד".', field('TextField', [required('/value', 'יש למלא <b>שם</b> & "עוד".')], { label: 'שם' })],
    rows: [['', 'Who is it?', 'Who is it?'], [
      { id: 'root', component: 'Column', children: { componentId: 'row', path: '/guests' } },
      { id: 'row', component: 'TextField', label: 'Guest', value: at('name'), '@checks': [required('name', 'Who is it?')] },
    ], { guests: [{ name: 'Ada' }, { name: '' }, {}] }],
    // The name of the first is there and its seat is not, so what is wrong is said as of a value.
    'rows-beside-an-empty-one': [['', 'Where?'], [
      { id: 'root', component: 'Column', children: { componentId: 'row', path: '/guests' } },
      { id: 'row', component: 'TextField', label: 'Guest', value: at('name'), '@checks': [required('seat', 'Where?')] },
    ], { guests: [{ name: 'Ada' }, {}] }],
    'rows-to-tick': [['Tick it.', ''], [
      { id: 'root', component: 'List', children: { componentId: 'row', path: '/steps' } },
      { id: 'row', component: 'CheckBox', label: at('name'), value: at('done'), '@checks': [{ condition: at('done'), message: 'Tick it.' }] },
    ], { steps: [{ name: 'Pack', done: false }, { name: 'Send', done: true }] }],
    // Only what is open is there.
    'closed-modal': [[], [{ id: 'root', component: 'Modal', trigger: 'open', content: 'inside' }, { id: 'open', component: 'Text', text: 'Open' }, ...field('TextField', asks, { id: 'inside' })]],
  };
})();
export const sentences = new Map(Object.entries(ASKED).map(([id, [says]]) => [`asked-${id}`, typeof says === 'string' ? [says] : says]));
/** Every kind of field with a rule, in the Basic Catalog, and one of an application's own. */
export const asked = (): Surface[] => [
  ...Object.entries(ASKED).map(([id, [, components, data]]) => surface(`asked-${id}`, BASIC, components, data)),
  ...[undefined, 'Ada'].map((answer, index) => surface(`asked-own-${index}`, CONTROLS, [{ id: 'root', component: 'Question', question: 'Who?', answer: at('/answer'), '@checks': [{ condition: { '@call': 'required', catalogId: BASIC, args: { value: at('/answer') } }, message: 'Say who.' }] }], { ...(answer && { answer }) })),
  surface('asked-own-late', CONTROLS, [{ id: 'root', component: 'Question', question: 'How many?', answer: late, '@checks': [{ condition: { '@call': 'required', catalogId: BASIC, args: { value: at('/code') } }, message: 'A code first.' }] }], { number: 3 }),
];

/** What random surfaces found, each made small. */
export function found(): Surface[] {
  const image: Component = { id: 'image', component: 'Image', url: '/media/picture-96x96-150.svg' };
  const icon: Component = { id: 'icon', component: 'Icon', name: 'home' };
  const button = (child: string, more: Fields = {}): Component => ({ id: 'root', component: 'Button', child, action: { event: { name: 'go' } }, ...more });
  const basic = (id: string, components: readonly Component[], data?: Fields): Surface => surface(`found-${id}`, BASIC, components, data);
  return [
    // Each of the two places looked whether it is a button, and in a page that takes over the outer one looked first.
    basic('modal-in-trigger', [{ id: 'root', component: 'Modal', trigger: 'inner', content: 'icon' }, { id: 'inner', component: 'Modal', trigger: 'image', content: 'icon' }, image, icon]),
    // The holder of an empty text counted as words on the button, so that the icon did not say its name.
    basic('icon-beside-nothing', [button('row'), { id: 'row', component: 'Row', children: ['icon', 'words'] }, icon, { id: 'words', component: 'Text', text: at('/nothing') }]),
    // The sentence of a film that is not there came after the description of the button was made.
    basic('film-in-button', [button('film', { '@checks': [{ condition: { '@call': 'not', args: { value: true } }, message: 'Not now' }] }), { id: 'film', component: 'Video', url: '/media/missing-film.mp4', '@accessibility': { label: 'A film' } }]),
    // The server left such an address out, and the page refused the whole surface for it.
    basic('address-with-dots', [{ id: 'root', component: 'Column', children: ['image', 'own', 'film', 'sound'] }, { ...image, url: '/x/../media/picture-96x96-150.svg' }, { id: 'own', component: 'Image', url: at('/address') }, { id: 'film', component: 'Video', url: './media/tone.wav', posterUrl: '/media/größe.svg' }, { id: 'sound', component: 'AudioPlayer', url: `${HERE}/media/%2E/tone.wav` }], { address: '/media/[1]/größe.svg' }),
    // Not a fault: the rule that is asked first is late, so the sentence of the second one stands there until the page has asked it.
    basic('late-rule', [button('words', { '@checks': [{ condition: { '@call': 'email', args: { value: { '@call': 'formatNumber', args: { value: 1 } } } }, message: 'The first' }, { condition: { '@call': 'not', args: { value: true } }, message: 'The second' }] }), { id: 'words', component: 'Text', text: 'Send' }]),
    // The same, and the data brings the sentence of the second rule.
    basic('late-rule-and-data', [button('words', { '@checks': [{ condition: { '@call': 'email', args: { value: { '@call': 'formatNumber', args: { value: 1 } } } }, message: 'The first' }, { condition: at('/state'), message: 'The second' }] }), { id: 'words', component: 'Text', text: 'Send' }], { state: { valid: false, message: 'From the data' } }),
    // Not to be mended here either: Chrome makes no room for the words of a picture that has no address, when they come after it.
    basic('picture-of-words', [button('words'), { id: 'words', component: 'Image', url: at('/nothing'), description: 'A long description' }]),
    basic('picture-that-opens', [{ id: 'root', component: 'Modal', trigger: 'image', content: 'words' }, { ...image, url: at('/nothing'), description: 'Open' }, { id: 'words', component: 'Text', text: 'Hello' }]),
    surface('found-photo-of-late-words', CONTROLS, [{ id: 'root', component: 'Photo', source: '', words: late }], { number: 1234.5 }),
    // Nor this: the picture was in another document before, because a row of Panels is copied from a template. Chrome makes room for its sign of a broken picture then.
    surface('found-picture-in-a-row', CONTROLS, [
      { id: 'root', component: 'Panels', panels: [{ id: 'a', title: 'One', body: 'modal' }] },
      { id: 'modal', component: 'Modal', '@catalogId': BASIC, trigger: 'picture', content: 'words' }, { id: 'picture', component: 'Image', '@catalogId': BASIC, url: 'https://elsewhere.example/a.png' }, text('words', 'Open'),
    ]),
    // By decision: the data names two options where one can be chosen, and which of them is the first only the page works out.
    ...(['checkbox', 'chips'] as const).map(displayStyle => basic(`two-chosen-${displayStyle}`, [{ id: 'root', component: 'ChoicePicker', displayStyle, options: ['a', 'b', 'c'].map(value => ({ label: value.toUpperCase(), value })), value: at('/chosen') }], { chosen: ['b', 'a'] })),
    // What stands around a label is no reason to leave the label to the page.
    basic('label-with-spaces', [{ ...button('words'), '@accessibility': { label: '\u00a0Send\ufeff' } }, { id: 'words', component: 'Text', text: 'Send' }]),
    // The page writes the words of a picture late, and the button was not told of it. Its own words stand apart then, and only a page that mounted read them again.
    ...([['described', { description: 'It costs nothing.' }], ['empty', {}]] as const).map(([id, said]) => basic(`picture-between-words-${id}`, [
      button('row', { '@accessibility': said }), { id: 'row', component: 'Row', children: ['buy', 'image', 'milk'] }, { id: 'buy', component: 'Text', text: 'Buy' }, { ...image, description: 'fresh' }, { id: 'milk', component: 'Text', text: 'milk' },
    ])),
  ];
}

/**
 * Every text of the corpus that the page and a server read as Markdown (spec/agent-ui/corpus/markdown): as it is sent, in
 * a Button, where HTML takes no block, and as a value of the data in a caption.
 */
export function marked(): Surface[] {
  const { texts } = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../../../spec/agent-ui/corpus/markdown/cases.json'), 'utf8')) as { texts: string[] };
  return texts.map((words, index) => surface(`marked-${index}`, BASIC, [
    { id: 'root', component: 'Column', children: ['sent', 'press', 'bound'] },
    { id: 'sent', component: 'Text', text: words },
    { id: 'press', component: 'Button', child: 'label', action: { event: { name: 'press' } } }, { id: 'label', component: 'Text', text: words },
    { id: 'bound', component: 'Text', text: at('/words'), variant: 'caption' },
  ], { words }));
}

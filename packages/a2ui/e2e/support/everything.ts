// Each component of the Basic Catalog in each state that a person can meet, for the audit and for the text of what a
// screen reader is told. A state is a surface of its own.
import { at, CDN, type Body } from './display.js';
export interface State { components: Body[]; dataModel?: Body }

const text = (id: string, value: unknown): Body => ({ id, component: 'Text', text: value });
const column = (id: string, ...children: string[]): Body => ({ id, component: 'Column', children });
const event = (name: string): Body => ({ event: { name } });
const rule = (message: string): Body => ({ '@checks': [{ condition: { '@path': '/ok' }, message }] });
const OPTIONS = ['Apple', 'Pear', 'Plum'].map(label => ({ label, value: label.toLowerCase() }));
const one = (component: string, body: Body, dataModel: Body = {}, ...others: Body[]): State => ({ components: [{ id: 'root', component, ...body }, ...others], dataModel: { ok: true, ...dataModel } });
/** The same component when its rule fails, and with what an agent says of it. */
const inputs = (component: string, body: Body, dataModel: Body): Record<string, State> => ({
  [component]: one(component, body, dataModel),
  [`${component} that is wrong`]: one(component, { ...body, ...rule('That does not fit.') }, { ...dataModel, ok: false }),
  [`${component} with advice`]: one(component, { ...body, ...rule('Fewer would do.') }, { ...dataModel, ok: { valid: false, severity: 'warning', message: 'Fewer would do.' } }),
  [`${component} with a label and a description, and wrong`]: one(component, { ...body, ...rule('That does not fit.'), '@accessibility': { label: 'Agent label', description: 'Agent description.' } }, { ...dataModel, ok: false }),
});
const button = (body: Body = {}, ...others: Body[]): State => one('Button', { child: 'word', action: event('go'), ...body }, {}, text('word', 'Save changes'), ...others);

/** What the audit finds in a state, or cannot decide, and why it stands. */
export const KNOWN: Record<string, string> = {
  // The rule counts the reason why the button is disabled as its label. That is no part of the name, and is its description.
  'Button with a label and a description, and disabled': 'label-content-name-mismatch',
  // The standard says that the label of the agent wins. The words on the button are then read as its description.
  'Button with a label that says something else': 'label-content-name-mismatch',
  // The standard has no setting for captions, so nobody can say on the page whether a film needs any.
  Video: 'video-caption', 'Video that is not available': 'video-caption',
};

export const EVERYTHING: Record<string, State> = {
  Text: one('Text', { text: 'Some words' }),
  'Text with a label': one('Text', { text: 'Some words', '@accessibility': { label: 'Note' } }),
  'Text that is live': one('Text', { text: '3 of 5 done', '@accessibility': { live: 'polite' } }),
  'Text that is hidden': one('Column', { children: ['a', 'b'] }, {}, { ...text('a', 'Seen only'), '@accessibility': { hidden: true } }, text('b', 'Heard')),
  Image: one('Image', { url: `${CDN}/a.svg`, description: 'A blue sign' }),
  'Image without a description': one('Image', { url: `${CDN}/a.svg` }),
  'Image with a label': one('Image', { url: `${CDN}/a.svg`, '@accessibility': { label: 'Logo' } }),
  'Image that is missing': one('Image', { url: `${CDN}/bad.svg`, description: 'A blue sign' }),
  Icon: one('Icon', { name: 'star' }),
  'Icon with a label': one('Icon', { name: 'star', '@accessibility': { label: 'Favourite' } }),
  Video: one('Video', { url: `${CDN}/a.wav`, '@accessibility': { label: 'How it works', description: 'Two minutes.' } }),
  'Video that is not available': one('Video', { url: 'https://elsewhere.example/a.wav', '@accessibility': { label: 'How it works' } }),
  AudioPlayer: one('AudioPlayer', { url: `${CDN}/a.wav`, description: 'The call' }),
  'AudioPlayer with a label': one('AudioPlayer', { url: `${CDN}/a.wav`, description: 'The call', '@accessibility': { label: 'Call of Monday' } }),
  Divider: one('Column', { children: ['a', 'line', 'b'] }, {}, text('a', 'Above'), { id: 'line', component: 'Divider' }, text('b', 'Below')),
  'Row, Column, List and Card': one('Row', { children: ['column', 'list', 'card'] }, {}, column('column', 'a'), { id: 'list', component: 'List', children: ['a', 'b'] }, { id: 'card', component: 'Card', child: 'a' }, text('a', 'First'), text('b', 'Second')),
  'Card with a label': one('Card', { child: 'a', '@accessibility': { label: 'Your trip', description: 'Two days.' } }, {}, text('a', 'Lisbon')),
  Button: button(),
  'Button that is disabled': { ...button(rule('Accept the terms first.')), dataModel: { ok: false } },
  'Button with an icon alone': button({ child: 'icon' }, { id: 'icon', component: 'Icon', name: 'shoppingCart' }),
  'Button with an icon and a label': button({ child: 'icon', '@accessibility': { label: 'Your cart' } }, { id: 'icon', component: 'Icon', name: 'shoppingCart' }),
  'Button with a label that says more': button({ '@accessibility': { label: 'Save changes to the trip' } }),
  'Button with a label that says something else': button({ '@accessibility': { label: 'Cancel' } }),
  'Button with a label and a description, and disabled': { ...button({ ...rule('Accept the terms first.'), '@accessibility': { label: 'Save changes now', description: 'Agent description.' } }), dataModel: { ok: false } },
  'Button that is hidden': one('Column', { children: ['go', 'b'] }, {}, { id: 'go', component: 'Button', child: 'word', action: event('go'), '@accessibility': { hidden: true } }, text('word', 'Save'), text('b', 'Heard')),
  ...inputs('TextField', { label: 'Name', value: at('/name'), placeholder: 'Ada' }, { name: 'Bob' }),
  'TextField of several lines': one('TextField', { label: 'Story', value: at('/name'), variant: 'longText' }, { name: 'Once' }),
  'TextField of a secret': one('TextField', { label: 'Code', value: at('/name'), variant: 'obscured' }, { name: 'abc' }),
  ...inputs('CheckBox', { label: 'I agree', value: at('/yes') }, { yes: true }),
  ...inputs('ChoicePicker', { label: 'Fruit', options: OPTIONS, value: at('/fruit'), variant: 'mutuallyExclusive' }, { fruit: ['pear'] }),
  'ChoicePicker of several with a filter': one('ChoicePicker', { label: 'Fruit', options: OPTIONS, value: at('/fruit'), variant: 'multipleSelection', filterable: true }, { fruit: ['pear'] }),
  'ChoicePicker without a label, with a filter': one('ChoicePicker', { options: OPTIONS, value: at('/fruit'), filterable: true, '@accessibility': { label: 'Your fruit' } }, { fruit: [] }),
  ...inputs('Slider', { label: 'Volume', min: 0, max: 10, steps: 10, value: at('/level') }, { level: 4 }),
  ...inputs('DateTimeInput', { label: 'Day', enableDate: true, enableTime: false, value: at('/day') }, { day: '2026-12-24' }),
  'DateTimeInput for a time': one('DateTimeInput', { label: 'Time', enableDate: false, enableTime: true, value: at('/day') }, { day: '09:30' }),
  Tabs: one('Tabs', { tabs: [{ title: 'Trip', child: 'a' }, { title: 'Cost', child: 'b' }] }, {}, text('a', 'Lisbon'), text('b', '300')),
  'Tabs with a label': one('Tabs', { tabs: [{ title: 'Trip', child: 'a' }, { title: 'Cost', child: 'b' }], '@accessibility': { label: 'Your plan' } }, {}, text('a', 'Lisbon'), text('b', '300')),
  Modal: one('Modal', { trigger: 'open', content: 'a' }, {}, { id: 'open', component: 'Button', child: 'word', action: event('open') }, text('word', 'Details'), text('a', 'All of it')),
  'Modal that a text opens': one('Modal', { trigger: 'word', content: 'a' }, {}, text('word', 'Details'), text('a', 'All of it')),
};

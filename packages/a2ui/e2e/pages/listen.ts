// The page for docs/design/agent-ui/A11Y-CHECK.md: a person goes through it with a screen reader. The buttons above the
// surface stand for the agent. Most wait for five seconds, so that the person can be somewhere in the form by then.
// It links the published stylesheet, so what is heard and what is seen are what an application ships.
import { basicCatalog } from '@getforma/a2ui/basic';
import { MessageProcessor, renderSurfaces } from '@getforma/a2ui';

type Body = Record<string, unknown>;
const at = (path: string): Body => ({ '@path': path });
const text = (id: string, value: unknown, more: Body = {}): Body => ({ id, component: 'Text', text: value, ...more });
const needs = (path: string, message: string): Body => ({ '@checks': [{ condition: { '@call': 'required', args: { value: at(path) } }, message }] });
const CITIES = ['Amsterdam', 'Athens', 'Berlin', 'Bern', 'Brussels', 'Lisbon', 'London', 'Madrid', 'Paris', 'Rome', 'Vienna', 'Warsaw'];

const FORM: Body[] = [
  { id: 'root', component: 'Column', children: ['intro', 'name', 'day', 'city', 'class', 'bags', 'terms', 'details', 'status', 'send'] },
  text('intro', 'Book a trip'),
  { id: 'name', component: 'TextField', label: 'Your name', value: at('/name'), ...needs('/name', 'Enter your name.'), '@accessibility': { description: 'As it is in your passport.' } },
  { id: 'day', component: 'DateTimeInput', label: 'Day', enableDate: true, value: at('/day') },
  { id: 'city', component: 'ChoicePicker', label: 'City', variant: 'mutuallyExclusive', filterable: true, options: CITIES.map(label => ({ label, value: label })), value: at('/city') },
  { id: 'class', component: 'Tabs', tabs: [{ title: 'Train', child: 'train' }, { title: 'Plane', child: 'plane' }], '@accessibility': { label: 'Ways to travel' } }, text('train', 'Nine hours'), text('plane', 'Two hours'),
  { id: 'bags', component: 'Slider', label: 'Bags', min: 0, max: 5, steps: 5, value: at('/bags') },
  { id: 'terms', component: 'CheckBox', label: 'I accept the terms', value: at('/terms') },
  { id: 'details', component: 'Modal', trigger: 'details_button', content: 'details_form' }, { id: 'details_button', component: 'Button', child: 'details_word', action: { event: { name: 'details' } } }, text('details_word', 'More details'),
  { id: 'details_form', component: 'TextField', label: 'Remark', value: at('/remark') },
  text('status', at('/status'), { '@accessibility': { live: 'polite' } }),
  { id: 'send', component: 'Button', child: 'send_word', action: { event: { name: 'send' } }, '@checks': [{ condition: at('/terms'), message: 'Accept the terms first.' }] }, text('send_word', 'Send'),
];
const DATA = { name: '', day: '', city: ['Lisbon'], bags: 1, terms: false, remark: '', status: 'Nothing is sent yet.' };

const processor = new MessageProcessor({ catalogs: [basicCatalog] });
const message = (operation: string, body: Body): Body => ({ version: '1.0', [operation]: { surfaceId: 'trip', ...body } });
const data = (path: string, value: unknown): void => processor.processMessages(message('updateDataModel', { path, value }));
const components = (...components: Body[]): void => processor.processMessages(message('updateComponents', { components }));
const paint = (dataModel: unknown): void => processor.processMessages([
  ...(processor.surface('trip') ? [message('deleteSurface', {})] : []), message('createSurface', { catalogId: basicCatalog.id, components: FORM, dataModel }),
]);

const later = (work: () => void): void => { setTimeout(work, 5_000); };
const AGENT: Record<string, () => void> = {
  'Paint everything again in 5 seconds': () => later(() => paint(processor.surface('trip')?.dataModel.get('/') ?? DATA)),
  'Take the name away in 5 seconds': () => later(() => components({ ...FORM[0], children: (FORM[0]!.children as string[]).filter(id => id !== 'name') })),
  'Send fifty updates in 5 seconds': () => later(() => {
    let count = 0;
    const timer = setInterval(() => {
      count += 1;
      data('/status', count < 50 ? `${count} of 50 trips compared.` : 'All 50 trips are compared.');
      if (count === 50) clearInterval(timer);
    }, 100);
  }),
  'Write a long answer in 5 seconds': () => later(() => {
    const cities = [...CITIES];
    let said = 'Here is what the agent found for a trip in the second week of June, with the trains and without the flights.';
    const timer = setInterval(() => {
      said += ` There is a train to ${cities.shift()} every day.`;
      data('/status', said);
      if (cities.length === 0) clearInterval(timer);
    }, 2_000);
  }),
  'Add an offer in 5 seconds': () => later(() => components(text('offer', 'An offer: Porto for 90 euros'), { ...FORM[0], children: [...FORM[0]!.children as string[], 'offer'] })),
  'Start again': () => paint(DATA),
};

document.title = 'A2UI: listen to it';
document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/basic.css' }));
// The page's own: a font, and a line that can be read. A surface takes both from here.
Object.assign(document.body.style, { font: '1rem/1.5 system-ui, sans-serif', maxInlineSize: '40rem', margin: '1rem auto', padding: '0 1rem' });
const heading = document.createElement('h1');
heading.textContent = 'Listen to a form';
const agent = document.createElement('div');
agent.setAttribute('role', 'group');
agent.setAttribute('aria-label', 'What the agent does');
for (const [name, work] of Object.entries(AGENT)) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = name;
  button.addEventListener('click', work);
  agent.append(button);
}
const main = document.createElement('main');
main.style.marginBlockStart = '1rem';
document.body.append(heading, agent, main);
renderSurfaces(processor, main, { label: 'Travel helper' });
processor.onAction(({ name }) => { if (name === 'send') data('/status', 'It is sent.'); });
paint(DATA);

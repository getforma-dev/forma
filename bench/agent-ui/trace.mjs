// The trace: one list of A2UI 1.0 messages, the same bytes for each contestant. The first message is a whole screen, the
// desk of a workshop that repairs boats. The 200 that follow are what an agent sends while the screen stands.
//
//   node bench/agent-ui/trace.mjs            say what is in it
//   node bench/agent-ui/trace.mjs --write    write trace.json, one message a line
//
// It can be played again and again on the same surface: it ends in the same state each time. The memory test does that.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TRACE_FILE = resolve(import.meta.dirname, 'trace.json');
const SURFACE = 'desk';
const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';

const at = path => ({ '@path': path });
const call = (name, args) => ({ '@call': name, args });
const make = (component, id, more) => ({ id, component, ...more });
const text = (id, value, more) => make('Text', id, { text: value, ...more });
const caption = (id, value) => text(id, value, { variant: 'caption' });
const column = (id, children, more) => make('Column', id, { children, ...more });
const row = (id, children, more) => make('Row', id, { children, align: 'center', ...more });
const button = (id, child, name, context, more) => make('Button', id, { child, action: { event: { name, ...(context && { context }) } }, ...more });
const rule = (condition, message) => ({ condition, message });

/** Six numbers, each in a card of its own. */
const NUMBERS = [
  { key: 'open', title: 'Open jobs', value: 14, change: 3, shown: call('formatNumber', { value: at('/numbers/open/value'), decimals: 0 }) },
  { key: 'ready', title: 'Ready to launch', value: 5, change: 1, shown: call('formatNumber', { value: at('/numbers/ready/value'), decimals: 0 }) },
  { key: 'takings', title: 'Takings this week', value: 8450.5, change: 12, shown: call('formatCurrency', { value: at('/numbers/takings/value'), currency: 'EUR', decimals: 2 }) },
  { key: 'parts', title: 'Parts on order', value: 1280, change: -40, shown: call('formatNumber', { value: at('/numbers/parts/value'), decimals: 0 }) },
  { key: 'hours', title: 'Hours booked', value: 162.5, change: 8, shown: call('formatNumber', { value: at('/numbers/hours/value'), decimals: 1 }) },
  { key: 'unpaid', title: 'Unpaid invoices', value: 2310, change: -2, shown: call('formatCurrency', { value: at('/numbers/unpaid/value'), currency: 'EUR', decimals: 0 }) },
];

const BOATS = ['Tern', 'Kittiwake', 'Morning Star', 'Osprey', 'Blue Heron', 'Curlew', 'Sandpiper', 'Lapwing', 'Petrel', 'Gannet', 'Merlin', 'Redshank'];
const WORK = ['New rudder', 'Hull cleaned and painted', 'Engine service', 'Mast repaired', 'Sails sewn', 'Keel bolts checked'];
const STATES = ['Waiting', 'In the shed', 'On the slip', 'Ready'];
/** The nth job of the workshop. The numbers have no meaning, and are the same each time. */
const job = n => ({
  boat: n < BOATS.length ? BOATS[n] : `${BOATS[n % BOATS.length]} ${Math.floor(n / BOATS.length) + 1}`,
  work: WORK[n % WORK.length], parts: n % 4, price: 180 + ((n * 137) % 900) + 0.5, state: STATES[n % STATES.length],
  due: `2026-06-${String(1 + (n % 28)).padStart(2, '0')}T09:30:00Z`, paid: n % 3 === 0,
});

const ANSWER = [
  '## What to do first\n\nThe *Kittiwake* can go back into the water **today**: her hull is dry and the paint has set.',
  ' Launch her before the tide turns at half past two.\n\nThen there is room on the slip for one more boat:\n\n',
  '- *Osprey*, which waits for a mast\n- *Curlew*, if the bolts come in time\n- *Petrel*, which only needs `two hours`\n\n',
  'I would take the *Osprey*. Her owner sails on Friday, and the new mast is in the shed since Monday.\n\n',
  '### Who does it\n\n1. Maren cuts the step\n2. Jonas sets the mast\n3. Both check the rigging\n\nThat leaves **three hours** for the invoices.',
].join('');
const SECOND = [
  '## The parts\n\nTwo deliveries are late. The **bronze bolts** for the *Curlew* left the foundry this morning and come tomorrow before noon.',
  ' The sailcloth is still at the port.\n\n- Bolts: *tomorrow*\n- Sailcloth: *no date yet*\n- Paint: in the store\n\n',
  'Until then the *Curlew* can stay where she is. Nobody else needs that place before Thursday.\n\n### What it costs\n\n',
  'The bolts are `84.20` more than we thought, because the foundry changed its prices in spring. The owner knows, and has agreed.\n\n',
  '1. Write the new price into the job\n2. Send the owner the invoice\n3. Ask the port about the sailcloth',
].join('');

/** The start of a text, to the end of the word at that place. So it never ends in the sign of a heading that has no words yet. */
const upTo = (whole, place) => whole.slice(0, Math.ceil(place)) + (/^.*?[a-z0-9][^a-z0-9]*?(?=\s|$)/is.exec(whole.slice(Math.ceil(place)))?.[0] ?? '');

const data = () => ({
  now: '2026-05-04T08:15:00Z',
  numbers: Object.fromEntries(NUMBERS.map(({ key, value, change }) => [key, { value, change }])),
  jobs: Array.from({ length: 12 }, (_, n) => job(n)),
  answer: 'Ask me what to do first.',
  form: { boat: 'Tern', email: 'maren@example.com', code: 'AB-1234', notes: 'The owner wants the old rudder back.', people: 3, place: ['slip'], extras: ['wash'], date: '2026-05-11', time: '10:30', agreed: true, urgent: false },
});

const isEmail = call('email', { value: at('/form/email') });
const isSeats = call('numeric', { value: at('/form/people'), min: 1, max: 8 });

/** A component that an agent sends again, as it is at first and as it is after. */
const CHANGED = [
  [text('title', '# Workshop desk'), text('title', '# Workshop desk, *Monday*')],
  [button('send', 'send_text', 'send', undefined, sendRules()), button('send', 'send_text', 'send', undefined, { ...sendRules(), variant: 'default' })],
  [row('job_line', ['job_icon', 'job_main', 'job_state', 'job_price'], { justify: 'spaceBetween' }), row('job_line', ['job_icon', 'job_main', 'job_price', 'job_state'], { justify: 'spaceBetween' })],
  [caption('jobs_note', call('formatString', { value: '${pluralize(value: ${/numbers/open/value}, one: \'One job\', other: \'Several jobs\')} in the book' })), text('jobs_note', 'All jobs in the book')],
  [make('Slider', 'people', { label: 'People on board', min: 0, max: 12, steps: 12, value: at('/form/people'), '@checks': [rule(isSeats, 'Between one and eight people.')] }),
    make('Slider', 'people', { label: 'How many people', min: 0, max: 12, steps: 12, value: at('/form/people'), '@checks': [rule(isSeats, 'Between one and eight people.')] })],
];
function sendRules() {
  return { variant: 'primary', '@checks': [rule(call('and', { values: [at('/form/agreed'), call('not', { value: at('/form/urgent') })] }), 'Agree to the terms first.'), rule(call('or', { values: [at('/form/agreed'), at('/form/urgent')] }), 'Agree, or say that it is urgent.')] };
}
const first = Object.fromEntries(CHANGED.map(([before]) => [before.id, before]));

const components = () => [
  column('root', ['head', 'numbers', 'line_1', 'middle', 'line_2', 'jobs_head', 'jobs', 'foot']),

  row('head', ['head_icon', 'head_text', 'refresh', 'help'], { justify: 'spaceBetween' }),
  make('Icon', 'head_icon', { name: 'home' }),
  column('head_text', ['title', 'clock'], { weight: 1 }),
  first.title,
  caption('clock', call('formatString', { value: 'As of ${formatDate(value: ${/now}, format: \'EEEE, d MMMM yyyy, HH:mm\')}' })),
  button('refresh', 'refresh_text', 'refresh', { at: at('/now') }),
  text('refresh_text', 'Refresh'),
  make('Modal', 'help', { trigger: 'help_open', content: 'help_text' }),
  button('help_open', 'help_open_text', 'help', undefined, { variant: 'borderless' }),
  text('help_open_text', 'Help'),
  text('help_text', 'Pick a job, and write to its owner.'),

  row('numbers', NUMBERS.map(({ key }) => `n_${key}`), { align: 'stretch' }),
  ...NUMBERS.flatMap(({ key, title, shown }) => [
    make('Card', `n_${key}`, { child: `n_${key}_all`, weight: 1 }),
    column(`n_${key}_all`, [`n_${key}_title`, `n_${key}_value`, `n_${key}_change`]),
    caption(`n_${key}_title`, title),
    text(`n_${key}_value`, shown),
    caption(`n_${key}_change`, call('formatString', { value: `\${/numbers/${key}/change} since last week` })),
  ]),
  make('Divider', 'line_1'),

  row('middle', ['answer_card', 'form_card', 'side'], { align: 'start' }),
  make('Card', 'answer_card', { child: 'answer_all', weight: 2 }),
  column('answer_all', ['answer', 'answer_actions']),
  text('answer', at('/answer')),
  row('answer_actions', ['answer_good', 'answer_more']),
  button('answer_good', 'answer_good_icon', 'good', undefined, { '@accessibility': { label: 'Good answer' } }),
  make('Icon', 'answer_good_icon', { name: 'favorite' }),
  make('Button', 'answer_more', { child: 'answer_more_text', variant: 'borderless', action: { functionCall: call('openUrl', { url: 'https://example.com/tides' }) } }),
  text('answer_more_text', 'Tide table'),

  make('Card', 'form_card', { child: 'form', weight: 2 }),
  column('form', ['form_title', 'boat', 'email', 'code', 'notes', 'people', 'place', 'extras', 'when', 'agreed', 'urgent', 'send']),
  text('form_title', '## New job'),
  make('TextField', 'boat', { label: 'Boat', value: at('/form/boat'), placeholder: 'Her name', '@checks': [rule(call('required', { value: at('/form/boat') }), 'A boat has a name.'), rule(call('length', { value: at('/form/boat'), max: 24 }), 'That name is too long for the book.')] }),
  make('TextField', 'email', { label: 'E-mail of the owner', value: at('/form/email'), '@checks': [rule(isEmail, 'Write an address such as maren@example.com.')] }),
  make('TextField', 'code', { label: 'Number of the berth', value: at('/form/code'), '@checks': [rule(call('regex', { value: at('/form/code'), pattern: '^[A-Z]{2}-[0-9]{4}$' }), 'Two letters, a line and four digits.')] }),
  make('TextField', 'notes', { label: 'Notes', value: at('/form/notes'), variant: 'longText' }),
  first.people,
  make('ChoicePicker', 'place', { label: 'Where', value: at('/form/place'), options: [{ label: 'On the slip', value: 'slip' }, { label: 'In the shed', value: 'shed' }, { label: 'In the water', value: 'water' }] }),
  make('ChoicePicker', 'extras', { label: 'As well', variant: 'multipleSelection', displayStyle: 'chips', value: at('/form/extras'), options: [{ label: 'Wash', value: 'wash' }, { label: 'Polish', value: 'polish' }, { label: 'Winter store', value: 'store' }, { label: 'Pick up', value: 'fetch' }] }),
  row('when', ['date', 'time']),
  make('DateTimeInput', 'date', { label: 'Day', enableDate: true, value: at('/form/date'), min: '2026-05-04', weight: 1 }),
  make('DateTimeInput', 'time', { label: 'Time', enableTime: true, value: at('/form/time'), weight: 1 }),
  make('CheckBox', 'agreed', { label: 'The owner agrees to the terms', value: at('/form/agreed') }),
  make('CheckBox', 'urgent', { label: 'It is urgent', value: at('/form/urgent') }),
  first.send,
  text('send_text', 'Put it in the book'),

  column('side', ['side_tabs', 'photo', 'photo_note', 'film', 'sound'], { weight: 1 }),
  make('Tabs', 'side_tabs', { tabs: [{ title: 'Weather', child: 'weather' }, { title: 'Tides', child: 'tides' }, { title: 'People', child: 'staff' }] }),
  column('weather', ['weather_1', 'weather_2']),
  text('weather_1', 'Wind from the west, **4** to **5**'),
  text('weather_2', 'Dry until the evening'),
  text('tides', 'High water at 14:20'),
  text('staff', 'Maren and Jonas'),
  make('Image', 'photo', { url: '/media/slip.svg', description: 'The slip at low water', fit: 'cover' }),
  caption('photo_note', 'The slip this morning'),
  make('Video', 'film', { url: '/media/launch.wav' }),
  make('AudioPlayer', 'sound', { url: '/media/engine.wav', description: 'The engine of the Osprey' }),
  make('Divider', 'line_2'),

  row('jobs_head', ['jobs_title', 'jobs_note'], { justify: 'spaceBetween' }),
  text('jobs_title', '## Jobs'),
  first['jobs_note'],
  make('List', 'jobs', { children: { componentId: 'job', path: '/jobs' } }),
  make('Card', 'job', { child: 'job_line' }),
  first['job_line'],
  make('Icon', 'job_icon', { name: 'settings' }),
  column('job_main', ['job_boat', 'job_work', 'job_due'], { weight: 1 }),
  text('job_boat', call('formatString', { value: '**${boat}**' })),
  text('job_work', call('formatString', { value: '${work}, ${pluralize(value: ${parts}, zero: \'no parts\', one: \'one part\', other: \'some parts\')}' })),
  caption('job_due', call('formatDate', { value: at('due'), format: 'd MMM, HH:mm' })),
  text('job_state', at('state')),
  text('job_price', call('formatCurrency', { value: at('price'), currency: 'EUR' })),

  row('foot', ['foot_text', 'foot_send'], { justify: 'spaceBetween' }),
  caption('foot_text', 'Prices are with tax.'),
  button('foot_send', 'foot_send_text', 'report', { open: at('/numbers/open/value') }),
  text('foot_send_text', 'Send the day to the office'),
];

const component = changed => ({ version: '1.0', updateComponents: { surfaceId: SURFACE, components: [changed] } });
const value = (path, now) => ({ version: '1.0', updateDataModel: { surfaceId: SURFACE, path, value: now } });

/** Twenty times these ten. Three values, three steps of a text that grows, a row that comes, a rule, a row that goes, a component. */
function* updates() {
  let jobs = data().jobs;
  let next = jobs.length;
  for (let round = 0; round < 20; round++) {
    const answer = round < 10 ? ANSWER : SECOND;
    const grown = step => ({ kind: 'text', message: value('/answer', upTo(answer, (answer.length * ((round % 10) * 3 + step)) / 30)) });
    const number = NUMBERS[round % NUMBERS.length];
    const place = round % jobs.length;

    yield { kind: 'value', message: value(`/numbers/${number.key}/value`, number.value + (round + 1) * 3) };
    yield grown(1);
    const state = STATES[(STATES.indexOf(jobs[place].state) + 1) % STATES.length];
    yield { kind: 'value', message: value(`/jobs/${place}/state`, state) };
    yield { kind: 'row added', message: value(`/jobs/${jobs.length}`, job(next)) };
    jobs = [...jobs.with(place, { ...jobs[place], state }), job(next++)];
    yield grown(2);
    // The e-mail address, and the number of people, are wrong in one round and right in the next.
    const wrong = round % 2 === 0;
    yield { kind: 'rule', message: round % 4 < 2 ? value('/form/email', wrong ? 'maren at example' : 'maren@example.com') : value('/form/people', wrong ? 0 : 4) };
    yield { kind: 'value', message: round % 2 ? value('/now', `2026-05-04T${String(8 + Math.floor(round / 2)).padStart(2, '0')}:45:00Z`) : value('/form/extras', round % 4 ? ['wash'] : ['wash', 'polish']) };
    yield grown(3);
    // From any place, by the list without it. `null` at an index is no way to do it: by the standard it empties the place.
    jobs = jobs.toSpliced((round * 5) % jobs.length, 1);
    yield { kind: 'row gone', message: value('/jobs', jobs) };
    const [before, after] = CHANGED[Math.floor(round / 2) % CHANGED.length];
    yield { kind: 'component', message: component(wrong ? after : before) };
  }
}

/** `opening` is the message that brings the screen, and `updates` are the 200 that follow, each with its kind. */
export const makeTrace = () => ({
  opening: { version: '1.0', createSurface: { surfaceId: SURFACE, catalogId: CATALOG, components: components(), dataModel: data() } },
  updates: [...updates()],
});

/** One message a line, so that a change can be read. */
export const serialize = ({ opening, updates }) => `{\n"opening": ${JSON.stringify(opening)},\n"updates": [\n${updates.map(update => JSON.stringify(update)).join(',\n')}\n]\n}\n`;
export const digest = written => createHash('sha256').update(written).digest('hex');

/** How many components stand on the screen when every template has a row for each entry of its list. */
export function drawn({ createSurface: { components, dataModel } }) {
  const byId = new Map(components.map(component => [component.id, component]));
  const count = id => {
    const { children, child, tabs, trigger } = byId.get(id);
    const below = Array.isArray(children) ? children : child ? [child] : tabs ? [tabs[0].child] : trigger ? [trigger] : [];
    const rows = children?.path ? dataModel[children.path.slice(1)].length * count(children.componentId) : 0;
    return 1 + rows + below.reduce((sum, next) => sum + count(next), 0);
  };
  return count('root');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const trace = makeTrace(), written = serialize(trace);
  if (process.argv.includes('--write')) writeFileSync(TRACE_FILE, written);
  else if (readFileSync(TRACE_FILE, 'utf8') !== written) throw new Error('trace.json is not what trace.mjs makes. Run it with --write.');
  const kinds = Object.groupBy(trace.updates, ({ kind }) => kind);
  console.log(`${trace.opening.createSurface.components.length} components sent, ${drawn(trace.opening)} drawn, ${new Set(trace.opening.createSurface.components.map(({ component }) => component)).size} kinds`);
  console.log(`${trace.updates.length} updates: ${Object.entries(kinds).map(([kind, of]) => `${of.length} ${kind}`).join(', ')}`);
  console.log(`${Buffer.byteLength(written)} bytes, sha256 ${digest(written)}`);
}

// What an exported file may hold: SECURITY.md, AS-16.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AG_UI_SCHEMA } from '../../../ag-ui/src/generated/schema.js';
import { A2UI_SCHEMA } from '../../src/generated/schema.js';
import { A2UI_CAPABILITIES_SCHEMA } from '../../src/generated/capabilities-schema.js';
import { A2UI_RENDERER_TO_AGENT_SCHEMA } from '../../src/generated/renderer-to-agent-schema.js';
import type { Schema } from '../../../shared/check.js';
import { readRecording, type Recording } from '../../src/inspector/recording.js';
import { scrub } from '../../src/inspector/scrub.js';
import { BRIDGE_KEYS, EVENT_KEYS, EVENT_TYPES, KINDS } from '../../src/inspector/words.js';
import { append, BASIC, components, create, data, label, patch, shown, snapshot, type Fields } from '../bridge/support.js';
import { again, watched } from './support.js';

const NAME = 'Ada Lovelace', FIRST = 'Lovelace', STREET = '12 St James Square', CARD = '4111111111111111', TOKEN = 'sk_live_9aXbQ77zzK', MAIL = 'ada@example.org';
/** Each one as it can be written: in a text, as an id, in a path, as a member. */
const SECRETS = [NAME, FIRST, 'lovelace', STREET, 'James', CARD, '4111', TOKEN, 'live', '9aXb', MAIL, 'example.org'];
const everything = { [NAME]: STREET, [CARD]: Number(CARD), [TOKEN]: [MAIL, { [MAIL]: TOKEN }], deep: { [STREET]: NAME } };
const extension = { extensions: { com_example_Lovelace: { [TOKEN]: MAIL } } };

/** A run that holds all of them in every place that a run has. */
async function telling(): Promise<Recording> {
  const set = watched();
  await set.run([
    { type: 'TEXT_MESSAGE_START', messageId: TOKEN, role: 'assistant', name: NAME, metadata: everything }, { type: 'TEXT_MESSAGE_CONTENT', messageId: TOKEN, delta: `${NAME} lives at ${STREET}. ` }, { type: 'TEXT_MESSAGE_END', messageId: TOKEN },
    { type: 'TOOL_CALL_START', toolCallId: CARD, toolCallName: FIRST }, { type: 'TOOL_CALL_ARGS', toolCallId: CARD, delta: JSON.stringify(everything) }, { type: 'TOOL_CALL_END', toolCallId: CARD }, { type: 'TOOL_CALL_RESULT', messageId: MAIL, toolCallId: CARD, content: JSON.stringify(everything) },
    { type: 'STATE_SNAPSHOT', snapshot: { lovelace: everything } }, { type: 'STATE_DELTA', delta: [{ op: 'add', path: `/lovelace/${CARD}`, value: NAME }, { op: 'add', path: `/nobody/${TOKEN}`, value: NAME }] },
    { type: 'CUSTOM', name: NAME, value: everything }, { type: 'RAW', event: everything, source: NAME }, { type: 'STEP_STARTED', stepName: NAME, metadata: { forma: { version: 1, ...everything } } }, { type: 'STEP_FINISHED', stepName: NAME },
    snapshot([
      create(NAME, { sendDataModel: true, metadata: extension, dataModel: { lovelace: everything, rows: [{ [MAIL]: NAME, value: TOKEN }], picked: [TOKEN], year: '1815-12-10', at: 'https://example.org/ada?token=sk_live_9aXbQ77zzK' }, components: [
        { id: 'root', component: 'Column', children: ['Lovelace', 'list', 'button', 'pick', 'lovelace_missing'], '@metadata': extension, '@accessibility': { label: NAME } },
        { ...label('Lovelace', { '@call': 'formatString', args: { value: `Dear \${/lovelace/${FIRST}}, card ${CARD}, \${formatNumber(value: 4111, decimals: ${CARD}, extra: '${TOKEN}')} \${/lovelace/${TOKEN}}` } }) },
        { id: 'list', component: 'List', children: { componentId: 'row', path: '/rows' }, '@metadata': { extensions: { dev_getforma_key: { version: 1, path: MAIL }, dev_getforma_placeholder: { version: 1, lines: { lovelace_missing: 4 } } } } }, label('row', { '@path': MAIL }),
        { id: 'button', component: 'Button', child: 'Lovelace', action: { event: { name: TOKEN, userMessage: `Send ${NAME}`, context: { [FIRST]: NAME, card: { '@path': `/lovelace/${CARD}` } } } }, '@checks': [{ condition: { '@call': 'regex', args: { value: NAME, pattern: FIRST } }, message: `Not ${NAME}` }] },
        { id: 'pick', component: 'ChoicePicker', label: NAME, options: [{ label: NAME, value: TOKEN }, { label: STREET, value: CARD }], value: { '@path': '/picked' } },
      ] }),
    ], STREET, { metadata: everything }),
    append([
      data(`/lovelace/${CARD}`, NAME, NAME), data(`/nowhere/${CARD}`, NAME, FIRST), components([{ id: 'Lovelace', component: 'Text', text: Number(CARD), [FIRST]: 1 }], NAME), components([{ id: 'x', component: FIRST, lovelace: TOKEN }], NAME),
      { version: NAME, [FIRST]: everything }, create(STREET, { catalogId: `https://example.org/${TOKEN}` }),
    ], STREET),
    append([data('/x', 1)], MAIL),
  ], {}, { state: everything, messages: [{ id: TOKEN, role: 'user', content: NAME }], tools: [{ name: FIRST, description: NAME, parameters: { properties: { [TOKEN]: { type: 'string' } } } }], context: [{ description: NAME, value: TOKEN }], forwardedProps: { [TOKEN]: everything } });
  set.processor.surface(NAME)!.dataModel.set('/typed', NAME);
  set.processor.surface(NAME)!.dataModel.set(`/lovelace/${FIRST}`, STREET);
  set.processor.report({ code: 'EXECUTION_ERROR', level: 'error', origin: 'host', message: `It failed for ${NAME}`, surfaceId: NAME, path: `/lovelace/${TOKEN}`, componentId: FIRST, detail: new Error(`${CARD} was refused`) });
  // What the server says of a failure.
  await set.run({ response: () => new Response(JSON.stringify({ error: `${NAME} may not`, code: TOKEN }), { status: 403 }) });
  await set.run({ events: [], end: { type: 'RUN_ERROR', message: NAME, code: 'THREAD_BUSY' } });
  set.log.labels.set(NAME, `The page of ${NAME}`);
  return set.record();
}

describe('an exported file', () => {
  it('a request still says what the page can draw, so that a server takes it again', () => {
    const forwardedProps = { forma: { a2ui: { version: 1, a2uiRendererCapabilities: { '1.0': { supportedCatalogIds: [BASIC.id] } } } } };
    const run = { at: 0, status: 'finished', warnings: [], bytes: 0, events: [], missing: 0, request: { threadId: 't', runId: 'r', messages: [], forwardedProps } };
    const recording = { format: 'forma-a2ui-recording', version: 1, scrubbed: false, startedAt: '2026-12-01T00:00:00.000Z', catalogs: [], labels: [], before: [], steps: [], runs: [run], reports: [] } as const;
    expect(scrub(recording, [BASIC]).runs[0]!.request).toMatchObject({ forwardedProps });
  });

  it('a name, an address, a card number and a token are in no place of a scrubbed file', async () => {
    const recording = await telling();
    const whole = JSON.stringify(recording);
    for (const secret of SECRETS) expect(whole, secret).toContain(secret);
    const text = JSON.stringify(scrub(recording, [BASIC]));
    for (const secret of [...SECRETS, 'Madrid', 'es-ES', '1815', new Date().getFullYear().toString()]) expect(text.toLowerCase(), secret).not.toContain(secret.toLowerCase());
    // What says how it was built is there.
    expect(text).toContain('"component":"ChoicePicker"');
    expect(text).toContain('"code":"THREAD_BUSY"');
  });

  it('a number that names something is in no path of it, however short it is, and an index of a list stays', async () => {
    const set = watched();
    const rows = Array.from({ length: 14 }, (_, n) => ({ tags: [n] }));
    await set.run([
      { type: 'STATE_SNAPSHOT', snapshot: { log: rows, pins: {}, shops: rows } },
      { type: 'STATE_DELTA', delta: [{ op: 'add', path: '/pins/1234', value: 1 }, { op: 'add', path: '/log/-', value: 1 }, { op: 'copy', from: '/pins/1234', path: '/pins/2345' }, { op: 'replace', path: '/log/14', value: 2 }] },
      { type: 'CUSTOM', name: 'x', value: { from: '4711', path: '8812', at: { path: 'usage' } } }, { type: 'RAW', event: { path: '/7733', from: '6644' } },
      snapshot([
        create('s', { dataModel: { customers: {}, shops: {}, rows, 'a/b': rows }, components: [
          { id: 'root', component: 'Column', children: ['one', 'two', 'three', 'four'] }, label('one', { '@path': '/customers/4711/name' }), label('two', { '@path': '/rows/12/tags/0' }), label('three', '${/customers/42/name} ${/rows/13/tags/0}'),
          label('four', { '@path': '/a~1b/11/tags/0' }),
        ] }),
        data('/customers/4711', { name: 'Ada', orders: rows }), data('/customers/42', 'x'), data('/late/2024', 'x'), data('/rows/14', { tags: [] }), data('/rows/15/tags', [1]), data('/rows/15/tags/0', 2), data('/rows/3977', 'x'), data('/shops/12', 'x'),
      ]),
    ]);
    const { dataModel } = set.processor.surface('s')!;
    dataModel.set('/customers/5822', 'x');
    dataModel.set('/customers/12', 'x');
    set.processor.report({ code: 'EXECUTION_ERROR', level: 'error', origin: 'host', message: '', surfaceId: 's', path: '/customers/6933' });
    const recording = set.record();
    const names = ['4711', '42', '2024', '3977', '1234', '2345', '8812', '7733', '6644', '5822', '6933'];
    /** Every text of it that holds a digit. What is counted and measured is a number, and no text. */
    const textsOf = (each: Recording): string => (JSON.stringify([each.steps.map(({ message }) => message), each.runs.map(({ events }) => events), each.reports]).match(/"(?:[^"\\]|\\.)*\d(?:[^"\\]|\\.)*"/g) ?? []).join(' ');
    for (const name of names) expect(textsOf(recording), name).toContain(name);
    const scrubbed = scrub(recording, [BASIC]);
    for (const name of names) expect(textsOf(scrubbed), name).not.toContain(name);
    // A word of the standard stays as a name in a path, and not where it is anything else.
    expect(JSON.stringify(scrubbed)).not.toContain('usage');
    // One stand-in for the name of a member, and for the same name in a path.
    const engine = again(scrubbed);
    const [surface] = engine.surfaceIds().map(id => engine.surface(id)!);
    const paths = surface!.componentIds().flatMap(id => { const { text } = surface!.component(id).definition() as Fields; return typeof text === 'object' ? [(text as { '@path': string })['@path']] : []; });
    expect(surface!.dataModel.get(paths[0]!)).toMatch(/^[A-Z][a-z]{2}$/);
    // The number 12 is the name of a customer in a path only, and there is a row 12.
    expect(paths.slice(1)).toEqual([expect.stringMatching(/^\/\w{4}\/12\/\w{4}\/0$/), expect.stringMatching(/^\/\w~1\w\/11\/\w{4}\/0$/)]);
    const written = scrubbed.steps.map(({ message }) => (message as { updateDataModel?: { path: string } } | undefined)?.updateDataModel?.path ?? '');
    expect(written.filter(path => /^\/\w{4}\/1[45]\b/.test(path))).toHaveLength(3);
    expect(written.at(-1)).toMatch(/^\/\w{9}\/\d\d$/);
    expect(written.at(-1)).not.toMatch(/12$/);
    // A name that holds a list in one place and an object in another.
    expect(written.filter(path => /^\/\w{5}\/\d\d$/.test(path) && !path.endsWith('12'))).toHaveLength(1);
    const delta = (scrubbed.runs[0]!.events[2]!.event as { delta: { path: string }[] }).delta;
    expect(delta[3]!.path).toMatch(/^\/\w{3}\/14$/);
  });

  it('an index of a list in a message stays, so an error leads to the component that it is about', async () => {
    const set = watched();
    const filler = (from: number, count: number): Fields[] => Array.from({ length: count }, (_, n) => label(`t${from + n}`, 'x'));
    const pick = (id: string, wrong: number): Fields => ({ id, component: 'ChoicePicker', label: 'x', value: { '@path': '/picked' }, options: Array.from({ length: 14 }, (_, n) => ({ label: n === wrong ? 7 : 'x', value: `v${n}` })) });
    await set.run([
      // A member of the data has the number of a component for its name, and one the name of a setting.
      snapshot([create('s', { dataModel: { customers: { 14: 'Ada' }, options: { 12: 'Ada' }, picked: [] }, components: [label('root', { '@path': '/customers/14' }), label('bound', { '@path': '/options/12' }), label('late', { '@path': '/children/12' })] }), components([...filler(0, 16), { id: 'column', component: 'Column', children: filler(0, 14).map(({ id }) => id) }])]),
      append([components([...filler(20, 14), label('wrong', 7), label('last', 'x')])]),
      append([components([pick('few', 2)])]), append([components([pick('many', 12)])]),
      append([create('new', { components: [...filler(40, 11), label('bad', 7)] })]),
    ]);
    set.processor.report({ code: 'DATA_ERROR', level: 'error', origin: 'message', message: '', surfaceId: 's', path: '/customers/14' });
    set.processor.report({ code: 'DATA_ERROR', level: 'error', origin: 'message', message: '', surfaceId: 's', path: '/options/12' });
    const recording = set.record();
    const scrubbed = scrub(recording, [BASIC]);
    /** A component that nothing leads to is reported too, without a path. */
    const pathsOf = ({ reports }: Recording): string[] => reports.flatMap(({ path }) => path ?? []);
    expect(pathsOf(recording)).toEqual(['/components/14/text', '/components/0/options/2/label', '/components/0/options/12/label', '/components/11/text', '/customers/14', '/options/12']);
    // The data has an object of the name `options`, so a number after it may be a name, and an error does not say where it leads.
    expect(pathsOf(scrubbed)).toEqual(['/components/14/text', '/components/0/options/2/label', expect.stringMatching(/^\/components\/0\/options\/(?!12)\d\d\/label$/), '/components/11/text', expect.stringMatching(/^\/\w{9}\/(?!14)\d\d$/), expect.stringMatching(/^\/options\/(?!12)\d\d$/)]);
    // What a component is bound to is in the data, whatever a setting of that name holds.
    const text = JSON.stringify(scrubbed);
    expect(text).not.toMatch(/"@path":"[^"]*\/(?:12|14)"/);
    expect(text.match(/"@path":"\/children\/\d\d"/g)?.length).toBeGreaterThan(0);
    // Without that object the place of the option is certain.
    const other = watched();
    await other.run([snapshot([create('s', { components: [pick('root', 12)] })])]);
    expect(pathsOf(scrub(other.record(), [BASIC]))).toEqual(['/components/0/options/12/label']);
  });

  it('a number that is a name inside a setting is in no path of an error', async () => {
    const set = watched();
    const extensions = (com_example_a: unknown, com_example_b: unknown): Fields => ({ '@metadata': { extensions: { com_example_a, com_example_b } } });
    const many = Array.from({ length: 14 }, () => ({ 12: 'Ada' }));
    await set.run([snapshot([create('s', { components: [{ ...label('root', 'x'), ...extensions(many, many) }, { ...label('other', 'x'), ...extensions(many, { 12: 'Ada' }) }] })])]);
    const way = '/components/0/@metadata/extensions/com_example_';
    for (const path of [`${way}a/12`, `${way}a/0/12`, `${way}b/12`]) set.processor.report({ code: 'DATA_ERROR', level: 'error', origin: 'message', message: '', surfaceId: 's', path });
    const ends = scrub(set.record(), [BASIC]).reports.flatMap(({ path }) => path?.split('/').slice(6) ?? []);
    const hidden = expect.stringMatching(/^(?!12)\d\d$/) as unknown;
    expect(ends).toEqual(['12', '0', hidden, hidden]);
  });

  it('an index stays in the path of a change to a message, and in what the change brings', async () => {
    const set = watched();
    const operation = '/a2ui_operations/1/updateComponents/components';
    const texts = Array.from({ length: 16 }, (_, n) => label(`t${n}`, 'x'));
    await set.run([
      // The data has an object of each name that is a list in the message.
      snapshot([create('s', { dataModel: { components: { 13: 'Ada' }, children: { 11: 'Ada' } }, components: [label('root', 'x'), { id: 'list', component: 'List', children: { componentId: 'root', path: '/rows' } }] }), components(texts)]),
      patch([{ op: 'replace', path: `${operation}/13/text`, value: 'y' }, { op: 'add', path: `${operation}/-`, value: { id: 'more', component: 'Column', children: Array.from({ length: 13 }, (_, n) => `t${n}`) } }, { op: 'replace', path: `${operation}/16/children/11`, value: 't0' }]),
      append([create('t', { dataModel: { rows: texts, late: {} } })]),
      patch([{ op: 'replace', path: '/a2ui_operations/2/createSurface/dataModel/rows/12', value: 'x' }, { op: 'add', path: '/a2ui_operations/2/createSurface/dataModel/late/4711', value: 'x' }]),
    ]);
    const { events } = scrub(set.record(), [BASIC]).runs[0]!;
    const paths = events.flatMap(({ event }) => ((event as { patch?: { path: string }[] }).patch ?? []).map(({ path }) => path));
    expect(paths).toEqual([
      `${operation}/13/text`, `${operation}/-`, `${operation}/16/children/11`, '/a2ui_operations/-',
      expect.stringMatching(/^\/a2ui_operations\/2\/createSurface\/dataModel\/\w{4}\/12$/), expect.stringMatching(/^\/a2ui_operations\/2\/createSurface\/dataModel\/\w{4}\/(?!4711)\d{4}$/),
    ]);
  });

  it('is as long as the whole one, and says how each thing was built', async () => {
    const recording = await telling();
    const scrubbed = scrub(recording, [BASIC]);
    expect(scrubbed.scrubbed).toBe(true);
    /** The same members in each object, in number, and each text and number as long as it was. */
    const compare = (a: unknown, b: unknown, way: string): void => {
      if (Array.isArray(a)) {
        expect((b as unknown[]).length, way).toBe(a.length);
        a.forEach((each, index) => compare(each, (b as unknown[])[index], `${way}/${index}`));
      } else if (a !== null && typeof a === 'object') {
        const [before, after] = [Object.entries(a), Object.entries(b as object)];
        expect(after.map(([key]) => key.length), way).toEqual(before.map(([key]) => key.length));
        before.forEach(([key, value], index) => compare(value, after[index]![1], `${way}/${key}`));
      } else if (typeof a === 'string') expect((b as string).length, `${way} ${a} ${String(b)}`).toBe(a.length);
      else if (typeof a === 'number') expect(String(b).length, way).toBe(String(a).length);
      else expect(b, way).toBe(a);
    };
    const messagesOf = ({ steps }: Recording): unknown[] => steps.map(({ message }) => message);
    expect(messagesOf(recording).length).toBeGreaterThan(9);
    compare(messagesOf(recording), messagesOf(scrubbed), 'steps');
    expect(scrubbed.catalogs).toEqual([BASIC.id]);
    recording.runs.forEach((run, index) => compare(run.events, scrubbed.runs[index]!.events, `runs/${index}`));
  });

  it('a replay of it still draws: each id finds its component, each binding its value and each choice its option', async () => {
    const recording = await telling();
    const [whole, scrubbed] = [again(recording), again(scrub(recording, [BASIC]))];
    const [surface] = scrubbed.surfaceIds().map(id => scrubbed.surface(id)!);
    const [live] = whole.surfaceIds().map(id => whole.surface(id)!);
    if (!surface || !live) throw new Error('nothing was made');
    expect(surface.componentIds()).toHaveLength(live.componentIds().length);
    const typesOf = (each: typeof surface): (string | undefined)[] => each.componentIds().map(id => each.component(id).type());
    expect(typesOf(surface)).toEqual(typesOf(live));
    const root = surface.component('root').definition() as unknown as { children: string[] };
    expect(root.children.map(id => surface.component(id).type())).toEqual(['Text', 'List', 'Button', 'ChoicePicker', undefined]);
    const all = shown(scrubbed)[surface.id] as { components: Fields[]; data: Record<string, unknown> };
    const pick = all.components.find(({ component }) => component === 'ChoicePicker') as { options: { value: string }[]; value: { '@path': string } };
    expect(surface.dataModel.get(pick.value['@path'])).toEqual([pick.options[0]!.value]);
    expect(pick.options[0]!.value).not.toBe(pick.options[1]!.value);
    const list = all.components.find(({ component }) => component === 'List') as { children: { path: string }; '@metadata': { extensions: { dev_getforma_key: { path: string }; dev_getforma_placeholder: { lines: Record<string, number> } } } };
    const rows = surface.dataModel.get(list.children.path) as Record<string, string>[];
    expect(rows[0]![list['@metadata'].extensions.dev_getforma_key.path]).toMatch(/^\S+ \S+$/);
    expect(Object.keys(list['@metadata'].extensions.dev_getforma_placeholder.lines)).toEqual([root.children[4]]);
    // A template keeps its calls and its paths, and what a person typed is where it was.
    const text = all.components.find(({ id }) => id === root.children[0]) as { text: { args: { value: string } } };
    expect(text.text.args.value).toMatch(/^X\S+ \$\{\/x+\/X\S+\}, .*\$\{formatNumber\(value: \d{4}, decimals: \d{16}, \w{5}: '.{18}'\)\} \$\{\/x+\/.*\}$/i);
    expect(Object.values(all.data)).toHaveLength(6);
    // A date is still one, and an address keeps its scheme.
    expect(Object.values(all.data)).toEqual(expect.arrayContaining([expect.stringMatching(/^20\d\d-\d\d-\d\d$/), expect.stringMatching(/^https:\/\/\w{7}\.\w{3}\//)]));
  });

  it('gives one text one stand-in, and many texts of one shape as many', () => {
    const base: Recording = { format: 'forma-a2ui-recording', version: 1, scrubbed: false, startedAt: '2026-01-01T00:00:00.000Z', catalogs: [], labels: [], before: [], steps: [], runs: [], reports: [] };
    const of = (value: unknown): unknown => (scrub({ ...base, before: [{ message: { version: '1.0', updateDataModel: { surfaceId: 's', value } } }] }, [BASIC]).before[0]!.message as { updateDataModel: { value: unknown } }).updateDataModel.value;
    for (const make of [
      (n: number) => String.fromCharCode(97 + n % 26) + String.fromCharCode(97 + Math.floor(n / 26) % 26) + String.fromCharCode(97 + Math.floor(n / 676)), (n: number) => String(100_000 + n), (n: number) => `2026-${String(1 + Math.floor(n / 28) % 12).padStart(2, '0')}-${String(1 + n % 28).padStart(2, '0')}T0${Math.floor(n / 336)}:00`,
      (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`, (n: number) => String.fromCodePoint(0x4e00 + n),
    ]) {
      const texts = Array.from({ length: 1_300 }, (_, n) => make(n));
      expect(new Set(texts).size).toBe(1_300);
      const made = of([...texts, ...texts]) as string[];
      expect(new Set(made).size, texts[0]).toBe(1_300);
      expect(made.slice(1_300)).toEqual(made.slice(0, 1_300));
      expect(made.filter((each, index) => each === texts[index])).toEqual([]);
    }
    expect(of([true, false, null, 7, -3, 0])).toEqual([true, false, null, 7, -3, 0]);
    expect(of([1234.5, -88, 0.25, 1e21])).toEqual([1111.1, -11, 0.12, 1]);
    // An index of a list stays where no object has a member of that name.
    expect(of({ 7: 'x' })).not.toHaveProperty('7');
    expect(of(['...', '', ' ', '—'])).toEqual(['...', '', ' ', expect.stringMatching(/^[a-z]$/)]);
  });

  it('every word that is kept is in a standard\'s schema or in a design document', () => {
    const keysOf = (schema: Schema): string[] => schema.flatMap(({ p = {}, m = {}, d }) => [...Object.keys(p), ...(d === undefined ? Object.keys(m) : [d])]);
    const inEvents = new Set(keysOf(AG_UI_SCHEMA));
    expect([...EVENT_KEYS].filter(key => !inEvents.has(key))).toEqual([]);
    expect([...inEvents].filter(key => !EVENT_KEYS.has(key)), 'a member of the standard that a scrubbed file would hide').toEqual([]);
    const types = AG_UI_SCHEMA.flatMap(({ d, m = {} }) => (d === 'type' && 'RUN_STARTED' in m ? Object.keys(m) : []));
    expect(new Set(types)).toEqual(EVENT_TYPES);
    const bridge = readFileSync(resolve(__dirname, '../../../../docs/design/agent-ui/BRIDGE.md'), 'utf8') + readFileSync(resolve(__dirname, '../../../../docs/design/agent-ui/PROFILE.md'), 'utf8') + readFileSync(resolve(__dirname, '../../../../docs/design/agent-ui/ARCHITECTURE.md'), 'utf8');
    const inMessages = new Set([A2UI_SCHEMA, A2UI_CAPABILITIES_SCHEMA, A2UI_RENDERER_TO_AGENT_SCHEMA].flatMap(keysOf));
    expect([...BRIDGE_KEYS].filter(key => !inMessages.has(key) && !new RegExp(`\\b${key}\\b`).test(bridge))).toEqual([]);
    const values = new Set([...AG_UI_SCHEMA.flatMap(({ v = [], p = {}, m = {} }) => [...v, ...Object.values(p), ...Object.keys(m)])]);
    expect(Object.values(KINDS).flatMap(each => [...each]).filter(word => !values.has(word) && !new RegExp(`\\b${word}\\b`).test(bridge))).toEqual([]);
  });

  it('is read back as it was written, and nothing else is read', async () => {
    const recording = await telling();
    for (const each of [recording, scrub(recording, [BASIC])]) expect(readRecording(JSON.stringify(each))).toEqual(each);
    const refused = (change: object): string => { try { readRecording(JSON.stringify({ ...recording, ...change })); } catch (error) { return (error as Error).message; } return 'it was read'; };
    expect(refused({ format: 'another' })).toBe('This is no recording that can be read: /format is not right.');
    expect(refused({ version: 2 })).toMatch(/\/version is not right/);
    expect(refused({ steps: undefined })).toMatch(/\/steps is missing/);
    expect(refused({ steps: [{ at: 0, call: 0, by: 'somebody' }] })).toMatch(/\/steps\/0\/by is not right/);
    expect(refused({ runs: [{}] })).toMatch(/\/runs\/0\/at is missing/);
    expect(() => readRecording('{')).toThrow('it is not JSON');
    expect(() => readRecording('null')).toThrow('This is no recording');
  });
});

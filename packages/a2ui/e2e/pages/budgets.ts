// The page of budgets.spec.ts: the published files, a screen of the Basic Catalog with the table of Forma Data, and an
// agent that keeps nothing of what it was asked. So what the page holds at the end is the packages' own.
import { MessageProcessor, renderSurfaces } from '@getforma/a2ui';
import { basicCatalog } from '@getforma/a2ui/basic';
import { conversation } from '@getforma/a2ui/conversation';
import { dataCatalog } from '@getforma/a2ui-data';

type Body = Record<string, unknown>;

const main = document.body.appendChild(document.createElement('main'));
const catalogs = [basicCatalog, dataCatalog];
/** What a processor did not like. It stays empty, or the numbers are of something else. */
const reports: string[] = [];
const listen = (processor: MessageProcessor): void => void processor.onReport(({ code, message }) => reports.push(`${code} ${message}`));

const message = (operation: string, body: Body, surfaceId = 's'): Body => ({ version: '1.0', [operation]: { surfaceId, ...body } });
const create = (components: Body[], dataModel: Body, surfaceId?: string): Body => message('createSurface', { catalogId: basicCatalog.id, components, dataModel }, surfaceId);
const data = (path: string, value: unknown): Body => message('updateDataModel', { path, value });
const components = (...all: Body[]): Body => message('updateComponents', { components: all });

const at = (path: string): Body => ({ '@path': path });
/** Six digits: each value is another one, and none is longer. What keeps them all would show. */
const six = (count: number): string => String(count).padStart(6, '0');
const title = (words: string): Body => ({ id: 'title', component: 'Text', text: `## ${words}` });
const HINT = { '@metadata': { extensions: { dev_getforma_key: { version: 1, path: 'key' } } } };

/** One screen with all that the changes below touch. `hint` says which field is the key of a row. */
const screen = (words = 'Depots', hint: Body = HINT): Body[] => [
  { id: 'root', component: 'Column', children: ['title', 'said', 'list', 'table', 'name', 'send'] },
  title(words),
  { id: 'said', component: 'Text', text: at('/said') },
  { id: 'list', component: 'List', children: { path: '/rows', componentId: 'card' }, ...hint },
  { id: 'card', component: 'Card', child: 'row' },
  { id: 'row', component: 'Text', text: at('text') },
  { id: 'table', component: 'Table', '@catalogId': dataCatalog.id, title: 'Parcels by depot', data: at('/app/table') },
  { id: 'name', component: 'TextField', label: 'Name', value: at('/name') },
  { id: 'send', component: 'Button', child: 'send_label', action: { event: { name: 'send' } }, '@checks': [{ condition: at('/open'), message: 'The depot is closed.' }] },
  { id: 'send_label', component: 'Text', text: 'Send' },
];
const keys = (count: number): string[] => Array.from({ length: count }, (_, index) => `k${index}`);
/** The rows of the list, with one more in the middle if it is named. */
const rows = (count: number, added?: string): Body[] => keys(count).toSpliced(count / 2, 0, ...(added === undefined ? [] : [added])).map(key => ({ key, text: `Row ${key}` }));
const model = (listed: number, tabled: number, count = 0): Body => ({
  said: `Said ${six(count)}`, name: 'Ada', open: true, rows: rows(listed),
  app: { table: {
    columns: [{ key: 'depot', label: 'Depot' }, { key: 'parcels', label: 'Parcels', kind: 'number' }, { key: 'late', label: 'Late', kind: 'number', unit: 'percent' }],
    rows: Array.from({ length: tabled }, (_, index) => ({ key: `r${index}`, name: `Depot ${index}`, cells: [{ value: 100_000 + index }, { value: 1.5 }] })),
  } },
});
const CELL = '/app/table/rows/3/cells/0/value';

/** Lets the page have its turn, as between two events of a stream, with a frame now and then. */
const turn = (count: number): Promise<unknown> => new Promise(resolve => { if (count % 250 === 0) requestAnimationFrame(resolve); else setTimeout(resolve); });
/** Until the page has said what is new, which it does a second after the last change. The second wait begins after that. */
const rest = async (): Promise<void> => { for (const wait of [1_000, 500]) await new Promise(resolve => setTimeout(resolve, wait)); };

function start() {
  const processor = new MessageProcessor({ catalogs });
  listen(processor);
  renderSurfaces(processor, main, { label: 'Dispatch' });
  return (...messages: Body[]): void => processor.processMessages(messages);
}

/** Changes one surface again and again. After ten changes the screen is as it was, but for the numbers in it. */
function changes() {
  const send = start();
  send(create(screen(), model(6, 5)));
  const STEPS: ((count: number) => Body)[] = [
    count => data('/said', `Said ${six(count)}`),
    count => data('/rows/2/text', `Row ${six(count)}`),
    count => data(CELL, 100_000 + count),
    count => data('/rows', rows(6, six(count))),
    () => data('/rows', rows(6)),
    () => data('/open', false),
    () => data('/open', true),
    count => data('/name', `Ada ${six(count)}`),
    count => components(title(`Depots ${six(count)}`)),
    count => components({ id: 'send_label', component: 'Text', text: `Send ${six(count)}` }),
  ];
  let done = 0;
  return {
    async until(count: number): Promise<void> {
      for (; done < count; done += 1) {
        send(STEPS[done % STEPS.length]!(done));
        if (done % 25 === 0) await turn(done);
      }
    },
  };
}

/** Draws one surface after the other, each with an id of its own, and takes it away again. */
function surfaces() {
  const send = start();
  let done = 0;
  return {
    async until(count: number): Promise<void> {
      for (; done < count; done += 1) {
        const id = `surface-${six(done)}`;
        send(create(screen(), model(6, 5, done), id));
        await turn(done);
        send(message('deleteSurface', {}, id));
      }
    },
  };
}

/**
 * A conversation through the one call that a page makes. To each sentence the agent answers with one, and with two
 * changes of its screen. It paints the whole screen when the page asks for that, as our own server does.
 */
function talk(listed = 6, tabled = 5) {
  const activity = { messageId: 'screen', activityType: 'a2ui-surface' };
  let [turns, paints, longest, words] = [0, 0, 0, 'Depots'];
  const answer = (isSaid: boolean, isPaint: boolean): Body[] => {
    const messageId = `answer-${six(turns)}`;
    return [
      ...(isSaid ? [{ type: 'TEXT_MESSAGE_START', messageId, role: 'assistant' }, ...['These are the parcels ', 'of turn ', `${six(turns)}.`].map(delta => ({ type: 'TEXT_MESSAGE_CONTENT', messageId, delta })), { type: 'TEXT_MESSAGE_END', messageId }] : []),
      isPaint ? { type: 'ACTIVITY_SNAPSHOT', ...activity, replace: true, content: { a2ui_operations: [create(screen(words), model(listed, tabled, turns))] } }
        : { type: 'ACTIVITY_DELTA', ...activity, patch: [data('/said', `Said ${six(turns)}`), data(CELL, 100_000 + turns)].map(value => ({ op: 'add', path: '/a2ui_operations/-', value })) },
    ];
  };
  const fetch: typeof globalThis.fetch = async (_url, init) => {
    const { threadId, runId, messages, forwardedProps: { forma } } = JSON.parse(String(init?.body));
    const isPaint = forma.surface === undefined || forma.paint !== undefined;
    if (isPaint) paints += 1;
    const events = [{ type: 'RUN_STARTED', threadId, runId }, ...answer(messages.at(-1)?.role === 'user', isPaint), { type: 'RUN_FINISHED', threadId, runId }];
    return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
  };
  const page = conversation({ url: '/agent', catalogs, place: main, threadId: 'thread', label: 'Dispatch', fetch, tell: ({ kind, code }) => { if (kind !== 'sent' && kind !== 'done') reports.push(`${kind} ${code}`); } });
  listen(page.processor);
  const { store } = page.client;
  /** The messages of the screen that the store has: what the agent sent since it last painted. */
  const log = (): number => (store.conversation().find(({ role }) => role === 'activity') as { content: { a2ui_operations: unknown[] } } | undefined)?.content.a2ui_operations.length ?? 0;
  return {
    opened: page.opened,
    /** The whole screen again, with other words in its title. */
    paint: (next: string): Promise<unknown> => { words = next; return page.send({ paint: true }); },
    async until(count: number): Promise<void> {
      await page.opened;
      while (turns < count) {
        turns += 1;
        await page.say(`What is new in turn ${six(turns)}?`);
        longest = Math.max(longest, log());
      }
    },
    kept: () => ({ messages: store.conversation().length, log: longest, characters: JSON.stringify(store.conversation()).length, paints, warnings: store.warnings() }),
  };
}

const find = (selector: string): string => main.querySelector(selector)?.textContent ?? '';
const button = (): string => `${main.querySelector('.a2ui-button')?.getAttribute('aria-disabled')} ${find('.a2ui-button .a2ui-error')}`;
const middle = (): string => [...main.querySelectorAll('.a2ui-card')].slice(49, 52).map(({ textContent }) => textContent).join(', ');
/** The changes that are counted: what is sent to the screen with a list of 100 rows and a table of 300, and what a person then sees. */
const CHANGES = {
  text: { change: data('/said', 'New words'), shown: () => find('[data-a2ui-id=said]') },
  row: { change: data('/rows/50/text', 'New words'), shown: () => find('.a2ui-card:nth-child(51)') },
  cell: { change: data('/app/table/rows/150/cells/0/value', 7654), shown: () => find('tr:nth-child(151) .a2ui-said:not(:empty)') },
  added: { change: data('/rows', rows(100, 'new')), shown: middle },
  addedWithoutKey: { change: data('/rows', rows(100, 'new')), shown: middle, hint: {} },
  check: { change: data('/open', false), shown: button },
  painted: { shown: () => find('[data-a2ui-id=title]') },
} satisfies Record<string, { change?: Body; shown(): string; hint?: Body }>;
type Change = { change?: Body; shown(): string; hint?: Body };

/** What one change writes into the frame of the surface: a line for each record, and what is shown before and after. */
async function written(name: keyof typeof CHANGES): Promise<{ records: string[]; shown: string[] }> {
  const { change, shown, hint }: Change = CHANGES[name];
  let act: () => unknown;
  if (change === undefined) {
    const agent = talk(100, 300);
    await agent.opened;
    act = () => agent.paint('Depots today');
  } else {
    const send = start();
    send(create(screen('Depots', hint), model(100, 300)));
    act = () => send(change);
  }
  await rest();
  const before = shown();
  const records: MutationRecord[] = [];
  const observer = new MutationObserver(all => records.push(...all));
  observer.observe(main.querySelector('.a2ui-surface')!, { subtree: true, childList: true, characterData: true, attributes: true });
  await act();
  // Also what is written later because of it, such as the line that is only heard.
  await rest();
  records.push(...observer.takeRecords());
  observer.disconnect();
  const nameOf = (node: Node | null): string => (node instanceof Element ? [node.localName, ...node.classList].join('.') : `a text in ${nameOf(node?.parentNode ?? null)}`);
  return {
    shown: [before, shown()],
    records: records.map(({ type, target, attributeName, addedNodes, removedNodes }) => `${attributeName ?? type} of ${nameOf(target)}${type === 'childList' ? `: ${addedNodes.length} in, ${removedNodes.length} out` : ''}`),
  };
}

export const budgets = { reports, rest, written, work: { changes, surfaces, talk } };
export type Budgets = typeof budgets;
export type ChangeName = keyof typeof CHANGES;
Object.assign(globalThis, { budgets });

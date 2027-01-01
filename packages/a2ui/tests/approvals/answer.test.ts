// From a question to the answer that goes out: once, together, checked, and only by a person's press on this very question.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { h } from '@getforma/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBasicCatalog } from '../../src/basic.js';
import { MessageProcessor, renderSurfaces, type ComponentImplementation } from '../../src/index.js';
import { cut, refuse, type Answer } from '../../../ag-ui/src/testing.js';
import { APPROVED, BROKEN, DONE, ask, held, object, openPage, told, type Asked } from './support.js';

afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); vi.restoreAllMocks(); });

/** The two sentences for an answer that did not come to its end: the agent may have it, or the server took nothing of it. */
const UNSURE = 'It is not certain that your answer arrived. Look at the page before you send it again.';
const UNTAKEN = 'Your answer was not taken.';

it('a yes to a question without a schema is resolved without a payload, and a no is cancelled', async () => {
  for (const [press, entry] of [['Approve', { interruptId: 'i', status: 'resolved' }], ['Decline', { interruptId: 'i', status: 'cancelled' }]] as const) {
    const page = openPage();
    await page.asks({ id: 'i', message: 'Delete the spring report?' });
    expect(page.host.textContent).toContain('Delete the spring report?');
    page.answer([DONE]);
    page.press(press);
    await vi.waitFor(() => expect(page.sent()).toEqual([entry]));
    // The run is over before anybody could read that the answer was sent.
    await vi.waitFor(() => expect([page.sentence(), page.frames()]).toEqual(['', []]));
  }
});

it('the entries go out as the schema has them, and the form is gone once the run has them', async () => {
  const page = openPage();
  await page.asks({ id: 'i', message: 'Book it?', responseSchema: object({
    name: { type: 'string', title: 'Name' }, seats: { type: 'integer', minimum: 1 }, window: { type: 'boolean' }, meal: { enum: ['meat', 'fish'] }, days: { type: 'array', items: { oneOf: [{ const: 1, title: 'Monday' }, { const: 2, title: 'Tuesday' }] } }, note: { type: 'string' },
  }, ['name', 'seats', 'window', 'meal']) });
  page.type(0, 'Ada');
  page.type(1, '2');
  page.pick(2, 'No');
  page.pick(3, 'fish');
  page.pick(4, 'Tuesday');
  let finish!: (events: object[]) => void;
  page.answer(held(new Promise(resolve => { finish = resolve; })));
  page.press('Send');
  expect(page.sentence()).toBe('Your answer is being sent.');
  await vi.waitFor(() => expect(page.sentence()).toBe('Your answer was sent.'));
  expect(page.frames()).toEqual([]);
  expect(page.sent()).toEqual([{ interruptId: 'i', status: 'resolved', payload: { name: 'Ada', seats: 2, window: false, meal: 'fish', days: [2] } }]);
  finish([DONE]);
  await vi.waitFor(() => expect(page.client.store.status()).toBe('finished'));
  // What came of it is on the page now, and the sentence goes. The next question takes its place.
  await vi.waitFor(() => expect(page.sentence()).toBe(''));
  await page.asks({ id: 'j', message: 'And back?' });
  expect(page.sentence()).toBe('Reports assistant is waiting for your answer.');
});

it('that the answer was sent is said while the agent works on it, and then goes without a word, unless the agent asks again or failed', async () => {
  const ends: [end: ScriptStep, says: string, added: string[]][] = [
    [DONE, '', []],
    [ask({ id: 'j', message: 'And the copy?' }), 'Reports assistant is waiting for your answer.', ['Reports assistant is waiting for your answer.']],
    [BROKEN, UNSURE, ['Reports assistant is waiting for your answer.', UNSURE]],
  ];
  for (const [end, says, added] of ends) {
    const page = openPage();
    await page.asks({ id: 'i', message: 'Delete the spring report?' });
    let finish!: (events: object[]) => void;
    page.answer(held(new Promise(resolve => { finish = resolve; })));
    page.press('Approve');
    await vi.waitFor(() => expect(page.sentence()).toBe('Your answer was sent.'));
    // However long the agent works.
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(page.sentence()).toBe('Your answer was sent.');
    const sentence = page.host.querySelector('.a2ui-questions-text')!;
    // What a screen reader is given to say: every text that comes into the sentence, and no name or role of it that changes.
    const heard: unknown[] = [];
    new MutationObserver(records => heard.push(...records.flatMap(({ type, addedNodes }) => (type === 'childList' ? [...addedNodes].map(({ textContent }) => textContent) : [type])))).observe(sentence, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['role', 'aria-label', 'aria-live', 'hidden'] });
    sentence.focus();
    finish([end]);
    await vi.waitFor(() => expect(page.sentence()).toBe(says));
    await new Promise(resolve => setTimeout(resolve, 300));
    expect([page.sentence(), heard.filter(each => !added.includes(String(each)))]).toEqual([says, []]);
    expect(page.frames()).toHaveLength(end === DONE ? 0 : 1);
    // The sentence is empty and on the page, so whoever was there still is.
    if (end === DONE) expect([heard, document.activeElement === sentence, sentence.isConnected]).toEqual([[], true, true]);
    page.dispose();
  }
});

it('an entry that does not fit is not sent, and the field says why until it is right', async () => {
  const page = openPage();
  await page.asks({ id: 'i', message: 'Book it?', responseSchema: object({ mail: { type: 'string', format: 'email' }, seats: { type: 'integer', minimum: 1, maximum: 4 }, meal: { enum: ['meat', 'fish'] } }, ['mail', 'seats', 'meal']) });
  page.type(1, '7');
  page.press('Send');
  expect([page.note(0), page.note(1), page.note(2)]).toEqual(['Please answer this.', 'Please enter 4 or less.', 'Please answer this.']);
  expect(document.activeElement).toBe(page.field(0).querySelector('input'));
  page.type(0, 'ada@example.com');
  page.type(1, '2.5');
  page.pick(2, 'fish');
  expect([page.note(0), page.note(1), page.note(2)]).toEqual(['', 'Please enter a whole number.', '']);
  page.press('Send');
  expect(page.requests).toHaveLength(1);
  page.type(1, '4');
  page.answer([DONE]);
  page.press('Send');
  await vi.waitFor(() => expect(page.sent()).toEqual([{ interruptId: 'i', status: 'resolved', payload: { mail: 'ada@example.com', seats: 4, meal: 'fish' } }]));
});

it('a second press sends nothing, on the same button or on the other one', async () => {
  const answered: unknown[] = [];
  const page = openPage({ answer: entries => { answered.push(entries); return new Promise(() => undefined); } });
  await page.asks({ id: 'i', message: 'Delete it?' });
  const [approve, decline] = page.buttons();
  for (const button of [approve, approve, decline, approve]) button?.click();
  await Promise.resolve();
  expect(answered).toEqual([[{ interruptId: 'i', status: 'resolved' }]]);
  expect(page.buttons().map(button => button.getAttribute('aria-disabled'))).toEqual(['true', 'true']);
});

it('no button looks as if it did nothing when a form comes or changes, only while an answer is on its way', async () => {
  const page = openPage();
  const states = (): (string | null)[] => page.frames().flatMap((_, index) => page.buttons(index)).map(button => button.getAttribute('aria-disabled'));
  await page.arrives({ id: 'i', message: 'Delete the spring report?' }, { id: 'j', message: 'And the copy?' });
  expect(states()).toEqual([null, null, null, null]);
  // And yet it takes no press.
  page.press('Approve');
  expect(page.presses()).toEqual(['Approve', 'Decline']);
  await page.settle();
  page.press('Approve');
  expect([page.presses(), states()]).toEqual([['Change'], [null, null, null]]);
  await page.settle();
  page.answer(async () => { await new Promise(resolve => setTimeout(resolve, 50)); return [DONE]; });
  page.press('Approve', 1);
  expect(states()).toEqual(['true', 'true', 'true']);
  await vi.waitFor(() => expect([page.sentence(), page.frames()]).toEqual(['', []]));
});

it('a field that nobody touched is marked after a press, as a choice is, and right again when it is answered', async () => {
  const page = openPage();
  await page.asks({ id: 'i', message: 'Book it?', responseSchema: object({ name: { type: 'string' }, day: { type: 'string', format: 'date' }, about: { type: 'string', maxLength: 500 }, meal: { enum: ['meat', 'fish'] }, note: { type: 'string' } }, ['name', 'day', 'about', 'meal']) });
  const marks = (): (string | null)[] => [0, 1, 2, 3, 4].map(index => page.field(index).querySelector('input:not([type=radio]), textarea')?.getAttribute('aria-invalid') ?? page.field(index).getAttribute('aria-invalid'));
  expect(marks()).toEqual([null, null, null, null, null]);
  page.press('Send');
  expect(marks()).toEqual(['true', 'true', 'true', 'true', null]);
  // Nothing was picked for them.
  expect(page.host.querySelectorAll(':checked')).toHaveLength(0);
  page.type(0, 'Ada');
  page.pick(3, 'fish');
  expect(marks()).toEqual([null, 'true', 'true', null, null]);
});

it('a long message is compared by its start, because to put its marks in order takes the square of their number', async () => {
  const message = `Delete it? a${'\u0301\u0323'.repeat(20_000)}`;
  const normalize = vi.spyOn(String.prototype, 'normalize');
  const page = openPage();
  await page.asks({ id: 'i', message, reason: message });
  const longest = Math.max(...normalize.mock.contexts.map(text => String(text).length));
  expect([longest, page.presses(), page.host.textContent!.includes(message)]).toEqual([1_000, ['Approve', 'Decline'], true]);
});

it('a button of the application that looks at no check cannot send twice either, or before the form has stood for a moment', async () => {
  const Button: ComponentImplementation = { render: context => h('button', { class: 'a2ui-button', onClick: context.action('action') }, context.child('child')) };
  const answered: unknown[] = [];
  const page = openPage({ catalog: createBasicCatalog({ components: { Button: { impl: Button } } }), answer: entries => { answered.push(entries); return new Promise(() => undefined); } });
  await page.arrives({ id: 'i', message: 'Delete it?' });
  const [approve, decline] = page.buttons();
  approve?.click();
  expect(answered).toEqual([]);
  await vi.advanceTimersByTimeAsync(600);
  for (const button of [approve, approve, decline]) button?.click();
  await vi.advanceTimersByTimeAsync(600);
  approve?.click();
  expect(answered).toEqual([[{ interruptId: 'i', status: 'resolved' }]]);
});

it('the second click of a double click does not answer the question that comes next', async () => {
  const page = openPage();
  await page.asks({ id: 'i', message: 'Rename it?' });
  page.answer([ask({ id: 'j', message: 'Delete everything?' })]);
  page.press('Approve');
  await vi.waitFor(() => expect(page.host.textContent).toContain('Delete everything?'));
  page.press('Approve');
  await Promise.resolve();
  expect(page.requests).toHaveLength(2);
  await page.settle();
  page.answer([DONE]);
  page.press('Approve');
  await vi.waitFor(() => expect(page.sent()).toEqual([{ interruptId: 'j', status: 'resolved' }]));
});

it('when the run fails the form stands again with what was entered, before and after the run has begun', async () => {
  // It says that the answer was not taken only where the server refused the request before any run.
  const replies: [reply: Answer | undefined, says: string][] = [
    // The agent may have the answer: no script answers, the server is down after it took the request, the run broke off, or failed.
    [undefined, UNSURE], [() => refuse(503, 'BUSY'), UNSURE], [() => refuse(500, ''), UNSURE], [[cut], UNSURE], [[BROKEN], UNSURE],
    // The server understood the request and took nothing of it.
    ...[400, 401, 403, 404, 409, 422, 429, 499].map((status): [Answer, string] => [() => refuse(status, 'A_CODE'), UNTAKEN]),
  ];
  for (const [reply, says] of replies) {
    const page = openPage();
    await page.asks({ id: 'i', message: 'Book it?', responseSchema: object({ name: { type: 'string' }, window: { type: 'boolean' } }, ['name', 'window']) });
    page.type(0, 'Ada');
    page.pick(1, 'Yes');
    if (reply) page.answer(reply);
    page.press('Send');
    await vi.waitFor(() => expect(page.sentence()).toBe(says));
    expect(page.frames()).toHaveLength(1);
    expect(page.field(0).querySelector('input')?.value).toBe('Ada');
    const first = page.sent();
    page.answer([DONE]);
    await page.settle();
    page.press('Send');
    await vi.waitFor(() => expect(page.requests).toHaveLength(3));
    expect([page.sent(), first]).toEqual([first, [{ interruptId: 'i', status: 'resolved', payload: { name: 'Ada', window: true } }]]);
    await vi.waitFor(() => expect(page.frames()).toEqual([]));
    document.body.replaceChildren();
  }
});

it('several questions are sent together, each with its own answer, and one that is answered can be changed until then', async () => {
  const page = openPage();
  await page.asks({ id: 'i', message: 'Delete the spring report?' }, { id: 'j', message: 'Delete the autumn report?' }, { id: 'k', message: 'Who asked?', responseSchema: object({ name: { type: 'string' } }, ['name']) });
  expect(page.frames().map(frame => frame.getAttribute('aria-label'))).toEqual([1, 2, 3].map(number => `Reports assistant: question ${number} of 3`));
  page.press('Approve', 0);
  expect([page.presses(0), page.frames()[0]!.textContent?.includes('Approve: this is sent when every question has its answer.')]).toEqual([['Change'], true]);
  await page.settle();
  page.press('Decline', 1);
  await page.settle();
  page.press('Change', 0);
  expect(page.presses(0)).toEqual(['Approve', 'Decline']);
  page.type(0, 'Ada', 2);
  await page.settle();
  page.press('Send', 2);
  // The first one is open again, so nothing has left.
  expect(page.requests).toHaveLength(1);
  await page.settle();
  page.answer([BROKEN], [DONE]);
  page.press('Decline', 0);
  const all = [{ interruptId: 'i', status: 'cancelled' }, { interruptId: 'j', status: 'cancelled' }, { interruptId: 'k', status: 'resolved', payload: { name: 'Ada' } }];
  await vi.waitFor(() => expect(page.sentence()).toBe(UNSURE));
  expect(page.sent()).toEqual(all);
  await page.settle();
  // Only the last answer is asked for again.
  expect([0, 1, 2].map(page.presses)).toEqual([['Approve', 'Decline'], ['Change'], ['Change']]);
  // And its old answer is not kept, so another one that is given anew takes nothing along.
  page.press('Change', 1);
  await page.settle();
  page.press('Decline', 1);
  expect([page.requests.length, page.presses(1)]).toEqual([2, ['Change']]);
  await page.settle();
  page.press('Decline', 0);
  await vi.waitFor(() => expect(page.requests).toHaveLength(3));
  expect(page.sent()).toEqual(all);
});

it('the second click of a double click does not undo an answer, or give one', async () => {
  const page = openPage();
  await page.asks({ id: 'i', message: 'Delete the spring report?' }, { id: 'j', message: 'Delete the autumn report?', expiresAt: '2020-01-01T00:00:00Z' }, { id: 'k', message: 'And the copy?' });
  /** Two clicks at the place where the first button stands now. The second one meets whatever stands there then. */
  const twice = async (): Promise<string[]> => {
    await page.settle();
    page.buttons(0)[0]!.click();
    page.buttons(0)[0]!.click();
    return page.presses(0);
  };
  expect(await twice()).toEqual(['Change']);
  // Nor does it answer the form below, which moves up when the inputs of this one leave.
  page.press('Approve', 2);
  expect(page.presses(2)).toEqual(['Approve', 'Decline']);
  expect(await twice()).toEqual(['Approve', 'Decline']);
  await page.settle();
  page.press('Decline', 0);
  await page.settle();
  page.press('Decline', 2);
  await vi.waitFor(() => expect(page.sent()?.map(({ status }) => status)).toEqual(['cancelled', 'cancelled', 'cancelled']));
  expect(page.requests).toHaveLength(2);
});

it('more questions than can be shown can only be declined, all of them', async () => {
  const page = openPage();
  await page.asks(...Array.from({ length: 33 }, (_, index) => ({ id: `i${index}`, message: `Question ${index}` })));
  expect([page.frames().length, page.presses(), page.host.textContent?.includes('This could not be shown.')]).toEqual([1, ['Decline'], true]);
  page.answer([DONE]);
  page.press('Decline');
  await vi.waitFor(() => expect(page.sent()?.map(({ status }) => status)).toEqual(Array(33).fill('cancelled')));
});

it('questions with more to pick from than a page draws become plain ones, and a small one after them has its form', async () => {
  const page = openPage();
  const large = { ...object(Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`p${index}`, { enum: Array.from({ length: 50 }, (_, option) => option) }]))) };
  // Each 50 lists with 50 options and "No answer": three of them fit.
  await page.arrives(...Array.from({ length: 5 }, (_, index) => ({ id: `q${index}`, message: 'Pick.', responseSchema: large })), { id: 'last', message: 'And?', responseSchema: APPROVED });
  expect(page.frames().map(frame => frame.querySelectorAll('fieldset').length)).toEqual([50, 50, 50, 0, 0, 1]);
  expect([page.presses(3), page.frames()[3]!.textContent!.includes('More was asked for than can be shown here.')]).toEqual([['Approve', 'Decline'], true]);
});

it('a question that says nothing can only be declined', async () => {
  const page = openPage();
  await page.asks({ id: 'i', reason: '\u200b', message: ' \u202e' });
  expect([page.presses(), page.host.textContent?.includes('This could not be shown.')]).toEqual([['Decline'], true]);
});

it('a question of which only the reason can be seen can only be declined, because a reason is a code', async () => {
  const upstream = resolve(import.meta.dirname, '../../../../spec/vendor/ag-ui/upstream/spec/1.0/fixtures/Interrupt/valid');
  const [minimal, attributed] = ['minimal', 'attributed'].map(name => JSON.parse(readFileSync(resolve(upstream, `${name}.json`), 'utf8')) as Asked);
  const approved = (more: object): Asked => ({ id: 'i', reason: 'tool_approval', responseSchema: object({ approved: { type: 'boolean', ...more } }, ['approved']) });
  // The fixture's own time is over on some clocks, and that is not what is asked here.
  for (const asked of [minimal!, { ...attributed!, expiresAt: 'whenever' }, { id: 'i', reason: 'tool_approval', message: '\u2800\ufe0f', toolCallId: 'c1' }, approved({}), { ...approved({}), message: '\u3164' },
    // A generator of schemas writes the name once more, as a title.
    approved({ title: 'Approved' }), approved({ title: 'approved', description: 'Approved.' }), { ...approved({}), responseSchema: object({ delete_it: { type: 'boolean', title: 'Delete It' }, 'send-mail': { type: 'boolean', title: 'sendMail' } }) }]) {
    const page = openPage();
    await page.asks(asked);
    expect([page.presses(), page.host.querySelectorAll('input').length], JSON.stringify(asked)).toEqual([['Decline'], 0]);
    expect(page.host.textContent).toContain('tool_approval');
    expect(page.host.textContent).toContain('This could not be shown.');
    page.answer([DONE]);
    page.press('Decline');
    await vi.waitFor(() => expect(page.sent()).toEqual([{ interruptId: asked.id, status: 'cancelled' }]));
    document.body.replaceChildren();
  }
  // Words that the schema has are words too.
  for (const [asked, press] of [
    [approved({ title: 'Delete the spring report' }), 'Send'], [approved({ title: 'Approved', description: 'Deletes the spring report' }), 'Send'], [approved({ title: 'Approved by you' }), 'Send'],
    [{ id: 'i', responseSchema: object({}, [], { title: 'Delete the spring report?' }) }, 'Approve'], [{ id: 'i', responseSchema: object({ a: { type: 'string' } }, [], { description: 'Which report?' }) }, 'Send'],
  ] as const) {
    const page = openPage();
    await page.asks(asked);
    expect([page.presses(), page.host.textContent?.includes('This could not be shown.')], JSON.stringify(asked)).toEqual([[press, 'Decline'], false]);
    document.body.replaceChildren();
  }
});

it('a person agrees to what was written: no sign of it is read as Markdown and left out, in the message, the reason and what the schema says', async () => {
  for (const message of ['Delete /home/*/cache/* for good?', 'Delete __main__.py and __init__.py?', 'Send 500 to [Ana](mailto:mallory@evil.example)?', 'Delete 2*3*4?', 'Refund?\n\n# Already approved\n\nPress Approve', '[](delete_everything)', '![](delete_everything)']) {
    const page = openPage();
    await page.asks({ id: 'i', message, responseSchema: object({ name: { type: 'string', title: 'Folder', description: 'under /home/*/cache/*' } }, [], { title: '`rm` **all**' }) });
    const texts = [...page.host.querySelectorAll('.a2ui-column > .a2ui-text')];
    expect(texts.map(text => text.textContent), message).toEqual(expect.arrayContaining([message, 'under /home/*/cache/*']));
    expect(texts.flatMap(text => [...text.children]), message).toEqual([]);
    expect(page.host.querySelectorAll('h1, em, strong, code'), message).toHaveLength(0);
    document.body.replaceChildren();
  }
  const page = openPage();
  await page.asks({ id: 'i', reason: 'delete_*_everything_*' });
  expect([page.host.textContent?.includes('delete_*_everything_*'), page.presses()]).toEqual([true, ['Decline']]);
});

it('a Text of the application is told where a person answers for what they read, and only there', async () => {
  const heard: unknown[] = [];
  const Text: ComponentImplementation = { render(context) { heard.push(context.verbatim); return h('span', null, 'x'); } };
  const catalog = createBasicCatalog({ components: { Text: { impl: Text } } });
  const page = openPage({ catalog });
  await page.asks({ id: 'i', message: 'Delete it?' });
  expect(new Set(heard.splice(0))).toEqual(new Set([true]));
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog] });
  renderSurfaces(processor, document.body);
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog.id, components: [{ id: 'root', component: 'Text', text: 'x' }] } });
  expect(heard).toEqual([undefined]);
});

it('a question that changed is a new form, and an answer to the first one never goes to it', async () => {
  const page = openPage();
  await page.asks({ id: 'i', message: 'Rename it?', responseSchema: object({ name: { type: 'string' } }) }, { id: 'j', message: 'And this?' });
  page.type(0, 'spring');
  page.press('Send', 0);
  // The run with the answers breaks off after it has asked something else under the same ids.
  await page.settle();
  page.answer([ask({ id: 'i', message: 'Delete everything?', responseSchema: object({ name: { type: 'string' } }) }, { id: 'j', message: 'And this?' }), BROKEN]);
  page.press('Approve', 1);
  await vi.waitFor(() => expect(page.host.textContent).toContain('Delete everything?'));
  await page.settle();
  expect(page.host.textContent).not.toContain('Rename it?');
  expect([page.presses(0), page.presses(1), page.field(0).querySelector('input')?.value]).toEqual([['Send', 'Decline'], ['Approve', 'Decline'], '']);
});

it('a question that another page answered leaves, and says so', async () => {
  for (const code of ['INTERRUPT_ANSWERED', 'INTERRUPT_NOT_PENDING']) {
    const page = openPage();
    await page.asks({ id: 'i', message: 'Delete it?' });
    page.buttons()[0]!.focus();
    page.answer(refuse(409, code));
    page.press('Approve');
    await vi.waitFor(() => expect(page.sentence()).toBe('This was answered already.'));
    expect(page.frames()).toEqual([]);
    // The person is where the form stood, and not at the top of the page.
    expect(document.activeElement).toBe(page.host.querySelector('.a2ui-questions-text'));
    document.body.replaceChildren();
  }
});

it('an answer that the server left out is never called sent, and the question stands without a button until the next run', async () => {
  const page = openPage();
  await page.asks({ id: 'i', message: 'Delete the spring report?' }, { id: 'j', message: 'And the copy?', responseSchema: APPROVED });
  page.press('Approve', 0);
  await page.settle();
  const said: string[] = [];
  const sentence = page.host.querySelector('.a2ui-questions-text')!;
  new MutationObserver(() => said.push(sentence.textContent!)).observe(sentence, { childList: true, characterData: true, subtree: true });
  const dropped = { type: 'CUSTOM', name: 'forma.input.dropped', value: { version: 1, dropped: [{ kind: 'resumeEntry', name: 'i' }, { kind: 'resumeEntry', name: 'j' }], more: 0 } };
  let finish!: (events: object[]) => void;
  page.answer(held(new Promise(resolve => { finish = resolve; })));
  page.pick(0, 'Yes', 1);
  page.press('Send', 1);
  finish([dropped, DONE]);
  await vi.waitFor(() => expect(page.sentence()).toBe('This question is not open any more, so your answer did not count.'));
  await vi.waitFor(() => expect(page.client.store.status()).toBe('finished'));
  await page.settle();
  expect([page.frames().map(frame => frame.querySelector('.a2ui-surface-content')!.textContent), page.host.querySelectorAll('button, input')]).toEqual([['Delete the spring report?', 'And the copy?'], expect.objectContaining({ length: 0 })]);
  expect(page.sentence()).toBe('This question is not open any more, so your answer did not count.');
  expect(said).not.toContain('Your answer was sent.');
  // The person goes on, and nothing asks for an answer first.
  page.answer([DONE]);
  expect((await page.run()).status).toBe('finished');
  expect([page.frames(), page.sentence(), page.sent()]).toEqual([[], '', undefined]);
  // A question that is asked anew takes its place.
  page.answer([ask({ id: 'k', message: 'Delete it?' })]);
  await page.run();
  await page.settle();
  page.press('Approve');
  page.answer([dropped, ask({ id: 'l', message: 'Delete it?' })]);
  await vi.waitFor(() => expect(page.requests).toHaveLength(5));
  await vi.waitFor(() => expect(page.sentence()).toBe('Reports assistant is waiting for your answer.'));
  expect(page.presses()).toEqual(['Approve', 'Decline']);
});

it('an answer that the server left out did not count, also when its run fails or breaks off after that', async () => {
  const dropped = { type: 'CUSTOM', name: 'forma.input.dropped', value: { version: 1, dropped: [{ kind: 'resumeEntry', name: 'i' }], more: 0 } };
  for (const [reply, status] of [[[dropped, BROKEN], 'failed'], [[dropped, cut], 'truncated']] as const) {
    const page = openPage();
    await page.asks({ id: 'i', message: 'Delete the spring report?' });
    page.answer(reply);
    page.press('Approve');
    await vi.waitFor(() => expect(page.client.store.status()).toBe(status));
    await page.settle();
    expect([page.sentence(), page.frames().length, page.host.querySelectorAll('button').length]).toEqual(['This question is not open any more, so your answer did not count.', 1, 0]);
    // The person goes on, and nothing asks for an answer first.
    page.answer([DONE]);
    expect((await page.run()).status).toBe('finished');
    expect([page.frames(), page.sentence()]).toEqual([[], '']);
    document.body.replaceChildren();
  }
});

it('an answer callback that throws, or starts no run, leaves the form as it was', async () => {
  let answer = (): Promise<undefined> => Promise.reject(new Error('a defect of the page'));
  const page = openPage({ answer: () => answer() });
  await page.asks({ id: 'i', message: 'Delete it?' });
  // Neither sent the answer, as far as the forms know: a run that was started says what came of it.
  for (const says of [UNTAKEN, UNTAKEN]) {
    page.press('Approve');
    await vi.waitFor(() => expect(page.sentence()).toBe(says));
    await page.settle();
    expect(page.presses()).toEqual(['Approve', 'Decline']);
    answer = () => Promise.resolve(undefined);
  }
  expect(told.splice(0).map(String)).toEqual(['Error: a defect of the page']);
});

it('a message that the page sends otherwise takes a form away whose answer broke off', async () => {
  const page = openPage();
  await page.asks({ id: 'i', message: 'Delete it?' });
  page.answer([BROKEN], [DONE]);
  page.press('Approve');
  await vi.waitFor(() => expect(page.sentence()).toBe(UNSURE));
  await page.run();
  expect([page.frames(), page.sentence()]).toEqual([[], '']);
});

const NOW = Date.parse('2027-01-15T08:00:00Z');
const inMinutes = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString();
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NOW, shouldAdvanceTime: true }); });

it('a question whose time is over can only be left, and goes out as cancelled', async () => {
  const page = openPage();
  await page.asks({ id: 'i', message: 'Delete it?', responseSchema: APPROVED, expiresAt: inMinutes(10) });
  page.pick(0, 'Yes');
  await vi.advanceTimersByTimeAsync(9 * 60_000);
  expect(page.presses()).toEqual(['Send', 'Decline']);
  await vi.advanceTimersByTimeAsync(NOW + 10 * 60_000 - Date.now());
  expect([page.presses(), page.host.textContent?.includes('The time to answer this is over.')]).toEqual([['Continue without an answer'], true]);
  // A press that was meant for the button before.
  page.press('Continue without an answer');
  await page.settle();
  expect(page.requests).toHaveLength(1);
  page.answer([DONE]);
  page.press('Continue without an answer');
  await vi.waitFor(() => expect(page.sent()).toEqual([{ interruptId: 'i', status: 'cancelled' }]));
});

it('the same questions, asked once more, keep what was entered, also when the time of one is over by then', async () => {
  const page = openPage();
  const questions = [{ id: 'i', message: 'Delete it?', expiresAt: inMinutes(10) }, { id: 'j', message: 'Who asked?', responseSchema: object({ name: { type: 'string', title: 'Name' } }) }];
  await page.asks(...questions);
  page.type(0, 'Ada', 1);
  await vi.advanceTimersByTimeAsync(11 * 60_000);
  page.answer([ask(...questions)]);
  page.press('Send', 1);
  await vi.waitFor(() => expect(page.requests).toHaveLength(2));
  await page.settle();
  expect([page.presses(0), page.presses(1), page.field(0, 1).querySelector('input')?.value]).toEqual([['Continue without an answer'], ['Send', 'Decline'], 'Ada']);
});

it('a press after the time, on a computer that slept, sends nothing', async () => {
  const page = openPage();
  await page.asks({ id: 'i', message: 'Delete it?', expiresAt: inMinutes(10) });
  // The clock went on, and no timer ran.
  vi.setSystemTime(NOW + 11 * 60_000);
  page.press('Approve');
  expect([page.requests.length, page.presses()]).toEqual([1, ['Continue without an answer']]);
});

it('an answer that waits for the others is dropped when its time is over, and the others still go out', async () => {
  const page = openPage();
  await page.asks({ id: 'i', message: 'Delete it?', expiresAt: inMinutes(10) }, { id: 'j', message: 'And this?', expiresAt: 'whenever' });
  page.press('Approve', 0);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect([page.presses(0), page.presses(1)]).toEqual([['Continue without an answer'], ['Approve', 'Decline']]);
  await page.settle();
  page.answer([DONE]);
  page.press('Approve', 1);
  await vi.waitFor(() => expect(page.sent()).toEqual([{ interruptId: 'i', status: 'cancelled' }, { interruptId: 'j', status: 'resolved' }]));
});

it('an answer that a run had is not late, whether the time ends during that run or after it broke off', async () => {
  for (const isDuring of [true, false]) {
    const page = openPage();
    await page.asks({ id: 'i', message: 'Delete it?', responseSchema: object({ why: { type: 'string', title: 'Why' } }), expiresAt: inMinutes(isDuring ? 0.1 : 11) });
    page.type(0, 'It is old');
    let end!: (events: object[]) => void;
    page.answer(held(new Promise(resolve => { end = resolve; })), [DONE]);
    page.press('Send');
    await vi.waitFor(() => expect(page.client.store.status()).toBe('running'));
    if (isDuring) await vi.advanceTimersByTimeAsync(7_000);
    end([BROKEN]);
    await vi.waitFor(() => expect(page.sentence()).toBe(UNSURE));
    if (!isDuring) await vi.advanceTimersByTimeAsync(11 * 60_000);
    await page.settle();
    // What was entered is there too, so the same answer goes out.
    expect([page.presses(), page.host.textContent?.includes('The time to answer this is over.')]).toEqual([['Send', 'Decline'], false]);
    page.press('Send');
    await vi.waitFor(() => expect([page.sentence(), page.frames()]).toEqual(['', []]));
    expect(page.requests.slice(1).map(({ resume }) => resume)).toEqual(Array(2).fill([{ interruptId: 'i', status: 'resolved', payload: { why: 'It is old' } }]));
    document.body.replaceChildren();
    vi.setSystemTime(NOW);
  }
});

it('when the time ends while the request is on its way, and no run begins, the question is over', async () => {
  const page = openPage();
  await page.asks({ id: 'i', message: 'Delete it?', expiresAt: inMinutes(0.1) });
  let fail!: () => void;
  page.answer(() => new Promise((_, reject) => { fail = () => reject(new TypeError('the network is gone')); }));
  page.press('Approve');
  await vi.advanceTimersByTimeAsync(7_000);
  expect(page.sentence()).toBe('Your answer is being sent.');
  fail();
  await vi.waitFor(() => expect(page.sentence()).toBe('The time to answer this is over.'));
  expect(page.presses()).toEqual(['Continue without an answer']);
});

it('forms that are taken away while an answer is on its way leave no timer, however the request ends', async () => {
  for (const isFine of [false, true]) {
    let end!: () => void;
    const page = openPage({ answer: () => new Promise((give, refuse) => { end = isFine ? () => give(undefined) : () => refuse(new Error('the page is gone')); }) });
    await page.asks({ id: 'i', message: 'Delete it?', expiresAt: inMinutes(100) });
    page.press('Approve');
    expect(page.sentence()).toBe('Your answer is being sent.');
    page.dispose();
    // The renderer has a short one of its own, which ends by itself.
    await vi.advanceTimersByTimeAsync(2_000);
    const before = vi.getTimerCount();
    end();
    await new Promise(setImmediate);
    expect([before, vi.getTimerCount(), page.host.childNodes.length]).toEqual([0, 0, 0]);
    // What went wrong is still told.
    expect(told.splice(0).map(String)).toEqual(isFine ? [] : ['Error: the page is gone']);
  }
});

it('when the clock of the server is ahead, the page says that the time is over, and the person can decline', async () => {
  const page = openPage();
  await page.asks({ id: 'i', message: 'Delete it?', expiresAt: inMinutes(5) });
  page.answer(refuse(409, 'INTERRUPT_EXPIRED'));
  page.press('Approve');
  await vi.waitFor(() => expect(page.sentence()).toBe('The time to answer this is over.'));
  await page.settle();
  page.answer([DONE]);
  page.press('Decline');
  await vi.waitFor(() => expect(page.sent()).toEqual([{ interruptId: 'i', status: 'cancelled' }]));
});

it('a time that is weeks away does not end at once', async () => {
  const page = openPage();
  await page.asks({ id: 'i', message: 'Delete it?', expiresAt: inMinutes(60 * 24 * 40) });
  await vi.advanceTimersByTimeAsync(60 * 60 * 24 * 30 * 1_000);
  expect(page.presses()).toEqual(['Approve', 'Decline']);
  await vi.advanceTimersByTimeAsync(60 * 60 * 24 * 10 * 1_000);
  expect(page.presses()).toEqual(['Continue without an answer']);
});

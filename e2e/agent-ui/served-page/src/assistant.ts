// The script of the page. The server has drawn the surface into the first response, so a person sees it before this
// runs. This takes those nodes over, and from then on holds the conversation with the agent.
import { activities, createAgUiClient, interrupts, resume, selectAnswerable, selectInterrupts, selectState, snapshots, state, type RunRequest } from '@getforma/ag-ui';
import { MessageProcessor } from '@getforma/a2ui';
import { hydrateSurfaces } from '@getforma/a2ui/adopt';
import { createSurfaceBridge, type BridgeRequest } from '@getforma/a2ui/ag-ui';
import { basicCatalog } from '@getforma/a2ui/basic';

const main = document.querySelector('main')!;
const threadId = main.dataset.thread!;
const place = main.querySelector('[data-forma-place="list"]')!;
const notice = main.querySelector('#notice')!;
const question = main.querySelector('#question')!;

const processor = new MessageProcessor({ catalogs: [basicCatalog] });
// This agent draws and says nothing in words. For one that also writes messages, add `text()` to the families
// and raise the `agentUi` limit of the route, as the README says.
const client = createAgUiClient({ url: '/agent', families: [activities(), snapshots(), state(), interrupts()] });
const bridge = createSurfaceBridge(processor);

/**
 * What a person typed into the surface since the last request, or since the page came if it still waits for its
 * thread. What was typed before this script ran is entered again by the takeover, and is heard here too.
 */
let typed: { field: HTMLInputElement; words: string } | undefined;
place.addEventListener('input', ({ target }) => {
  const field = target as HTMLInputElement;
  typed = { field, words: field.value };
});

// 1. Take over what the server drew into the place. A surface that arrives later is drawn there too.
//    The label is the one the server wrote, and the language is the document's, which the server set.
const surfaces = hydrateSurfaces(processor, place, { label: 'Assistant' });

// 2. Tell the bridge what the page shows, so that the first run keeps these nodes.
const tellBridge = () => { for (const { paint } of surfaces.served) if (paint) bridge.served(paint); };
tellBridge();

// 3. Remember the state that the surface was drawn from. One thread has one state, so any of its surfaces names it.
const drawnFrom = surfaces.served.find(({ shows }) => shows !== undefined)?.shows as RunRequest['state'];

let isBusy = false;
/**
 * Whether the thread has more than the document showed: a run is open, or was cut, or a question waits for an answer.
 * The state in the document is then an old one. A press that sent it would save over what that run did, so nothing is
 * sent until the page has the thread.
 */
let isBehind = main.hasAttribute('data-behind');
/** What the person was told when the thread did not come. The page then stays behind until it is loaded again. */
let stuck: string | undefined;

/** One request to the agent. Nothing is sent while another one is under way. */
async function run(asks: BridgeRequest = {}, more: Partial<RunRequest> = {}) {
  if (isBusy) return undefined;
  isBusy = true;
  if (!isBehind) typed = undefined;
  try {
    // The store has no state before a run has started, and sends only what it holds. Until then each request carries
    // the state from the document. Without it the agent would start from an empty list, and the served rows be gone.
    const served = selectState(client.store) === undefined && drawnFrom !== undefined && { state: drawnFrom };
    const request = { threadId, runId: crypto.randomUUID(), messages: client.store.conversation(), ...served, ...await bridge.input(asks), ...more };
    const result = await client.run(request, bridge.hooks(client.store));
    bridge.settled(result);
    keepTyped();
    drawQuestion();
    return result;
  } finally {
    isBusy = false;
    main.dataset.runs = String(Number(main.dataset.runs ?? 0) + 1);
  }
}

/**
 * The agent answers what was asked before, and this one empties the field with it. While a person is in the field, the
 * renderer keeps what they typed since. This is for one that they have left before the answer came, also to press Add,
 * which sent nothing because the agent was still answering. Their words go into the data again, as if typed now.
 */
function keepTyped() {
  if (typed === undefined || !typed.field.isConnected) return;
  const { field, words } = typed;
  if (field.value !== words) field.value = words;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * One sentence for the person, and a button that loads the page again. The page never does that by itself: a stored
 * script that stays old would load it without end.
 */
function tell(sentence: string) {
  const again = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Load the page again' });
  again.addEventListener('click', () => location.reload());
  notice.replaceChildren(sentence, again);
}

/** What a person asks for, and whether the agent has done it. If it has not, the page says so. */
async function ask(asks: BridgeRequest, more?: Partial<RunRequest>): Promise<boolean> {
  if (isBusy || isBehind) {
    tell(stuck ?? 'The assistant is still answering. Try again in a moment.');
    return false;
  }
  if (selectInterrupts(client.store).length > 0) {
    // Nothing else goes out before the answer: the agent would only ask once more.
    notice.replaceChildren('The assistant has a question. Answer it first.');
    return false;
  }
  const result = await run(asks, more);
  if (result?.status === 'finished') notice.replaceChildren();
  else if (result?.failure?.code === 'LIST_FULL') notice.replaceChildren('The list is full.');
  // The answer broke off. The agent may have done it all the same, and what it did may be on the page already.
  else if (result?.status === 'truncated') tell('The connection was lost. Look at the list before you try again.');
  else tell('The assistant did not get that. Try again.');
  return result?.status === 'finished';
}

processor.onAction(action => void ask({ action }));

/** What a person says to the agent in words. Until it gives `true`, the words are still the page's to keep. */
const say = (words: string) => ask({}, { messages: [...client.store.conversation(), { id: crypto.randomUUID(), role: 'user', content: words }] });

const form = main.querySelector('form')!;
form.addEventListener('submit', async event => {
  event.preventDefault();
  const field = form.elements.namedItem('words') as HTMLInputElement;
  const words = field.value;
  // The words stay until the agent has them, and what was typed meanwhile stays too.
  if (await say(words) && field.value === words) field.value = '';
});
// The server sent the button disabled, because nothing listened yet.
form.querySelector('button')!.disabled = false;

/**
 * What the agent stopped to ask. Its one question is a yes or a no, so two buttons do. For every other kind there is
 * `renderInterrupts` of `@getforma/a2ui/approvals`, which needs a higher `agentUi` limit for this route.
 */
function drawQuestion() {
  const [open] = selectAnswerable(client.store).filter(({ lost }) => !lost);
  const answer = (words: string, status: 'resolved' | 'cancelled') => {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: words });
    button.addEventListener('click', async () => {
      if (open === undefined || isBusy) return;
      const result = await run({}, resume(client.store, [{ interruptId: open.id, status }]));
      if (result?.status === 'finished') notice.replaceChildren();
      else tell('The assistant did not get the answer. Try again.');
    });
    return button;
  };
  if (open === undefined) question.replaceChildren();
  else question.replaceChildren(open.message ?? 'The assistant asks for a yes.', answer('Approve', 'resolved'), answer('Decline', 'cancelled'));
}

// A run may be open: of another tab, or of this one before it was loaded again, until the server sees that it has gone.
const LATER = ['THREAD_BUSY', 'TOO_MANY_RUNS', 'TOO_MANY_REQUESTS'];
/** Asks for the thread as the server has it: its state, its surfaces and its questions. Waits for a run that is open. */
async function replay() {
  let result = await run({ replay: true });
  for (let wait = 200; LATER.includes(result?.failure?.code ?? ''); wait = Math.min(2 * wait, 5_000)) {
    notice.replaceChildren('The assistant is still working on the list.');
    await new Promise(resolve => setTimeout(resolve, wait));
    // The bridge trusts nothing after a request that failed. This one started no run, so the page shows what it did.
    tellBridge();
    result = await run({ replay: true });
  }
  return result;
}

// 4. What the document did not bring. The thread may have more than it showed. Or a surface is not live now: the
//    server drew none, or the page refused what it drew and could not draw it itself. Then the frame stays as the
//    server wrote it, and cannot be used. Nothing brings either but a request.
const isMissing = (): boolean => surfaces.view('shopping') === undefined;
async function recover() {
  if (isBehind || isMissing()) {
    // First for the thread as the server has it, with its state: what a page without server drawing does when it
    // opens. A paint is of the state in the request, and a page that could not read the document has none to send.
    const isThere = (await replay())?.status === 'finished';
    // A thread that has had no run brings no surface, and one whose last run was cut may bring half of it. Then ask
    // for a paint of the state there is. While a question is open nothing is painted, and the answer brings the rest.
    if (isThere && selectInterrupts(client.store).length === 0 && (isMissing() || !bridge.trusted())) await run({ paint: true });
    const problem = isMissing() ? 'The list cannot be used right now.' : isBehind && !isThere ? 'This may not be the whole list, so it cannot be changed right now.' : undefined;
    if (problem === undefined) {
      isBehind = false;
      notice.replaceChildren();
    } else {
      tell(problem);
      if (isBehind) stuck = problem;
    }
  }
  // For whoever looks at the page from outside, such as a test: what became of each served surface.
  main.dataset.served = JSON.stringify(surfaces.served.map(({ surfaceId, refusal }) => ({ surfaceId, refusal: refusal ?? null })));
}
// Not awaited: an agent may take long, or never answer.
void recover();

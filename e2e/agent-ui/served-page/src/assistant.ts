// The script of the page. The server has drawn the surface into the first response, so a person sees it before this
// runs. This takes those nodes over, and from then on holds the conversation with the agent.
import { activities, createAgUiClient, selectState, snapshots, state, text, type RunRequest } from '@getforma/ag-ui';
import { MessageProcessor } from '@getforma/a2ui';
import { hydrateSurfaces } from '@getforma/a2ui/adopt';
import { createSurfaceBridge, type BridgeRequest } from '@getforma/a2ui/ag-ui';
import { basicCatalog } from '@getforma/a2ui/basic';

const main = document.querySelector('main')!;
const threadId = main.dataset.thread!;
const place = main.querySelector('[data-forma-place="list"]')!;
const notice = main.querySelector('#notice')!;

const processor = new MessageProcessor({ catalogs: [basicCatalog] });
const client = createAgUiClient({ url: '/agent', families: [text(), activities(), snapshots(), state()] });
const bridge = createSurfaceBridge(processor);

// 1. Take over what the server drew into the place. A surface that arrives later is drawn there too.
//    The label is the one the server wrote, and the language is the document's, which the server set.
const surfaces = hydrateSurfaces(processor, place, { label: 'Assistant' });

// 2. Tell the bridge what the page shows, so that the first run keeps these nodes.
for (const { paint } of surfaces.served) if (paint) bridge.served(paint);

// 3. Remember the state that the surface was drawn from. One thread has one state, so any of its surfaces names it.
const drawnFrom = surfaces.served.find(({ shows }) => shows !== undefined)?.shows as RunRequest['state'];

let isBusy = false;
/** One request to the agent. A press while one is under way is lost, as a press before this script ran is. */
async function run(asks: BridgeRequest = {}, messages: RunRequest['messages'] = client.store.conversation()) {
  if (isBusy) return undefined;
  isBusy = true;
  try {
    // The store has no state before a run has started, and sends only what it holds. Until then each request carries
    // the state from the document. Without it the agent would start from an empty list, and the served rows be gone.
    const served = selectState(client.store) === undefined && drawnFrom !== undefined && { state: drawnFrom };
    const request = { threadId, runId: crypto.randomUUID(), messages, ...served, ...await bridge.input(asks) };
    const result = await client.run(request, bridge.hooks(client.store));
    bridge.settled(result);
    return result;
  } finally {
    isBusy = false;
    main.dataset.runs = String(Number(main.dataset.runs ?? 0) + 1);
  }
}

processor.onAction(action => void run({ action }));

/** What a person says to the agent in words. */
export const say = (words: string) => run({}, [...client.store.conversation(), { id: crypto.randomUUID(), role: 'user', content: words }]);

// 4. A surface that is not live now. Either the server drew none, or the page refused what it drew and could not
//    draw it itself: then the frame stays as the server wrote it, and cannot be used. Nothing brings the surface
//    but a request.
const isMissing = (): boolean => surfaces.view('shopping') === undefined;
if (isMissing()) {
  // First for the thread as the server has it, with its state: what a page without server drawing does when it
  // opens. A paint is of the state in the request, and a page that could not read the document has none to send.
  await run({ replay: true });
  // A thread that has had no run brings no surface. Then ask for a paint of the state there is.
  if (isMissing()) await run({ paint: true });
  // No agent answered, or it refused. Offer to load the page again, and never do it by yourself: a stored script
  // that stays old would load the page without end.
  if (isMissing()) {
    const again = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Load the page again' });
    again.addEventListener('click', () => location.reload());
    notice.replaceChildren('The list cannot be used right now.', again);
  }
}

// For whoever looks at the page from outside, such as a test: what became of each served surface.
main.dataset.served = JSON.stringify(surfaces.served.map(({ surfaceId, refusal }) => ({ surfaceId, refusal: refusal ?? null })));

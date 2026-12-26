// The script of the page. The server has drawn the surface into the first response, so a person sees it before this
// runs. One call takes those nodes over, and from then on holds the conversation with the agent.
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { askYesOrNo, conversation, tellPerson } from '@getforma/a2ui/conversation';

const main = document.querySelector('main')!;
// What the person is told, in an element with `role="status"`. The sentences that name the list are this page's own.
const say = tellPerson(main.querySelector('#notice')!, {
  cut: 'The connection was lost. Look at the list before you try again.',
  waiting: 'The assistant is still working on the list.',
  missing: 'The list cannot be used right now.',
  codes: { LIST_FULL: 'The list is full.' },
});
let runs = 0;

const talk = conversation({
  url: '/agent',
  catalogs: [basicCatalog],
  // The place that the server filled. It names the thread, so the page does not.
  place: main.querySelector('[data-forma-place="list"]'),
  // This page arrives drawn.
  hydrate: hydrateWhenReady,
  tell(outcome) {
    say(outcome);
    // For whoever looks at the page from outside, such as a test: how many requests have had their answer.
    if (outcome.result) main.dataset.runs = String(runs += 1);
  },
});
// This agent asks for a yes or a no and nothing else, so two buttons do, and they are there at once. For an agent that
// asks anything else there is `askPerson` in its place, which draws each question as a form and loads the forms with
// the first one.
askYesOrNo(talk, main.querySelector('#question')!);

// A person can also say in words what to buy. The words stay until the agent has them, and so does what was typed
// meanwhile.
const form = main.querySelector('form')!;
const field = form.querySelector('input')!;
form.addEventListener('submit', async event => {
  event.preventDefault();
  const words = field.value;
  if ((await talk.say(words)).kind === 'done' && field.value === words) field.value = '';
});
form.querySelector('button')!.disabled = false;

// For a test too: what became of each surface that the server drew.
void talk.opened.then(() => {
  main.dataset.served = JSON.stringify(talk.surfaces.served?.map(({ surfaceId, refusal }) => ({ surfaceId, refusal: refusal ?? null })));
});

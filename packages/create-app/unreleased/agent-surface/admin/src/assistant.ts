// The script of the page: its conversation with the agent. The server has drawn the screen into the first response.
// This takes those nodes over, and from then on sends what a person presses or says and draws what comes back.
import { selectMessages } from '@getforma/ag-ui';
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { conversation, tellPerson } from '@getforma/a2ui/conversation';
import { inspect } from '@getforma/a2ui/inspector';

const main = document.querySelector('main')!;
const talk = conversation({
  url: '/agent',
  catalogs: [basicCatalog],
  place: main.querySelector('[data-forma-place]'),
  hydrate: hydrateWhenReady,
  // One sentence for the person when something did not work.
  tell: tellPerson(main.querySelector('#notice')!),
});

// What was said, beside the screen, and that the agent works, after a press too. Every word is a text node: nothing of
// an agent is read as HTML. The same words again change nothing, so a screen reader says them once.
const said = main.querySelector('#said')!;
const working = main.querySelector('#working')!;
const write = (element: Element, words: string) => { if (element.textContent !== words) element.textContent = words; };
let isOpen = false; // what the page asks for while it opens is for itself, and nobody waits for an answer
void talk.opened.then(() => { isOpen = true; });
talk.client.store.subscribe(() => {
  const messages = selectMessages(talk.client.store);
  messages.forEach(({ role, content }, at) => {
    const line = said.children[at] ?? said.appendChild(document.createElement('li'));
    write(line, typeof content === 'string' ? content : '');
    line.className = role;
  });
  while (said.children.length > messages.length) said.lastElementChild?.remove();
  write(working, isOpen && talk.client.store.status() === 'running' ? 'The assistant is working on it.' : '');
});

// The field to talk to the agent. The words stay in it until the agent has them.
const form = main.querySelector('form')!;
const field = form.querySelector('input')!;
form.addEventListener('submit', async event => {
  event.preventDefault();
  const words = field.value.trim();
  if (words && (await talk.say(words)).kind === 'done' && field.value.trim() === words) field.value = '';
});
form.querySelector('button')!.disabled = false;

// The panel that shows what the agent sent. Only `npm run dev` builds it in.
inspect({ processor: talk.processor, views: { view: id => talk.surfaces.view(id) }, client: talk.client });

// The page of the assistant: a place for its screens, what was said, its question, and a field to talk.
import { activateIslands, createSignal, h, mount } from '@getforma/core';
import { selectMessages } from '@getforma/ag-ui';
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { askYesOrNo, conversation, tellPerson } from '@getforma/a2ui/conversation';
import { inspect } from '@getforma/a2ui/inspector';

const main = document.querySelector('main')!;
const talk = conversation({
  url: '/agent',
  catalogs: [basicCatalog],
  place: main.querySelector('[data-forma-place]'),
  hydrate: hydrateWhenReady,
  tell: tellPerson(main.querySelector('#notice')!, { waiting: 'The assistant is still working on what was asked before.' }),
});
// The agent asks before it cancels. The question is its own, and the two buttons are the page's.
askYesOrNo(talk, main.querySelector('#question')!, { yes: 'Yes, cancel it', no: 'No, keep it' });

// What was said, beside the screens, and that the agent works, after a press too. Every word is a text node.
const said = main.querySelector('#said')!;
const working = main.querySelector('#working')!;
/** The same words again change nothing, so a screen reader does not say them twice. */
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
inspect({ processor: talk.processor, views: talk.surfaces, client: talk.client });

/** The field to talk to the assistant. An island, as every part of a page that listens. */
function Say() {
  const [isLive, setLive] = createSignal(false);
  return (
    <form
      ref={() => { setLive(true); }}
      onSubmit={async (event: SubmitEvent) => {
        event.preventDefault();
        const field = (event.currentTarget as HTMLFormElement).elements.namedItem('words') as HTMLInputElement;
        const words = field.value.trim();
        // The words stay in the field until the agent has them.
        if (words && (await talk.say(words)).kind === 'done' && field.value.trim() === words) field.value = '';
      }}
    >
      <label for="words">Say it in words</label>
      <input id="words" name="words" autocomplete="off" placeholder="what does a year cost" />
      <button disabled={() => !isLive()}>Send</button>
    </form>
  );
}

function Home() {
  return (
    <main>
      <h1>Subscriptions</h1>
      <div data-forma-place="screens"></div>
      <section class="talk" aria-label="Conversation">
        <p>Cancel one, ask what a year costs, or have the prices checked.</p>
        <ol id="said" role="log" aria-label="What was said"></ol>
        {/* `aria-live`: a screen reader says the question when it appears. A group alone is silent. */}
        <div id="question" role="group" aria-label="The assistant asks" aria-live="polite"></div>
        <p id="notice" role="status"></p>
        <p id="working" role="status"></p>
        <Say />
      </section>
    </main>
  );
}

await activateIslands({ Say });
mount(() => Home(), '#app');

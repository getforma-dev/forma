import { activateIslands, createSignal, h, mount } from '@getforma/core';
import { selectMessages } from '@getforma/ag-ui';
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { conversation, tellPerson } from '@getforma/a2ui/conversation';
import { inspect } from '@getforma/a2ui/inspector';

// The conversation with the agent. The server has drawn the screen into the first response: this takes those nodes
// over, and from then on sends what a person presses or says and draws what comes back.
const main = document.querySelector('main')!;
const talk = conversation({
  url: '/agent',
  catalogs: [basicCatalog],
  place: main.querySelector('[data-forma-place]'),
  hydrate: hydrateWhenReady,
  // One sentence for the person when something did not work, in the element with role="status".
  tell: tellPerson(main.querySelector('#notice')!),
});

// What was said, beside the screen, and that the agent works, after a press too. Every word is a text node: nothing of an agent is read as HTML.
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

// The panel that shows what the agent sent. Only `npm run dev` builds it in.
inspect({ processor: talk.processor, views: talk.surfaces, client: talk.client });

/** The field to talk to the agent. An island, as every part of a page that listens. */
function Say() {
  // The button is sent disabled and works when the island does, so the browser never sends the form by itself.
  const [isLive, setLive] = createSignal(false);
  return (
    <form
      ref={() => { setLive(true); }}
      onSubmit={async (event: SubmitEvent) => {
        event.preventDefault();
        const field = (event.currentTarget as HTMLFormElement).elements.namedItem('words') as HTMLInputElement;
        const words = field.value.trim();
        if (words && (await talk.say(words)).kind === 'done' && field.value.trim() === words) field.value = ''; // they stay until the agent has them
      }}
    >
      <label for="words">Say it in words</label>
      <input id="words" name="words" autocomplete="off" placeholder="94 for 3 with 20% tip" />
      <button disabled={() => !isLive()}>Send</button>
    </form>
  );
}

function Home() {
  return (
    <main>
      <h1>Split the bill</h1>
      {/* The agent's screen. The server fills this element, which stands outside every island. */}
      <div data-forma-place="screen"></div>
      <section class="talk" aria-label="Conversation">
        <p>Tell it about the bill: what you paid, the tip, and how many of you there were.</p>
        <ol id="said" role="log" aria-label="What was said"></ol>
        <p id="notice" role="status"></p>
        <p id="working" role="status"></p>
        <Say />
      </section>
    </main>
  );
}

await activateIslands({ Say });
// The server uses this call to find the page, and takes it out of what a browser loads.
mount(() => Home(), '#app');
